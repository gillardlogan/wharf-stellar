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
npm test           # 10 offline tests
npm run setup      # writes app/.env with throwaway testnet keys and 2 new contract IDs (use -- --force to redo)
npm run demo       # deposits to W addresses, credits, batch payout to M + W, limits, refund, move
npm start          # console on 127.0.0.1:8787 (PORT/HOST to change)
```

Contract (optional, needs Rust with the wasm32v1-none target and stellar-cli 30.x):

```bash
cd contracts/wharf && cargo test     # 17 tests
cd ../.. && stellar contract build   # output: target/wasm32v1-none/release/wharf.wasm
```

## Environment

`app/.env` is created by `npm run setup`. No real secrets are involved: keys are fresh, friendbot-funded testnet keys. Never commit `.env` (it is in `.gitignore`).

## Where things are

- Contract: `contracts/wharf/src/lib.rs` (logic), `test.rs` (tests)
- Watcher/attester: `app/src/watcher.js`
- Console: `app/src/server.js`, `app/web/`
- Evidence: `docs/TESTNET_EVIDENCE.md`
