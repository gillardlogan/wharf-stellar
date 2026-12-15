# ⚓ Wharf — one contract, a million deposit addresses

**Wharf gives every customer of a business their own Stellar deposit address on a single Soroban contract, using Protocol 30's new muxed contract addresses (CAP-84, the `W…` strkey). It turns those deposits into an on-chain customer ledger with guard rails: credits must be backed by tokens the contract actually holds, can't be replayed, and payouts are capped per day.**

Built for Stellar Hacks: Full Orbit (December 2026). Runs on **testnet**. Not audited.

Repository: https://github.com/gillardlogan/wharf-stellar

---

## The problem

Exchanges, payment processors, payroll apps and merchants hold funds for many customers. On Stellar today they either:

- **use memos**, which customers forget or mistype (a classic source of "lost" deposits and support tickets), and a transaction can carry only **one** memo, so you can't batch-pay several exchange users in one transaction; or
- **use muxed accounts (`M…`)**, which only work for a classic G account, so the treasury can't be a smart contract with its own rules; or
- **deploy a contract or account per customer**, which doesn't scale.

Protocol 30 (Bell, mainnet 23 Nov 2026) added **muxed contract addresses**: a contract ID plus a 64-bit ID, written as a `W…` address. A Stellar Asset Contract `transfer` to a W address lands in the contract, and the network writes the ID into the transfer event's `to_muxed_id`. The [Bell upgrade guide](https://stellar.org/blog/developers/bell-protocol-30-upgrade-guide) explicitly asks exchanges and custodians to consider this; the Full Orbit ideas list calls it "One contract, a million deposit addresses". Wharf is that, built end to end.

## Who it's for

- **Exchanges and custodians** that want per-user deposit addresses without memos, held by a contract with on-chain limits.
- **Merchants and invoicing apps** (one address per invoice or per customer).
- **Payroll and payout platforms**: one atomic batch can pay many exchange users (`M…`) and many contract sub-accounts (`W…`), which classic memo-based payouts cannot.

## How it works

```
 customer wallet ──transfer(to = W[wharf, 1001])──▶  SAC  ──▶ Wharf contract (holds funds)
                                                       │
                                     event: transfer {amount, to_muxed_id: 1001}
                                                       ▼
                                watcher / attester (app/src/watcher.js)
                                                       │  credit(1001, token, amount, ref)
                                                       ▼
                        Wharf checks:  backed? (owed + amount ≤ balance held)
                                       new ref? (sha256 of the event ID, single use)
                                       → customer 1001's on-chain balance += amount

 operator ── payout / batch_payout(to = G | M | C | W) ──▶ Wharf checks balance + daily limit ──▶ SAC transfer
```

### Trust model (honest version)

A Soroban contract **cannot read events**, so *something* off-chain has to say "deposit X belongs to customer 1001". That is the attester role, and it's the same trust an exchange already places in its own deposit scanner. Wharf makes the attester as weak as possible:

| Risk | What Wharf enforces on-chain |
|---|---|
| Attester credits money that never arrived | **Rejected (`Unbacked`)**: total owed may never exceed the tokens the contract holds. |
| Attester or a restart credits the same deposit twice | **Rejected (`RefAlreadyUsed`)**: every credit names a 32-byte deposit reference, usable once. |
| Operator key stolen | Outflows capped by a **per-token daily limit** (`DailyLimitExceeded`); admin can **pause**. |
| Customer uses a wrong/unknown ID | The deposit stays in the **surplus** and can be **refunded** (`refund_unattributed`), which also burns its reference so it can't later be credited. Customer balances can never be used for refunds. |
| Attester misattributes a real deposit to the wrong customer | **Not prevented on-chain.** Anyone can audit it: each `credited` event carries the deposit reference, which maps to a public transfer event with its `to_muxed_id`. |

Invariant shown in the console and demo: **held = owed + surplus**, and surplus ≥ 0.

## What's built (and what isn't)

**Done and working on testnet**

- `contracts/wharf` — Soroban contract (Rust, soroban-sdk 30.0.0): roles (admin / operator / attester), backed + idempotent `credit`, `payout` and atomic `batch_payout` (≤25 lines) to any G/M/C/W address, `move_balance` (internal transfer), `refund_unattributed`, per-token daily limit, pause, upgrade, views (`balance`, `owed`, `surplus`, `spent_today`, `config`, `ref_used`). Typed events for everything. **17 unit tests.**
- `app/src/watcher.js` — deposit watcher: reads SAC transfer events to the contract via RPC `getEvents`, takes `to_muxed_id`, credits on-chain, survives restarts (cursor + on-chain `ref_used` check), can catch up on missed deposits.
- `app/src/server.js` + `app/web/` — local console: W address generator, G/M/C/W address inspector, treasury cards (held / owed / unattributed / today's limit), customer balances, deposit feed with status and one-click refunds, payouts, batch CSV payouts, internal moves, contract activity feed with explorer links.
- `app/scripts/setup.js` — creates throwaway testnet keys (friendbot), deploys two Wharf instances from the committed wasm, sets limits, writes `app/.env`.
- `app/scripts/demo.js` — the full story on-chain with every tx hash printed, including the expected rejections.
- **10 offline JS unit tests** (address encoding vectors, CSV parsing, amounts, error decoding).

**Not done / limitations**

- Only the native XLM SAC is wired into the console and demo. The contract is token-agnostic (any SAC/SEP-41 token); the UI just doesn't have a token picker yet.
- The console is a **local operator tool**: keys live in `app/.env` (testnet only). No wallet-connect or multisig signing for operators yet.
- The watcher keeps its own state in `app/data/*.json`; RPC only serves recent events (days, not months), so a production deployment would pair it with an indexer.
- Customer registry is a simple allow-list (`KNOWN_CUSTOMERS`). Deposits to other IDs are left unattributed for refund.
- Not audited. Testnet only.

## How to run

Requirements: **Node 22.12+**. (Rust + Stellar CLI 30.0.1 only if you want to rebuild the contract.)

```bash
git clone https://github.com/gillardlogan/wharf-stellar.git && cd wharf-stellar/app
npm install
npm test            # offline unit tests
npm run setup       # fresh testnet keys + deploy 2 Wharf contracts → app/.env
npm run demo        # full on-chain story, prints every tx hash
npm start           # console at http://127.0.0.1:8787
```

Or all at once from the repo root: `./run-demo.sh`.

Environment variables (all written by `npm run setup`; none are real secrets — throwaway testnet keys):

| Variable | Meaning |
|---|---|
| `WHARF_ID` / `PARTNER_WHARF_ID` | the two deployed contracts |
| `ADMIN_SECRET`, `OPERATOR_SECRET`, `ATTESTER_SECRET`, `PAYER_SECRET` | testnet keys for each role and a demo customer |
| `KNOWN_CUSTOMERS` | IDs the watcher will credit (others are left for refund) |
| `RPC_URL` | optional, default `https://soroban-testnet.stellar.org` |
| `WATCH_START_LEDGER` | optional, ledger the watcher starts scanning from |
| `PORT`, `HOST` | console address, default `127.0.0.1:8787` |

Read-only mode: set only `WHARF_ID` (for example the reference deployment below) and run `npm start`; write buttons are hidden.

### Contract

```bash
cd contracts/wharf && cargo test          # 17 tests
cd ../.. && stellar contract build        # needs stellar-cli 30.x and the wasm32v1-none target
```

The committed `app/wasm/wharf.wasm` was built with `stellar contract build` (stellar-cli 30.0.1, rustc 1.100.1). sha256 `98abb960e16517ba8caa128d3c9ca814b7ca9e55ec45cbe1954403ac2cc2a473` — the same hash is the on-chain wasm hash of the deployments below.

## Testnet evidence

Source and history: https://github.com/gillardlogan/wharf-stellar (public).

See [docs/TESTNET_EVIDENCE.md](docs/TESTNET_EVIDENCE.md) for every contract ID and transaction hash with what it proves.

- Demo instance (merchant): [`CA7ITZC7MRUPDNAFSM6VIMVUE54KMSW5JNZFLI3ZV4M5APWYNZ3EU5YQ`](https://stellar.expert/explorer/testnet/contract/CA7ITZC7MRUPDNAFSM6VIMVUE54KMSW5JNZFLI3ZV4M5APWYNZ3EU5YQ)
- Demo instance (partner): [`CBELQDJSYQ6M2TZWDVKCSLCNACMQMBVCVRVUJXYMQ257G7DLMZMRLJ7R`](https://stellar.expert/explorer/testnet/contract/CBELQDJSYQ6M2TZWDVKCSLCNACMQMBVCVRVUJXYMQ257G7DLMZMRLJ7R)
- First deployment (via Stellar CLI): [`CDWBUYWBKW6LNOP7GUDGHSJR6OX6W6ZCJIRNJQMGY66T63WCL6W34T3C`](https://stellar.expert/explorer/testnet/contract/CDWBUYWBKW6LNOP7GUDGHSJR6OX6W6ZCJIRNJQMGY66T63WCL6W34T3C)

## Repository layout

```
contracts/wharf/src/lib.rs    contract
contracts/wharf/src/test.rs   contract tests
app/src/stellar.js            RPC, signing, ScVal and address helpers (W/M encode + inspect)
app/src/watcher.js            deposit watcher / attester
app/src/wharf.js              high-level contract calls
app/src/server.js             console server + JSON API
app/web/                      console UI (no build step)
app/scripts/setup.js, demo.js testnet setup and scripted demo
app/test/                     offline unit tests
docs/                         evidence, build log
```

## Built with AI assistance

This project was designed and written with the help of an AI coding assistant during the hackathon period (from 15 December 2026). All code is original to this repository apart from the open-source dependencies listed in `Cargo.toml` and `app/package.json` (soroban-sdk, @stellar/stellar-sdk), used under their licenses. Every claim above is backed by the tests and the testnet transactions listed.

## License

Apache-2.0. See [LICENSE](LICENSE).
