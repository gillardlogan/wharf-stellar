// npm start  ->  http://127.0.0.1:8787
// Serves the Wharf UI (app/site, the same bundle as the hosted demo) and a
// small JSON API. Runs the deposit watcher every few seconds when
// ATTESTER_SECRET is set. Write endpoints work only when the matching testnet
// key is in .env, and the server binds to localhost by default.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { join, extname, normalize, sep } from "node:path";
import { Keypair } from "@stellar/stellar-sdk";
import { loadEnv, APP_DIR } from "./env.js";
loadEnv();
const { TESTNET } = await import("./stellar.js");
const { Watcher, Store } = await import("./watcher.js");
const W = await import("./wharf.js");
const { parseTokens } = await import("./tokens.js");
const { createApi, toJson } = await import("./api.js");

const WHARF = process.env.WHARF_ID;
if (!WHARF) { console.error("WHARF_ID missing. Run 'npm run setup' (or set WHARF_ID for read-only mode)."); process.exit(1); }
const key = (n) => (process.env[n] ? Keypair.fromSecret(process.env[n]) : null);
const keys = { operator: key("OPERATOR_SECRET"), attester: key("ATTESTER_SECRET"), payer: key("PAYER_SECRET"), admin: key("ADMIN_SECRET") };
const tokens = parseTokens(process.env.TOKENS, TESTNET.passphrase);
const known = process.env.KNOWN_CUSTOMERS ? new Set(process.env.KNOWN_CUSTOMERS.split(",").map((s) => s.trim()).filter(Boolean)) : null;
const store = new Store(join(APP_DIR, "data", WHARF + ".json"));
const watcher = new Watcher({
  wharfId: WHARF, tokens: tokens.map((t) => t.id), attester: keys.attester, store, knownCustomers: known,
  startLedger: Number(process.env.WATCH_START_LEDGER) || undefined, log: (m) => console.log("[watcher] " + m),
});

let polling = null;
const tick = () => (polling ||= watcher.poll().catch((e) => console.error("[watcher] " + (e.message || e))).finally(() => { polling = null; }));
setInterval(tick, Number(process.env.POLL_MS || 6000));
tick();

const api = createApi({ wharfId: WHARF, tokens, keys, ops: W, store, known, explorer: TESTNET.explorer, poll: tick });

const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json", ".svg": "image/svg+xml" };
const SITE = join(APP_DIR, "site");

function readBody(req) {
  return new Promise((ok, bad) => {
    let s = "";
    req.on("data", (c) => { s += c; if (s.length > 100_000) { bad(Object.assign(new Error("body too large"), { status: 413 })); req.destroy(); } });
    req.on("end", () => { try { ok(s ? JSON.parse(s) : {}); } catch { bad(Object.assign(new Error("body is not JSON"), { status: 400 })); } });
  });
}

const srv = createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  if (url.pathname.startsWith("/api/")) {
    let body = null;
    try { if (req.method === "POST") body = await readBody(req); }
    catch (e) { res.writeHead(e.status || 400, { "content-type": "application/json" }); return res.end(toJson({ error: e.message })); }
    const out = (await api.handle(req.method, url, body)) || { status: 404, body: { error: "no such endpoint" } };
    res.writeHead(out.status, { "content-type": "application/json" });
    return res.end(toJson(out.body));
  }
  if (url.pathname === "/config.json") {
    // The UI reads this to pick its data source; here it says "console".
    const out = await api.handle("GET", new URL("/api/info", "http://localhost"));
    res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
    return res.end(toJson({ ...out.body, mode: "console" }));
  }
  const rel = normalize(decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname));
  const file = join(SITE, rel);
  if (!file.startsWith(SITE + sep)) { res.writeHead(403); return res.end("forbidden"); }
  try {
    const data = await readFile(file);
    res.writeHead(200, { "content-type": MIME[extname(file)] || "application/octet-stream" });
    res.end(data);
  } catch {
    res.writeHead(404); res.end("not found");
  }
});
const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || "127.0.0.1";
srv.listen(PORT, HOST, () => console.log("Wharf console on http://" + HOST + ":" + PORT + "  contract " + WHARF + "  tokens " + tokens.map((t) => t.code).join(", ")));
