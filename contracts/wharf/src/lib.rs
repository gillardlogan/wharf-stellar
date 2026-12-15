#![no_std]
//! # Wharf — one contract, a million deposit addresses
//!
//! Wharf is a custodial deposit ledger for Stellar that uses Protocol 30
//! muxed contract addresses (CAP-84, the new 'W...' strkey).
//!
//! Every customer of a business gets their own deposit address: the Wharf
//! contract ID plus a 64-bit customer ID, encoded as a W address. Funds sent
//! there with the Stellar Asset Contract's 'transfer' land in this one contract,
//! and the network writes the customer ID into the transfer event's
//! 'to_muxed_id' field. No memo, no per-customer account, no reserve.
//!
//! A contract cannot read events, so attributing a deposit to a customer needs
//! an off-chain watcher (the "attester"). Wharf keeps that role as small and as
//! checkable as possible:
//!
//! * Credits are **backed**: the contract refuses any credit that would make the
//!   total it owes customers exceed the tokens it actually holds.
//! * Credits are **idempotent**: each one names the deposit it comes from
//!   (a 32-byte reference derived from the transaction hash and event index),
//!   and a reference can only be used once.
//! * Withdrawals are **rate-limited**: payouts per token are capped per UTC day,
//!   so a stolen operator key cannot drain the treasury in one go.
//! * Unattributable deposits (wrong or unknown ID) are **refundable** from the
//!   surplus instead of being lost.
//!
//! Payers that can call a contract don't need the attester at all:
//! 'deposit(from, customer, token, amount)' moves the tokens and credits the
//! customer in one call.
//!
//! Payouts accept a 'MuxedAddress', so one transaction can pay many exchange
//! customers (M...) and many contract sub-accounts (W...) at once, which classic
//! memos cannot do because a transaction carries only one memo.

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error, token,
    Address, BytesN, ContractExecutable, Env, MuxedAddress, Vec,
};

const DAY_SECS: u64 = 86_400;
// Persistent entries are bumped to about 120 days whenever they are touched.
const PERSIST_BUMP: u32 = 120 * 17_280;
const PERSIST_THRESHOLD: u32 = 60 * 17_280;
const INSTANCE_BUMP: u32 = 60 * 17_280;
const INSTANCE_THRESHOLD: u32 = 30 * 17_280;
/// Maximum number of payouts in one batch call (keeps resource use predictable).
pub const MAX_BATCH: u32 = 25;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// Amount must be greater than zero.
    InvalidAmount = 1,
    /// This deposit reference has already been credited or refunded.
    RefAlreadyUsed = 2,
    /// The credit would leave the contract owing more than it holds.
    Unbacked = 3,
    /// The customer's balance is too low.
    InsufficientBalance = 4,
    /// The payout would exceed today's limit for this token.
    DailyLimitExceeded = 5,
    /// The contract is paused.
    Paused = 6,
    /// The refund is larger than the unattributed surplus.
    InsufficientSurplus = 7,
    /// Batch is empty or larger than MAX_BATCH.
    BadBatch = 8,
    /// Payouts for this token have not been enabled (no daily limit set).
    TokenNotEnabled = 9,
    /// A payout may not be sent back into this same contract.
    SelfPayout = 10,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Admin,
    Operator,
    Attester,
    Paused,
    /// Daily payout cap per token.
    Limit(Address),
    /// Amount paid out of a token on a given UTC day.
    Spent(Address, u64),
    /// Customer balance: (customer id, token).
    Bal(u64, Address),
    /// Total owed to all customers in a token.
    Owed(Address),
    /// Deposit reference already used.
    Ref(BytesN<32>),
}

/// One line of a batch payout.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PayoutItem {
    /// Customer whose balance is debited.
    pub customer: u64,
    /// Destination: G, M, C or W address.
    pub to: MuxedAddress,
    pub amount: i128,
}

/// Snapshot of the contract's roles and state.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Config {
    pub admin: Address,
    pub operator: Address,
    pub attester: Address,
    pub paused: bool,
}

// ----- events ---------------------------------------------------------------

/// A deposit was attributed to a customer.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Credited {
    #[topic]
    pub customer: u64,
    #[topic]
    pub token: Address,
    pub amount: i128,
    pub deposit_ref: BytesN<32>,
    pub balance: i128,
}

/// A customer paid in through 'deposit' and was credited in the same call.
/// No attester was involved.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Deposited {
    #[topic]
    pub customer: u64,
    #[topic]
    pub token: Address,
    pub from: Address,
    pub amount: i128,
    pub balance: i128,
}

/// A customer's balance was paid out.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PaidOut {
    #[topic]
    pub customer: u64,
    #[topic]
    pub token: Address,
    pub to: Address,
    pub to_muxed_id: Option<u64>,
    pub amount: i128,
    pub balance: i128,
}

/// Balance moved between two customers inside the ledger (no token transfer).
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Moved {
    #[topic]
    pub from_customer: u64,
    #[topic]
    pub to_customer: u64,
    pub token: Address,
    pub amount: i128,
}

/// An unattributable deposit was sent back.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Refunded {
    #[topic]
    pub token: Address,
    pub to: Address,
    pub to_muxed_id: Option<u64>,
    pub amount: i128,
    pub deposit_ref: BytesN<32>,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct LimitSet {
    #[topic]
    pub token: Address,
    pub daily_limit: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RolesSet {
    pub admin: Address,
    pub operator: Address,
    pub attester: Address,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PausedSet {
    pub paused: bool,
}

// ----- contract -------------------------------------------------------------

#[contract]
pub struct Wharf;

#[contractimpl]
impl Wharf {
    /// Sets the three roles. Admin manages config, operator sends payouts,
    /// attester credits deposits. They can be the same address in a demo and
    /// should be different keys in production.
    pub fn __constructor(env: Env, admin: Address, operator: Address, attester: Address) {
        let s = env.storage().instance();
        s.set(&DataKey::Admin, &admin);
        s.set(&DataKey::Operator, &operator);
        s.set(&DataKey::Attester, &attester);
        s.set(&DataKey::Paused, &false);
        RolesSet {
            admin,
            operator,
            attester,
        }
        .publish(&env);
    }

    // ----- attester ---------------------------------------------------------

    /// Credit a deposit that arrived at this contract's W address for 'customer'.
    ///
    /// 'deposit_ref' must be unique per deposit (Wharf's watcher uses
    /// sha256(tx_hash || event_index)). Fails if the contract would then owe
    /// more of 'token' than it holds.
    pub fn credit(
        env: Env,
        customer: u64,
        token: Address,
        amount: i128,
        deposit_ref: BytesN<32>,
    ) -> i128 {
        Self::attester(&env).require_auth();
        Self::not_paused(&env);
        positive(&env, amount);
        Self::use_ref(&env, &deposit_ref);

        let owed = Self::owed_of(&env, &token) + amount;
        let held = token::Client::new(&env, &token).balance(&env.current_contract_address());
        if owed > held {
            panic_with_error!(&env, Error::Unbacked);
        }
        Self::set_owed(&env, &token, owed);
        let balance = Self::bal_of(&env, customer, &token) + amount;
        Self::set_bal(&env, customer, &token, balance);
        Credited {
            customer,
            token,
            amount,
            deposit_ref,
            balance,
        }
        .publish(&env);
        balance
    }

    // ----- anyone (trustless path) --------------------------------------

    /// Pay 'amount' of 'token' from 'from' and credit 'customer' in the same
    /// call. The contract itself moves the tokens, so no attester is needed
    /// and the credit is backed by construction. Contract-aware wallets and
    /// apps use this; plain wallets keep paying the customer's W address.
    ///
    /// The tokens are sent to the contract's plain address (not its W
    /// address), so the transfer event carries no 'to_muxed_id' and a watcher
    /// cannot mistake it for a deposit that still needs crediting.
    pub fn deposit(env: Env, from: Address, customer: u64, token: Address, amount: i128) -> i128 {
        from.require_auth();
        Self::not_paused(&env);
        positive(&env, amount);
        let me = env.current_contract_address();
        if from == me {
            panic_with_error!(&env, Error::SelfPayout);
        }
        token::Client::new(&env, &token).transfer(&from, &me, &amount);
        Self::set_owed(&env, &token, Self::owed_of(&env, &token) + amount);
        let balance = Self::bal_of(&env, customer, &token) + amount;
        Self::set_bal(&env, customer, &token, balance);
        Deposited {
            customer,
            token,
            from,
            amount,
            balance,
        }
        .publish(&env);
        balance
    }

    // ----- operator ---------------------------------------------------------

    /// Pay 'amount' of a customer's balance to any G, M, C or W address.
    pub fn payout(env: Env, customer: u64, token: Address, to: MuxedAddress, amount: i128) -> i128 {
        Self::operator(&env).require_auth();
        Self::not_paused(&env);
        Self::spend_limit(&env, &token, amount);
        Self::pay_one(&env, &token, customer, &to, amount)
    }

    /// Pay up to MAX_BATCH customers in one atomic call. Either every line
    /// succeeds or none does.
    pub fn batch_payout(env: Env, token: Address, items: Vec<PayoutItem>) -> i128 {
        Self::operator(&env).require_auth();
        Self::not_paused(&env);
        let n = items.len();
        if n == 0 || n > MAX_BATCH {
            panic_with_error!(&env, Error::BadBatch);
        }
        let mut total: i128 = 0;
        for it in items.iter() {
            positive(&env, it.amount);
            total = total
                .checked_add(it.amount)
                .unwrap_or_else(|| panic_with_error!(&env, Error::InvalidAmount));
        }
        Self::spend_limit(&env, &token, total);
        for it in items.iter() {
            Self::pay_one(&env, &token, it.customer, &it.to, it.amount);
        }
        total
    }

    /// Move balance between two customers without touching the chain's token
    /// balances (an internal transfer, as exchanges do between users).
    pub fn move_balance(
        env: Env,
        from_customer: u64,
        to_customer: u64,
        token: Address,
        amount: i128,
    ) {
        Self::operator(&env).require_auth();
        Self::not_paused(&env);
        positive(&env, amount);
        let from_bal = Self::bal_of(&env, from_customer, &token);
        if from_bal < amount {
            panic_with_error!(&env, Error::InsufficientBalance);
        }
        Self::set_bal(&env, from_customer, &token, from_bal - amount);
        let to_bal = Self::bal_of(&env, to_customer, &token);
        Self::set_bal(&env, to_customer, &token, to_bal + amount);
        Moved {
            from_customer,
            to_customer,
            token,
            amount,
        }
        .publish(&env);
    }

    /// Send back a deposit that cannot be attributed (for example an unknown
    /// customer ID). Only the unattributed surplus can be refunded, so customer
    /// balances are never touched, and the deposit reference is marked used so
    /// the same deposit can't later be credited too. Counts toward the daily limit.
    pub fn refund_unattributed(
        env: Env,
        token: Address,
        to: MuxedAddress,
        amount: i128,
        deposit_ref: BytesN<32>,
    ) {
        Self::operator(&env).require_auth();
        Self::not_paused(&env);
        positive(&env, amount);
        if to.address() == env.current_contract_address() {
            panic_with_error!(&env, Error::SelfPayout);
        }
        if Self::surplus(env.clone(), token.clone()) < amount {
            panic_with_error!(&env, Error::InsufficientSurplus);
        }
        Self::use_ref(&env, &deposit_ref);
        Self::spend_limit(&env, &token, amount);
        token::Client::new(&env, &token).transfer(&env.current_contract_address(), &to, &amount);
        Refunded {
            token,
            to: to.address(),
            to_muxed_id: to.id(),
            amount,
            deposit_ref,
        }
        .publish(&env);
    }

    // ----- admin ------------------------------------------------------------

    /// Enable payouts of a token, capped at 'daily_limit' per UTC day.
    /// A limit of 0 disables payouts of that token.
    pub fn set_daily_limit(env: Env, token: Address, daily_limit: i128) {
        Self::admin(&env).require_auth();
        if daily_limit < 0 {
            panic_with_error!(&env, Error::InvalidAmount);
        }
        env.storage()
            .persistent()
            .set(&DataKey::Limit(token.clone()), &daily_limit);
        bump_persistent(&env, &DataKey::Limit(token.clone()));
        LimitSet { token, daily_limit }.publish(&env);
    }

    pub fn set_roles(env: Env, admin: Address, operator: Address, attester: Address) {
        Self::admin(&env).require_auth();
        admin.require_auth();
        let s = env.storage().instance();
        s.set(&DataKey::Admin, &admin);
        s.set(&DataKey::Operator, &operator);
        s.set(&DataKey::Attester, &attester);
        RolesSet {
            admin,
            operator,
            attester,
        }
        .publish(&env);
    }

    /// Pause stops credits and all outflows. Views keep working.
    pub fn set_paused(env: Env, paused: bool) {
        Self::admin(&env).require_auth();
        env.storage().instance().set(&DataKey::Paused, &paused);
        PausedSet { paused }.publish(&env);
    }

    pub fn upgrade(env: Env, wasm_hash: BytesN<32>) {
        Self::admin(&env).require_auth();
        env.deployer()
            .update_current_contract(ContractExecutable::Wasm(wasm_hash));
    }

    // ----- views ------------------------------------------------------------

    pub fn balance(env: Env, customer: u64, token: Address) -> i128 {
        Self::bal_of(&env, customer, &token)
    }

    /// Total owed to all customers in 'token'.
    pub fn owed(env: Env, token: Address) -> i128 {
        Self::owed_of(&env, &token)
    }

    /// Tokens held but not yet attributed to any customer
    /// (held minus owed). Never negative while the invariant holds.
    pub fn surplus(env: Env, token: Address) -> i128 {
        let held = token::Client::new(&env, &token).balance(&env.current_contract_address());
        held - Self::owed_of(&env, &token)
    }

    pub fn ref_used(env: Env, deposit_ref: BytesN<32>) -> bool {
        env.storage().persistent().has(&DataKey::Ref(deposit_ref))
    }

    pub fn daily_limit(env: Env, token: Address) -> i128 {
        env.storage()
            .persistent()
            .get(&DataKey::Limit(token))
            .unwrap_or(0)
    }

    pub fn spent_today(env: Env, token: Address) -> i128 {
        let day = env.ledger().timestamp() / DAY_SECS;
        env.storage()
            .temporary()
            .get(&DataKey::Spent(token, day))
            .unwrap_or(0)
    }

    pub fn config(env: Env) -> Config {
        Config {
            admin: Self::admin(&env),
            operator: Self::operator(&env),
            attester: Self::attester(&env),
            paused: env
                .storage()
                .instance()
                .get(&DataKey::Paused)
                .unwrap_or(false),
        }
    }

    // ----- internals --------------------------------------------------------

    fn pay_one(env: &Env, token: &Address, customer: u64, to: &MuxedAddress, amount: i128) -> i128 {
        positive(env, amount);
        if to.address() == env.current_contract_address() {
            panic_with_error!(env, Error::SelfPayout);
        }
        let bal = Self::bal_of(env, customer, token);
        if bal < amount {
            panic_with_error!(env, Error::InsufficientBalance);
        }
        let new_bal = bal - amount;
        Self::set_bal(env, customer, token, new_bal);
        Self::set_owed(env, token, Self::owed_of(env, token) - amount);
        token::Client::new(env, token).transfer(&env.current_contract_address(), to, &amount);
        PaidOut {
            customer,
            token: token.clone(),
            to: to.address(),
            to_muxed_id: to.id(),
            amount,
            balance: new_bal,
        }
        .publish(env);
        new_bal
    }

    fn spend_limit(env: &Env, token: &Address, amount: i128) {
        positive(env, amount);
        let limit: i128 = env
            .storage()
            .persistent()
            .get(&DataKey::Limit(token.clone()))
            .unwrap_or(0);
        if limit == 0 {
            panic_with_error!(env, Error::TokenNotEnabled);
        }
        let day = env.ledger().timestamp() / DAY_SECS;
        let key = DataKey::Spent(token.clone(), day);
        let spent: i128 = env.storage().temporary().get(&key).unwrap_or(0);
        let next = spent
            .checked_add(amount)
            .unwrap_or_else(|| panic_with_error!(env, Error::InvalidAmount));
        if next > limit {
            panic_with_error!(env, Error::DailyLimitExceeded);
        }
        env.storage().temporary().set(&key, &next);
        // Keep the counter alive for a little over a day.
        env.storage().temporary().extend_ttl(&key, 20_000, 20_000);
    }

    fn use_ref(env: &Env, r: &BytesN<32>) {
        let key = DataKey::Ref(r.clone());
        if env.storage().persistent().has(&key) {
            panic_with_error!(env, Error::RefAlreadyUsed);
        }
        env.storage().persistent().set(&key, &true);
        bump_persistent(env, &key);
    }

    fn not_paused(env: &Env) {
        bump_instance(env);
        if env
            .storage()
            .instance()
            .get(&DataKey::Paused)
            .unwrap_or(false)
        {
            panic_with_error!(env, Error::Paused);
        }
    }

    fn bal_of(env: &Env, customer: u64, token: &Address) -> i128 {
        env.storage()
            .persistent()
            .get(&DataKey::Bal(customer, token.clone()))
            .unwrap_or(0)
    }

    fn set_bal(env: &Env, customer: u64, token: &Address, v: i128) {
        let key = DataKey::Bal(customer, token.clone());
        env.storage().persistent().set(&key, &v);
        bump_persistent(env, &key);
    }

    fn owed_of(env: &Env, token: &Address) -> i128 {
        env.storage()
            .persistent()
            .get(&DataKey::Owed(token.clone()))
            .unwrap_or(0)
    }

    fn set_owed(env: &Env, token: &Address, v: i128) {
        let key = DataKey::Owed(token.clone());
        env.storage().persistent().set(&key, &v);
        bump_persistent(env, &key);
    }

    fn admin(env: &Env) -> Address {
        env.storage().instance().get(&DataKey::Admin).unwrap()
    }
    fn operator(env: &Env) -> Address {
        env.storage().instance().get(&DataKey::Operator).unwrap()
    }
    fn attester(env: &Env) -> Address {
        env.storage().instance().get(&DataKey::Attester).unwrap()
    }
}

fn positive(env: &Env, amount: i128) {
    if amount <= 0 {
        panic_with_error!(env, Error::InvalidAmount);
    }
}

fn bump_persistent(env: &Env, key: &DataKey) {
    env.storage()
        .persistent()
        .extend_ttl(key, PERSIST_THRESHOLD, PERSIST_BUMP);
}

fn bump_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(INSTANCE_THRESHOLD, INSTANCE_BUMP);
}

#[cfg(test)]
mod prop_test;
#[cfg(test)]
mod test;
