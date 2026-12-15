// Integrate Wharf in about 10 lines (read-only by default; see docs/INTEGRATION.md).
// Run from app/: node examples/integrate.mjs
import { readFileSync } from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";
import { depositAddress } from "../src/core.js";
import { balanceOf, XLM_SAC } from "../src/wharf.js";
import { Watcher, Store } from "../src/watcher.js";

const WHARF = process.env.WHARF_ID || JSON.parse(readFileSync(new URL("../ui/config.json", import.meta.url))).wharfs[0].id;

// 1. Show customer 1001 their deposit address. Computed offline; nothing to create or fund.
console.log("customer 1001 pays to", depositAddress(WHARF, 1001n));

// 2. Credit W-address deposits. With ATTESTER_SECRET set this is the keeper; without it, it only reads.
const attester = process.env.ATTESTER_SECRET ? Keypair.fromSecret(process.env.ATTESTER_SECRET) : null;
const watcher = new Watcher({ wharfId: WHARF, tokens: [XLM_SAC], attester, store: new Store(null), log: console.log });
await watcher.poll(); // call this on a timer, e.g. every minute

// 3. Read the customer's balance straight from the contract.
console.log("customer 1001 balance (stroops):", String(await balanceOf(WHARF, 1001n, XLM_SAC)));
