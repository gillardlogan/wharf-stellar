#![cfg(test)]
extern crate std;

use super::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger, MuxedAddress as _},
    token::{StellarAssetClient, TokenClient},
    vec, Address, BytesN, Env, MuxedAddress,
};

struct Setup {
    env: Env,
    wharf: WharfClient<'static>,
    wharf_id: Address,
    token: TokenClient<'static>,
    sac: StellarAssetClient<'static>,
    admin: Address,
    operator: Address,
    attester: Address,
}

fn setup() -> Setup {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|l| l.timestamp = 1_766_000_000);
    let admin = Address::generate(&env);
    let operator = Address::generate(&env);
    let attester = Address::generate(&env);
    let wharf_id = env.register(Wharf, (&admin, &operator, &attester));
    let issuer = Address::generate(&env);
    let sac_c = env.register_stellar_asset_contract_v2(issuer);
    let token = TokenClient::new(&env, &sac_c.address());
    let sac = StellarAssetClient::new(&env, &sac_c.address());
    let wharf = WharfClient::new(&env, &wharf_id);
    Setup {
        env,
        wharf,
        wharf_id,
        token,
        sac,
        admin,
        operator,
        attester,
    }
}

fn ce(e: Error) -> soroban_sdk::Error {
    soroban_sdk::Error::from_contract_error(e as u32)
}

fn r(env: &Env, n: u8) -> BytesN<32> {
    BytesN::from_array(env, &[n; 32])
}

/// A customer pays to the W address (wharf id + customer id).
fn deposit(s: &Setup, customer: u64, amount: i128) -> Address {
    let payer = Address::generate(&s.env);
    s.sac.mint(&payer, &amount);
    let w = MuxedAddress::new(s.wharf_id.clone(), customer);
    assert_eq!(w.id(), Some(customer));
    assert_eq!(w.address(), s.wharf_id);
    s.token.transfer(&payer, &w, &amount);
    payer
}

#[test]
fn deposit_to_w_address_lands_in_contract_and_credits() {
    let s = setup();
    deposit(&s, 42, 1_000);
    assert_eq!(s.token.balance(&s.wharf_id), 1_000);
    assert_eq!(s.wharf.surplus(&s.token.address), 1_000);

    let bal = s.wharf.credit(&42, &s.token.address, &1_000, &r(&s.env, 1));
    assert_eq!(bal, 1_000);
    assert_eq!(s.wharf.balance(&42, &s.token.address), 1_000);
    assert_eq!(s.wharf.owed(&s.token.address), 1_000);
    assert_eq!(s.wharf.surplus(&s.token.address), 0);
    assert!(s.wharf.ref_used(&r(&s.env, 1)));
}

#[test]
fn credit_requires_attester_auth() {
    let s = setup();
    deposit(&s, 1, 10);
    s.wharf.credit(&1, &s.token.address, &10, &r(&s.env, 9));
    let auths = s.env.auths();
    assert_eq!(auths.len(), 1);
    assert_eq!(auths[0].0, s.attester);
}

#[test]
fn unbacked_credit_is_rejected() {
    let s = setup();
    deposit(&s, 7, 500);
    let res = s
        .wharf
        .try_credit(&7, &s.token.address, &501, &r(&s.env, 1));
    assert_eq!(res, Err(Ok(ce(Error::Unbacked))));
    // Attester cannot double-count one deposit across two customers either.
    s.wharf.credit(&7, &s.token.address, &500, &r(&s.env, 1));
    let res = s.wharf.try_credit(&8, &s.token.address, &1, &r(&s.env, 2));
    assert_eq!(res, Err(Ok(ce(Error::Unbacked))));
}

#[test]
fn duplicate_ref_is_rejected() {
    let s = setup();
    deposit(&s, 7, 1_000);
    s.wharf.credit(&7, &s.token.address, &100, &r(&s.env, 3));
    let res = s
        .wharf
        .try_credit(&7, &s.token.address, &100, &r(&s.env, 3));
    assert_eq!(res, Err(Ok(ce(Error::RefAlreadyUsed))));
}

#[test]
fn zero_or_negative_amounts_rejected() {
    let s = setup();
    deposit(&s, 1, 10);
    assert_eq!(
        s.wharf.try_credit(&1, &s.token.address, &0, &r(&s.env, 1)),
        Err(Ok(ce(Error::InvalidAmount)))
    );
    assert_eq!(
        s.wharf.try_credit(&1, &s.token.address, &-5, &r(&s.env, 1)),
        Err(Ok(ce(Error::InvalidAmount)))
    );
}

#[test]
fn payout_to_muxed_account_and_muxed_contract() {
    let s = setup();
    deposit(&s, 42, 1_000);
    s.wharf.credit(&42, &s.token.address, &1_000, &r(&s.env, 1));
    s.wharf.set_daily_limit(&s.token.address, &10_000);

    // Exchange customer: M address (G account + id 777).
    let exchange = Address::generate(&s.env);
    let m = MuxedAddress::new(exchange.clone(), 777);
    s.wharf.payout(&42, &s.token.address, &m, &300);
    assert_eq!(s.token.balance(&exchange), 300);

    // Another business running Wharf: W address (contract + id 5).
    let other = s.env.register(Wharf, (&s.admin, &s.operator, &s.attester));
    let w = MuxedAddress::new(other.clone(), 5);
    s.wharf.payout(&42, &s.token.address, &w, &200);
    assert_eq!(s.token.balance(&other), 200);

    assert_eq!(s.wharf.balance(&42, &s.token.address), 500);
    assert_eq!(s.wharf.owed(&s.token.address), 500);
    assert_eq!(s.token.balance(&s.wharf_id), 500);
    assert_eq!(s.wharf.spent_today(&s.token.address), 500);
}

#[test]
fn payout_requires_enabled_token_and_balance() {
    let s = setup();
    deposit(&s, 1, 100);
    s.wharf.credit(&1, &s.token.address, &100, &r(&s.env, 1));
    let to: MuxedAddress = Address::generate(&s.env).into();
    assert_eq!(
        s.wharf.try_payout(&1, &s.token.address, &to, &10),
        Err(Ok(ce(Error::TokenNotEnabled)))
    );
    s.wharf.set_daily_limit(&s.token.address, &1_000);
    assert_eq!(
        s.wharf.try_payout(&1, &s.token.address, &to, &101),
        Err(Ok(ce(Error::InsufficientBalance)))
    );
    assert_eq!(
        s.wharf.try_payout(&2, &s.token.address, &to, &1),
        Err(Ok(ce(Error::InsufficientBalance)))
    );
}

#[test]
fn self_payout_rejected() {
    let s = setup();
    deposit(&s, 1, 100);
    s.wharf.credit(&1, &s.token.address, &100, &r(&s.env, 1));
    s.wharf.set_daily_limit(&s.token.address, &1_000);
    let own_w = MuxedAddress::new(s.wharf_id.clone(), 2);
    assert_eq!(
        s.wharf.try_payout(&1, &s.token.address, &own_w, &10),
        Err(Ok(ce(Error::SelfPayout)))
    );
}

#[test]
fn daily_limit_caps_outflow_and_resets_next_day() {
    let s = setup();
    deposit(&s, 1, 1_000);
    s.wharf.credit(&1, &s.token.address, &1_000, &r(&s.env, 1));
    s.wharf.set_daily_limit(&s.token.address, &250);
    let to: MuxedAddress = Address::generate(&s.env).into();
    s.wharf.payout(&1, &s.token.address, &to, &200);
    assert_eq!(
        s.wharf.try_payout(&1, &s.token.address, &to, &51),
        Err(Ok(ce(Error::DailyLimitExceeded)))
    );
    s.wharf.payout(&1, &s.token.address, &to, &50);
    s.env.ledger().with_mut(|l| l.timestamp += 86_400);
    assert_eq!(s.wharf.spent_today(&s.token.address), 0);
    s.wharf.payout(&1, &s.token.address, &to, &250);
    assert_eq!(s.wharf.balance(&1, &s.token.address), 500);
}

#[test]
fn batch_payout_is_atomic() {
    let s = setup();
    deposit(&s, 1, 300);
    deposit(&s, 2, 100);
    s.wharf.credit(&1, &s.token.address, &300, &r(&s.env, 1));
    s.wharf.credit(&2, &s.token.address, &100, &r(&s.env, 2));
    s.wharf.set_daily_limit(&s.token.address, &10_000);

    let ex = Address::generate(&s.env);
    let a = MuxedAddress::new(ex.clone(), 11);
    let b = MuxedAddress::new(ex.clone(), 12);
    // Second line overdraws customer 2: nothing may move.
    let bad = vec![
        &s.env,
        PayoutItem {
            customer: 1,
            to: a.clone(),
            amount: 100,
        },
        PayoutItem {
            customer: 2,
            to: b.clone(),
            amount: 101,
        },
    ];
    assert_eq!(
        s.wharf.try_batch_payout(&s.token.address, &bad),
        Err(Ok(ce(Error::InsufficientBalance)))
    );
    assert_eq!(s.token.balance(&ex), 0);
    assert_eq!(s.wharf.balance(&1, &s.token.address), 300);
    assert_eq!(s.wharf.spent_today(&s.token.address), 0);

    let good = vec![
        &s.env,
        PayoutItem {
            customer: 1,
            to: a,
            amount: 100,
        },
        PayoutItem {
            customer: 2,
            to: b,
            amount: 100,
        },
    ];
    assert_eq!(s.wharf.batch_payout(&s.token.address, &good), 200);
    assert_eq!(s.token.balance(&ex), 200);
    assert_eq!(s.wharf.owed(&s.token.address), 200);
}

#[test]
fn batch_limits() {
    let s = setup();
    s.wharf.set_daily_limit(&s.token.address, &10_000);
    let empty: soroban_sdk::Vec<PayoutItem> = vec![&s.env];
    assert_eq!(
        s.wharf.try_batch_payout(&s.token.address, &empty),
        Err(Ok(ce(Error::BadBatch)))
    );
    let to: MuxedAddress = Address::generate(&s.env).into();
    let mut big = vec![&s.env];
    for _ in 0..(MAX_BATCH + 1) {
        big.push_back(PayoutItem {
            customer: 1,
            to: to.clone(),
            amount: 1,
        });
    }
    assert_eq!(
        s.wharf.try_batch_payout(&s.token.address, &big),
        Err(Ok(ce(Error::BadBatch)))
    );
}

#[test]
fn batch_counts_against_daily_limit() {
    let s = setup();
    deposit(&s, 1, 1_000);
    s.wharf.credit(&1, &s.token.address, &1_000, &r(&s.env, 1));
    s.wharf.set_daily_limit(&s.token.address, &150);
    let to: MuxedAddress = Address::generate(&s.env).into();
    let items = vec![
        &s.env,
        PayoutItem {
            customer: 1,
            to: to.clone(),
            amount: 100,
        },
        PayoutItem {
            customer: 1,
            to: to.clone(),
            amount: 100,
        },
    ];
    assert_eq!(
        s.wharf.try_batch_payout(&s.token.address, &items),
        Err(Ok(ce(Error::DailyLimitExceeded)))
    );
}

#[test]
fn refund_only_from_surplus_and_burns_ref() {
    let s = setup();
    deposit(&s, 1, 100);
    let payer = deposit(&s, 999_999, 40); // unknown customer id
    s.wharf.credit(&1, &s.token.address, &100, &r(&s.env, 1));
    s.wharf.set_daily_limit(&s.token.address, &1_000);
    assert_eq!(s.wharf.surplus(&s.token.address), 40);

    let back: MuxedAddress = payer.clone().into();
    assert_eq!(
        s.wharf
            .try_refund_unattributed(&s.token.address, &back, &41, &r(&s.env, 2)),
        Err(Ok(ce(Error::InsufficientSurplus)))
    );
    s.wharf
        .refund_unattributed(&s.token.address, &back, &40, &r(&s.env, 2));
    assert_eq!(s.token.balance(&payer), 40);
    assert_eq!(s.wharf.surplus(&s.token.address), 0);
    assert_eq!(s.wharf.balance(&1, &s.token.address), 100);
    // The refunded deposit can no longer be credited.
    assert_eq!(
        s.wharf.try_credit(&1, &s.token.address, &1, &r(&s.env, 2)),
        Err(Ok(ce(Error::RefAlreadyUsed)))
    );
}

#[test]
fn move_balance_between_customers() {
    let s = setup();
    deposit(&s, 1, 100);
    s.wharf.credit(&1, &s.token.address, &100, &r(&s.env, 1));
    s.wharf.move_balance(&1, &2, &s.token.address, &60);
    assert_eq!(s.wharf.balance(&1, &s.token.address), 40);
    assert_eq!(s.wharf.balance(&2, &s.token.address), 60);
    assert_eq!(s.wharf.owed(&s.token.address), 100);
    assert_eq!(
        s.wharf.try_move_balance(&1, &2, &s.token.address, &41),
        Err(Ok(ce(Error::InsufficientBalance)))
    );
}

#[test]
fn pause_blocks_credit_and_outflows() {
    let s = setup();
    deposit(&s, 1, 100);
    s.wharf.set_daily_limit(&s.token.address, &1_000);
    s.wharf.set_paused(&true);
    assert!(s.wharf.config().paused);
    assert_eq!(
        s.wharf
            .try_credit(&1, &s.token.address, &100, &r(&s.env, 1)),
        Err(Ok(ce(Error::Paused)))
    );
    let to: MuxedAddress = Address::generate(&s.env).into();
    assert_eq!(
        s.wharf.try_payout(&1, &s.token.address, &to, &1),
        Err(Ok(ce(Error::Paused)))
    );
    s.wharf.set_paused(&false);
    s.wharf.credit(&1, &s.token.address, &100, &r(&s.env, 1));
}

#[test]
fn set_roles_rotates_keys() {
    let s = setup();
    let new_att = Address::generate(&s.env);
    s.wharf.set_roles(&s.admin, &s.operator, &new_att);
    assert_eq!(s.wharf.config().attester, new_att);
    deposit(&s, 1, 5);
    s.wharf.credit(&1, &s.token.address, &5, &r(&s.env, 1));
    assert_eq!(s.env.auths()[0].0, new_att);
}

#[test]
#[should_panic]
fn credit_without_auth_panics() {
    let env = Env::default();
    let admin = Address::generate(&env);
    let wharf_id = env.register(Wharf, (&admin, &admin, &admin));
    let issuer = Address::generate(&env);
    let sac_c = env.register_stellar_asset_contract_v2(issuer);
    let wharf = WharfClient::new(&env, &wharf_id);
    // No mock_all_auths: attester signature is missing.
    wharf.credit(
        &1,
        &sac_c.address(),
        &1,
        &BytesN::from_array(&env, &[1; 32]),
    );
}

// ----- trustless deposit ----------------------------------------------------

#[test]
fn trustless_deposit_moves_tokens_and_credits_in_one_call() {
    let s = setup();
    s.wharf.set_daily_limit(&s.token.address, &1_000);
    let payer = Address::generate(&s.env);
    s.sac.mint(&payer, &700);
    let bal = s.wharf.deposit(&payer, &1001, &s.token.address, &500);
    assert_eq!(bal, 500);
    let auths = s.env.auths();
    assert_eq!(auths.len(), 1);
    assert_eq!(auths[0].0, payer, "only the payer signs; no attester");
    assert_eq!(s.token.balance(&payer), 200);
    assert_eq!(s.token.balance(&s.wharf_id), 500);
    assert_eq!(s.wharf.balance(&1001, &s.token.address), 500);
    assert_eq!(s.wharf.owed(&s.token.address), 500);
    assert_eq!(s.wharf.surplus(&s.token.address), 0);
    // A second deposit adds to the same balance.
    assert_eq!(s.wharf.deposit(&payer, &1001, &s.token.address, &200), 700);
}

#[test]
fn trustless_deposit_does_not_free_surplus_for_a_fake_credit() {
    let s = setup();
    s.wharf.set_daily_limit(&s.token.address, &1_000);
    let payer = Address::generate(&s.env);
    s.sac.mint(&payer, &100);
    s.wharf.deposit(&payer, &7, &s.token.address, &100);
    // The deposit is already owed, so an attester can't credit it again.
    assert_eq!(
        s.wharf
            .try_credit(&7, &s.token.address, &100, &r(&s.env, 3)),
        Err(Ok(ce(Error::Unbacked)))
    );
    assert_eq!(
        s.wharf.try_refund_unattributed(
            &s.token.address,
            &MuxedAddress::from(payer.clone()),
            &1,
            &r(&s.env, 4)
        ),
        Err(Ok(ce(Error::InsufficientSurplus)))
    );
}

#[test]
fn trustless_deposit_rejects_bad_input_and_pause() {
    let s = setup();
    let payer = Address::generate(&s.env);
    s.sac.mint(&payer, &100);
    // The token is not in the registry yet, so the deposit is refused.
    assert_eq!(
        s.wharf.try_deposit(&payer, &1, &s.token.address, &10),
        Err(Ok(ce(Error::TokenNotEnabled)))
    );
    s.wharf.set_daily_limit(&s.token.address, &1_000);
    assert_eq!(
        s.wharf.try_deposit(&payer, &1, &s.token.address, &0),
        Err(Ok(ce(Error::InvalidAmount)))
    );
    assert!(
        s.wharf
            .try_deposit(&payer, &1, &s.token.address, &101)
            .is_err(),
        "more than the payer holds"
    );
    s.wharf.set_paused(&true);
    assert_eq!(
        s.wharf.try_deposit(&payer, &1, &s.token.address, &10),
        Err(Ok(ce(Error::Paused)))
    );
    assert_eq!(s.token.balance(&payer), 100, "nothing moved");
}

#[test]
#[should_panic]
fn trustless_deposit_without_payer_auth_panics() {
    let env = Env::default();
    let admin = Address::generate(&env);
    let id = env.register(Wharf, (&admin, &admin, &admin));
    let sac = env.register_stellar_asset_contract_v2(Address::generate(&env));
    let payer = Address::generate(&env);
    env.mock_all_auths();
    StellarAssetClient::new(&env, &sac.address()).mint(&payer, &10);
    WharfClient::new(&env, &id).set_daily_limit(&sac.address(), &10);
    env.set_auths(&[]);
    WharfClient::new(&env, &id).deposit(&payer, &1, &sac.address(), &10);
}
