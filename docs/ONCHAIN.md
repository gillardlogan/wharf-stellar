# Wharf on-chain features: settle, proof of reserves, self-custody on demand

Wasm `744cfca4…abd0` (on `main`) (was `33b15a49…db26`; adds the B1 and B4 fixes below). Evidence: [TESTNET_EVIDENCE.md](TESTNET_EVIDENCE.md), last section.

## 1. Atomic cross-Wharf settlement: `settle(token, legs)`

One transaction, one operator signature, up to 10 legs. Each leg debits a customer of this Wharf and credits a customer of **another** Wharf instance (another business), by calling that Wharf's own trustless `deposit()` with this contract as the payer. Every leg settles or none does.

Why this design:
- A Stellar transaction carries exactly one Soroban host-function call, so moving value between several contracts atomically needs a contract to fan out. Making the paying Wharf the fan-out point means its daily limit is checked once for the total, owner locks are honoured, and only its operator signs.
- The destination credits through its own `deposit()`, so its books are backed by construction: no attester, no watcher, no memo, and no trust between the two businesses beyond the destination's public code. A plain `batch_payout` to W addresses moves the tokens but leaves the credit to the receiver's watcher later; `settle` makes payment and credit one atomic step.
- The source authorises exactly one token transfer per leg (`authorize_as_current_contract` for `transfer(self, dest, amount)`), so a hostile destination can receive at most what the operator chose to send it. Soroban forbids re-entry, so a destination cannot call back into the source.
- After the destination's `deposit()` returns, the source checks that its own balance of the token fell by **exactly** the leg amount. If it did not (a destination that is not a working Wharf and never pulls the transfer, or one that sends part of it back), the call fails with `NotSettled` (#16) and the whole transaction reverts, so a customer is never debited for tokens that stayed behind. The same check guards `withdraw_to_wharf`.
- The destination must have the token in its own registry (its admin enabled it, or its attester credited it), because `deposit()` refuses other tokens with `TokenNotEnabled` (#9). A settlement into a Wharf that has not enabled the token fails and reverts.
- Use cases: a payroll or marketplace operator paying people who bank with different Wharf-using businesses; exchange-to-exchange transfers credited instantly; a customer moving their own balance to another business (`withdraw_to_wharf`, below).

## 2. Proof of reserves anyone can call: `prove_reserves()` and `reconcile(token)`

- `prove_reserves()` needs no auth and works while paused. For **every** token the Wharf tracks (every token the admin enabled or the attester credited, up to 10) it checks held ≥ owed and fails with `Insolvent` (#14) otherwise; it stores the result (`last_proof()`) and emits `reserves_proven` with each token's held, owed and surplus plus the journal head.
- **Every customer is covered** by a balance journal: each balance change sets `head = sha256(head ‖ seq u64 BE ‖ customer u64 BE ‖ token as XDR ScVal ‖ delta i128 BE)`. An independent verifier replays the balance events, rebuilds every customer's balance, checks they sum to `owed`, and checks its recomputed head equals the one in the proof. Unlike an exchange's off-chain Merkle proof of reserves, the liabilities here are the contract's own state, so the check cannot be cherry-picked.
- `reconcile(token)` is the one-token version (event `reconciled`).
- **`deposit()` accepts only tokens in the registry** (enabled by the admin with `set_daily_limit`, or credited by the attester). Any other token is refused with `TokenNotEnabled` (#9) before anything moves. So every balance `deposit()` creates is in a token that `prove_reserves()` checks, and nobody can push junk tokens into customers' balances.
- Why refuse rather than register the token automatically: registering would let anyone add tokens, so an attacker could fill the 10-token registry (blocking the admin and attester from adding a real token, `TooManyTokens`) or add a hostile token contract whose `balance()` fails or lies, which would break or falsify the proof for everyone. The registry stays under the admin's and attester's control. The admin can allow deposits of a token without allowing payouts by setting its daily limit to 0, which still registers it.
- Tokens sent the classic way, to a W address, still land in the contract whatever the token. They are unattributed surplus until the attester credits them, and `credit()` adds the token to the registry under the same cap. Surplus is not owed to anyone, so it does not weaken the proof.

## 3. Self-custody on demand

- `bind_owner(customer, owner)` needs **both** the operator and the owner to sign, and works once. After that only the owner can hand the customer on (`transfer_owner`, both keys sign, works while paused). A stolen operator key cannot re-bind a customer.
- `withdraw(customer, token, to, amount)`: the owner pays out their own balance to any G, M, C or W address with no operator. It counts toward the token's daily limit and stops while paused.
- `set_locked(customer, true)`: the owner opts the balance out of operator control. `payout`, `batch_payout`, `settle` and `move_balance` from that customer fail with `CustomerLocked` (#13). Deposits still arrive, and only the owner can unlock.
- **Escape hatch**: if the contract has been paused for 7 days, owners can withdraw regardless of the pause and the daily limit, so a pause can never become a permanent freeze. Unpausing resets the clock.
- `withdraw_to_wharf(customer, token, wharf, to_customer, amount)`: the owner moves their balance to their account at another Wharf, credited there in the same transaction.

Compared with MuxPay's `withdraw`: there, the admin alone sets the owner, withdrawals ignore pause and limits, there is no lock or escape hatch, and `reconcile` is a read-only view with no event and no cross-token or per-customer commitment.

## New errors

11 `NoOwner`, 12 `OwnerAlreadyBound`, 13 `CustomerLocked`, 14 `Insolvent`, 15 `TooManyTokens`, 16 `NotSettled`.

## Trust that remains

The admin can still upgrade the wasm, which overrides every rule above. Production should put the admin behind a multisig or timelock. The operator chooses who gets bound as an owner, but the owner must co-sign. The escape hatch only works for customers whose owner is bound.

- **Lock plus a lost owner key.** A lock can only be lifted by the bound owner, and a locked balance cannot be paid out by the operator (`payout`, `batch_payout`, `settle`, `move_balance`). The owner's own exits (`withdraw`, `withdraw_to_wharf`) and handing the customer on (`transfer_owner`) also need the owner's signature. So if a customer locks their balance and then loses the owner key, that balance can never be moved by anyone, including the operator and the admin, unless the admin upgrades the contract to new code. The lock is opt-in, and owners should keep their key backed up. The 7-day escape hatch does not help here, because it still needs the owner's signature.
- **The daily limit is shared.** Each token has one daily outflow limit, and operator payouts, batch payouts, refunds, settlements and owner withdrawals (`withdraw`, `withdraw_to_wharf`) all count against it. A bound owner with a large balance can therefore use up the day's limit and make the operator's payouts fail with `DailyLimitExceeded` until the next UTC day. The funds are not at risk, but payouts can be delayed. Owners are not given a separate cap in this version.
- **Existing balances in unregistered tokens.** Before this change, `deposit()` accepted tokens outside the registry. Any such balance already on a deployed contract stays outside `prove_reserves()` until the admin registers that token with `set_daily_limit`. See the evidence doc for whether the three testnet Wharfs hold any.

## Independent journal verification (`npm run verify-journal`)

Because Soroban testnet RPC only retains events for about 7 days, the repository commits an event snapshot at `app/ui/journal-snapshot.json` and ships a pure-JS verifier (`app/src/journal.js`, using Web Crypto SHA-256) that runs both in Node and in the hosted demo's browser:

```bash
cd app
npm run verify-journal              # merges committed snapshot + live RPC events, compares with on-chain journal() and simulated prove_reserves()
npm run verify-journal -- --offline # replays the committed snapshot offline with no network
```

On `main`, all three reference Wharfs verify bit-for-bit against their on-chain `journal()` heads and pass simulated `prove_reserves()` (`held >= owed` for every tracked token). Harbour (deployed fresh with the journal) also verifies its full-history replayed sum against on-chain `owed`.
