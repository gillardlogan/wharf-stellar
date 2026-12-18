# ⚓ Wharf: one contract, a million deposit addresses, no memos

**Wharf gives every customer of a business their own Stellar deposit address on a single Soroban contract, using Protocol 30's muxed contract addresses (CAP-84, the `W…` strkey). Deposits become an on-chain customer ledger with guard rails: a credit must be backed by tokens the contract really holds, each deposit can be credited only once, and payouts are capped per token per day.**

> "[A] smart account that holds customer balances has no way to tell incoming payments apart, which has meant one contract per customer. That works for ten customers. It doesn't work for a million."
> — Stellar, [Introducing Bell: Protocol 30 on Stellar](https://stellar.org/blog/developers/introducing-bell-protocol-30-on-stellar)

Wharf is built for the businesses that line describes: **exchanges, custodians and anchors that hold pooled customer funds**. Two more lines from Stellar's docs set out what they are stuck with today:

- Payments from smart-wallet (contract) accounts can't carry a memo: "This kind of transaction doesn’t allow for the ‘memo’ field to be used" ([Sending and receiving with contract accounts](https://developers.stellar.org/docs/build/guides/transactions/send-and-receive-c-accounts)).
- A pooled account gives up the ledger's guarantees: "You can no longer rely on the Stellar ledger to accumulate value, handle errors and atomicity, or manage transactions on an account-by-account basis" ([Pooled accounts: muxed accounts and memos](https://developers.stellar.org/docs/build/guides/transactions/pooled-accounts-muxed-accounts-memos)).

Wharf puts the per-customer ledger back on-chain, in one contract, with one free W address per customer, and adds two things a pooled account can't do ([ONCHAIN.md](docs/ONCHAIN.md)):

- **`settle()`: one atomic payment across businesses.** One transaction, one operator signature, up to 10 legs: each leg debits a customer here and credits a customer at *another* Wharf (another business) through that Wharf's own `deposit()`. Every leg lands, credited, or none does. [Testnet tx](docs/TESTNET_EVIDENCE.md#owner-withdrawal-cross-wharf-settlement-and-proof-of-reserves-branch-featonchain-15-dec-2026-about-16351650-nzdt).
- **`prove_reserves()`: anyone can check the books.** No key needed. For every token it checks held ≥ owed, records the result and emits it with the head of a sha256 journal of every balance change, so an outsider can replay the events and rebuild every customer's balance.

**Live demo (testnet, no install, pay a customer from your browser): https://gillardlogan.github.io/wharf-stellar/** · [74-second narrated video, ElevenLabs voice-over](docs/wharf-demo.mp4) ([transcript](docs/VIDEO_TRANSCRIPT.md)) · [testnet evidence](docs/TESTNET_EVIDENCE.md) · [on-chain features](docs/ONCHAIN.md) · [integrate in 10 lines](docs/INTEGRATION.md) · [security note](SECURITY.md) · [`@wharf/core`](packages/core) · [attested release `v0.3.0`](https://github.com/gillardlogan/wharf-stellar/releases/tag/v0.3.0)

![Wharf cover: One contract. Unlimited deposit addresses. 150,000 XLM locked in base reserves for 100,000 accounts versus 0 XLM per-customer reserve with Wharf](docs/img/cover.png)

<sub>Cover image for the DoraHacks BUIDL: [`docs/img/cover.png`](docs/img/cover.png) (1280×640), ready to upload.</sub>

![Wharf live demo: two-business testnet sandbox deploying Business A & B, atomic settle(), prove_reserves(), and customer 2001 owner lock](docs/wharf-demo.gif)

Built for Stellar Hacks: Full Orbit (December 2026). **Testnet only. Not audited.** Built with AI assistance (see the end of this file).

## Try it in 60 seconds

1. **Open the [live demo](https://gillardlogan.github.io/wharf-stellar/)** and press **Run both payments** in "Memo vs W address". Your browser makes a throwaway testnet wallet (friendbot, free test XLM) and sends two real payments for customer 1001: one the old way, to a pooled account with the memo forgotten, which nobody can attribute; one to the customer's own W address, whose transfer event the page decodes to show `to_muxed_id = 1001`. A keeper (Wharf's watcher, run as an hourly GitHub Actions job) credits it later, and the page shows the credit when it lands.
   Or use **Pay as a customer**: the default button, **Pay via deposit()**, credits the customer in the same transaction with no keeper at all; **Send to their W address** makes the plain transfer any wallet can make, which the hourly keeper credits later. The rest of the page reads the contracts straight from testnet: treasury, balances, per-token limits, recent events, a W-address generator and an address inspector.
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

- **Exchanges, custodians and anchors** (the main user): per-user deposit addresses without memos, held by a contract with on-chain limits.
- **Payment processors, merchants and invoicing apps**: one address per customer or per invoice, any Stellar asset.
- **Payroll and payout platforms**: one atomic batch can pay exchange users (`M…`) and other businesses' customers (`W…`).

**A worked example.** An exchange has 100,000 customers depositing USDC.
- *One classic account per customer:* each account must keep "a minimum balance of two base reserves (currently 1 XLM)", plus another base reserve (0.5 XLM) for its USDC trustline ([Lumens: minimum balance](https://developers.stellar.org/docs/learn/fundamentals/lumens)). That is 1.5 XLM × 100,000 = **150,000 XLM locked** in reserves, and 100,000 keys to manage.
- *One pooled account plus memos:* no per-user reserves, but smart-wallet (contract) senders cannot include a memo at all ([C-accounts guide](https://developers.stellar.org/docs/build/guides/transactions/send-and-receive-c-accounts)), every forgotten memo strands the deposit for manual recovery ([LOBSTR memo support](https://lobstr.freshdesk.com/support/solutions/articles/151000001167-i-forgot-to-specify-memo-for-transaction); [SDF: Help! I forgot my Stellar memo](https://medium.com/stellar-community/help-i-forgot-my-stellar-memo-d62b3cc9c2f7)), and the customer split lives only in the exchange's private database.
- *Wharf:* one contract. Customer 48213's address is `depositAddress(contractId, 48213n)`, computed offline, with nothing to create or fund. Each customer balance is one entry in the contract's storage (it pays normal Soroban storage rent), and anyone can check `held = owed + unattributed` for every token.

## How Wharf compares

At least eight other Full Orbit entries use W addresses, and the hackathon's own ideas list suggests the idea, so what matters is what each one does with it. This table comes from reading each public repository on 15 Dec 2026 (commit in brackets). A dash means we did not find it in that repo's contract or README. Corrections are welcome.

| Entry | A W address is per | Pay by contract call | Plain W transfers booked on-chain | Per-customer balances in the contract | Hosted demo | Rust tests | Stands out for |
|---|---|---|---|---|---|---|---|
| **Wharf** | customer | `deposit()` (enabled tokens) | `credit()` by the keeper; contract checks it is backed and not already credited | yes, enabled tokens (up to 10; unregistered rejected) | yes: default `deposit()` instant (no keeper), W address (hourly keeper), 2-business sandbox, browser journal verifier | 37 | atomic cross-business `settle()` that credits each destination (and verifies tokens left); `prove_reserves()` anyone can run, over every owed token, committing to a sha256 journal (`npm run verify-journal`); owner withdrawals and locks; daily payout limits |
| [Inlet](https://github.com/nurettebayosa/inlet) (7d28b90) | invoice (one vault per freelancer) | `pay()` | `record_external()` by the owner; checks the vault holds the unbooked amount | per invoice | yes (passkey sign-up, /try split screen) | 27 | freelancer invoicing, passkeys and sponsored fees, receipts |
| [Doorbell](https://github.com/Xclusivkhodes/doorbell) (499f010) | sub-account | `deposit()` | `credit()` by allow-listed keepers, with quarantine | yes | yes (dashboard, pay page, 5-minute keeper) | 60 | per-customer rules (save, split, lock, sweep), owner withdrawals, ML-DSA-65 recovery key |
| [MuxPay](https://github.com/memekt511-a11y/muxpay) (f1bf438) | customer | `deposit()` | `credit_external()` by the operator | yes | – | 10 | customer-owner `withdraw()`, `reconcile()` |
| [Counterfoil](https://github.com/promptbiblejp/counterfoil) (9157a57) | invoice | – | `record()` by a recorder, under contract rules | per invoice | [dashboard](https://promptbiblejp.github.io/counterfoil/) | 13 | hash-chained books with a keyless verifier; anyone can send stray deposits back |
| [Landfall](https://github.com/angelraph/landfall) (68d8cfe) | invoice | `pay()` | `attribute()` by the operator | per invoice | [yes](https://landfall-tau.vercel.app) | 23 | pay from other chains via Circle CCTP, refunds to the payer's chain |
| [Memoless](https://github.com/Eras256/memoless) (1cd781a) | invoice | – | – (off-chain reconciler) | per invoice | [yes](https://eras256.github.io/memoless/) | 15 | invoices with cancel and refund |
| [MuxOrbit](https://github.com/ragna999/muxorbit) (79e90b9) | invoice | – | – (off-chain) | – | [yes](https://muxorbit.vercel.app) | 3 | partial payments, HMAC-signed webhooks, fulfil-once store demo |
| [Lattis](https://github.com/cecon123/lattis) (b28a1ca) | channel | `deposit_muxed()` | – | routed totals per channel | [yes](https://cecon123.github.io/lattis/) | 8 | post-quantum hybrid (ML-DSA-65 + Ed25519) treasury |

Where Wharf is strongest: a business-wide customer ledger across tokens with treasury-level guard rails, both pay-in paths proven on testnet, and two things we did not find in any other entry: a `settle()` that pays customers of *other* Wharf-using businesses and credits them in the same transaction, and a permissionless `prove_reserves()` that covers every token and commits to a hash of every balance change. Doorbell and MuxPay also expose liabilities (`liabilities()`, `reconcile()`) and customer-owner withdrawals; Wharf's owners must be co-signed and can lock out the operator (details in [ONCHAIN.md](docs/ONCHAIN.md)). Where others are ahead: Inlet's invoicing product and passkey onboarding, Doorbell's per-customer rules and post-quantum recovery, and Landfall's cross-chain pay-in.

## Screenshots

All screenshots are the live site against Stellar testnet (no mock data; wallet signing itself is tested in CI with a Playwright mock wallet and the real Stellar Wallets Kit picker modal, since headless Chromium has no wallet extension installed).

| | |
|---|---|
| ![All-3-Wharfs browser journal verifier and completed two-business sandbox](docs/img/reserves-and-sandbox.png) | ![Pay via deposit() default button and Stellar Wallets Kit Connect Wallet modal](docs/img/wallet-pay.png) |
| **Proof of reserves & 2-business sandbox:** all 3 Wharfs simulated + SHA-256 journals recomputed in-browser; two fresh Wharfs deployed, settled atomically and proved solvent in 44 s with zero keeper. | **Pay from your wallet:** `deposit()` is the default instant button; **Pay from your wallet** opens Stellar Wallets Kit (Varial/Freighter, xBull, Albedo, LOBSTR, Hana). |
| ![Merchant customers table showing customer 2001 bound owner and locked badge](docs/img/customers-owner-lock.png) | ![Memo forgotten on the left stays unattributed; the W-address payment on the right is credited](docs/img/memo-vs-w.png) |
| **Customer self-custody:** customer 2001 shows its co-signed owner key and `locked` status, blocking operator outflows. | **Memo vs W address:** the same customer pays twice; only the W payment finds its owner. |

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

- **Contract** (`contracts/wharf`, Rust, soroban-sdk 30.0.0): cross-Wharf `settle()`, permissionless `prove_reserves()` and `reconcile()` with a balance journal, customer owners (`bind_owner`, `withdraw`, `set_locked`, `withdraw_to_wharf`, a 7-day pause escape hatch), roles (admin, operator, attester), backed and single-use `credit`, trustless `deposit` (pay and credit in one call, no attester), `payout` and atomic `batch_payout` to G/M/C/W, `move_balance`, `refund_unattributed`, per-token daily limits, pause, upgrade, views and typed events. Token-agnostic: any SAC or SEP-41 token.
- **Watcher** (`app/src/watcher.js`): reads SAC transfer events for several tokens, credits from `to_muxed_id`, scans in RPC-sized windows, survives restarts and lost state (the contract's `ref_used` check), recovers from an expired cursor.
- **Live site and console** (`app/ui` → `app/site`): one front end. Hosted, it reads contract views over RPC (so it doesn't depend on event history) and lets visitors pay customers from a throwaway browser wallet: to a W address, through `deposit()`, or the memo way for comparison. Under `npm start` it becomes the operator console: simulate deposits, payouts, CSV batches, internal moves, one-click refunds, deposit feed.
- **Keeper** (`npm run keeper`): runs the watcher against the reference deployment and credits W-address deposits. On GitHub it is a short scheduled job (`.github/workflows/keeper.yml`, once an hour, and GitHub may start it late). Its testnet-only attester key is a repository Actions secret, never in the repo. The live page pays through `deposit()` by default, which needs no keeper.
- **Two tokens**: XLM and **TESTUSD**, a self-issued testnet asset wrapped as a Stellar Asset Contract (a stand-in for a stablecoin; it has no value). Each has its own daily limit.
- **Scripts**: `npm run setup` (fresh keys, two Wharfs, the demo token), `npm run demo` (the whole story; re-runnable, it first reconciles anything an interrupted run left behind), `npm run add-token`, `npm run refresh` (fresh activity on an existing deployment, same contract IDs), `npm run upgrade` (upgrade the deployed contracts to the committed wasm).

**Not done, or limited**

- On the hosted site, visitors can pay from a throwaway testnet wallet kept in the browser's local storage OR click **Pay from your wallet** to connect Varial (formerly Freighter), xBull, Albedo, LOBSTR, Hana or Rabet via Stellar Wallets Kit (set to Testnet). The wallet picker modal and a declined-signature flow are verified in Playwright CI; end-to-end signing through a live browser extension has not been captured in headless CI. Operator actions (payouts, batches, refunds) run only in the local console.
- The hosted keeper is an about-hourly scheduled GitHub Actions job that may start late (observed schedule gaps occasionally reach ~2 hours), so a plain W-address payment from the live page can wait up to ~2 hours to be credited (the money is safe in the contract meanwhile). `deposit()` never waits. On 15 Dec we briefly ran the keeper as a self-restarting all-day Actions job; we stopped it the same day because that is not what GitHub Actions is for.
- The console signs with **testnet keys from `app/.env`**; there is no wallet or multisig signing for operator actions yet.
- The watcher keeps its own state in `app/data/*.json`. RPC only serves about 7 days of events, so production would pair it with an indexer (the contract's `ref_used` check already makes catch-up safe).
- The live site's "Contract activity" list shows only what the RPC still retains (about 7 days). Balances and limits never depend on it. `npm run refresh` adds fresh activity shortly before judging, without changing the contracts.
- Customer registry is an allow-list (`KNOWN_CUSTOMERS`). Not audited. Testnet only.

## How to run

Requirements: **Node 22.12+**. To rebuild or test the contract: **Rust 1.91 or newer** (soroban-sdk 30 requires it). `rust-toolchain.toml` pins **1.100.1**, the toolchain that built the committed wasm, and rustup installs it automatically.

```bash
cd app
npm install
npm test            # 54 offline tests: API, watcher, journal verifier, payment helpers, UI renderers, addresses
npm run verify-journal   # replay all 3 Wharfs' sha256 journals against testnet (or -- --offline)
npm run test:e2e    # browser smoke test: the built site in headless Chromium against a stubbed RPC
npm run setup       # fresh testnet keys, 2 Wharf contracts, TESTUSD → app/.env
npm run demo        # the whole story on-chain, every tx hash printed (safe to run again)
npm start           # console at http://127.0.0.1:8787
npm run build       # rebuild the static site into app/site
```

Contract:

```bash
cargo test                  # 37 tests: unit tests, on-chain feature tests and a randomised invariant test
stellar contract build      # stellar-cli 30.x; output target/wasm32v1-none/release/wharf.wasm
```

The committed `app/wasm/wharf.wasm` has sha256 `744cfca41f02d2419ebeec8d078805760b3f944bf5c20a0a649bb87b0bdaabd0`, which is also the on-chain wasm hash of all three reference deployments below (merchant and partner were upgraded in place on 15 Dec 2026; history in [TESTNET_EVIDENCE.md](docs/TESTNET_EVIDENCE.md)). `rust-toolchain.toml` pins the toolchain that built it. Release [`v0.3.0`](https://github.com/gillardlogan/wharf-stellar/releases/tag/v0.3.0) attaches the reproducibly built `wharf.wasm` with a GitHub build provenance attestation (`gh attestation verify app/wasm/wharf.wasm -R gillardlogan/wharf-stellar`).

Environment variables are listed in [`app/.env.example`](app/.env.example). `npm run setup` writes them all; the secrets are throwaway testnet keys, and `app/.env` is git-ignored. For a read-only console, set only `WHARF_ID`.

**Testnet resets and redeploying.** Stellar testnet is reset from time to time, which wipes every contract. If the live site shows errors after a reset, `npm run setup -- --force && npm run demo` redeploys everything in about two minutes; update `app/ui/config.json` with the new contract IDs and `npm run build`.

## Testnet evidence

Every contract ID and transaction, with what it proves: [docs/TESTNET_EVIDENCE.md](docs/TESTNET_EVIDENCE.md).

- Reference merchant Wharf: [`CA7ITZC7…EU5YQ`](https://stellar.expert/explorer/testnet/contract/CA7ITZC7MRUPDNAFSM6VIMVUE54KMSW5JNZFLI3ZV4M5APWYNZ3EU5YQ) · partner Wharf: [`CBELQDJS…LJ7R`](https://stellar.expert/explorer/testnet/contract/CBELQDJSYQ6M2TZWDVKCSLCNACMQMBVCVRVUJXYMQ257G7DLMZMRLJ7R) · harbour Wharf: [`CCFGZH2F…TR25`](https://stellar.expert/explorer/testnet/contract/CCFGZH2FHFYD6FBAYCZIX76K33MC3TMCQVV7PALIAGY72WBSDX6KTR25)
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
