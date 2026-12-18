//! Tests for self-custody on demand (owner binding, withdraw, lock, escape
//! hatch), cross-Wharf settlement and the on-chain books checks.
#![cfg(test)]
extern crate std;

use super::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger, MockAuth, MockAuthInvoke},
    token::{StellarAssetClient, TokenClient},
    vec, Address, Bytes, BytesN, Env, IntoVal, MuxedAddress,
};

struct S {
    env: Env,
    w: WharfClient<'static>,
    id: Address,
    op: Address,
    admin: Address,
    token: TokenClient<'static>,
    sac: StellarAssetClient<'static>,
}

fn ce(e: Error) -> soroban_sdk::Error {
    soroban_sdk::Error::from_contract_error(e as u32)
}

fn wharf(env: &Env) -> (WharfClient<'static>, Address, Address, Address) {
    let admin = Address::generate(env);
    let op = Address::generate(env);
    let att = Address::generate(env);
    let id = env.register(Wharf, (&admin, &op, &att));
    (WharfClient::new(env, &id), id, op, admin)
}

fn setup() -> S {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|l| l.timestamp = 1_766_000_000);
    let (w, id, op, admin) = wharf(&env);
    let sac_c = env.register_stellar_asset_contract_v2(Address::generate(&env));
    let token = TokenClient::new(&env, &sac_c.address());
    let sac = StellarAssetClient::new(&env, &sac_c.address());
    w.set_daily_limit(&token.address, &1_000);
    S {
        env,
        w,
        id,
        op,
        admin,
        token,
        sac,
    }
}

/// Fund customer c with amount through the trustless deposit path.
fn fund(s: &S, c: u64, amount: i128) {
    let payer = Address::generate(&s.env);
    s.sac.mint(&payer, &amount);
    s.w.deposit(&payer, &c, &s.token.address, &amount);
}

fn g(env: &Env) -> MuxedAddress {
    Address::generate(env).into()
}

/// Not a Wharf: its deposit() takes nothing, so a settlement into it must fail.
#[contract]
pub struct NoopWharf;

#[contractimpl]
impl NoopWharf {
    pub fn deposit(
        _env: Env,
        _from: Address,
        _customer: u64,
        _token: Address,
        amount: i128,
    ) -> i128 {
        amount
    }
}

/// Not a Wharf: pulls the settled amount, then sends 1 unit straight back, so
/// the source would be debited more than it actually paid.
#[contract]
pub struct SkimBackWharf;

#[contractimpl]
impl SkimBackWharf {
    pub fn deposit(env: Env, from: Address, _customer: u64, token: Address, amount: i128) -> i128 {
        let me = env.current_contract_address();
        let t = token::Client::new(&env, &token);
        t.transfer(&from, &me, &amount);
        t.transfer(&me, &from, &1);
        amount
    }
}

#[test]
fn binding_needs_operator_and_owner_and_happens_once() {
    let s = setup();
    let alice = Address::generate(&s.env);
    s.w.bind_owner(&7, &alice);
    let auths: std::vec::Vec<Address> = s.env.auths().iter().map(|a| a.0.clone()).collect();
    assert!(auths.contains(&s.op) && auths.contains(&alice));
    assert_eq!(s.w.owner(&7), Some(alice.clone()));
    // The operator cannot re-bind a bound customer to another key.
    let mallory = Address::generate(&s.env);
    assert_eq!(
        s.w.try_bind_owner(&7, &mallory),
        Err(Ok(ce(Error::OwnerAlreadyBound)))
    );
    // Only the owner can hand it on, and the new owner co-signs.
    let alice2 = Address::generate(&s.env);
    s.w.transfer_owner(&7, &alice2);
    let auths: std::vec::Vec<Address> = s.env.auths().iter().map(|a| a.0.clone()).collect();
    assert!(auths.contains(&alice) && auths.contains(&alice2) && !auths.contains(&s.op));
    assert_eq!(s.w.owner(&7), Some(alice2));
    assert_eq!(
        s.w.try_transfer_owner(&8, &mallory),
        Err(Ok(ce(Error::NoOwner)))
    );
    // No binding while paused.
    s.w.set_paused(&true);
    assert_eq!(s.w.try_bind_owner(&9, &mallory), Err(Ok(ce(Error::Paused))));
}

#[test]
fn owner_withdraws_without_the_operator() {
    let s = setup();
    fund(&s, 7, 500);
    let alice = Address::generate(&s.env);
    s.w.bind_owner(&7, &alice);
    let to = Address::generate(&s.env);
    let bal =
        s.w.withdraw(&7, &s.token.address, &MuxedAddress::from(to.clone()), &200);
    assert_eq!(bal, 300);
    let auths = s.env.auths();
    assert_eq!(auths.len(), 1);
    assert_eq!(auths[0].0, alice);
    assert_eq!(s.token.balance(&to), 200);
    assert_eq!(s.w.owed(&s.token.address), 300);
    assert_eq!(s.w.spent_today(&s.token.address), 200);
    assert_eq!(
        s.w.try_withdraw(&7, &s.token.address, &g(&s.env), &301),
        Err(Ok(ce(Error::InsufficientBalance)))
    );
    assert_eq!(
        s.w.try_withdraw(&8, &s.token.address, &g(&s.env), &1),
        Err(Ok(ce(Error::NoOwner)))
    );
    assert_eq!(
        s.w.try_withdraw(&7, &s.token.address, &g(&s.env), &0),
        Err(Ok(ce(Error::InvalidAmount)))
    );
    let me: MuxedAddress = MuxedAddress::from(s.id.clone());
    assert_eq!(
        s.w.try_withdraw(&7, &s.token.address, &me, &1),
        Err(Ok(ce(Error::SelfPayout)))
    );
}

#[test]
#[should_panic]
fn withdraw_without_owner_auth_panics() {
    let s = setup();
    fund(&s, 7, 50);
    s.w.bind_owner(&7, &Address::generate(&s.env));
    s.env.set_auths(&[]);
    s.w.withdraw(&7, &s.token.address, &g(&s.env), &10);
}

#[test]
fn withdraw_respects_limits_pause_and_escape_hatch() {
    let s = setup();
    fund(&s, 7, 3_000);
    s.w.bind_owner(&7, &Address::generate(&s.env));
    // Shares the token's daily limit with operator payouts.
    s.w.payout(&7, &s.token.address, &g(&s.env), &900);
    assert_eq!(
        s.w.try_withdraw(&7, &s.token.address, &g(&s.env), &101),
        Err(Ok(ce(Error::DailyLimitExceeded)))
    );
    // A token the business never enabled cannot be withdrawn either.
    let other = s
        .env
        .register_stellar_asset_contract_v2(Address::generate(&s.env));
    assert_eq!(
        s.w.try_withdraw(&7, &other.address(), &g(&s.env), &1),
        Err(Ok(ce(Error::TokenNotEnabled)))
    );
    // Paused: refused until the pause has lasted ESCAPE_DELAY.
    s.w.set_paused(&true);
    s.env.ledger().with_mut(|l| l.timestamp += ESCAPE_DELAY - 1);
    assert_eq!(
        s.w.try_withdraw(&7, &s.token.address, &g(&s.env), &1),
        Err(Ok(ce(Error::Paused)))
    );
    s.env.ledger().with_mut(|l| l.timestamp += 1);
    // Escape hatch: owner exits in full, past the daily limit; the operator stays frozen.
    let bal = s.w.withdraw(&7, &s.token.address, &g(&s.env), &2_100);
    assert_eq!(bal, 0);
    assert_eq!(s.w.owed(&s.token.address), 0);
    assert_eq!(
        s.w.try_payout(&7, &s.token.address, &g(&s.env), &1),
        Err(Ok(ce(Error::Paused)))
    );
    // Unpausing and pausing again restarts the clock.
    fund_unpaused(&s, 7, 10);
    s.w.set_paused(&true);
    assert_eq!(
        s.w.try_withdraw(&7, &s.token.address, &g(&s.env), &1),
        Err(Ok(ce(Error::Paused)))
    );
}

fn fund_unpaused(s: &S, c: u64, amount: i128) {
    s.w.set_paused(&false);
    fund(s, c, amount);
}

#[test]
fn lock_freezes_operator_outflows_but_not_the_owner() {
    let s = setup();
    fund(&s, 7, 500);
    fund(&s, 8, 100);
    let (_w2, id2, _, _) = wharf(&s.env);
    s.w.bind_owner(&7, &Address::generate(&s.env));
    s.w.set_locked(&7, &true);
    assert!(s.w.locked(&7));
    let t = &s.token.address;
    assert_eq!(
        s.w.try_payout(&7, t, &g(&s.env), &1),
        Err(Ok(ce(Error::CustomerLocked)))
    );
    let items = vec![
        &s.env,
        PayoutItem {
            customer: 8,
            to: g(&s.env),
            amount: 1,
        },
        PayoutItem {
            customer: 7,
            to: g(&s.env),
            amount: 1,
        },
    ];
    assert_eq!(
        s.w.try_batch_payout(t, &items),
        Err(Ok(ce(Error::CustomerLocked)))
    );
    assert_eq!(
        s.w.try_move_balance(&7, &8, t, &1),
        Err(Ok(ce(Error::CustomerLocked)))
    );
    let legs = vec![
        &s.env,
        SettleLeg {
            customer: 7,
            wharf: id2.clone(),
            to_customer: 1,
            amount: 1,
        },
    ];
    assert_eq!(s.w.try_settle(t, &legs), Err(Ok(ce(Error::CustomerLocked))));
    // Nothing moved for customer 8 either (the batch is atomic).
    assert_eq!(s.w.balance(&8, t), 100);
    // Money can still arrive, and the owner can still leave.
    s.w.move_balance(&8, &7, t, &10);
    assert_eq!(s.w.withdraw(&7, t, &g(&s.env), &510), 0);
    // Unlocking needs an owner; customer 8 has none.
    assert_eq!(s.w.try_set_locked(&8, &true), Err(Ok(ce(Error::NoOwner))));
    s.w.set_locked(&7, &false);
    assert!(!s.w.locked(&7));
}

#[test]
fn settle_credits_customers_of_other_wharfs_atomically() {
    let s = setup();
    let t = s.token.address.clone();
    fund(&s, 1, 600);
    fund(&s, 2, 400);
    let (w2, id2, op2, _) = wharf(&s.env);
    let (w3, id3, op3, _) = wharf(&s.env);
    w2.set_daily_limit(&t, &1_000);
    w3.set_daily_limit(&t, &1_000);
    let legs = vec![
        &s.env,
        SettleLeg {
            customer: 1,
            wharf: id2.clone(),
            to_customer: 55,
            amount: 250,
        },
        SettleLeg {
            customer: 2,
            wharf: id3.clone(),
            to_customer: 77,
            amount: 150,
        },
        SettleLeg {
            customer: 1,
            wharf: id3.clone(),
            to_customer: 78,
            amount: 100,
        },
    ];
    assert_eq!(s.w.settle(&t, &legs), 500);
    let auths: std::vec::Vec<Address> = s.env.auths().iter().map(|a| a.0.clone()).collect();
    assert!(auths.contains(&s.op) && !auths.contains(&op2) && !auths.contains(&op3));
    // Credited at the destinations in the same call, with no attester or watcher there.
    assert_eq!(w2.balance(&55, &t), 250);
    assert_eq!(w3.balance(&77, &t), 150);
    assert_eq!(w3.balance(&78, &t), 100);
    assert_eq!((w2.owed(&t), w2.surplus(&t)), (250, 0));
    assert_eq!((w3.owed(&t), w3.surplus(&t)), (250, 0));
    assert_eq!((s.w.balance(&1, &t), s.w.balance(&2, &t)), (250, 250));
    assert_eq!((s.w.owed(&t), s.w.surplus(&t)), (500, 0));
    assert_eq!(s.w.spent_today(&t), 500);

    // One bad leg (customer 2 has only 250) and nothing happens anywhere.
    let bad = vec![
        &s.env,
        SettleLeg {
            customer: 1,
            wharf: id2.clone(),
            to_customer: 55,
            amount: 10,
        },
        SettleLeg {
            customer: 2,
            wharf: id3.clone(),
            to_customer: 77,
            amount: 251,
        },
    ];
    assert_eq!(
        s.w.try_settle(&t, &bad),
        Err(Ok(ce(Error::InsufficientBalance)))
    );
    assert_eq!(w2.balance(&55, &t), 250);
    assert_eq!(s.w.balance(&1, &t), 250);
    assert_eq!(s.token.balance(&s.id), 500);

    // A paused destination refuses its leg, so the whole settlement reverts.
    w3.set_paused(&true);
    assert!(s.w.try_settle(&t, &bad.slice(0..1).clone()).is_ok());
    let one_paused = vec![
        &s.env,
        SettleLeg {
            customer: 1,
            wharf: id3.clone(),
            to_customer: 1,
            amount: 1,
        },
    ];
    assert!(s.w.try_settle(&t, &one_paused).is_err());
    assert_eq!(s.w.balance(&1, &t), 240);
}

#[test]
fn settle_rejects_bad_input_and_counts_toward_the_limit() {
    let s = setup();
    let t = s.token.address.clone();
    fund(&s, 1, 5_000);
    let (w2, id2, _, _) = wharf(&s.env);
    w2.set_daily_limit(&t, &1_000);
    let empty: Vec<SettleLeg> = Vec::new(&s.env);
    assert_eq!(s.w.try_settle(&t, &empty), Err(Ok(ce(Error::BadBatch))));
    let mut many = Vec::new(&s.env);
    for _ in 0..=MAX_SETTLE {
        many.push_back(SettleLeg {
            customer: 1,
            wharf: id2.clone(),
            to_customer: 1,
            amount: 1,
        });
    }
    assert_eq!(s.w.try_settle(&t, &many), Err(Ok(ce(Error::BadBatch))));
    let to_self = vec![
        &s.env,
        SettleLeg {
            customer: 1,
            wharf: s.id.clone(),
            to_customer: 2,
            amount: 1,
        },
    ];
    assert_eq!(s.w.try_settle(&t, &to_self), Err(Ok(ce(Error::SelfPayout))));
    let zero = vec![
        &s.env,
        SettleLeg {
            customer: 1,
            wharf: id2.clone(),
            to_customer: 2,
            amount: 0,
        },
    ];
    assert_eq!(s.w.try_settle(&t, &zero), Err(Ok(ce(Error::InvalidAmount))));
    let over = vec![
        &s.env,
        SettleLeg {
            customer: 1,
            wharf: id2.clone(),
            to_customer: 2,
            amount: 1_001,
        },
    ];
    assert_eq!(
        s.w.try_settle(&t, &over),
        Err(Ok(ce(Error::DailyLimitExceeded)))
    );
    // A destination that is not a Wharf makes the call fail (and revert).
    let not_wharf = vec![
        &s.env,
        SettleLeg {
            customer: 1,
            wharf: t.clone(),
            to_customer: 2,
            amount: 1,
        },
    ];
    assert!(s.w.try_settle(&t, &not_wharf).is_err());
    assert_eq!(s.w.balance(&1, &t), 5_000);
    s.w.set_paused(&true);
    let ok = vec![
        &s.env,
        SettleLeg {
            customer: 1,
            wharf: id2.clone(),
            to_customer: 2,
            amount: 1,
        },
    ];
    assert_eq!(s.w.try_settle(&t, &ok), Err(Ok(ce(Error::Paused))));
}

/// Without mock_all_auths: the operator signs only 'settle'; the token
/// transfer out of the source Wharf is authorised by the contract itself.
#[test]
fn settle_needs_only_the_operator_signature() {
    let s = setup();
    let t = s.token.address.clone();
    fund(&s, 1, 100);
    let (w2, id2, _, _) = wharf(&s.env);
    w2.set_daily_limit(&t, &1_000);
    let legs = vec![
        &s.env,
        SettleLeg {
            customer: 1,
            wharf: id2.clone(),
            to_customer: 9,
            amount: 40,
        },
    ];
    s.env.set_auths(&[]);
    s.env.mock_auths(&[MockAuth {
        address: &s.op,
        invoke: &MockAuthInvoke {
            contract: &s.id,
            fn_name: "settle",
            args: (t.clone(), legs.clone()).into_val(&s.env),
            sub_invokes: &[],
        },
    }]);
    assert_eq!(s.w.settle(&t, &legs), 40);
    assert_eq!(w2.balance(&9, &t), 40);
}

#[test]
fn owner_moves_balance_to_another_wharf() {
    let s = setup();
    let t = s.token.address.clone();
    fund(&s, 7, 300);
    let (w2, id2, _, _) = wharf(&s.env);
    w2.set_daily_limit(&t, &1_000);
    s.w.bind_owner(&7, &Address::generate(&s.env));
    s.w.set_locked(&7, &true);
    assert_eq!(s.w.withdraw_to_wharf(&7, &t, &id2, &4242, &120), 180);
    assert_eq!(w2.balance(&4242, &t), 120);
    assert_eq!(s.w.owed(&t), 180);
    assert_eq!(s.w.spent_today(&t), 120);
    assert_eq!(
        s.w.try_withdraw_to_wharf(&7, &t, &s.id, &1, &1),
        Err(Ok(ce(Error::SelfPayout)))
    );
}

/// Recompute the journal head off-chain from the list of balance changes.
fn replay(env: &Env, changes: &[(u64, &Address, i128)]) -> (u64, BytesN<32>) {
    let mut head = BytesN::from_array(env, &[0; 32]);
    let mut seq = 0u64;
    for (c, tok, d) in changes {
        seq += 1;
        let mut pre = Bytes::from_array(env, &head.to_array());
        pre.extend_from_array(&seq.to_be_bytes());
        pre.extend_from_array(&c.to_be_bytes());
        pre.append(&(*tok).clone().to_xdr(env));
        pre.extend_from_array(&d.to_be_bytes());
        head = env.crypto().sha256(&pre).into();
    }
    (seq, head)
}

#[test]
fn proof_of_reserves_covers_every_token_and_commits_to_every_balance_change() {
    let s = setup();
    let t = s.token.address.clone();
    let sac2 = s
        .env
        .register_stellar_asset_contract_v2(Address::generate(&s.env));
    let t2 = sac2.address();
    s.w.set_daily_limit(&t2, &500);
    assert_eq!(s.w.tokens(), vec![&s.env, t.clone(), t2.clone()]);
    fund(&s, 1, 300);
    let payer = Address::generate(&s.env);
    StellarAssetClient::new(&s.env, &t2).mint(&payer, &90);
    s.w.deposit(&payer, &2, &t2, &90);
    s.w.move_balance(&1, &3, &t, &50);
    s.w.payout(&3, &t, &g(&s.env), &20);
    // Unattributed surplus shows up too.
    s.sac.mint(&s.id, &7);

    let p = s.w.prove_reserves();
    assert_eq!(p.reserves.len(), 2);
    assert_eq!(
        p.reserves.get(0).unwrap(),
        Reserve {
            token: t.clone(),
            held: 287,
            owed: 280,
            surplus: 7
        }
    );
    assert_eq!(
        p.reserves.get(1).unwrap(),
        Reserve {
            token: t2.clone(),
            held: 90,
            owed: 90,
            surplus: 0
        }
    );
    let expect = replay(
        &s.env,
        &[
            (1, &t, 300),
            (2, &t2, 90),
            (1, &t, -50),
            (3, &t, 50),
            (3, &t, -20),
        ],
    );
    assert_eq!((p.journal_seq, p.journal_head.clone()), expect);
    assert_eq!(s.w.journal(), expect);
    assert_eq!(s.w.last_proof(), Some(p));
    assert_eq!(
        s.w.reconcile(&t),
        Reserve {
            token: t.clone(),
            held: 287,
            owed: 280,
            surplus: 7
        }
    );
    // Works while paused, and anyone can call it (no auth needed).
    s.w.set_paused(&true);
    s.env.set_auths(&[]);
    s.w.prove_reserves();
    assert_eq!(s.env.auths().len(), 0);
}

#[test]
fn proof_of_reserves_fails_when_insolvent() {
    let s = setup();
    let t = s.token.address.clone();
    fund(&s, 1, 100);
    // Simulate a broken invariant (e.g. a clawback by the token issuer).
    s.env.as_contract(&s.id, || {
        s.env
            .storage()
            .persistent()
            .set(&DataKey::Owed(t.clone()), &101i128);
    });
    assert_eq!(s.w.try_reconcile(&t), Err(Ok(ce(Error::Insolvent))));
    assert_eq!(s.w.try_prove_reserves(), Err(Ok(ce(Error::Insolvent))));
    assert_eq!(s.w.last_proof(), None);
}

#[test]
fn trustless_deposit_of_a_token_not_in_the_registry_is_rejected() {
    let s = setup();
    let junk = s
        .env
        .register_stellar_asset_contract_v2(Address::generate(&s.env))
        .address();
    let payer = Address::generate(&s.env);
    StellarAssetClient::new(&s.env, &junk).mint(&payer, &5);
    assert_eq!(
        s.w.try_deposit(&payer, &1, &junk, &5),
        Err(Ok(ce(Error::TokenNotEnabled)))
    );
    // Nothing moved, nothing is owed, and the registry is unchanged.
    assert_eq!(TokenClient::new(&s.env, &junk).balance(&payer), 5);
    assert_eq!(TokenClient::new(&s.env, &junk).balance(&s.id), 0);
    assert_eq!((s.w.balance(&1, &junk), s.w.owed(&junk)), (0, 0));
    assert_eq!(s.w.tokens(), vec![&s.env, s.token.address.clone()]);

    // The admin can register a token for deposits only (limit 0 keeps
    // payouts off); from then on its balances are in the proof.
    s.w.set_daily_limit(&junk, &0);
    assert_eq!(s.w.deposit(&payer, &1, &junk, &5), 5);
    let p = s.w.prove_reserves();
    assert_eq!(
        p.reserves.get(1).unwrap(),
        Reserve {
            token: junk.clone(),
            held: 5,
            owed: 5,
            surplus: 0
        }
    );
    assert_eq!(
        s.w.try_payout(&1, &junk, &g(&s.env), &1),
        Err(Ok(ce(Error::TokenNotEnabled)))
    );
    let _ = &s.admin;
}

#[test]
fn every_owed_token_is_in_the_proof_and_the_registry_is_capped() {
    let s = setup();
    let mut toks = std::vec![s.token.address.clone()];
    for _ in 1..MAX_TOKENS {
        let t = s
            .env
            .register_stellar_asset_contract_v2(Address::generate(&s.env))
            .address();
        s.w.set_daily_limit(&t, &100);
        toks.push(t);
    }
    let extra = s
        .env
        .register_stellar_asset_contract_v2(Address::generate(&s.env))
        .address();
    assert_eq!(
        s.w.try_set_daily_limit(&extra, &100),
        Err(Ok(ce(Error::TooManyTokens)))
    );
    // Deposit into every registered token; the proof lists all ten, each backed.
    for (i, t) in toks.iter().enumerate() {
        let payer = Address::generate(&s.env);
        StellarAssetClient::new(&s.env, t).mint(&payer, &(10 + i as i128));
        s.w.deposit(&payer, &(i as u64), t, &(10 + i as i128));
    }
    let p = s.w.prove_reserves();
    assert_eq!(p.reserves.len(), MAX_TOKENS);
    for (i, r) in p.reserves.iter().enumerate() {
        assert_eq!(r.token, toks[i]);
        assert_eq!(
            (r.held, r.owed, r.surplus),
            (10 + i as i128, 10 + i as i128, 0)
        );
    }
    let payer = Address::generate(&s.env);
    StellarAssetClient::new(&s.env, &extra).mint(&payer, &1);
    assert_eq!(
        s.w.try_deposit(&payer, &1, &extra, &1),
        Err(Ok(ce(Error::TokenNotEnabled)))
    );
}

#[test]
fn settle_into_a_wharf_that_has_not_enabled_the_token_reverts() {
    let s = setup();
    let t = s.token.address.clone();
    fund(&s, 1, 100);
    let (w2, id2, _, _) = wharf(&s.env);
    let legs = vec![
        &s.env,
        SettleLeg {
            customer: 1,
            wharf: id2.clone(),
            to_customer: 9,
            amount: 40,
        },
    ];
    assert_eq!(
        s.w.try_settle(&t, &legs),
        Err(Ok(ce(Error::TokenNotEnabled)))
    );
    assert_eq!((s.w.balance(&1, &t), s.w.owed(&t)), (100, 100));
    assert_eq!(s.token.balance(&s.id), 100);
    assert_eq!(s.w.spent_today(&t), 0);
    w2.set_daily_limit(&t, &1_000);
    assert_eq!(s.w.settle(&t, &legs), 40);
}

#[test]
fn settle_and_withdraw_to_wharf_check_the_tokens_really_left() {
    let s = setup();
    let t = s.token.address.clone();
    fund(&s, 1, 100);
    fund(&s, 7, 100);
    s.w.bind_owner(&7, &Address::generate(&s.env));
    let noop = s.env.register(NoopWharf, ());
    let skim = s.env.register(SkimBackWharf, ());
    for dest in [&noop, &skim] {
        let legs = vec![
            &s.env,
            SettleLeg {
                customer: 1,
                wharf: dest.clone(),
                to_customer: 9,
                amount: 40,
            },
        ];
        assert_eq!(s.w.try_settle(&t, &legs), Err(Ok(ce(Error::NotSettled))));
        assert_eq!(
            s.w.try_withdraw_to_wharf(&7, &t, dest, &9, &40),
            Err(Ok(ce(Error::NotSettled)))
        );
    }
    // Everything reverted: balances, owed, held, the day's spend, the journal.
    assert_eq!((s.w.balance(&1, &t), s.w.balance(&7, &t)), (100, 100));
    assert_eq!((s.w.owed(&t), s.token.balance(&s.id)), (200, 200));
    assert_eq!(s.w.spent_today(&t), 0);
    assert_eq!(s.w.journal().0, 2);
    assert_eq!(s.token.balance(&skim), 0);
    s.w.prove_reserves();
}
