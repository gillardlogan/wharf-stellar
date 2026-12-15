// npm run keeper
// One keeper pass: runs Wharf's watcher over recent ledgers for every Wharf in
// ui/config.json and credits W-address deposits for that Wharf's listed
// customers. Built for a scheduled GitHub Actions job (.github/workflows/keeper.yml),
// so it keeps no state between runs: it rescans the last KEEPER_LOOKBACK
// ledgers (default 4000, about 5.5 hours) and the contract's ref_used check
// skips anything already credited or refunded.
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
const tokens = config.tokens.map((t) => t.id);
const code = (id) => config.tokens.find((t) => t.id === id)?.code || id.slice(0, 6);
const lines = [];
let errors = 0;

for (const w of config.wharfs) {
  const cfg = await view(w.id, "config", []);
  if (cfg.attester !== keeper.publicKey()) {
    console.log(w.label + ": keeper is not this contract's attester (" + cfg.attester + "), skipping");
    lines.push("| " + w.label + " | skipped: keeper is not the attester | | |");
    continue;
  }
  const store = new Store(null);
  const watcher = new Watcher({ wharfId: w.id, tokens, attester: keeper, store, knownCustomers: new Set(w.customers.map(String)), lookback, log: (m) => console.log("  " + m) });
  await watcher.poll();
  const deps = Object.values(store.data.deposits);
  const fresh = deps.filter((d) => d.settleTx && d.status === "credited" && !store.data.events.some((e) => e.txHash === d.settleTx));
  for (const d of fresh) lines.push("| " + w.label + " | credited customer " + d.customer + " | " + Number(d.amount) / 1e7 + " " + code(d.token) + " | " + d.settleTx + " |");
  errors += deps.filter((d) => d.status === "error").length;
  const counts = deps.reduce((m, d) => ((m[d.status] = (m[d.status] || 0) + 1), m), {});
  console.log(w.label + ": " + deps.length + " deposits in the last " + lookback + " ledgers " + JSON.stringify(counts) + ", credited now: " + fresh.length);
}

if (process.env.GITHUB_STEP_SUMMARY) {
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, "### Wharf keeper\n\n" + (lines.length ? "| Wharf | Action | Amount | Tx |\n|---|---|---|---|\n" + lines.join("\n") : "Nothing to credit.") + "\n");
}
process.exit(errors ? 1 : 0);
