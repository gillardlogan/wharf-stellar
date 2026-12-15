# Build log

Times are NZDT (UTC+13).

## 15 Dec 2026

- 13:15 Read the Full Orbit rules, judging criteria (working product 30, innovation 25, market fit 25, code quality 20), ideas and resources pages, and the winners of Real-World ZK and KALE x Reflector.
- 13:25 Picked the idea: "one contract, a million deposit addresses" with CAP-84 muxed contract addresses (W…), which shipped on mainnet on 23 Nov 2026. Checked that the post-quantum account idea already has an official example and two public repos, so dropped it for originality.
- 13:30 Installed rustup (rustc 1.100.1, wasm32v1-none) and stellar-cli 30.0.1. soroban-sdk 30.0.0, @stellar/stellar-sdk 17.5.0.
- 13:45 Wrote the Wharf contract and 17 tests; all pass. Built the wasm (14.7 KB).
- 13:50 Deployed to testnet with the CLI (`CDWBUYWB…`). Sent the first SAC transfer to a W address and confirmed the event carries `to_muxed_id: 42`.
- 14:05 Wrote the JS side: helpers, watcher, setup and demo scripts. Fresh deploy via `npm run setup` (`CA7ITZC7…`, `CBELQDJS…`).
- 14:10 First demo run crashed on a too-wide `getEvents` scan; fixed by starting near the current ledger. Second run passed every step.
- 14:20 Console (server + web UI) and 10 offline JS tests. Tested every API route against testnet; deposit from the UI was auto-credited.
- 14:30 Watcher catch-up test: credited deposits the crashed run missed, skipped already-credited ones, refunded the unknown-ID deposit. Books balance: held = owed = 36.5 XLM.
- 14:40 README, AGENTS.md, evidence, license.
- 14:50 Clean-clone test: `git clone` + `./run-demo.sh` in an empty folder ran end to end on testnet (`CDBIKKBB…`). Added to the evidence.
