# Roadmap

Everything in the README's "What's built" section works today. Status of the items planned on 15 Dec 2026:

**Done (15 Dec 2026)**

- Static read-only site calling the testnet RPC from the browser, committed in `app/site/` (hosted on GitHub Pages).
- Second token: TESTUSD, a self-issued testnet asset wrapped as a SAC; token picker; multi-token watcher; per-token limits.
- Windowed `getEvents` scans in the watcher, with recovery from an expired cursor.
- Randomised invariant test for `held >= owed` (2,000 steps over 8 seeds).
- Re-runnable demo, `.env.example`, pinned Rust toolchain, GitHub Actions CI, secret scan.
- Short captioned demo video (`docs/wharf-demo.mp4`).

**Next (not done; none of this is claimed in the README)**

1. Pay a W address from a browser wallet on the live site (Stellar Wallets Kit), so judges can make a deposit without cloning.
2. Wallet signing for operator actions, so no secret keys sit in `.env`.
3. A trustless `deposit(customer, amount)` path that credits in the same call, making the attester optional for contract-aware payers.
4. Package the address helpers and the watcher as a small library.
