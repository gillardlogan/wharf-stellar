// npm run demo
// Runs the whole Wharf story on testnet against the instances in .env and
// prints every transaction hash. Each step says what it proves.
// Re-runnable: it first reconciles anything an interrupted run left behind
// (credits pending deposits, refunds unattributed ones), and it sizes the
// daily-limit steps from what was already paid out today.
import { Keypair } from "@stellar/stellar-sdk";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { writeFileSync, mkdirSync } from "node:fs";
import { loadEnv, APP_DIR } from "../src/env.js";

if (!loadEnv()) { console.error("No app/.env. Run 'npm run setup' first."); process.exit(1); }
const { depositAddress, muxedAccountAddress, inspectAddress, WharfError, TESTNET } = await import("../src/stellar.js");
const { Watcher, Store } = await import("../src/watcher.js");
const W = await import("../src/wharf.js");
const { parseTokens } = await import("../src/tokens.js");
const { toStroops: X, fromStroops } = await import("../src/amount.js");

const K = (n) => Keypair.fromSecret(process.env[n]);
const admin = K("ADMIN_SECRET"), operator = K("OPERATOR_SECRET"), attester = K("ATTESTER_SECRET"), payer = K("PAYER_SECRET");
const wharf = process.env.WHARF_ID, partner = process.env.PARTNER_WHARF_ID;
const tokens = parseTokens(process.env.TOKENS, TESTNET.passphrase);
const XLM = tokens[0].id;
const USD = tokens.find((t) => t.code === "TESTUSD")?.id;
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
const ids = tokens.map((t) => t.id);
const store = new Store(join(APP_DIR, "data", wharf + ".json"));
const watcher = new Watcher({ wharfId: wharf, tokens: ids, attester, store, knownCustomers: known, log: (m) => console.log("   · " + m) });
const pstore = new Store(join(APP_DIR, "data", partner + ".json"));
const pwatcher = new Watcher({ wharfId: partner, tokens: ids, attester, store: pstore, knownCustomers: null, log: (m) => console.log("   · [partner] " + m) });
const credits = (s, who) => { for (const d of Object.values(s.data.deposits)) if (d.settleTx && !log.some((x) => x.hash === d.settleTx)) log.push({ label: who + " credit customer " + d.customer, hash: d.settleTx }); };
const books = async (token, code) => {
  const o = await W.overview(wharf, token);
  console.log("   " + code.padEnd(8) + "held " + fromStroops(o.held) + " = owed " + fromStroops(o.owed) + " + unattributed " + fromStroops(o.surplus) +
    "   paid out today " + fromStroops(o.spentToday) + "/" + fromStroops(o.dailyLimit));
};

/** Today's remaining payout headroom for a token; the admin tops the limit up if a re-run needs more. */
async function headroom(token, code, needed) {
  const o = await W.overview(wharf, token);
  let left = o.dailyLimit - o.spentToday;
  if (left < needed) {
    const ONE = 10_000_000n; // round the new limit up to a whole token
    const next = ((o.spentToday + needed + ONE - 1n) / ONE) * ONE;
    ok("admin raises today's " + code + " limit to " + fromStroops(next) + " so the demo can run again", await W.setDailyLimit(admin, wharf, next, token));
    left = next - o.spentToday;
  }
  return left;
}

/** Leftovers from an interrupted run: credit what is pending, refund what can't be attributed. */
async function reconcile(label) {
  await watcher.poll();
  credits(store, "catch-up");
  for (const d of Object.values(store.data.deposits)) {
    if (!["unknown-customer", "unattributed"].includes(d.status)) continue;
    if ((await W.overview(wharf, d.token)).surplus < BigInt(d.amount)) continue;
    const code = tokens.find((t) => t.id === d.token)?.code || "?";
    await headroom(d.token, code, BigInt(d.amount));
    ok(label + ": refund " + fromStroops(d.amount) + " " + code + " (customer ID " + (d.customer ?? "none") + ") to its sender", await W.refund(operator, wharf, d.from, BigInt(d.amount), d.ref, d.token));
    d.status = "refunded";
  }
  store.save();
}

step("0. Reconcile anything a previous, interrupted run left behind");
await reconcile("leftover");
for (const t of tokens) await books(t.id, t.code);

step("1. Every customer gets a deposit address on ONE contract (CAP-84 W addresses)");
for (const c of [1001, 1002, 1003, 999999]) {
  const w = depositAddress(wharf, c);
  console.log("   customer " + String(c).padEnd(6) + " " + w, JSON.stringify(inspectAddress(w)));
}

step("2. Customers pay with a plain SAC transfer to their W address (no memo)");
const first = ok("1001 deposits 12 XLM", await W.deposit(payer, wharf, 1001, X("12"), XLM));
if (!store.data.cursor && !store.data.startLedger) store.data.startLedger = first.ledger - 1;
if (!pstore.data.cursor && !pstore.data.startLedger) pstore.data.startLedger = first.ledger - 1;
ok("1002 deposits 8 XLM", await W.deposit(payer, wharf, 1002, X("8"), XLM));
ok("1003 deposits 3 XLM", await W.deposit(payer, wharf, 1003, X("3"), XLM));
ok("unknown ID 999999 deposits 2 XLM", await W.deposit(payer, wharf, 999999, X("2"), XLM));

step("3. Watcher reads to_muxed_id from the transfer events and credits on-chain");
await watcher.poll();
for (const c of [1001, 1002, 1003]) console.log("   balance " + c + " = " + fromStroops(await W.balanceOf(wharf, c, XLM)) + " XLM");
credits(store, "");

step("3b. Contract-aware payers skip the attester: Wharf.deposit moves the tokens and credits in one call");
const before1003 = await W.balanceOf(wharf, 1003, XLM);
ok("1003 pays 2 XLM by calling deposit() (trustless, no attester)", await W.depositDirect(payer, wharf, 1003, X("2"), XLM));
console.log("   balance 1003 = " + fromStroops(await W.balanceOf(wharf, 1003, XLM)) + " XLM (was " + fromStroops(before1003) + ", credited in the same transaction)");
await watcher.poll();

step("4. Safety rails the contract enforces (attester cannot cheat)");
await expectFail("credit with no backing deposit", () => W.credit(attester, wharf, 1001, X("500"), randomBytes(32), XLM), "Unbacked");
const credited = Object.values(store.data.deposits).find((d) => d.status === "credited");
await expectFail("replaying a credited deposit", () => W.credit(attester, wharf, 1001, 1n, Buffer.from(credited.ref, "hex"), XLM), "RefAlreadyUsed");

step("5. One atomic batch pays an exchange user (M...) AND a partner's customer (W...)");
const exchangeUser = muxedAccountAddress(payer.publicKey(), 7);
const partnerCustomer = depositAddress(partner, 55);
await headroom(XLM, "XLM", X("11"));
ok("batch payout", await W.batchPayout(operator, wharf, [
  { customer: 1001, to: exchangeUser, amount: X("6") },
  { customer: 1002, to: partnerCustomer, amount: X("5") },
], XLM));
await pwatcher.poll();
console.log("   partner sees customer 55 balance = " + fromStroops(await W.balanceOf(partner, 55, XLM)) + " XLM");
credits(pstore, "partner");

step("6. Guard rails on payouts: balance and daily limit");
const bal1003 = await W.balanceOf(wharf, 1003, XLM);
await headroom(XLM, "XLM", bal1003 + 1n);
await expectFail("payout of " + fromStroops(bal1003 + 1n) + " XLM, more than customer 1003 holds", () => W.payout(operator, wharf, 1003, payer.publicKey(), bal1003 + 1n, XLM), "InsufficientBalance");
const o6 = await W.overview(wharf, XLM);
const leftXlm = o6.dailyLimit - o6.spentToday;
await expectFail("payout of " + fromStroops(leftXlm + 1n) + " XLM, just past today's remaining limit (a stolen operator key can't drain more)", () => W.payout(operator, wharf, 1001, payer.publicKey(), leftXlm + 1n, XLM), "DailyLimitExceeded");

step("7. Wrong-ID deposit is refunded from the surplus instead of being lost");
await headroom(XLM, "XLM", X("2"));
await reconcile("this run");

step("8. Internal transfer between customers (no token movement)");
ok("move 1 XLM 1003 -> 1001", await W.moveBalance(operator, wharf, 1003, 1001, X("1"), XLM));

if (USD) {
  step("9. A second token on the same addresses: TESTUSD (self-issued testnet asset, wrapped as a SAC)");
  ok("1001 deposits 50 TESTUSD", await W.deposit(payer, wharf, 1001, X("50"), USD));
  ok("1002 deposits 20 TESTUSD", await W.deposit(payer, wharf, 1002, X("20"), USD));
  await watcher.poll();
  credits(store, "TESTUSD");
  for (const c of [1001, 1002]) console.log("   balance " + c + " = " + fromStroops(await W.balanceOf(wharf, c, USD)) + " TESTUSD, " + fromStroops(await W.balanceOf(wharf, c, XLM)) + " XLM");
  await headroom(USD, "TESTUSD", X("30"));
  ok("pay 30 TESTUSD from 1001 to a G account", await W.payout(operator, wharf, 1001, payer.publicKey(), X("30"), USD));
  const leftUsd = (await W.overview(wharf, USD)).dailyLimit - (await W.overview(wharf, USD)).spentToday;
  await expectFail("TESTUSD past its own daily limit (" + fromStroops(leftUsd + 1n) + ")", () => W.payout(operator, wharf, 1002, payer.publicKey(), leftUsd + 1n, USD), "DailyLimitExceeded");
  await headroom(XLM, "XLM", X("2"));
  ok("XLM has a separate limit: pay 2 XLM from 1001", await W.payout(operator, wharf, 1001, payer.publicKey(), X("2"), XLM));
} else {
  console.log("\n(no TESTUSD in TOKENS; run 'npm run add-token' to add the second token)");
}

step("10. Books balance, per token: held = owed + unattributed");
await watcher.poll();
for (const t of tokens) await books(t.id, t.code);

mkdirSync(join(APP_DIR, "data"), { recursive: true });
writeFileSync(join(APP_DIR, "data", "last-demo.json"), JSON.stringify({ at: new Date().toISOString(), wharf, partner, tokens, txs: log }, null, 2));
console.log("\nDone. " + log.length + " transactions. Explorer: " + TESTNET.explorer + "/contract/" + wharf);
