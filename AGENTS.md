# AGENTS.md — how to build, run and check Wharf

For judges and coding agents. Everything runs against Stellar testnet.

## One command

```bash
./run-demo.sh        # npm install, unit tests, fresh testnet deploy, scripted demo
cd app && npm start  # then open http://127.0.0.1:8787
```

## Step by step

```bash
cd app
npm install
npm test           # 42 offline tests (API, watcher, payment helpers, UI renderers, addresses)
npm run test:e2e   # 1 browser smoke test (needs Chromium; CI installs it, or set CHROME_PATH)
npm run setup      # writes app/.env with throwaway testnet keys and 2 new contract IDs (use -- --force to redo)
npm run demo       # deposits to W addresses, credits, batch payout to M + W, limits, refund, move, TESTUSD (re-runnable)
npm run build      # rebuild the static site into app/site (the hosted demo)
npm start          # console on 127.0.0.1:8787 (PORT/HOST to change)
```

Contract (optional; Rust 1.91+, pinned to 1.100.1 by rust-toolchain.toml; stellar-cli 30.x to build the wasm):

```bash
cd contracts/wharf && cargo test     # 34 tests (unit, on-chain features, randomised invariant)
cd ../.. && stellar contract build   # output: target/wasm32v1-none/release/wharf.wasm
```

## Environment

`app/.env` is created by `npm run setup`. No real secrets are involved: keys are fresh, friendbot-funded testnet keys. Never commit `.env` (it is in `.gitignore`).

## Where things are

- Contract: `contracts/wharf/src/lib.rs` (logic), `test.rs` (tests)
- Watcher/attester: `app/src/watcher.js`
- Console: `app/src/server.js`, `app/web/`
- Evidence: `docs/TESTNET_EVIDENCE.md`
