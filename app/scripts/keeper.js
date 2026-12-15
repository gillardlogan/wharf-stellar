// npm run keeper
// Credits W-address deposits for every Wharf in ui/config.json, for that
// Wharf's listed customers. Two ways to run it:
//
//   npm run keeper                 one pass over the last KEEPER_LOOKBACK ledgers
//                                  (default 4000, about 5.5 hours), then exit
//   KEEPER_LOOP_MINUTES=340 npm run keeper
//                                  the same first pass, then follow new ledgers
//                                  every KEEPER_EVERY_SECONDS (default 60) until
//                                  the time is up
//
// GitHub Actions runs a single pass on a schedule (.github/workflows/keeper.yml).
// Nothing is kept between runs: each starts with a fresh scan, and the
// contract's ref_used check skips anything already credited or refunded.
//
// Needs KEEPER_SECRET: a testnet-only key that is the contracts' attester.
// In GitHub it is a repository Actions secret; it is never in the repo.
import { Keypair } from "@stellar/stellar-sdk";
import { readFileSync, appendFileSync } from "node:fs";
import { join } from "node:path";
import { APP_DIR, loadEnv } from "../src/env.js";

loadEnv(); // local runs may keep KEEPER_SECRET in app/.env; Actions passes it in the environment
const secret = (process.env.KEEPER_SECRET || "").trim();
if (!secret) { console.error("KEEPER_SECRET is not set."); process.exit(1); }
const keeper = Keypair.fromSecret(secret);
const { Watcher, Store } = await import("../src/watcher.js");
const { view } = await import("../src/stellar.js");

const config = JSON.parse(readFileSync(join(APP_DIR, "ui", "config.json"), "utf8"));
const lookback = Number(process.env.KEEPER_LOOKBACK || 4000);
const loopMinutes = Number(process.env.KEEPER_LOOP_MINUTES || 0);
const everyMs = Number(process.env.KEEPER_EVERY_SECONDS || 60) * 1000;
const tokens = config.tokens.map((t) => t.id);
const stamp = () => new Date().toISOString().slice(11, 19) + "Z";
const credited = [];
let errors = 0;

const watchers = [];
for (const w of config.wharfs) {
  const cfg = await view(w.id, "config", []);
  if (cfg.attester !== keeper.publicKey()) {
    console.log(w.label + ": keeper is not this contract's attester (" + cfg.attester + "), skipping");
    continue;
  }
  const store = new Store(null);
  const watcher = new Watcher({
    wharfId: w.id, tokens, attester: keeper, store, knownCustomers: new Set(w.customers.map(String)), lookback,
    log: (m) => {
      console.log(stamp() + " " + w.label + " " + m);
      const c = /^credited (\d+) \+(\d+) tx (\w+)/.exec(m);
      if (c) credited.push({ wharf: w.label, customer: c[1], amount: c[2], tx: c[3] });
    },
  });
  watchers.push({ w, watcher, store });
}

async function pass() {
  for (const { w, watcher, store } of watchers) {
    try {
      await watcher.poll();
    } catch (e) {
      errors++;
      console.log(stamp() + " " + w.label + " poll failed: " + String(e.message || e).slice(0, 200));
    }
    for (const d of Object.values(store.data.deposits)) if (d.status === "error" && !d.reported) { errors++; d.reported = true; }
  }
}

await pass();
for (const { w, store } of watchers) {
  const counts = Object.values(store.data.deposits).reduce((m, d) => ((m[d.status] = (m[d.status] || 0) + 1), m), {});
  console.log(w.label + ": deposits in the last " + lookback + " ledgers " + JSON.stringify(counts));
}
const until = Date.now() + loopMinutes * 60000;
while (Date.now() + everyMs < until) {
  await new Promise((r) => setTimeout(r, everyMs));
  await pass();
}

if (process.env.GITHUB_STEP_SUMMARY) {
  const rows = credited.map((c) => "| " + c.wharf + " | " + c.customer + " | " + Number(c.amount) / 1e7 + " | " + c.tx + " |");
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, "### Wharf keeper\n\n" + (rows.length ? "| Wharf | Customer | Amount | Credit tx |\n|---|---|---|---|\n" + rows.join("\n") : "Nothing to credit.") + "\n");
}
console.log("credited " + credited.length + ", errors " + errors);
process.exit(errors ? 1 : 0);
