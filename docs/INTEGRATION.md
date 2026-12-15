# Integrate Wharf in 10 lines

This is how an exchange, custodian or anchor plugs Wharf into an existing backend. The code is [`app/examples/integrate.mjs`](../app/examples/integrate.mjs) and it runs as is against the reference deployment on testnet:

```bash
cd app && npm install && node examples/integrate.mjs
```

The helpers live in `app/src/` today. They are not yet published as an npm package, so copy `app/src/` or import it from a clone.

## The three things you need

```js
import { depositAddress } from "../src/core.js";
import { balanceOf, XLM_SAC } from "../src/wharf.js";
import { Watcher, Store } from "../src/watcher.js";

// 1. Give each customer their own deposit address. Pure function, no network call, nothing to fund.
const address = depositAddress(WHARF, 1001n);           // "WA7I…D5FVAY"

// 2. Credit plain W-address payments (what any wallet or exchange sends).
const watcher = new Watcher({ wharfId: WHARF, tokens: [XLM_SAC], attester, store: new Store("deposits.json") });
setInterval(() => watcher.poll(), 60_000);              // run it next to your backend, or as a scheduled job

// 3. Read balances from the contract, the source of truth.
const balance = await balanceOf(WHARF, 1001n, XLM_SAC); // i128 in stroops
```

That's it for pay-ins. Map your own user IDs to 64-bit customer IDs however you like (a database sequence works).

## What each step relies on

- **Addresses.** A `W…` address is the Wharf contract ID plus your customer ID (CAP-84). Show it as text or a QR code. Customers can send to it from any wallet or exchange that supports W addresses.
- **The watcher.** A plain token transfer doesn't run the receiving contract, so something has to tell Wharf who paid. The watcher reads each transfer's `to_muxed_id` from the token's own event and calls `credit`. You don't have to trust it much: the contract only accepts a credit that is backed by tokens it really holds and that uses a deposit reference not seen before. A restarted or buggy watcher can't double-credit or create money. The reference deployment runs it as an hourly scheduled [GitHub Actions job](../.github/workflows/keeper.yml). If you need the credit at once, have the payer call `deposit()` instead.
- **Wallets that can call a contract** can skip the watcher: `deposit(payer, customer, token, amount)` moves the tokens and credits the customer in one transaction (`depositDirect` in `app/src/wharf.js`).
- **Store.** `new Store(path)` keeps the event cursor and deposit history in a JSON file; `new Store(null)` keeps it in memory and rescans recent ledgers on start, which is how the stateless keeper runs.

## Paying customers out

```js
import { payout, batchPayout } from "../src/wharf.js";
await payout(operator, WHARF, 1001n, "G…or M…or W…", 25_0000000n, XLM_SAC);  // capped by the per-token daily limit
await batchPayout(operator, WHARF, [{ customer: 1001n, to: "M…", amount: 5_0000000n }, { customer: 1002n, to: "W…", amount: 7_0000000n }], XLM_SAC); // all or nothing
```

## Your own deployment

`npm run setup` deploys a fresh contract with your keys (admin, operator, attester), and `npm run keeper` runs the watcher once or in a loop (`KEEPER_LOOP_MINUTES`, `KEEPER_EVERY_SECONDS`). Read [SECURITY.md](../SECURITY.md) before holding anything of value: Wharf is testnet-only and has not been audited.
