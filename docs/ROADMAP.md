# Roadmap (not done yet)

Everything in the README's "What's built" section works today. These are the next steps, in priority order. None of them is claimed as done.

1. **Static read-only site** that calls the testnet RPC directly from the browser (CORS is open on soroban-testnet.stellar.org, checked 15 Dec 2026), so it can be hosted on any static host. Plan: move the pure helpers (address encoding, event decoding) out of the Node-only files, bundle with esbuild into a committed `app/site/` folder.
2. **Multi-token console.** The contract already takes any token contract ID. The console and demo only wire XLM. Plan: a token picker, plus a self-issued testnet stablecoin for the demo (and optional Circle testnet USDC by asset code and issuer).
3. **Wallet signing for operator actions** (build, simulate, sign with a wallet, submit), so no secret keys sit in `.env`. Needs a real-wallet test.
4. **Watcher scan.** RPC rejects very wide `getEvents` scans, but scanning in windows of about 8,000 ledgers works (tested: 16 calls cover the full retention in about 0.5 s). Switch the watcher to windowed scans.
5. **Property tests** for the invariant `held >= owed`.
6. Optional short demo video.
