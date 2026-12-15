// npm run demo
// Runs the whole Wharf story on testnet against the instances in .env and
// prints every transaction hash. Each step says what it proves.
import { Keypair } from "@stellar/stellar-sdk";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { writeFileSync, mkdirSync } from "node:fs";
import { loadEnv, APP_DIR } from "../src/env.js";
import { depositAddress, muxedAccountAddress, inspectAddress, WharfError, TESTNET } from "../src/stellar.js";
import { Watcher, Store } from "../src/watcher.js";
import * as W from "../src/wharf.js";
import { toStroops as X, fromStroops } from "../src/amount.js";

if (!loadEnv()) { console.error("No app/.env. Run 'npm run setup' first."); process.exit(1); }
const K = (n) => Keypair.fromSecret(process.env[n]);
const operator = K("OPERATOR_SECRET"), attester = K("ATTESTER_SECRET"), payer = K("PAYER_SECRET");
const wharf = process.env.WHARF_ID, partner = process.env.PARTNER_WHARF_ID;
const log = [];
const step = (t) => console.log("\n== " + t);
const ok = (label, r) => { console.log("   ✔ " + label + "  " + r.url); log.push({ label, hash: r.hash }); return r; };
async function expectFail(label, fn, name) {
  try { await fn(); console.log("   ✘ " + label + " unexpectedly succeeded"); process.exitCode = 1; }
  catch (e) {
    const got = e instanceof WharfError && e.code ? e.code.name : e.message;
    console.log((got === name ? "   ✔ " : "   ✘ ") + label + " rejected by contract: " + got);
    if (got !== name) process.exitCode = 1;
  }
}
const known = new Set((process.env.KNOWN_CUSTOMERS || "").split(",").filter(Boolean));
const store = new Store(join(APP_DIR, "data", wharf + ".json"));
const watcher = new Watcher({ wharfId: wharf, tokens: [W.XLM_SAC], attester, store, knownCustomers: known, log: (m) => console.log("   · " + m) });
const pstore = new Store(join(APP_DIR, "data", partner + ".json"));
const pwatcher = new Watcher({ wharfId: partner, tokens: [W.XLM_SAC], attester, store: pstore, knownCustomers: null, log: (m) => console.log("   · [partner] " + m) });

step("1. Every customer gets a deposit address on ONE contract (CAP-84 W addresses)");
for (const c of [1001, 1002, 1003, 999999]) {
  const w = depositAddress(wharf, c);
  console.log("   customer " + String(c).padEnd(6) + " " + w, JSON.stringify(inspectAddress(w)));
}

step("2. Customers pay with a plain SAC transfer to their W address (no memo)");
const first = ok("1001 deposits 12 XLM", await W.deposit(payer, wharf, 1001, X("12")));
if (!store.data.cursor && !store.data.startLedger) store.data.startLedger = first.ledger - 1;
if (!pstore.data.cursor && !pstore.data.startLedger) pstore.data.startLedger = first.ledger - 1;
ok("1002 deposits 8 XLM", await W.deposit(payer, wharf, 1002, X("8")));
ok("1003 deposits 3 XLM", await W.deposit(payer, wharf, 1003, X("3")));
ok("unknown ID 999999 deposits 2 XLM", await W.deposit(payer, wharf, 999999, X("2")));

step("3. Watcher reads to_muxed_id from the transfer events and credits on-chain");
await watcher.poll();
for (const c of [1001, 1002, 1003]) console.log("   balance " + c + " = " + fromStroops(await W.balanceOf(wharf, c)) + " XLM");
for (const d of Object.values(store.data.deposits)) if (d.settleTx) log.push({ label: "credit customer " + d.customer, hash: d.settleTx });

step("4. Safety rails the contract enforces (attester cannot cheat)");
await expectFail("credit with no backing deposit", () => W.credit(attester, wharf, 1001, X("500"), randomBytes(32)), "Unbacked");
const credited = Object.values(store.data.deposits).find((d) => d.status === "credited");
await expectFail("replaying a credited deposit", () => W.credit(attester, wharf, 1001, 1n, Buffer.from(credited.ref, "hex")), "RefAlreadyUsed");

step("5. One atomic batch pays an exchange user (M...) AND a partner's customer (W...)");
const exchangeUser = muxedAccountAddress(payer.publicKey(), 7);
const partnerCustomer = depositAddress(partner, 55);
ok("batch payout", await W.batchPayout(operator, wharf, [
  { customer: 1001, to: exchangeUser, amount: X("6") },
  { customer: 1002, to: partnerCustomer, amount: X("5") },
]));
await pwatcher.poll();
console.log("   partner sees customer 55 balance = " + fromStroops(await W.balanceOf(partner, 55)) + " XLM");
for (const d of Object.values(pstore.data.deposits)) if (d.settleTx) log.push({ label: "partner credit customer 55", hash: d.settleTx });

step("6. Daily outflow limit (20 XLM/day in setup) stops a drained operator key");
await expectFail("payout pushing today's outflow past the limit", () => W.payout(operator, wharf, 1001, payer.publicKey(), X("10")), "DailyLimitExceeded");
await expectFail("payout bigger than the customer's balance", () => W.payout(operator, wharf, 1003, payer.publicKey(), X("4")), "InsufficientBalance");

step("7. Wrong-ID deposit is refunded from the surplus instead of being lost");
const lost = Object.values(store.data.deposits).find((d) => d.customer === "999999");
ok("refund 2 XLM to the sender", await W.refund(operator, wharf, lost.from, BigInt(lost.amount), lost.ref));

step("8. Internal transfer between customers (no token movement)");
ok("move 1 XLM 1003 -> 1001", await W.moveBalance(operator, wharf, 1003, 1001, X("1")));

step("9. Books balance: held = owed + surplus");
const o = await W.overview(wharf);
console.log("   held " + fromStroops(o.held) + "  owed " + fromStroops(o.owed) + "  surplus " + fromStroops(o.surplus) + "  spent today " + fromStroops(o.spentToday) + "/" + fromStroops(o.dailyLimit));
await watcher.poll();

mkdirSync(join(APP_DIR, "data"), { recursive: true });
writeFileSync(join(APP_DIR, "data", "last-demo.json"), JSON.stringify({ at: new Date().toISOString(), wharf, partner, txs: log }, null, 2));
console.log("\nDone. " + log.length + " transactions. Explorer: " + TESTNET.explorer + "/contract/" + wharf);
