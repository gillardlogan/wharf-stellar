# Wharf on-chain features: settle, proof of reserves, self-custody on demand

Branch `feat/onchain`, wasm `33b15a49…db26`. Evidence: [TESTNET_EVIDENCE.md](TESTNET_EVIDENCE.md), last section.

## 1. Atomic cross-Wharf settlement: `settle(token, legs)`

One transaction, one operator signature, up to 10 legs. Each leg debits a customer of this Wharf and credits a customer of **another** Wharf instance (another business), by calling that Wharf's own trustless `deposit()` with this contract as the payer. Every leg settles or none does.

Why this design:
- A Stellar transaction carries exactly one Soroban host-function call, so moving value between several contracts atomically needs a contract to fan out. Making the paying Wharf the fan-out point means its daily limit is checked once for the total, owner locks are honoured, and only its operator signs.
- The destination credits through its own `deposit()`, so its books are backed by construction: no attester, no watcher, no memo, and no trust between the two businesses beyond the destination's public code. A plain `batch_payout` to W addresses moves the tokens but leaves the credit to the receiver's watcher later; `settle` makes payment and credit one atomic step.
- The source authorises exactly one token transfer per leg (`authorize_as_current_contract` for `transfer(self, dest, amount)`), so a hostile destination can receive at most what the operator chose to send it. Soroban forbids re-entry, so a destination cannot call back into the source.
- Use cases: a payroll or marketplace operator paying people who bank with different Wharf-using businesses; exchange-to-exchange transfers credited instantly; a customer moving their own balance to another business (`withdraw_to_wharf`, below).

## 2. Proof of reserves anyone can call: `prove_reserves()` and `reconcile(token)`

- `prove_reserves()` needs no auth and works while paused. For **every** token the Wharf tracks (every token the admin enabled or the attester credited, up to 10) it checks held ≥ owed and fails with `Insolvent` (#14) otherwise; it stores the result (`last_proof()`) and emits `reserves_proven` with each token's held, owed and surplus plus the journal head.
- **Every customer is covered** by a balance journal: each balance change sets `head = sha256(head ‖ seq u64 BE ‖ customer u64 BE ‖ token as XDR ScVal ‖ delta i128 BE)`. An independent verifier replays the balance events, rebuilds every customer's balance, checks they sum to `owed`, and checks its recomputed head equals the one in the proof. Unlike an exchange's off-chain Merkle proof of reserves, the liabilities here are the contract's own state, so the check cannot be cherry-picked.
- `reconcile(token)` is the one-token version (event `reconciled`).
- Junk tokens paid in through the permissionless `deposit()` are not added to the registry, so nobody can bloat or break the proof.

## 3. Self-custody on demand

- `bind_owner(customer, owner)` needs **both** the operator and the owner to sign, and works once. After that only the owner can hand the customer on (`transfer_owner`, both keys sign, works while paused). A stolen operator key cannot re-bind a customer.
- `withdraw(customer, token, to, amount)`: the owner pays out their own balance to any G, M, C or W address with no operator. It counts toward the token's daily limit and stops while paused.
- `set_locked(customer, true)`: the owner opts the balance out of operator control. `payout`, `batch_payout`, `settle` and `move_balance` from that customer fail with `CustomerLocked` (#13). Deposits still arrive, and only the owner can unlock.
- **Escape hatch**: if the contract has been paused for 7 days, owners can withdraw regardless of the pause and the daily limit, so a pause can never become a permanent freeze. Unpausing resets the clock.
- `withdraw_to_wharf(customer, token, wharf, to_customer, amount)`: the owner moves their balance to their account at another Wharf, credited there in the same transaction.

Compared with MuxPay's `withdraw`: there, the admin alone sets the owner, withdrawals ignore pause and limits, there is no lock or escape hatch, and `reconcile` is a read-only view with no event and no cross-token or per-customer commitment.

## New errors

11 `NoOwner`, 12 `OwnerAlreadyBound`, 13 `CustomerLocked`, 14 `Insolvent`, 15 `TooManyTokens`.

## Trust that remains

The admin can still upgrade the wasm, which overrides every rule above. Production should put the admin behind a multisig or timelock. The operator chooses who gets bound as an owner, but the owner must co-sign. The escape hatch only works for customers whose owner is bound.
