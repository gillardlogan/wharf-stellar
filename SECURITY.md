# Security and trust model

**Wharf is a hackathon prototype on Stellar testnet. It has not been audited and must not hold real funds.**

Wharf is custodial by design, like an exchange or payment processor: customers trust the business that runs the contract. What Wharf adds is that the rules and the books are on-chain, so they can be checked, and each key can do as little damage as possible.

## Roles

| Role | Can do | Cannot do |
|---|---|---|
| Admin | Set daily limits, change roles, pause and unpause, upgrade the wasm | Credit or pay out directly, unless it is also given those roles |
| Operator | `payout`, `batch_payout`, `move_balance`, `refund_unattributed` | Credit deposits, change limits, pause or unpause, upgrade |
| Attester | `credit` a W-address deposit to a customer | Pay anything out or move balances |
| Any payer | Send tokens to a W address; call `deposit(from, customer, token, amount)` to pay and be credited in one call | Take money out, or credit anything it didn't pay |
| Anyone | Read balances, owed, surplus, limits, config and events | Change the ledger |

In the demo the roles are separate throwaway testnet keys. In production they should be separate, and the admin should be a multisig with a timelock (see below).

## Two ways to pay in

1. **W address (any wallet).** A plain token transfer to the customer's `W…` address. The contract can't read events, so the **attester** (Wharf's watcher) reads the transfer event's `to_muxed_id` and calls `credit`. Until then the deposit sits in the contract as unattributed surplus.
2. **`deposit()` (contract-aware wallets and apps).** The payer signs a call to Wharf, which moves the tokens and credits the customer in the same transaction. **No attester is involved**, and the credit is backed by construction. The tokens go to the contract's plain address, so the transfer event has no `to_muxed_id` and the watcher only records the deposit; it never credits it again.

## Attester threat model

| Threat | What happens |
|---|---|
| Attester credits money that never arrived | **Rejected (`Unbacked`)**: total owed can never exceed tokens held. |
| Same deposit credited twice by a retry, restart or lost watcher state | **Rejected (`RefAlreadyUsed`)**: each credit names a 32-byte deposit reference (sha256 of the event ID), usable once. A refund uses up the reference too, so a refunded deposit can't be credited later. |
| Attester credits a real deposit to the **wrong** customer | **Not prevented on-chain.** Detectable: each `credited` event carries the deposit reference, which maps to a public transfer event and its `to_muxed_id`. |
| **Stolen attester key** | The thief can assign *any unattributed surplus* (wrong-ID deposits, deposits not yet credited) to any customer ID, including one they control, and can credit one real deposit under several made-up references while surplus lasts. It can't create balances beyond what the contract holds, can't touch existing customer balances, and can't move money out: payouts still need the operator. Response: admin pauses and rotates roles with `set_roles`; the `credited` events show which credits don't match a transfer event. |
| Attester down or late | Deposits wait as surplus. Nothing is lost; customers are credited when it catches up. Customers who need certainty can use `deposit()`, which doesn't need the attester. |
| Attester withholds a credit | Not prevented, but visible on-chain as surplus. The operator can refund it to the sender. |

The watcher credits only IDs in its allow-list (`KNOWN_CUSTOMERS`). Anything else is left for the operator to refund.

## Operator threat model

The operator key is the hot key. Customers don't sign payouts (custodial model), so:

| Threat | What happens |
|---|---|
| **Stolen operator key** pays balances to the thief | Possible, but capped: outflows per token are limited per UTC day by `daily_limit`, and refunds count toward it. Batches are checked against the limit as a whole before anything moves. |
| Stolen operator key reshuffles the ledger | `move_balance` moves balances between customers without any token leaving, so it isn't rate-limited. It can't create value (owed is unchanged) but can corrupt who owns what. Every move is a public `moved` event, so it can be reversed by the business. |
| Stolen operator key refunds surplus to itself | Possible up to the surplus and the daily limit; customer balances can't fund refunds (`InsufficientSurplus`). |
| Response | Admin pauses (stops credits, deposits and all outflows; views keep working) and rotates the operator with `set_roles`. |

The daily limit resets at 00:00 UTC. Its counter is in temporary storage kept alive for a little over a day; an expired counter reads as zero, the same as a new day.

## Admin and upgrade threat model

The admin is the root of trust.

| Threat | What happens |
|---|---|
| **Stolen or malicious admin key** | Can `upgrade` the contract to any wasm, which means it can take everything. It can also raise limits, unpause and replace the other roles. **Nothing in this prototype limits the admin.** |
| Admin key lost | No recovery path: limits, roles and code can never change again. Payouts and credits keep working with the existing operator and attester. |
| Accidental bad upgrade | The new code runs with the same storage. Test against a copy first; the demo reference was upgraded once (to add `deposit()`) with `npm run upgrade`, keeping IDs, balances and history. |
| `set_roles` to a wrong admin | Prevented: `set_roles` needs the new admin's signature as well as the current admin's. |

For production: put the admin behind a multisig account, add a timelock (an upgrade announced on-chain and executable only after a delay, so customers can withdraw first), and consider dropping `upgrade` entirely once stable. None of these are built.

## Tokens

- Accounting is per token: a token's balances, owed total, surplus and limit are independent of every other token.
- Anyone can pay any token contract in, including through `deposit()`. A malicious token contract can report false balances, which only corrupts that token's own accounting, never another token's. Payouts of a token need the admin to enable it with a daily limit first (`TokenNotEnabled`), so the business chooses which tokens can leave.
- Soroban doesn't allow re-entrancy, so a token's `transfer` can't call back into Wharf mid-operation.

## Invariants

- `held = owed + unattributed` for each token, so `held >= owed`. Checked after every step of a randomised test of 2,000 operations over two tokens, mixing W-address deposits, honest and dishonest credits, trustless deposits, payouts, batches, moves, refunds and day changes (`contracts/wharf/src/prop_test.rs`). Shown live in the UI.
- Refunds come only from the unattributed surplus.
- A payout or refund can't be sent back into the same contract (`SelfPayout`).
- A batch is atomic and limited to 25 lines.

## Off-chain components

- **The keeper** is a GitHub Actions job (`.github/workflows/keeper-loop.yml`, with `keeper.yml` as a scheduled backstop) that runs the watcher with `KEEPER_SECRET`, the reference deployment's attester key. It is a testnet-only key kept as a repository Actions secret; it is never in the repository, and the secret scan checks for it before every push. Anyone who controls the GitHub repository (or can change the workflow) can use the attester key, which gives exactly the "stolen attester key" powers above and nothing more: the keeper can't pay anything out. The workflows have read-only repository permissions (the loop may also start its own next run) and run only on the default branch's schedule, a manual trigger, or the loop's own restart.
- **The hosted demo's test wallet** is a throwaway testnet key generated in the visitor's browser and kept in its local storage, funded by friendbot. It never leaves the browser and has no value.

- The watcher keeps its state in `app/data/*.json`. Losing it is safe: it rescans, and `ref_used` stops double credits. RPC serves about 7 days of events, so a watcher offline for longer needs an indexer to catch up.
- The console signs with testnet keys from `app/.env`, which is git-ignored. There is no wallet or multisig signing for operator actions yet. Never put a mainnet key there.
- The hosted demo holds no keys of the business. It reads public contract state through a public RPC; a dishonest RPC could show wrong numbers, but it can't change the contract.

## Storage lifetime

Persistent entries (customer balances, owed totals, limits, used references) are extended to about 120 days whenever they are written. Reading a balance does not extend it, so a customer balance left untouched for about 120 days can be archived. Instance storage (roles, paused flag) is extended to about 60 days on every credit, deposit, payout, move or refund. A production deployment needs a process that keeps entries alive, and archived entries must be restored before use.

## Not covered

- No audit, no formal verification, no fuzzing beyond the seeded randomised test.
- No timelock, multisig or recovery for the admin.
- No customer-signed withdrawals: the operator pays out on the customer's behalf.
- No protection against a business that is itself dishonest, beyond making its actions public.

## Reporting

Open an issue on https://github.com/gillardlogan/wharf-stellar. Please don't include secret keys in reports.
