// npm run refresh
// Puts fresh activity on the deployment in app/.env so the live demo's
// "Contract activity" list is populated. The RPC keeps about 7 days of events,
// so run this shortly before judging (or after a quiet week).
//
// It does not redeploy: the contract IDs stay the same, so the live site needs
// no rebuild. For each token it makes one small customer deposit, lets the
// watcher credit it, then pays the same amount back to the payer, so customer
// balances end where they started. Balances and limits never depend on this.
// If today's daily limit is used up, the admin raises it, and says so.
// Testnet only. Prints every transaction hash and writes them to
// app/data/last-refresh.json.
import { Keypair } from "@stellar/stellar-sdk";
import { join } from "node:path";
import { writeFileSync, mkdirSync } from "node:fs";
import { loadEnv, APP_DIR } from "../src/env.js";

if (!loadEnv()) { console.error("No app/.env. Run 'npm run setup' first."); process.exit(1); }
const { WharfError, TESTNET } = await import("../src/stellar.js");
const { Watcher, Store } = await import("../src/watcher.js");
const W = await import("../src/wharf.js");
const { parseTokens } = await import("../src/tokens.js");
const { toStroops: X, fromStroops } = await import("../src/amount.js");

const K = (n) => Keypair.fromSecret(process.env[n]);
const admin = K("ADMIN_SECRET"), operator = K("OPERATOR_SECRET"), attester = K("ATTESTER_SECRET"), payer = K("PAYER_SECRET");
const wharf = process.env.WHARF_ID;
const tokens = parseTokens(process.env.TOKENS, TESTNET.passphrase);
const known = (process.env.KNOWN_CUSTOMERS || "").split(",").filter(Boolean);
const customer = known.includes("1001") ? 1001 : Number(known[0]);
if (!Number.isFinite(customer)) { console.error("KNOWN_CUSTOMERS is empty; nothing to refresh."); process.exit(1); }
const AMOUNT = X("1");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = [];
const ok = (label, r) => { console.log("   done  " + label + "  " + r.url); log.push({ label, hash: r.hash }); return r; };

if (process.argv.includes("--check")) {
  const latest = (await (await import("../src/stellar.js")).server.getLatestLedger()).sequence;
  console.log("Latest ledger " + latest + ". Events stay available for about 7 days (about 121,000 ledgers).");
  process.exit(0);
}

const store = new Store(join(APP_DIR, "data", wharf + ".json"));
const watcher = new Watcher({ wharfId: wharf, tokens: tokens.map((t) => t.id), attester, store, knownCustomers: new Set(known), log: (m) => console.log("   . " + m) });

/** Make sure today's payout headroom covers 'needed'; the admin tops the limit up if not. */
async function headroom(token, code, needed) {
  const o = await W.overview(wharf, token);
  if (o.dailyLimit - o.spentToday >= needed) return;
  const ONE = 10_000_000n;
  const next = ((o.spentToday + needed + ONE - 1n) / ONE) * ONE;
  ok("admin raises today's " + code + " limit to " + fromStroops(next), await W.setDailyLimit(admin, wharf, next, token));
}

/** Poll until this deposit is credited on-chain (or give up after about a minute). */
async function waitForCredit(depositTx) {
  for (let i = 0; i < 12; i++) {
    await watcher.poll();
    const d = Object.values(store.data.deposits).find((x) => x.txHash === depositTx);
    if (d && d.status === "credited") return d;
    if (d && d.status === "error") throw new Error("credit failed: " + d.error);
    await sleep(5000);
  }
  throw new Error("deposit " + depositTx + " was not credited within a minute; run 'npm run demo' to reconcile");
}

console.log("Refreshing activity on " + wharf + " (customer " + customer + ")");
await watcher.poll(); // settle anything pending first

let failed = false;
for (const t of tokens) {
  console.log("\n== " + t.code);
  try {
    const before = await W.balanceOf(wharf, customer, t.id);
    const dep = ok(customer + " deposits 1 " + t.code, await W.deposit(payer, wharf, customer, AMOUNT, t.id));
    const d = await waitForCredit(dep.hash);
    if (d.settleTx) ok("watcher credits " + customer, { url: TESTNET.explorer + "/tx/" + d.settleTx, hash: d.settleTx });
    await headroom(t.id, t.code, AMOUNT);
    ok("pay 1 " + t.code + " from " + customer + " back to the payer", await W.payout(operator, wharf, customer, payer.publicKey(), AMOUNT, t.id));
    const after = await W.balanceOf(wharf, customer, t.id);
    const o = await W.overview(wharf, t.id);
    console.log("   balance " + customer + ": " + fromStroops(before) + " -> " + fromStroops(after) + " " + t.code +
      "   books: held " + fromStroops(o.held) + " = owed " + fromStroops(o.owed) + " + unattributed " + fromStroops(o.surplus));
    if (before !== after || o.held !== o.owed + o.surplus) { failed = true; console.log("   books or balance changed unexpectedly"); }
  } catch (e) {
    failed = true;
    console.log("   failed: " + (e instanceof WharfError && e.code ? e.code.name : e.message));
  }
}

mkdirSync(join(APP_DIR, "data"), { recursive: true });
writeFileSync(join(APP_DIR, "data", "last-refresh.json"), JSON.stringify({ at: new Date().toISOString(), wharf, txs: log }, null, 2));
console.log("\n" + log.length + " transactions. Live demo: https://gillardlogan.github.io/wharf-stellar/");
process.exit(failed ? 1 : 0);
