//! Randomised invariant test ("property test" without extra dependencies).
//!
//! Runs long random sequences of deposits (to W addresses and through the
//! trustless 'deposit' call), honest and dishonest credits,
//! payouts, batch payouts, internal moves, refunds, owner withdrawals (to an
//! address or to a second Wharf), owner locks, cross-Wharf settlements,
//! pauses (including the 7-day escape hatch) and day changes, on two tokens
//! and two Wharf instances at once, and after every step checks, on both:
//!   - held == owed + surplus and surplus >= 0 (so held >= owed),
//!   - owed == the sum of customer balances, matching an independent model,
//!   - spent today never exceeds the daily limit,
//!   - a failed call changes nothing,
//!   - a locked customer never loses balance to an operator call,
//!   - prove_reserves() succeeds and its journal head equals the head
//!     recomputed independently from the model's list of balance changes,
//!   - a token outside the registry can never be deposited (so nothing owed
//!     escapes the proof), and settling into something that is not a working
//!     Wharf always fails and changes nothing.
//! Seeds are fixed, so a failure is reproducible.
#![cfg(test)]
extern crate std;

use super::*;
use soroban_sdk::{
    testutils::{Address as _, EnvTestConfig, Ledger, MuxedAddress as _},
    token::{StellarAssetClient, TokenClient},
    xdr::ToXdr,
    Address, Bytes, BytesN, Env, MuxedAddress, Vec as SVec,
};
use std::vec::Vec;

const CUSTOMERS: u64 = 5;
const LIMIT: i128 = 5_000;

/// xorshift64*: tiny deterministic PRNG.
struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 >> 12;
        self.0 ^= self.0 << 25;
        self.0 ^= self.0 >> 27;
        self.0.wrapping_mul(0x2545_F491_4F6C_DD1D)
    }
    fn below(&mut self, n: u64) -> u64 {
        self.next() % n
    }
    fn amount(&mut self, max: i128) -> i128 {
        // Mostly small, sometimes zero, negative or huge, to hit the error paths.
        match self.below(20) {
            0 => 0,
            1 => -1,
            2 => max * 10,
            _ => 1 + self.below(max as u64) as i128,
        }
    }
}

/// Customers 0..OWNED have a bound owner key.
const OWNED: u64 = 3;

/// Independent model of a Wharf's balance journal.
struct Jr {
    seq: u64,
    head: BytesN<32>,
}
impl Jr {
    fn push(&mut self, env: &Env, c: u64, tok: &Address, delta: i128) {
        self.seq += 1;
        let mut pre = Bytes::from_array(env, &self.head.to_array());
        pre.extend_from_array(&self.seq.to_be_bytes());
        pre.extend_from_array(&c.to_be_bytes());
        pre.append(&tok.clone().to_xdr(env));
        pre.extend_from_array(&delta.to_be_bytes());
        self.head = env.crypto().sha256(&pre).into();
    }
}

struct Tok {
    token: TokenClient<'static>,
    sac: StellarAssetClient<'static>,
    /// Model: customer balances, plus deposit refs that are still uncredited.
    bal: [i128; CUSTOMERS as usize],
    /// Model: balances of the same customer ids at the second Wharf.
    bal_b: [i128; CUSTOMERS as usize],
    open_refs: Vec<(BytesN<32>, i128, Address)>,
}

fn check(
    env: &Env,
    w: &WharfClient,
    id: &Address,
    t: &Tok,
    model: &[i128; CUSTOMERS as usize],
    step: usize,
    seed: u64,
) {
    let a = &t.token.address;
    let held = t.token.balance(id);
    let owed = w.owed(a);
    let surplus = w.surplus(a);
    let ctx = std::format!("seed {seed} step {step}");
    assert_eq!(held, owed + surplus, "held != owed + surplus at {ctx}");
    assert!(surplus >= 0 && held >= owed, "held < owed at {ctx}");
    let mut sum = 0;
    for c in 0..CUSTOMERS {
        let b = w.balance(&c, a);
        assert_eq!(
            b, model[c as usize],
            "balance of {c} differs from model at {ctx}"
        );
        sum += b;
    }
    assert_eq!(owed, sum, "owed != sum of balances at {ctx}");
    assert!(w.spent_today(a) <= LIMIT, "spent past limit at {ctx}");
    let _ = env;
}

/// Runs one seed; returns how many credits, payouts, batches, moves, refunds,
/// trustless deposits, withdrawals, withdrawals to another Wharf, settlements
/// and escape-hatch withdrawals succeeded.
fn run(seed: u64, steps: usize) -> [u32; 12] {
    let mut ok = [0u32; 12];
    let env = Env::new_with_config(EnvTestConfig {
        capture_snapshot_at_drop: false,
    });
    env.mock_all_auths();
    env.cost_estimate().budget().reset_unlimited();
    env.ledger().with_mut(|l| l.timestamp = 1_766_000_000);
    let admin = Address::generate(&env);
    let op = Address::generate(&env);
    let att = Address::generate(&env);
    let id = env.register(Wharf, (&admin, &op, &att));
    let w = WharfClient::new(&env, &id);
    let id_b = env.register(Wharf, (&admin, &op, &att));
    let wb = WharfClient::new(&env, &id_b);
    let zero = || BytesN::from_array(&env, &[0; 32]);
    let mut jr = Jr {
        seq: 0,
        head: zero(),
    };
    let mut jr_b = Jr {
        seq: 0,
        head: zero(),
    };
    for c in 0..OWNED {
        w.bind_owner(&c, &Address::generate(&env));
    }
    let mut locked = [false; CUSTOMERS as usize];
    let mut toks: Vec<Tok> = (0..2)
        .map(|_| {
            let sac = env.register_stellar_asset_contract_v2(Address::generate(&env));
            let t = Tok {
                token: TokenClient::new(&env, &sac.address()),
                sac: StellarAssetClient::new(&env, &sac.address()),
                bal: [0; CUSTOMERS as usize],
                bal_b: [0; CUSTOMERS as usize],
                open_refs: Vec::new(),
            };
            w.set_daily_limit(&t.token.address, &LIMIT);
            wb.set_daily_limit(&t.token.address, &LIMIT);
            t
        })
        .collect();
    // A token neither Wharf has enabled, and two contracts that only pretend
    // to be Wharfs (one takes nothing, one skims 1 unit back to the source).
    let junk_sac = env.register_stellar_asset_contract_v2(Address::generate(&env));
    let junk = junk_sac.address();
    let junk_sac = StellarAssetClient::new(&env, &junk);
    let fakes = [
        env.register(crate::test_onchain::NoopWharf, ()),
        env.register(crate::test_onchain::SkimBackWharf, ()),
    ];
    let mut rng = Rng(seed);
    let mut next_ref: u32 = 0;
    let mut used_refs: Vec<BytesN<32>> = Vec::new();
    let mut fresh_ref = |env: &Env| {
        next_ref += 1;
        let mut b = [0u8; 32];
        b[..4].copy_from_slice(&next_ref.to_be_bytes());
        BytesN::from_array(env, &b)
    };

    for step in 0..steps {
        let ti = rng.below(2) as usize;
        let c = rng.below(CUSTOMERS);
        let c2 = rng.below(CUSTOMERS);
        match rng.below(19) {
            // Customer (or stranger with an unknown ID) pays a W address.
            0 | 1 => {
                let t = &mut toks[ti];
                let amt = 1 + rng.below(2_000) as i128;
                let payer = Address::generate(&env);
                t.sac.mint(&payer, &amt);
                let muxed_id = if rng.below(6) == 0 { 999_999 } else { c };
                t.token
                    .transfer(&payer, &MuxedAddress::new(id.clone(), muxed_id), &amt);
                let r = fresh_ref(&env);
                t.open_refs.push((r, amt, payer));
                let _ = muxed_id;
            }
            // Attester credits: honest (an open deposit), inflated, or a replay.
            2 | 3 => {
                let t = &mut toks[ti];
                let (r, amt) = match rng.below(4) {
                    0 if !used_refs.is_empty() => (
                        used_refs[rng.below(used_refs.len() as u64) as usize].clone(),
                        1,
                    ),
                    1 => (fresh_ref(&env), rng.amount(10_000)),
                    _ if !t.open_refs.is_empty() => {
                        let (r, a, _) =
                            t.open_refs[rng.below(t.open_refs.len() as u64) as usize].clone();
                        (r, a)
                    }
                    _ => (fresh_ref(&env), rng.amount(500)),
                };
                if w.try_credit(&c, &t.token.address, &amt, &r).is_ok() {
                    t.bal[c as usize] += amt;
                    jr.push(&env, c, &t.token.address, amt);
                    t.open_refs.retain(|(x, _, _)| *x != r);
                    used_refs.push(r);
                    ok[0] += 1;
                }
            }
            // Single payout to a G account.
            4 => {
                let t = &mut toks[ti];
                let amt = rng.amount(800);
                let to = MuxedAddress::from(Address::generate(&env));
                let res = w.try_payout(&c, &t.token.address, &to, &amt);
                assert!(
                    !(locked[c as usize] && res.is_ok()),
                    "locked customer paid out"
                );
                if res.is_ok() {
                    t.bal[c as usize] -= amt;
                    jr.push(&env, c, &t.token.address, -amt);
                    ok[1] += 1;
                }
            }
            // Atomic batch: either every line is applied or none.
            5 => {
                let t = &mut toks[ti];
                let n = 1 + rng.below(4);
                let mut items = SVec::new(&env);
                let mut delta = [0i128; CUSTOMERS as usize];
                let mut lines = Vec::new();
                for _ in 0..n {
                    let who = rng.below(CUSTOMERS);
                    let amt = rng.amount(400);
                    delta[who as usize] += amt;
                    lines.push((who, amt));
                    items.push_back(PayoutItem {
                        customer: who,
                        to: MuxedAddress::new(Address::generate(&env), 7),
                        amount: amt,
                    });
                }
                if w.try_batch_payout(&t.token.address, &items).is_ok() {
                    for i in 0..CUSTOMERS as usize {
                        t.bal[i] -= delta[i];
                    }
                    for (who, amt) in lines {
                        assert!(!locked[who as usize], "locked customer in a batch");
                        jr.push(&env, who, &t.token.address, -amt);
                    }
                    ok[2] += 1;
                }
            }
            // Internal move between customers.
            6 => {
                let t = &mut toks[ti];
                let amt = rng.amount(600);
                if w.try_move_balance(&c, &c2, &t.token.address, &amt).is_ok() {
                    assert!(!locked[c as usize], "locked customer moved");
                    t.bal[c as usize] -= amt;
                    t.bal[c2 as usize] += amt;
                    jr.push(&env, c, &t.token.address, -amt);
                    jr.push(&env, c2, &t.token.address, amt);
                    ok[3] += 1;
                }
            }
            // Trustless deposit: the payer calls the contract (sometimes with a bad amount).
            7 => {
                let t = &mut toks[ti];
                let payer = Address::generate(&env);
                let held = 1 + rng.below(2_000) as i128;
                t.sac.mint(&payer, &held);
                let amt = rng.amount(held.min(2_000));
                if w.try_deposit(&payer, &c, &t.token.address, &amt).is_ok() {
                    t.bal[c as usize] += amt;
                    jr.push(&env, c, &t.token.address, amt);
                    ok[5] += 1;
                }
            }
            // Owner withdraws to an address (some customers have no owner).
            8 | 9 => {
                let t = &mut toks[ti];
                let amt = rng.amount(700);
                let paused = w.config().paused;
                let to = MuxedAddress::from(Address::generate(&env));
                if w.try_withdraw(&c, &t.token.address, &to, &amt).is_ok() {
                    assert!(c < OWNED, "withdraw without an owner");
                    t.bal[c as usize] -= amt;
                    jr.push(&env, c, &t.token.address, -amt);
                    ok[if paused { 9 } else { 6 }] += 1;
                }
            }
            // Owner moves balance to its account at the second Wharf.
            10 => {
                let t = &mut toks[ti];
                let amt = rng.amount(500);
                if w.try_withdraw_to_wharf(&c, &t.token.address, &id_b, &c2, &amt)
                    .is_ok()
                {
                    t.bal[c as usize] -= amt;
                    t.bal_b[c2 as usize] += amt;
                    jr.push(&env, c, &t.token.address, -amt);
                    jr_b.push(&env, c2, &t.token.address, amt);
                    ok[7] += 1;
                }
            }
            // Operator settles several customers into the second Wharf, atomically.
            11 | 12 => {
                let t = &mut toks[ti];
                let n = 1 + rng.below(3);
                let mut legs = SVec::new(&env);
                let mut lines = Vec::new();
                for _ in 0..n {
                    let (from, to, amt) =
                        (rng.below(CUSTOMERS), rng.below(CUSTOMERS), rng.amount(300));
                    lines.push((from, to, amt));
                    legs.push_back(SettleLeg {
                        customer: from,
                        wharf: id_b.clone(),
                        to_customer: to,
                        amount: amt,
                    });
                }
                if w.try_settle(&t.token.address, &legs).is_ok() {
                    for (from, to, amt) in lines {
                        assert!(!locked[from as usize], "locked customer settled");
                        t.bal[from as usize] -= amt;
                        t.bal_b[to as usize] += amt;
                        jr.push(&env, from, &t.token.address, -amt);
                        jr_b.push(&env, to, &t.token.address, amt);
                    }
                    ok[8] += 1;
                }
            }
            // An owner locks or unlocks; or the admin pauses (sometimes for a
            // week, so the escape hatch opens) or unpauses.
            13 => match rng.below(4) {
                0 | 1 => {
                    let want = !locked[c as usize];
                    if w.try_set_locked(&c, &want).is_ok() {
                        locked[c as usize] = want;
                    }
                }
                2 => {
                    w.set_paused(&true);
                    if rng.below(2) == 0 {
                        env.ledger().with_mut(|l| l.timestamp += ESCAPE_DELAY);
                    }
                }
                _ => w.set_paused(&false),
            },
            14 => w.set_paused(&false),
            // Someone pays a token neither Wharf has enabled: always refused.
            15 => {
                let payer = Address::generate(&env);
                junk_sac.mint(&payer, &10);
                let into = if rng.below(2) == 0 { &w } else { &wb };
                assert!(
                    into.try_deposit(&payer, &c, &junk, &10).is_err(),
                    "deposit of a token outside the registry"
                );
                ok[10] += 1;
            }
            // Settle, or withdraw to a Wharf, into a contract that is not a
            // working Wharf: always refused, nothing changes (check() below).
            16 => {
                let t = &toks[ti];
                let fake = &fakes[rng.below(2) as usize];
                let amt = 1 + rng.below(50) as i128;
                let legs = SVec::from_array(
                    &env,
                    [SettleLeg {
                        customer: c,
                        wharf: fake.clone(),
                        to_customer: c2,
                        amount: amt,
                    }],
                );
                assert!(
                    w.try_settle(&t.token.address, &legs).is_err(),
                    "settled into a fake Wharf"
                );
                assert!(
                    w.try_withdraw_to_wharf(&c, &t.token.address, fake, &c2, &amt)
                        .is_err(),
                    "withdrew into a fake Wharf"
                );
                ok[11] += 1;
            }
            // Refund an uncredited deposit, or a new day starts.
            _ => {
                if rng.below(3) == 0 {
                    env.ledger().with_mut(|l| l.timestamp += 86_400);
                } else {
                    let t = &mut toks[ti];
                    if !t.open_refs.is_empty() {
                        let k = rng.below(t.open_refs.len() as u64) as usize;
                        let (r, amt, payer) = t.open_refs[k].clone();
                        if w.try_refund_unattributed(
                            &t.token.address,
                            &MuxedAddress::from(payer),
                            &amt,
                            &r,
                        )
                        .is_ok()
                        {
                            t.open_refs.remove(k);
                            used_refs.push(r);
                            ok[4] += 1;
                        }
                    }
                }
            }
        }
        for t in &toks {
            check(&env, &w, &id, t, &t.bal, step, seed);
            check(&env, &wb, &id_b, t, &t.bal_b, step, seed);
        }
        // Coverage: the only tokens anyone is owed are the registered ones.
        for x in [&w, &wb] {
            assert_eq!(x.owed(&junk), 0, "owed a token outside the registry");
            assert!(!x.tokens().contains(&junk));
            assert_eq!(x.tokens().len(), 2);
        }
        if step % 3 != 0 && step + 1 != steps {
            continue;
        }
        let ctx = std::format!("seed {seed} step {step}");
        let p = w.prove_reserves();
        assert_eq!(
            (p.journal_seq, p.journal_head),
            (jr.seq, jr.head.clone()),
            "journal at {ctx}"
        );
        assert_eq!(
            wb.journal(),
            (jr_b.seq, jr_b.head.clone()),
            "journal B at {ctx}"
        );
        for (k, t) in toks.iter().enumerate() {
            let r = p.reserves.get(k as u32).unwrap();
            assert_eq!(r.owed, t.bal.iter().sum::<i128>(), "proof owed at {ctx}");
        }
    }
    ok
}

#[test]
fn held_always_covers_owed_under_random_operations() {
    let mut total = [0u32; 12];
    for seed in [1u64, 2, 3, 0xDEAD_BEEF, 0x5EED_0001, 42, 7, 2026] {
        let ok = run(seed, 250);
        for i in 0..12 {
            total[i] += ok[i];
        }
    }
    // The sequences must exercise the success paths, not only the rejections.
    std::println!(
        "successful credits, payouts, batches, moves, refunds, trustless deposits, withdrawals, withdrawals to another Wharf, settlements, escape-hatch withdrawals, refused junk-token deposits, refused fake-Wharf settlements: {total:?}"
    );
    assert!(
        total.iter().all(|n| *n > 0),
        "an operation never succeeded: {total:?}"
    );
}
