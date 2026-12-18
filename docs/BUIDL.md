# Wharf: DoraHacks BUIDL copy

Text for the Stellar Hacks: Full Orbit submission. Logan pastes it in himself.

## Name

Wharf

## One-line pitch

One contract, a million deposit addresses, no memos: every customer gets their own Stellar W address, deposits become an on-chain ledger with guard rails, `settle()` pays customers at other businesses atomically, and anyone can run `prove_reserves()`.

## Links

- Live demo (testnet, nothing to install; pay a customer from a throwaway browser wallet): https://gillardlogan.github.io/wharf-stellar/
- Source code: https://github.com/gillardlogan/wharf-stellar
- 74-second narrated video (plain-English ElevenLabs voice-over, music bed, burned-in captions in a bottom bar): https://github.com/gillardlogan/wharf-stellar/blob/main/docs/wharf-demo.mp4 ([timestamped transcript](https://github.com/gillardlogan/wharf-stellar/blob/main/docs/VIDEO_TRANSCRIPT.md))
- Testnet evidence: https://github.com/gillardlogan/wharf-stellar/blob/main/docs/TESTNET_EVIDENCE.md
- On-chain features (settle, proof of reserves, owners): https://github.com/gillardlogan/wharf-stellar/blob/main/docs/ONCHAIN.md
- Integrate in 10 lines: https://github.com/gillardlogan/wharf-stellar/blob/main/docs/INTEGRATION.md · [`@wharf/core` SDK](https://github.com/gillardlogan/wharf-stellar/tree/main/packages/core)
- Reproducible wasm release & build provenance attestation (`v0.3.0`): https://github.com/gillardlogan/wharf-stellar/releases/tag/v0.3.0

## The problem

> "[A] smart account that holds customer balances has no way to tell incoming payments apart, which has meant one contract per customer. That works for ten customers. It doesn't work for a million."
> — Stellar, [Introducing Bell: Protocol 30 on Stellar](https://stellar.org/blog/developers/introducing-bell-protocol-30-on-stellar)

Wharf is built for the businesses that line describes: **exchanges, custodians and anchors that hold pooled customer funds**. Two more lines from Stellar's docs set out what they are stuck with today:

- Payments from smart-wallet (contract) accounts can't carry a memo: "This kind of transaction doesn’t allow for the ‘memo’ field to be used" ([Sending and receiving with contract accounts](https://developers.stellar.org/docs/build/guides/transactions/send-and-receive-c-accounts)).
- A pooled account gives up the ledger's guarantees: "You can no longer rely on the Stellar ledger to accumulate value, handle errors and atomicity, or manage transactions on an account-by-account basis" ([Pooled accounts: muxed accounts and memos](https://developers.stellar.org/docs/build/guides/transactions/pooled-accounts-muxed-accounts-memos)).

Wharf puts the per-customer ledger back on-chain, in one contract, with one free W address per customer.

**Concrete exchange/anchor example (cited Stellar numbers):** For a regional USDC anchor or exchange with 100,000 customers, deploying one classic account per customer requires 1.0 XLM (two base reserves) plus 0.5 XLM for the USDC trustline = **150,000 XLM locked** in minimum balances ([Lumens: minimum balance](https://developers.stellar.org/docs/learn/fundamentals/lumens)). Using a single pooled account with memos avoids those reserves, but smart-contract senders cannot attach memos at all and every forgotten memo strands customer funds for manual recovery ([LOBSTR forgotten memo support](https://lobstr.freshdesk.com/support/solutions/articles/151000001167-i-forgot-to-specify-memo-for-transaction); [SDF: Help! I forgot my Stellar memo](https://medium.com/stellar-community/help-i-forgot-my-stellar-memo-d62b3cc9c2f7)). Wharf needs one contract, 0 XLM in per-customer base reserves, and computes every customer's `W…` address offline.

Exchanges, custodians, payment processors and payroll apps hold funds for many customers in one place, so every incoming payment has to be matched to a customer. On Stellar that has meant a memo. Customers forget or mistype memos, and the money arrives with no owner: a support ticket, a manual search, sometimes a loss. A memo also can't do more than label one transaction. Paying several exchange users at once isn't possible, and only the business can see how the pooled funds are split.

## The solution

Wharf gives every customer their own deposit address on a single Soroban contract. The customer ID *is* the address, so there is no memo to forget. The contract keeps an on-chain customer ledger with rules it enforces itself:

- **`settle()`**: one atomic transaction pays customers at *other* Wharf-using businesses and credits them there, through each destination's own `deposit()`. Every leg lands or none does.
- **`prove_reserves()`**: anyone, with no key, can check held ≥ owed for every token; the result is emitted with the head of a sha256 journal of every balance change, so outsiders can rebuild each customer's balance.
- **Customer owners**: an owner key (co-signed when bound) can withdraw its own balance, lock out the operator, move to another Wharf, and withdraw even if the contract stays paused for 7 days.
- A credit must be **backed**: the contract never owes customers more than the tokens it holds.
- Each deposit can be credited **only once**, even if the watcher restarts or replays.
- Payouts are capped by a **per-token daily limit**, so a stolen operator key can't drain the treasury in one go.
- Payers that can call a contract use **`deposit()`** and are credited in the same transaction, with nothing off-chain to trust.
- A deposit to an unknown ID stays **unattributed** and can only be refunded to its sender, never taken from customer balances.
- One **atomic batch** (up to 25 lines) can pay exchange users (`M…`) and other businesses' customers (`W…`) together.
- Anyone can check the books: `held = owed + unattributed` is readable on-chain and shown live in the demo.

## How it uses Protocol 30 / CAP-84

Protocol 30 (Bell) adds muxed contract addresses: a `W…` strkey holding a contract ID plus a 64-bit ID. A plain Stellar Asset Contract transfer to a `W…` address lands in the contract, and the network writes the ID into the transfer event as `to_muxed_id`. Wharf uses the contract ID for the business and the 64-bit ID for the customer, so one contract can hand out up to 2^64 deposit addresses at no extra cost, and any wallet that can send to an address can pay one. Muxed account addresses (`M…`) did this only for classic accounts, so the treasury couldn't be a contract with its own rules.

A Soroban contract can't read events, so for plain-wallet payments an off-chain watcher reads the transfer events and calls `credit(customer, token, amount, ref)`, where `ref` is derived from the event ID. The contract then applies the backing and single-use checks. Contract-aware wallets and apps can skip the watcher entirely: `deposit(from, customer, token, amount)` moves the tokens and credits the customer in the same transaction, with no attester. The Bell upgrade guide asks exchanges and custodians to consider muxed contract addresses for exactly this; Wharf builds it end to end.

## What's built

- **Contract** (Rust, soroban-sdk 30.0.0): `settle()`, `prove_reserves()` and `reconcile()` with a balance journal; customer owners and locks; admin, operator and attester roles; backed, single-use `credit`; trustless `deposit` that pays and credits in one call; `payout` and atomic `batch_payout` to G, M, C or W addresses; `move_balance`; `refund_unattributed`; per-token daily limits; pause; upgrade. Works with any Stellar Asset Contract or SEP-41 token.
- **Watcher** (Node.js): follows transfer events for up to four tokens, credits from `to_muxed_id`, scans in RPC-sized windows, and recovers from restarts and expired cursors.
- **Live demo and console**: one static front end on GitHub Pages reading all three reference Wharfs (Merchant, Partner, Harbour) straight from testnet RPC. Visitors can:
  - Run the **"Run two businesses in your browser" sandbox**: a throwaway testnet key deploys two fresh Wharf contracts (Business A & Business B) from wasm `744cfca4`, enables XLM on both, runs `deposit()`, atomic cross-business `settle()` to two customers at Business B, and `prove_reserves()` on both, then recomputes both SHA-256 journal heads in-browser (~44 s, 8 real testnet txs with explorer links, zero keeper).
  - Inspect the **all-3-Wharfs browser journal verifier**: on load, the browser simulates `prove_reserves()` on Merchant, Partner and Harbour and independently replays each SHA-256 balance journal from the committed snapshot (`app/ui/journal-snapshot.json`) plus live RPC events (also runnable locally via `npm run verify-journal` or `--offline`).
  - **Pay as a customer**: defaults to **Pay via `deposit()` · instant** (no keeper), with **Send to their W address** (credited by the hourly keeper) and **Pay from your wallet** via Stellar Wallets Kit (Varial/Freighter, xBull, Albedo, LOBSTR, Hana, Rabet on Testnet).
  - Inspect customer `2001`'s co-signed owner key and `locked` status, run the one-click **Memo vs W address** comparison, or run `npm start` locally for the full operator console.
- **Keeper**: an about-hourly scheduled GitHub Actions job (`keeper.yml`, which may start late; gaps occasionally reach ~2 hours) runs the watcher and credits W-address deposits using a testnet-only attester key stored as an Actions secret. The live page pays through `deposit()` by default, which needs no keeper.
- **Two tokens**: XLM and TESTUSD, a self-issued testnet asset wrapped as a Stellar Asset Contract (a stand-in for a stablecoin, with no value). Each token has its own daily limit, and one customer address receives both.
- **Tests and CI**: 37 Rust tests (unit tests, tests of the on-chain features, and a randomised invariant test checking `held >= owed`) and 54 offline JavaScript tests + 4 `@wharf/core` SDK tests (with `npm pack --dry-run`), plus a browser smoke test of the built site against a stubbed RPC. GitHub Actions runs them, checks the committed site bundle and runs a secret scan.

## Tech stack

Rust and soroban-sdk 30 (wasm32v1-none), Stellar CLI 30, Node.js 22 with @stellar/stellar-sdk 17, Stellar RPC `getEvents` and `simulateTransaction`, esbuild for the static site, GitHub Pages and GitHub Actions.

## Testnet contracts

| Contract | ID |
|---|---|
| Merchant Wharf (shown in the live demo) | `CA7ITZC7MRUPDNAFSM6VIMVUE54KMSW5JNZFLI3ZV4M5APWYNZ3EU5YQ` |
| Partner Wharf (receives a W payout) | `CBELQDJSYQ6M2TZWDVKCSLCNACMQMBVCVRVUJXYMQ257G7DLMZMRLJ7R` |
| Harbour Wharf (third business, receives cross-Wharf settle() legs) | `CCFGZH2FHFYD6FBAYCZIX76K33MC3TMCQVV7PALIAGY72WBSDX6KTR25` |
| TESTUSD Stellar Asset Contract | `CDGJTTJ5ZDNY6SSCTNGGA3ABM2P7Q3Z4NFIISKGPWF7ADTCJ6BIIMAZZ` |
| Native XLM Stellar Asset Contract | `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC` |

Example deposit address (customer 1001 on the merchant contract): `WA7ITZC7MRUPDNAFSM6VIMVUE54KMSW5JNZFLI3ZV4M5APWYNZ3EUAAAAAAAAAAD5FVAY`

The deployed wasm hash is `744cfca41f02d2419ebeec8d078805760b3f944bf5c20a0a649bb87b0bdaabd0` on all three reference contracts, the same as the committed `app/wasm/wharf.wasm` (merchant and partner were upgraded in place, keeping their IDs and history).

## Limitations (honest)

- **Testnet only. Not audited.** See SECURITY.md.
- For W-address payments from plain wallets, the attester is trusted not to credit a real deposit to the *wrong* customer (`deposit()` payments don't need it). The contract stops it from crediting money that never arrived or crediting a deposit twice, and every credit can be audited against the public transfer event, but misattribution isn't prevented on-chain.
- On the hosted demo, visitors can pay from a throwaway browser wallet OR connect Varial (formerly Freighter), xBull, Albedo, LOBSTR, Hana or Rabet via Stellar Wallets Kit (set to Testnet). The wallet picker modal and a declined-signature flow are verified in Playwright CI; end-to-end signing through a live browser extension has not been captured in headless CI. Operator actions run only in the local console.
- The hosted keeper is an about-hourly scheduled GitHub Actions job (GitHub may start it late; gaps occasionally reach ~2 hours), so a plain W-address payment can wait up to ~2 hours for its credit; the money is safe in the contract meanwhile, and `deposit()` never waits.
- The console signs with throwaway testnet keys in `app/.env`; there is no wallet or multisig signing yet.
- The RPC keeps about 7 days of events. The live demo's balances and limits don't depend on events, but its "Contract activity" list empties if nothing happens for a week. `npm run refresh` adds fresh activity without changing the contracts.
- The customer list the watcher credits is an allow-list in configuration.

## Built with AI assistance

Wharf was designed and written with the help of an AI coding assistant during the hackathon period. All code is original to the repository apart from its open-source dependencies. Claims are backed by the tests and the testnet transactions listed in the evidence document.

## License

Apache-2.0

## Cover image

![Wharf cover: One contract. Unlimited deposit addresses.](img/cover.png)

`docs/img/cover.png` (1280×640) is the ready-to-upload DoraHacks BUIDL cover image.
