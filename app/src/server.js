// npm start  ->  http://127.0.0.1:8787
// Serves the Wharf console and a small JSON API. It runs the deposit watcher
// every few seconds when ATTESTER_SECRET is set. Write endpoints exist only
// when the matching testnet key is in .env, and the server binds to localhost.
import { createServer } from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { join, extname } from "node:path";
import { Keypair } from "@stellar/stellar-sdk";
import { loadEnv, APP_DIR } from "./env.js";
loadEnv();
import { depositAddress, inspectAddress, TESTNET, WharfError } from "./stellar.js";
import { Watcher, Store } from "./watcher.js";
import * as W from "./wharf.js";
import { toStroops, fromStroops, parseBatchCsv } from "./amount.js";

const WHARF = process.env.WHARF_ID;
if (!WHARF) { console.error("WHARF_ID missing. Run 'npm run setup' (or set WHARF_ID for read-only mode)."); process.exit(1); }
const key = (n) => (process.env[n] ? Keypair.fromSecret(process.env[n]) : null);
const keys = { operator: key("OPERATOR_SECRET"), attester: key("ATTESTER_SECRET"), payer: key("PAYER_SECRET"), admin: key("ADMIN_SECRET") };
const known = process.env.KNOWN_CUSTOMERS ? new Set(process.env.KNOWN_CUSTOMERS.split(",").map((s) => s.trim())) : null;
const store = new Store(join(APP_DIR, "data", WHARF + ".json"));
const watcher = new Watcher({ wharfId: WHARF, tokens: [W.XLM_SAC], attester: keys.attester, store, knownCustomers: known, startLedger: Number(process.env.WATCH_START_LEDGER) || undefined, log: (m) => console.log("[watcher] " + m) });

let polling = false;
async function tick() {
  if (polling) return;
  polling = true;
  try { await watcher.poll(); } catch (e) { console.error("[watcher] " + (e.message || e)); } finally { polling = false; }
}
setInterval(tick, Number(process.env.POLL_MS || 6000));
tick();

const json = (res, code, body) => {
  res.writeHead(code, { "content-type": "application/json" });
  res.end(JSON.stringify(body, (k, v) => (typeof v === "bigint" ? v.toString() : v)));
};
const readBody = (req) => new Promise((ok, bad) => {
  let s = "";
  req.on("data", (c) => { s += c; if (s.length > 100_000) bad(new Error("body too large")); });
  req.on("end", () => { try { ok(s ? JSON.parse(s) : {}); } catch (e) { bad(e); } });
});
const need = (k) => { if (!keys[k]) throw Object.assign(new Error(k + " key not configured (read-only mode)"), { status: 403 }); return keys[k]; };
const errBody = (e) => ({ error: e instanceof WharfError && e.code ? e.code.name : String(e.message || e) });

async function state() {
  const o = await W.overview(WHARF);
  const d = store.data;
  const ids = new Set();
  for (const dep of Object.values(d.deposits)) if (dep.customer) ids.add(dep.customer);
  for (const ev of d.events) if (ev.name === "credited" || ev.name === "paid_out" || ev.name === "moved") ev.topics.slice(0, 2).forEach((t) => /^\d+$/.test(t) && ids.add(t));
  if (known) known.forEach((k) => ids.add(k));
  const customers = await Promise.all([...ids].slice(0, 40).map(async (id) => ({
    id, address: depositAddress(WHARF, id), balance: fromStroops(await W.balanceOf(WHARF, id)),
  })));
  return {
    network: "testnet", explorer: TESTNET.explorer, wharf: WHARF, token: { id: W.XLM_SAC, code: "XLM" },
    overview: { held: fromStroops(o.held), owed: fromStroops(o.owed), surplus: fromStroops(o.surplus), dailyLimit: fromStroops(o.dailyLimit), spentToday: fromStroops(o.spentToday), config: o.config },
    customers: customers.sort((a, b) => Number(a.id) - Number(b.id)),
    deposits: Object.values(d.deposits).sort((a, b) => b.ledger - a.ledger).slice(0, 50).map((x) => ({ ...x, amount: fromStroops(x.amount) })),
    events: d.events.slice(-50).reverse(),
    can: { attest: !!keys.attester, operate: !!keys.operator, demoDeposit: !!keys.payer, admin: !!keys.admin },
  };
}

const routes = {
  "GET /api/state": () => state(),
  "GET /api/inspect": (q) => inspectAddress(q.get("address")),
  "GET /api/deposit-address": (q) => ({ address: depositAddress(WHARF, q.get("customer")) }),
  "POST /api/demo/deposit": async (_, b) => W.deposit(need("payer"), WHARF, b.customer, toStroops(b.amount)),
  "POST /api/payout": async (_, b) => W.payout(need("operator"), WHARF, b.customer, b.to, toStroops(b.amount)),
  "POST /api/batch": async (_, b) => {
    const { items, errors } = parseBatchCsv(b.csv, inspectAddress);
    if (errors.length) throw Object.assign(new Error(errors.join("; ")), { status: 400 });
    return W.batchPayout(need("operator"), WHARF, items);
  },
  "POST /api/refund": async (_, b) => {
    const dep = store.data.deposits[b.depositId];
    if (!dep) throw Object.assign(new Error("unknown deposit"), { status: 404 });
    return W.refund(need("operator"), WHARF, b.to || dep.from, BigInt(dep.amount), dep.ref);
  },
  "POST /api/move": async (_, b) => W.moveBalance(need("operator"), WHARF, b.from, b.to, toStroops(b.amount)),
  "POST /api/limit": async (_, b) => W.setDailyLimit(need("admin"), WHARF, toStroops(b.amount)),
  "POST /api/poll": async () => { await tick(); return { ok: true }; },
};

const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml" };
const WEB = join(APP_DIR, "web");

const srv = createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  const route = routes[req.method + " " + url.pathname];
  if (route) {
    try {
      const body = req.method === "POST" ? await readBody(req) : null;
      const out = await route(url.searchParams, body);
      if (req.method === "POST") tick();
      return json(res, 200, out);
    } catch (e) { return json(res, e.status || 400, errBody(e)); }
  }
  const file = join(WEB, url.pathname === "/" ? "index.html" : url.pathname.replace(/\.\.+/g, ""));
  if (file.startsWith(WEB) && existsSync(file)) {
    res.writeHead(200, { "content-type": MIME[extname(file)] || "application/octet-stream" });
    return res.end(readFileSync(file));
  }
  res.writeHead(404).end("not found");
});
const PORT = Number(process.env.PORT || 8787);
srv.listen(PORT, process.env.HOST || "127.0.0.1", () => console.log("Wharf console on http://" + (process.env.HOST || "127.0.0.1") + ":" + PORT + "  contract " + WHARF));
