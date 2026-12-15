# Wharf: DoraHacks BUIDL copy

Text for the Stellar Hacks: Full Orbit submission. Logan pastes it in himself.

## Name

Wharf

## One-line pitch

One contract, a million deposit addresses, no memos: every customer gets their own Stellar W address, and deposits become an on-chain ledger with guard rails.

## Links

- Live demo (testnet, read-only, nothing to install): https://gillardlogan.github.io/wharf-stellar/
- Source code: https://github.com/gillardlogan/wharf-stellar
- 90-second video: https://github.com/gillardlogan/wharf-stellar/blob/main/docs/wharf-demo.mp4
- Testnet evidence: https://github.com/gillardlogan/wharf-stellar/blob/main/docs/TESTNET_EVIDENCE.md

## The problem

Exchanges, custodians, payment processors and payroll apps hold funds for many customers in one place, so every incoming payment has to be matched to a customer. On Stellar that has meant a memo. Customers forget or mistype memos, and the money arrives with no owner: a support ticket, a manual search, sometimes a loss. A memo also can't do more than label one transaction. Paying several exchange users at once isn't possible, and only the business can see how the pooled funds are split.

## The solution

Wharf gives every customer their own deposit address on a single Soroban contract. The customer ID *is* the address, so there is no memo to forget. The contract keeps an on-chain customer ledger with rules it enforces itself:

- A credit must be **backed**: the contract never owes customers more than the tokens it holds.
- Each deposit can be credited **only once**, even if the watcher restarts or replays.
- Payouts are capped by a **per-token daily limit**, so a stolen operator key can't drain the treasury in one go.
- A deposit to an unknown ID stays **unattributed** and can only be refunded to its sender, never taken from customer balances.
- One **atomic batch** (up to 25 lines) can pay exchange users (`M…`) and other businesses' customers (`W…`) together.
- Anyone can check the books: `held = owed + unattributed` is readable on-chain and shown live in the demo.

## How it uses Protocol 30 / CAP-84

Protocol 30 (Bell) adds muxed contract addresses: a `W…` strkey holding a contract ID plus a 64-bit ID. A plain Stellar Asset Contract transfer to a `W…` address lands in the contract, and the network writes the ID into the transfer event as `to_muxed_id`. Wharf uses the contract ID for the business and the 64-bit ID for the customer, so one contract can hand out up to 2^64 deposit addresses at no extra cost, and any wallet that can send to an address can pay one. Muxed account addresses (`M…`) did this only for classic accounts, so the treasury couldn't be a contract with its own rules.

A Soroban contract can't read events, so an off-chain watcher reads the transfer events and calls `credit(customer, token, amount, ref)`, where `ref` is derived from the event ID. The contract then applies the backing and single-use checks. The Bell upgrade guide asks exchanges and custodians to consider muxed contract addresses for exactly this; Wharf builds it end to end.

## What's built

- **Contract** (Rust, soroban-sdk 30.0.0): admin, operator and attester roles; backed, single-use `credit`; `payout` and atomic `batch_payout` to G, M, C or W addresses; `move_balance`; `refund_unattributed`; per-token daily limits; pause; upgrade. Works with any Stellar Asset Contract or SEP-41 token.
- **Watcher** (Node.js): follows transfer events for up to four tokens, credits from `to_muxed_id`, scans in RPC-sized windows, and recovers from restarts and expired cursors.
- **Live demo and console**: one static front end. On GitHub Pages it reads the contracts straight from testnet RPC. Run locally with `npm start`, it becomes an operator console where every button is a real testnet transaction.
- **Two tokens**: XLM and TESTUSD, a self-issued testnet asset wrapped as a Stellar Asset Contract (a stand-in for a stablecoin, with no value). Each token has its own daily limit, and one customer address receives both.
- **Tests and CI**: 18 Rust tests (17 unit tests plus a randomised invariant test of 2,000 operations checking `held >= owed`) and 32 offline JavaScript tests. GitHub Actions runs them, checks the committed site bundle and runs a secret scan.

## Tech stack

Rust and soroban-sdk 30 (wasm32v1-none), Stellar CLI 30, Node.js 22 with @stellar/stellar-sdk 17, Stellar RPC `getEvents` and `simulateTransaction`, esbuild for the static site, GitHub Pages and GitHub Actions.

## Testnet contracts

| Contract | ID |
|---|---|
| Merchant Wharf (shown in the live demo) | `CA7ITZC7MRUPDNAFSM6VIMVUE54KMSW5JNZFLI3ZV4M5APWYNZ3EU5YQ` |
| Partner Wharf (receives a W payout) | `CBELQDJSYQ6M2TZWDVKCSLCNACMQMBVCVRVUJXYMQ257G7DLMZMRLJ7R` |
| TESTUSD Stellar Asset Contract | `CDGJTTJ5ZDNY6SSCTNGGA3ABM2P7Q3Z4NFIISKGPWF7ADTCJ6BIIMAZZ` |
| Native XLM Stellar Asset Contract | `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC` |

Example deposit address (customer 1001 on the merchant contract): `WA7ITZC7MRUPDNAFSM6VIMVUE54KMSW5JNZFLI3ZV4M5APWYNZ3EUAAAAAAAAAAD5FVAY`

The deployed wasm hash is `98abb960e16517ba8caa128d3c9ca814b7ca9e55ec45cbe1954403ac2cc2a473`, the same as the committed `app/wasm/wharf.wasm`.

## Limitations (honest)

- **Testnet only. Not audited.** See SECURITY.md.
- The attester is trusted not to credit a real deposit to the *wrong* customer. The contract stops it from crediting money that never arrived or crediting a deposit twice, and every credit can be audited against the public transfer event, but misattribution isn't prevented on-chain.
- The hosted demo is read-only. Paying a W address from a browser wallet isn't wired in yet.
- The console signs with throwaway testnet keys in `app/.env`; there is no wallet or multisig signing yet.
- The RPC keeps about 7 days of events. The live demo's balances and limits don't depend on events, but its "Contract activity" list empties if nothing happens for a week. `npm run refresh` adds fresh activity without changing the contracts.
- The customer list the watcher credits is an allow-list in configuration.

## Built with AI assistance

Wharf was designed and written with the help of an AI coding assistant during the hackathon period. All code is original to the repository apart from its open-source dependencies. Claims are backed by the tests and the testnet transactions listed in the evidence document.

## License

Apache-2.0
