# ⚓ Wharf: one contract, a million deposit addresses, no memos

**Wharf gives every customer of a business their own Stellar deposit address on a single Soroban contract, using Protocol 30's muxed contract addresses (CAP-84, the `W…` strkey). Deposits become an on-chain customer ledger with guard rails: a credit must be backed by tokens the contract really holds, each deposit can be credited only once, and payouts are capped per token per day.**

**Live demo (testnet, no install, pay a customer from your browser): https://gillardlogan.github.io/wharf-stellar/** · [90-second video](docs/wharf-demo.mp4) · [testnet evidence](docs/TESTNET_EVIDENCE.md) · [security note](SECURITY.md)

![Wharf live demo: typing customer IDs gives each one its own W address on the same contract](docs/wharf-demo.gif)

Built for Stellar Hacks: Full Orbit (December 2026). **Testnet only. Not audited.** Built with AI assistance (see the end of this file).

## Try it in 60 seconds

1. **Open the [live demo](https://gillardlogan.github.io/wharf-stellar/)** and press **Run both payments** in "Memo vs W address". Your browser makes a throwaway testnet wallet (friendbot, free test XLM) and sends two real payments for customer 1001: one the old way, to a pooled account with the memo forgotten, which nobody can attribute; one to the customer's own W address, whose transfer event the page decodes to show `to_muxed_id = 1001`. A keeper (a GitHub Actions job running Wharf's watcher, checking every minute) credits it, and the page shows the credit when it lands.
   Or use **Pay as a customer**: send to a W address and watch the keeper credit it, or press **Pay via deposit()** to be credited in the same transaction with no keeper at all. The rest of the page reads the contracts straight from testnet: treasury, balances, per-token limits, recent events, a W-address generator and an address inspector.
2. **Run it yourself** (Node 22.12+, no Rust needed):
   ```bash
   git clone https://github.com/gillardlogan/wharf-stellar && cd wharf-stellar && ./run-demo.sh
   ```
   This installs, runs the tests, deploys two fresh Wharf contracts and a demo token to testnet with throwaway keys, and plays the whole story with a transaction link for every step. Then `cd app && npm start` opens the same UI as a console where every button is a real testnet transaction.

## The problem: memos lose money

Exchanges, payment processors, payroll apps and merchants hold funds for many customers in one place, so every incoming payment has to be matched to a customer. On Stellar that has meant a **memo**.

| | Memo deposit (today) | Wharf deposit (Protocol 30) |
|---|---|---|
| What the customer sends to | the business's one address **plus** a memo like `48213` | their own address `WA7I…D5FVAY` |
| Customer forgets or mistypes the memo | money lands with no owner; a support ticket, a manual search, sometimes a loss | nothing to forget: the customer ID **is** the address |
| Payment to an ID that isn't a customer | mixed into the pool | held as *unattributed* on-chain and refundable only to its sender |
| Paying several exchange users at once | impossible: one memo per transaction | one atomic batch to many `M…` and `W…` addresses |
| Who can check the books | only the business | anyone: `held = owed + unattributed` is readable on-chain |
| Funds held by | a classic account (no on-chain rules) | a smart contract with limits, pause and roles |

**Why muxed contract addresses fix it.** A `W…` address is a contract ID plus a 64-bit ID. A plain token transfer to it lands in the contract, and the network writes the ID into the transfer event (`to_muxed_id`). So one contract can hand out 2^64 distinct deposit addresses at no cost, and any wallet that can send to an address can pay one. Muxed **account** addresses (`M…`) did this only for classic accounts, so the treasury couldn't be a contract with its own rules. The [Bell upgrade guide](https://stellar.org/blog/developers/bell-protocol-30-upgrade-guide) asks exchanges and custodians to consider exactly this; Wharf is that, built end to end.

## Who it's for

- **Exchanges and custodians**: per-user deposit addresses without memos, held by a contract with on-chain limits.
- **Payment processors, merchants and invoicing apps**: one address per customer or per invoice, any Stellar asset.
- **Payroll and payout platforms**: one atomic batch can pay exchange users (`M…`) and other businesses' customers (`W…`).

## How it works

![How Wharf works: customers pay W addresses, the contract keeps an on-chain ledger with guard rails, a watcher credits deposits from transfer events, and the operator pays out to G, M or W addresses](docs/architecture.svg)

1. A customer sends any Stellar Asset Contract token to their `W…` address. The funds land in the Wharf contract; the transfer event carries `to_muxed_id`.
2. The **watcher** (`app/src/watcher.js`) reads those events and calls `credit(customer, token, amount, ref)`, where `ref` is derived from the event ID.
   **Or skip the watcher:** a contract-aware wallet or app calls `deposit(from, customer, token, amount)`, and Wharf moves the tokens and credits the customer in the same transaction. No attester, nothing to trust off-chain.
3. The contract accepts the credit only if it is **backed** (owed + amount ≤ tokens held) and the reference is **new**.
4. The **operator** pays customers out to any G, M, C or W address, singly or in atomic batches of up to 25, within a **per-token daily limit**. Deposits to unknown IDs can only be **refunded** to their sender, from the unattributed surplus, never from customer balances.

### Trust model (honest version)

A Soroban contract **cannot read events**, so something off-chain has to say "deposit X belongs to customer 1001". That is the attester role, the same trust an exchange already places in its own deposit scanner. Wharf makes it as weak as possible:

| Risk | What Wharf enforces on-chain |
|---|---|
| Attester credits money that never arrived | **Rejected (`Unbacked`)**: total owed can never exceed the tokens the contract holds. |
| Attester is down, slow or untrusted | Payers can use **`deposit()`**, which credits in the same transaction with no attester at all. |
| Attester or a restart credits the same deposit twice | **Rejected (`RefAlreadyUsed`)**: every credit names a 32-byte deposit reference, usable once. |
| Operator key stolen | Outflows capped by a **per-token daily limit** (`DailyLimitExceeded`); admin can **pause**. |
| Customer uses a wrong or unknown ID | Deposit stays **unattributed** and can be **refunded** (`refund_unattributed`), which also burns its reference. Customer balances can never fund a refund. |
| Attester misattributes a real deposit to the wrong customer | **Not prevented on-chain.** Anyone can audit it: each `credited` event carries the deposit reference, which maps to a public transfer event with its `to_muxed_id`. |

The invariant `held = owed + unattributed` (so `held ≥ owed`) is shown live in the UI and checked after every step of a randomised test of 2,000 operations.

## What's built (and what isn't)

**Working on testnet**

- **Contract** (`contracts/wharf`, Rust, soroban-sdk 30.0.0): roles (admin, operator, attester), backed and single-use `credit`, trustless `deposit` (pay and credit in one call, no attester), `payout` and atomic `batch_payout` to G/M/C/W, `move_balance`, `refund_unattributed`, per-token daily limits, pause, upgrade, views and typed events. Token-agnostic: any SAC or SEP-41 token.
- **Watcher** (`app/src/watcher.js`): reads SAC transfer events for several tokens, credits from `to_muxed_id`, scans in RPC-sized windows, survives restarts and lost state (the contract's `ref_used` check), recovers from an expired cursor.
- **Live site and console** (`app/ui` → `app/site`): one front end. Hosted, it reads contract views over RPC (so it doesn't depend on event history) and lets visitors pay customers from a throwaway browser wallet: to a W address, through `deposit()`, or the memo way for comparison. Under `npm start` it becomes the operator console: simulate deposits, payouts, CSV batches, internal moves, one-click refunds, deposit feed.
- **Keeper** (`npm run keeper`): runs the watcher against the reference deployment and credits W-address deposits. On GitHub Actions it runs as one long job that checks every minute for about 5 h 40 min and then starts its own next run (`.github/workflows/keeper-loop.yml`); an hourly schedule restarts that chain if it breaks, and a 5-minute scheduled pass (`keeper.yml`) is a second backstop. Its testnet-only attester key is a repository Actions secret, never in the repo.
- **Two tokens**: XLM and **TESTUSD**, a self-issued testnet asset wrapped as a Stellar Asset Contract (a stand-in for a stablecoin; it has no value). Each has its own daily limit.
- **Scripts**: `npm run setup` (fresh keys, two Wharfs, the demo token), `npm run demo` (the whole story; re-runnable, it first reconciles anything an interrupted run left behind), `npm run add-token`, `npm run refresh` (fresh activity on an existing deployment, same contract IDs), `npm run upgrade` (upgrade the deployed contracts to the committed wasm).

**Not done, or limited**

- On the hosted site, visitors pay from a throwaway testnet wallet kept in the browser's local storage; connecting a real wallet extension isn't wired in. Operator actions (payouts, batches, refunds) run only in the local console.
- The keeper runs on GitHub Actions. If the loop stops and GitHub's scheduler is slow to restart it (scheduled jobs can start late or be skipped under load), a W-address credit waits until the next run. The money is safe in the contract meanwhile, and `deposit()` never waits.
- The console signs with **testnet keys from `app/.env`**; there is no wallet or multisig signing for operator actions yet.
- The watcher keeps its own state in `app/data/*.json`. RPC only serves about 7 days of events, so production would pair it with an indexer (the contract's `ref_used` check already makes catch-up safe).
- The live site's "Contract activity" list shows only what the RPC still retains (about 7 days). Balances and limits never depend on it. `npm run refresh` adds fresh activity shortly before judging, without changing the contracts.
- Customer registry is an allow-list (`KNOWN_CUSTOMERS`). Not audited. Testnet only.

## How to run

Requirements: **Node 22.12+**. To rebuild or test the contract: **Rust 1.91 or newer** (soroban-sdk 30 requires it). `rust-toolchain.toml` pins **1.100.1**, the toolchain that built the committed wasm, and rustup installs it automatically.

```bash
cd app
npm install
npm test            # 41 offline tests: API, watcher, keeper-facing payment helpers, UI renderers, addresses
npm run setup       # fresh testnet keys, 2 Wharf contracts, TESTUSD → app/.env
npm run demo        # the whole story on-chain, every tx hash printed (safe to run again)
npm start           # console at http://127.0.0.1:8787
npm run build       # rebuild the static site into app/site
```

Contract:

```bash
cargo test                  # 22 tests: 21 unit tests + a randomised invariant test
stellar contract build      # stellar-cli 30.x; output target/wasm32v1-none/release/wharf.wasm
```

The committed `app/wasm/wharf.wasm` has sha256 `6c3a38d5a804b1ed6d8616371e81b30a2b9bcbe3d6f01c3c8a8a7de60de39baa`, which is also the on-chain wasm hash of the reference deployments below (upgraded in place on 15 Dec 2026 to add `deposit()` with `npm run upgrade`). Rebuilding with the pinned toolchain gives the same hash.

Environment variables are listed in [`app/.env.example`](app/.env.example). `npm run setup` writes them all; the secrets are throwaway testnet keys, and `app/.env` is git-ignored. For a read-only console, set only `WHARF_ID`.

**Testnet resets and redeploying.** Stellar testnet is reset from time to time, which wipes every contract. If the live site shows errors after a reset, `npm run setup -- --force && npm run demo` redeploys everything in about two minutes; update `app/ui/config.json` with the new contract IDs and `npm run build`.

## Testnet evidence

Every contract ID and transaction, with what it proves: [docs/TESTNET_EVIDENCE.md](docs/TESTNET_EVIDENCE.md).

- Reference merchant Wharf: [`CA7ITZC7…EU5YQ`](https://stellar.expert/explorer/testnet/contract/CA7ITZC7MRUPDNAFSM6VIMVUE54KMSW5JNZFLI3ZV4M5APWYNZ3EU5YQ) · partner Wharf: [`CBELQDJS…LJ7R`](https://stellar.expert/explorer/testnet/contract/CBELQDJSYQ6M2TZWDVKCSLCNACMQMBVCVRVUJXYMQ257G7DLMZMRLJ7R)
- TESTUSD Stellar Asset Contract: [`CDGJTTJ5…BIIMAZZ`](https://stellar.expert/explorer/testnet/contract/CDGJTTJ5ZDNY6SSCTNGGA3ABM2P7Q3Z4NFIISKGPWF7ADTCJ6BIIMAZZ)

## Repository layout

```
contracts/wharf/src/lib.rs        contract
contracts/wharf/src/test.rs       unit tests
contracts/wharf/src/prop_test.rs  randomised invariant test
app/src/core.js                   browser-safe helpers: W/M addresses, ScVal, views, event windows
app/src/stellar.js                Node side: RPC client, signing, submit
app/src/watcher.js                deposit watcher / attester
app/src/api.js, server.js         console JSON API and HTTP server
app/ui/                           front end source (bundled to app/site/ by npm run build)
app/site/                         built static site: hosted demo and console UI
app/scripts/                      setup, demo, add-token, build-site
app/test/                         offline tests (node --test)
scripts/secret-scan.sh            run before every push
docs/                             evidence, architecture diagram, build log, video
```

## Built with AI assistance

This project was designed and written with the help of an AI coding assistant during the hackathon period (from 15 December 2026). All code is original to this repository apart from the open-source dependencies listed in `Cargo.toml` and `app/package.json`, used under their licenses. Every claim above is backed by the tests and the testnet transactions listed.

## License

Apache-2.0. See [LICENSE](LICENSE).
