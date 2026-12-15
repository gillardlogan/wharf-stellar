# Security and trust model

**Wharf is a hackathon prototype on Stellar testnet. It has not been audited and must not hold real funds.**

## Roles

| Role | Can do | Cannot do |
|---|---|---|
| Admin | Set daily limits, change roles, pause, upgrade the wasm | Credit or pay out directly, unless it is also given those roles |
| Operator | `payout`, `batch_payout`, `move_balance`, `refund_unattributed` | Credit deposits, change limits, unpause |
| Attester | `credit` a deposit to a customer | Pay anything out |
| Anyone | Send tokens to a W address; read balances, owed, surplus, limits and events | Change the ledger |

In the demo the roles are separate throwaway testnet keys. In production they should be separate, and the admin should be a multisig or a cold key.

## What the attester is, and what it is trusted for

A Soroban contract cannot read events, so something off-chain has to say "this deposit belongs to customer 1001". That is the attester, the same trust an exchange already places in its own deposit scanner. Wharf narrows it:

| Risk | Handled by |
|---|---|
| Attester credits money that never arrived | Contract rejects it (`Unbacked`): owed can never exceed tokens held. |
| Same deposit credited twice (retry, restart, lost watcher state) | Contract rejects it (`RefAlreadyUsed`): each credit names a 32-byte deposit reference that can be used once. A refund also uses up the reference, so a refunded deposit can't be credited later. |
| Attester credits a real deposit to the **wrong** customer | **Not prevented on-chain.** It is detectable: each `credited` event carries the deposit reference, which maps to a public transfer event with its `to_muxed_id`. Production should separate duties and reconcile. |
| Attester is down or late | Deposits wait in the contract as unattributed surplus until credited. Nothing is lost, but customers aren't credited until it catches up. |
| Attester withholds a credit on purpose | Not prevented. The deposit stays visible on-chain as surplus. |

The watcher credits only IDs in its configured allow-list (`KNOWN_CUSTOMERS`). Anything else is left for the operator to refund.

## Operator and admin risks

- **Stolen operator key.** Outflows per token are capped per UTC day by the daily limit, and refunds count toward it. The admin can pause, which stops credits and all outflows. The operator can still move balances between customers (`move_balance`) and choose refund destinations, so the key still matters; the limit caps how much can leave.
- **Admin can raise limits, unpause and upgrade.** A malicious or compromised admin can replace the code. This is a custodial design: customers trust the business that runs the contract, as they trust an exchange today. The gain is that the rules and the books are public and checkable.
- **Daily limit resets at 00:00 UTC**, and the counter is kept in temporary storage that expires; an expired counter reads as zero, the same as a new day.

## Invariants

- `held = owed + unattributed` for each token, so `held >= owed`. Checked after every step of a randomised test of 2,000 operations over two tokens (`contracts/wharf/src/prop_test.rs`), and shown live in the UI.
- Refunds come only from the unattributed surplus (`InsufficientSurplus` otherwise), so customer balances never fund a refund.
- A payout can't be sent back into the same contract (`SelfPayout`).
- A batch is atomic: every line succeeds or none does. Batches are limited to 25 lines.

## Off-chain components

- The watcher keeps its state in `app/data/*.json`. Losing it is safe: it rescans, and `ref_used` stops double credits. RPC serves about 7 days of events, so a watcher offline for longer needs an indexer to catch up.
- The console signs with testnet keys from `app/.env`, which is git-ignored. There is no wallet or multisig signing yet. Never put a mainnet key there.
- The hosted demo is static and read-only. It holds no keys and only reads public contract state.

## Storage lifetime

Persistent entries (customer balances, owed totals, limits, used references) are extended to about 120 days whenever they are written. Reading a balance does not extend it, so a customer balance left untouched for about 120 days can be archived. Instance storage (roles, paused flag) is extended to about 60 days on every credit, payout, move or refund. A production deployment needs a process that keeps entries alive, and archived entries must be restored before use.

## Reporting

Open an issue on https://github.com/gillardlogan/wharf-stellar. Please don't include secret keys in reports.
