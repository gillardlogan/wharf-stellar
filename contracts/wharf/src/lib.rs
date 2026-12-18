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
    auth::{ContractContext, InvokerContractAuthEntry, SubContractInvocation},
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error, token,
    vec,
    xdr::ToXdr,
    Address, Bytes, BytesN, ContractExecutable, Env, IntoVal, MuxedAddress, Symbol, Vec,
};

const DAY_SECS: u64 = 86_400;
// Persistent entries are bumped to about 120 days whenever they are touched.
const PERSIST_BUMP: u32 = 120 * 17_280;
const PERSIST_THRESHOLD: u32 = 60 * 17_280;
const INSTANCE_BUMP: u32 = 60 * 17_280;
const INSTANCE_THRESHOLD: u32 = 30 * 17_280;
/// Maximum number of payouts in one batch call (keeps resource use predictable).
pub const MAX_BATCH: u32 = 25;
/// Maximum number of legs in one cross-Wharf settlement (each leg is a
/// cross-contract call plus a token transfer).
pub const MAX_SETTLE: u32 = 10;
/// Maximum number of tokens a Wharf tracks for its proof of reserves.
pub const MAX_TOKENS: u32 = 10;
/// If the contract has been paused for this long, a customer's bound owner
/// can still withdraw (the "escape hatch"), so a pause can never become a
/// permanent freeze of customer funds.
pub const ESCAPE_DELAY: u64 = 7 * DAY_SECS;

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
    /// No owner key is bound to this customer.
    NoOwner = 11,
    /// This customer already has an owner; only that owner can hand it on.
    OwnerAlreadyBound = 12,
    /// The customer's owner has locked the balance against operator outflows.
    CustomerLocked = 13,
    /// The contract holds less of a token than it owes customers.
    Insolvent = 14,
    /// The token registry is full.
    TooManyTokens = 15,
    /// A cross-Wharf transfer did not take exactly the settled amount out of
    /// this contract (the destination is not a working Wharf).
    NotSettled = 16,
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
    /// Owner key bound to a customer id.
    Owner(u64),
    /// Owner has locked this customer against operator outflows.
    Locked(u64),
    /// Ledger timestamp at which the current pause began.
    PausedAt,
    /// Tokens covered by prove_reserves().
    Tokens,
    /// Journal: hash chain over every customer balance change.
    Head,
    /// Journal: number of entries.
    Seq,
    /// Result of the most recent prove_reserves().
    LastProof,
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

/// One leg of a cross-Wharf settlement: debit 'customer' here and credit
/// 'to_customer' at another Wharf instance 'wharf' in the same call.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SettleLeg {
    pub customer: u64,
    pub wharf: Address,
    pub to_customer: u64,
    pub amount: i128,
}

/// Held versus owed for one token.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Reserve {
    pub token: Address,
    pub held: i128,
    pub owed: i128,
    pub surplus: i128,
}

/// A proof of reserves: every tracked token is fully backed, and the journal
/// head commits to every customer balance change made so far.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ReservesProof {
    pub reserves: Vec<Reserve>,
    pub journal_seq: u64,
    pub journal_head: BytesN<32>,
    pub ledger: u32,
    pub timestamp: u64,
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

/// An owner key was bound to a customer (previous is None on first binding).
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OwnerBound {
    #[topic]
    pub customer: u64,
    pub owner: Address,
    pub previous: Option<Address>,
}

/// The owner locked or unlocked the customer against operator outflows.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct LockSet {
    #[topic]
    pub customer: u64,
    pub locked: bool,
}

/// The customer's owner withdrew their own balance (no operator involved).
/// 'escape' is true when it went through the long-pause escape hatch.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Withdrawn {
    #[topic]
    pub customer: u64,
    #[topic]
    pub token: Address,
    pub to: Address,
    pub to_muxed_id: Option<u64>,
    pub amount: i128,
    pub balance: i128,
    pub escape: bool,
}

/// Balance left this Wharf and was credited to a customer of another Wharf
/// in the same call.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Settled {
    #[topic]
    pub customer: u64,
    #[topic]
    pub token: Address,
    pub to_wharf: Address,
    pub to_customer: u64,
    pub amount: i128,
    pub balance: i128,
    pub by_owner: bool,
}

/// Anyone checked one token's books on-chain.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Reconciled {
    #[topic]
    pub token: Address,
    pub held: i128,
    pub owed: i128,
    pub surplus: i128,
}

/// Anyone proved reserves for every tracked token.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ReservesProven {
    pub journal_seq: u64,
    pub journal_head: BytesN<32>,
    pub reserves: Vec<Reserve>,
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
        Self::track_token(&env, &token);
        let balance = Self::change_bal(&env, customer, &token, amount);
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
    ///
    /// Only tokens already in the registry (enabled by the admin with
    /// set_daily_limit, or credited by the attester) are accepted; anything
    /// else fails with TokenNotEnabled. So every balance this call creates is
    /// covered by prove_reserves(), and nobody can fill the registry with junk
    /// tokens or add a token contract that breaks the proof.
    pub fn deposit(env: Env, from: Address, customer: u64, token: Address, amount: i128) -> i128 {
        from.require_auth();
        Self::not_paused(&env);
        positive(&env, amount);
        let me = env.current_contract_address();
        if from == me {
            panic_with_error!(&env, Error::SelfPayout);
        }
        if !Self::tokens(env.clone()).contains(&token) {
            panic_with_error!(&env, Error::TokenNotEnabled);
        }
        token::Client::new(&env, &token).transfer(&from, &me, &amount);
        Self::set_owed(&env, &token, Self::owed_of(&env, &token) + amount);
        let balance = Self::change_bal(&env, customer, &token, amount);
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
        Self::not_locked(&env, from_customer);
        Self::change_bal(&env, from_customer, &token, -amount);
        Self::change_bal(&env, to_customer, &token, amount);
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

    // ----- customer owner (self-custody on demand) ---------------------------

    /// Bind an owner key to a customer. Needs BOTH the operator (who knows the
    /// customer) and the owner (who proves they control the key), so neither
    /// side can bind on its own. A customer can be bound only once; after that
    /// only the owner can hand it on (transfer_owner), never the operator.
    pub fn bind_owner(env: Env, customer: u64, owner: Address) {
        Self::operator(&env).require_auth();
        owner.require_auth();
        Self::not_paused(&env);
        let key = DataKey::Owner(customer);
        if env.storage().persistent().has(&key) {
            panic_with_error!(&env, Error::OwnerAlreadyBound);
        }
        env.storage().persistent().set(&key, &owner);
        bump_persistent(&env, &key);
        OwnerBound {
            customer,
            owner,
            previous: None,
        }
        .publish(&env);
    }

    /// The current owner hands the customer to a new owner key (both sign).
    /// Works while paused, so a customer can rotate a key at risk at any time.
    pub fn transfer_owner(env: Env, customer: u64, new_owner: Address) {
        let cur = Self::owner_req(&env, customer);
        cur.require_auth();
        new_owner.require_auth();
        bump_instance(&env);
        let key = DataKey::Owner(customer);
        env.storage().persistent().set(&key, &new_owner);
        bump_persistent(&env, &key);
        OwnerBound {
            customer,
            owner: new_owner,
            previous: Some(cur),
        }
        .publish(&env);
    }

    /// The owner locks (or unlocks) their balance against operator outflows:
    /// while locked, payout, batch_payout, settle and move_balance from this
    /// customer fail, so a stolen operator key cannot touch it. Deposits and
    /// credits still arrive normally. Only the owner can unlock.
    pub fn set_locked(env: Env, customer: u64, locked: bool) {
        Self::owner_req(&env, customer).require_auth();
        bump_instance(&env);
        let key = DataKey::Locked(customer);
        if locked {
            env.storage().persistent().set(&key, &true);
            bump_persistent(&env, &key);
        } else {
            env.storage().persistent().remove(&key);
        }
        LockSet { customer, locked }.publish(&env);
    }

    /// The customer's owner withdraws their own balance to any G, M, C or W
    /// address, with no operator involved. Counts toward the token's daily
    /// limit and stops while paused, except through the escape hatch: once a
    /// pause has lasted ESCAPE_DELAY, owners can withdraw regardless of the
    /// pause and the daily limit.
    pub fn withdraw(
        env: Env,
        customer: u64,
        token: Address,
        to: MuxedAddress,
        amount: i128,
    ) -> i128 {
        Self::owner_req(&env, customer).require_auth();
        let escape = Self::owner_gate(&env, &token, amount);
        let balance = Self::send_out(&env, &token, customer, &to, amount);
        Withdrawn {
            customer,
            token,
            to: to.address(),
            to_muxed_id: to.id(),
            amount,
            balance,
            escape,
        }
        .publish(&env);
        balance
    }

    /// The owner moves their balance straight into their account at another
    /// Wharf (another business), credited there in the same call through its
    /// trustless deposit(). No operator, attester or watcher on either side.
    pub fn withdraw_to_wharf(
        env: Env,
        customer: u64,
        token: Address,
        wharf: Address,
        to_customer: u64,
        amount: i128,
    ) -> i128 {
        Self::owner_req(&env, customer).require_auth();
        Self::owner_gate(&env, &token, amount);
        Self::send_to_wharf(&env, &token, customer, &wharf, to_customer, amount, true)
    }

    // ----- operator: cross-Wharf settlement -------------------------------

    /// Atomic settlement across businesses: pay up to MAX_SETTLE customers of
    /// OTHER Wharf instances, each credited at its destination in the same
    /// call (through the destination's own deposit()). Every leg settles or
    /// none does. One operator signature, one daily-limit check for the total,
    /// and locked customers are refused.
    pub fn settle(env: Env, token: Address, legs: Vec<SettleLeg>) -> i128 {
        Self::operator(&env).require_auth();
        Self::not_paused(&env);
        let n = legs.len();
        if n == 0 || n > MAX_SETTLE {
            panic_with_error!(&env, Error::BadBatch);
        }
        let mut total: i128 = 0;
        for l in legs.iter() {
            positive(&env, l.amount);
            total = total
                .checked_add(l.amount)
                .unwrap_or_else(|| panic_with_error!(&env, Error::InvalidAmount));
        }
        Self::spend_limit(&env, &token, total);
        for l in legs.iter() {
            Self::not_locked(&env, l.customer);
            Self::send_to_wharf(
                &env,
                &token,
                l.customer,
                &l.wharf,
                l.to_customer,
                l.amount,
                false,
            );
        }
        total
    }

    // ----- anyone: on-chain books checks ------------------------------------

    /// Check one token's books on-chain: fails with Insolvent if the contract
    /// holds less than it owes, otherwise emits Reconciled and returns the figures.
    pub fn reconcile(env: Env, token: Address) -> Reserve {
        bump_instance(&env);
        let r = Self::reserve_of(&env, &token);
        Reconciled {
            token: r.token.clone(),
            held: r.held,
            owed: r.owed,
            surplus: r.surplus,
        }
        .publish(&env);
        r
    }

    /// Proof of reserves anyone can call: checks held >= owed for EVERY token
    /// this Wharf tracks (fails with Insolvent otherwise), records the result
    /// with the journal head, which commits to every customer balance change,
    /// and emits ReservesProven. An independent verifier replays the balance
    /// events, recomputes the head and the per-customer balances, and checks
    /// they sum to 'owed'.
    pub fn prove_reserves(env: Env) -> ReservesProof {
        bump_instance(&env);
        let mut reserves = Vec::new(&env);
        for t in Self::tokens(env.clone()).iter() {
            reserves.push_back(Self::reserve_of(&env, &t));
        }
        let (journal_seq, journal_head) = Self::journal(env.clone());
        let proof = ReservesProof {
            reserves: reserves.clone(),
            journal_seq,
            journal_head: journal_head.clone(),
            ledger: env.ledger().sequence(),
            timestamp: env.ledger().timestamp(),
        };
        env.storage().persistent().set(&DataKey::LastProof, &proof);
        bump_persistent(&env, &DataKey::LastProof);
        ReservesProven {
            journal_seq,
            journal_head,
            reserves,
        }
        .publish(&env);
        proof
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
        Self::track_token(&env, &token);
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
        let s = env.storage().instance();
        let was: bool = s.get(&DataKey::Paused).unwrap_or(false);
        if paused && !was {
            s.set(&DataKey::PausedAt, &env.ledger().timestamp());
        } else if !paused {
            s.remove(&DataKey::PausedAt);
        }
        s.set(&DataKey::Paused, &paused);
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

    pub fn owner(env: Env, customer: u64) -> Option<Address> {
        env.storage().persistent().get(&DataKey::Owner(customer))
    }

    pub fn locked(env: Env, customer: u64) -> bool {
        env.storage().persistent().has(&DataKey::Locked(customer))
    }

    /// Tokens covered by prove_reserves (every token ever enabled or credited).
    /// deposit() accepts only these, so every balance is in a covered token.
    pub fn tokens(env: Env) -> Vec<Address> {
        env.storage()
            .instance()
            .get(&DataKey::Tokens)
            .unwrap_or(Vec::new(&env))
    }

    /// (entries, head) of the balance journal. The head starts at 32 zero bytes;
    /// each change sets head = sha256(head || seq u64 BE || customer u64 BE ||
    /// token as XDR ScVal || delta i128 BE).
    pub fn journal(env: Env) -> (u64, BytesN<32>) {
        let s = env.storage().instance();
        (
            s.get(&DataKey::Seq).unwrap_or(0),
            s.get(&DataKey::Head)
                .unwrap_or(BytesN::from_array(&env, &[0; 32])),
        )
    }

    pub fn last_proof(env: Env) -> Option<ReservesProof> {
        env.storage().persistent().get(&DataKey::LastProof)
    }

    // ----- internals --------------------------------------------------------

    /// Debit a customer and send tokens out of the contract (no auth, no limit).
    fn send_out(
        env: &Env,
        token: &Address,
        customer: u64,
        to: &MuxedAddress,
        amount: i128,
    ) -> i128 {
        positive(env, amount);
        if to.address() == env.current_contract_address() {
            panic_with_error!(env, Error::SelfPayout);
        }
        let new_bal = Self::change_bal(env, customer, token, -amount);
        Self::set_owed(env, token, Self::owed_of(env, token) - amount);
        token::Client::new(env, token).transfer(&env.current_contract_address(), to, &amount);
        new_bal
    }

    /// Debit a customer here and credit 'to_customer' at Wharf 'wharf' by calling
    /// its deposit() with this contract as the payer. This contract authorises
    /// exactly one token transfer (itself -> wharf, amount) for that call, and
    /// checks afterwards that exactly 'amount' really left this contract;
    /// otherwise (a destination that is not a working Wharf) it fails with
    /// NotSettled and the whole call reverts.
    fn send_to_wharf(
        env: &Env,
        token: &Address,
        customer: u64,
        wharf: &Address,
        to_customer: u64,
        amount: i128,
        by_owner: bool,
    ) -> i128 {
        positive(env, amount);
        let me = env.current_contract_address();
        if *wharf == me {
            panic_with_error!(env, Error::SelfPayout);
        }
        let balance = Self::change_bal(env, customer, token, -amount);
        Self::set_owed(env, token, Self::owed_of(env, token) - amount);
        let tc = token::Client::new(env, token);
        let held_before = tc.balance(&me);
        env.authorize_as_current_contract(vec![
            env,
            InvokerContractAuthEntry::Contract(SubContractInvocation {
                context: ContractContext {
                    contract: token.clone(),
                    fn_name: Symbol::new(env, "transfer"),
                    args: (me.clone(), wharf.clone(), amount).into_val(env),
                },
                sub_invocations: Vec::new(env),
            }),
        ]);
        WharfClient::new(env, wharf).deposit(&me, &to_customer, token, &amount);
        if held_before - tc.balance(&me) != amount {
            panic_with_error!(env, Error::NotSettled);
        }
        Settled {
            customer,
            token: token.clone(),
            to_wharf: wharf.clone(),
            to_customer,
            amount,
            balance,
            by_owner,
        }
        .publish(env);
        balance
    }

    /// Pause and limit rules for an owner's own outflow. Returns true when the
    /// escape hatch applies (paused for at least ESCAPE_DELAY).
    fn owner_gate(env: &Env, token: &Address, amount: i128) -> bool {
        bump_instance(env);
        positive(env, amount);
        let s = env.storage().instance();
        if s.get(&DataKey::Paused).unwrap_or(false) {
            let at: Option<u64> = s.get(&DataKey::PausedAt);
            match at {
                Some(t) if env.ledger().timestamp() >= t.saturating_add(ESCAPE_DELAY) => {
                    return true
                }
                _ => panic_with_error!(env, Error::Paused),
            }
        }
        Self::spend_limit(env, token, amount);
        false
    }

    fn owner_req(env: &Env, customer: u64) -> Address {
        env.storage()
            .persistent()
            .get(&DataKey::Owner(customer))
            .unwrap_or_else(|| panic_with_error!(env, Error::NoOwner))
    }

    fn not_locked(env: &Env, customer: u64) {
        if env.storage().persistent().has(&DataKey::Locked(customer)) {
            panic_with_error!(env, Error::CustomerLocked);
        }
    }

    fn reserve_of(env: &Env, token: &Address) -> Reserve {
        let held = token::Client::new(env, token).balance(&env.current_contract_address());
        let owed = Self::owed_of(env, token);
        if held < owed {
            panic_with_error!(env, Error::Insolvent);
        }
        Reserve {
            token: token.clone(),
            held,
            owed,
            surplus: held - owed,
        }
    }

    fn track_token(env: &Env, token: &Address) {
        let mut v = Self::tokens(env.clone());
        if v.contains(token) {
            return;
        }
        if v.len() >= MAX_TOKENS {
            panic_with_error!(env, Error::TooManyTokens);
        }
        v.push_back(token.clone());
        env.storage().instance().set(&DataKey::Tokens, &v);
    }

    /// Apply a signed change to a customer's balance (never below zero) and
    /// append it to the journal. Returns the new balance.
    fn change_bal(env: &Env, customer: u64, token: &Address, delta: i128) -> i128 {
        let b = Self::bal_of(env, customer, token) + delta;
        if b < 0 {
            panic_with_error!(env, Error::InsufficientBalance);
        }
        Self::set_bal(env, customer, token, b);
        let (seq, head) = Self::journal(env.clone());
        let seq = seq + 1;
        let mut pre = Bytes::from_array(env, &head.to_array());
        pre.extend_from_array(&seq.to_be_bytes());
        pre.extend_from_array(&customer.to_be_bytes());
        pre.append(&token.clone().to_xdr(env));
        pre.extend_from_array(&delta.to_be_bytes());
        let h: BytesN<32> = env.crypto().sha256(&pre).into();
        let s = env.storage().instance();
        s.set(&DataKey::Head, &h);
        s.set(&DataKey::Seq, &seq);
        b
    }

    fn pay_one(env: &Env, token: &Address, customer: u64, to: &MuxedAddress, amount: i128) -> i128 {
        Self::not_locked(env, customer);
        let new_bal = Self::send_out(env, token, customer, to, amount);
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
#[cfg(test)]
mod test_onchain;
