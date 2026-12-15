# Build log

Times are NZDT (UTC+13), taken from file timestamps and git history.

## 15 Dec 2026

- 13:14 Read the Full Orbit rules, judging criteria (working product 30, innovation 25, market fit 25, code quality 20), ideas and resources pages, and the winners of Real-World ZK and KALE x Reflector.
- `13:17 Picked the idea: "one contract, a million deposit addresses" with CAP-84 muxed contract addresses (W…), live on mainnet since 23 Nov 2026. Dropped the post-quantum account idea because an official example and two public repos already exist.
- `13:18 Installed rustup (rustc 1.100.1, wasm32v1-none) and stellar-cli 30.0.1. soroban-sdk 30.0.0, @stellar/stellar-sdk 17.5.0.
- 13:21 Wharf contract and 17 tests written; all pass.
- 13:22 Built the wasm (14.7 KB) and deployed to testnet with the CLI (`CDWBUYWB…`). Sent the first SAC transfer to a W address and confirmed the event carries `to_muxed_id: 42`.
- 13:25–13:27 JS helpers, watcher, setup and demo scripts. Fresh deploy via `npm run setup` (`CA7ITZC7…`, `CBELQDJS…`). The first demo run crashed on a too-wide `getEvents` scan; fixed it so the watcher starts near the current ledger. The second run passed every step.
- 13:29–13:31 Console (server and web UI) plus 10 offline JS tests. Tested every API route against testnet; a deposit made from the UI was credited automatically.
- `13:32 Watcher catch-up test: it credited the deposits the crashed run had missed, skipped the ones already credited, and refunded the unknown-ID deposit. The books balance: held = owed = 36.5 XLM.
- 13:33–13:35 README, AGENTS.md, evidence, license. First commit.
- `13:35 Clean-clone test: `git clone` plus `./run-demo.sh` in an empty folder ran end to end on testnet (`CDBIKKBB…`). Added to the evidence.

- 13:40 Published the repo to GitHub (public, gillardlogan/wharf-stellar) after a secrets check. Added docs/ROADMAP.md.

Correction (added 15 Dec 2026, 14:20): the 13:29–13:31 entry says a deposit made "from the UI" was credited. That check went through the console's JSON API. The console page itself never ran in a browser: its script tag had been written as `<\/script>`. Fixed in commit 0f90aa8, and the new UI was tested in headless Chromium (Playwright).

- 13:45–14:05 Split the browser-safe helpers into app/src/core.js. Watcher: windowed scans, cursor-expiry recovery, injectable RPC, stub-RPC tests. Token registry and TESTUSD demo token; ran `npm run add-token` on the reference deployment. Console API split into api.js with tests. One front end (app/ui) bundled with esbuild into app/site for both the hosted demo and the console.
- 14:00–14:10 Randomised invariant test (Rust, no extra crates). Pinned Rust 1.100.1 (cargo test also checked on 1.91.0, the minimum soroban-sdk 30 accepts). .env.example, secret-scan script, cargo fmt (wasm hash unchanged), GitHub Actions CI.
- 14:00–14:20 Clean clone: setup, a demo run killed after 40 s, then three more runs, all ending with balanced books. TESTUSD deposits, a refund and a batch from the console UI on the reference deployment.
- 14:14–14:16 Recorded the 90-second captioned video with Playwright (headless Chromium) and ffmpeg.
