// The console's JSON API, separate from the HTTP server so it can be tested
// with stub dependencies (test/api.test.js).
import { depositAddress, inspectAddress, WharfError } from "./stellar.js";
import { toStroops } from "./amount.js";
import { parseBatchCsv } from "./amount.js";
import { pickToken } from "./tokens.js";

export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

/**
 * @param {object} ctx
 * @param {string} ctx.wharfId
 * @param {{code:string,id:string}[]} ctx.tokens
 * @param {{operator?:any, attester?:any, payer?:any, admin?:any}} ctx.keys  testnet keypairs (missing = read-only)
 * @param {object} ctx.ops    wharf.js-shaped functions: overview, balanceOf, deposit, payout, batchPayout, refund, moveBalance, setDailyLimit
 * @param {{data:object}} ctx.store  watcher store
 * @param {Set<string>|null} ctx.known  customer IDs the watcher credits
 * @param {string} ctx.explorer
 * @param {() => Promise<void>} [ctx.poll]
 */
export function createApi(ctx) {
  const { wharfId, tokens, keys, ops, store, known, explorer } = ctx;
  const need = (k) => { if (!keys[k]) throw new HttpError(403, k + " key not configured (read-only mode)"); return keys[k]; };
  const tok = (q) => pickToken(tokens, q).id;
  const amt = (v) => { try { return toStroops(v); } catch { throw new HttpError(400, "bad amount: " + v); } };
  const cust = (v) => { if (!/^\d+$/.test(String(v ?? "").trim())) throw new HttpError(400, "customer ID must be a whole number"); return String(v).trim(); };
  const addr = (v) => { const a = String(v ?? "").trim(); if (inspectAddress(a).type === "invalid") throw new HttpError(400, "bad destination address"); return a; };

  function customerIds() {
    const ids = new Set(known || []);
    for (const dep of Object.values(store.data.deposits)) if (dep.customer && ["credited", "deposited"].includes(dep.status)) ids.add(dep.customer);
    for (const ev of store.data.events) {
      if (["credited", "deposited", "paid_out"].includes(ev.name)) ids.add(ev.topics[0]);
      if (ev.name === "moved") ev.topics.slice(0, 2).forEach((t) => ids.add(t));
    }
    return [...ids].filter((x) => /^\d+$/.test(x)).sort((a, b) => (BigInt(a) < BigInt(b) ? -1 : 1)).slice(0, 40);
  }

  const routes = {
    "GET /api/info": () => ({
      network: "testnet", explorer, tokens,
      wharfs: [{ id: wharfId, label: "Merchant", customers: customerIds() }],
      evidence: [],
      can: { attest: !!keys.attester, operate: !!keys.operator, demoDeposit: !!keys.payer, admin: !!keys.admin },
    }),
    "GET /api/state": async (q) => {
      const token = tok(q.get("token"));
      const o = await ops.overview(wharfId, token);
      const customers = await Promise.all(customerIds().map(async (id) => ({
        id, address: depositAddress(wharfId, id), balance: String(await ops.balanceOf(wharfId, id, token)),
      })));
      const d = store.data;
      return {
        overview: { held: o.held, owed: o.owed, surplus: o.surplus, dailyLimit: o.dailyLimit, spentToday: o.spentToday, paused: !!o.config?.paused },
        customers,
        deposits: Object.values(d.deposits).sort((a, b) => b.ledger - a.ledger).slice(0, 50),
        events: d.events.slice(-50).reverse(),
      };
    },
    "GET /api/balance": async (q) => {
      const id = cust(q.get("customer"));
      return { id, address: depositAddress(wharfId, id), balance: String(await ops.balanceOf(wharfId, id, tok(q.get("token")))) };
    },
    "GET /api/inspect": (q) => inspectAddress(q.get("address")),
    "POST /api/demo/deposit": (_, b) => ops.deposit(need("payer"), wharfId, cust(b.customer), amt(b.amount), tok(b.token)),
    "POST /api/payout": (_, b) => ops.payout(need("operator"), wharfId, cust(b.customer), addr(b.to), amt(b.amount), tok(b.token)),
    "POST /api/batch": (_, b) => {
      const { items, errors } = parseBatchCsv(b.csv, inspectAddress);
      if (errors.length) throw new HttpError(400, errors.join("; "));
      if (!items.length) throw new HttpError(400, "batch is empty");
      return ops.batchPayout(need("operator"), wharfId, items, tok(b.token));
    },
    "POST /api/refund": (_, b) => {
      const dep = store.data.deposits[b.depositId];
      if (!dep) throw new HttpError(404, "unknown deposit");
      return ops.refund(need("operator"), wharfId, b.to ? addr(b.to) : dep.from, BigInt(dep.amount), dep.ref, dep.token);
    },
    "POST /api/move": (_, b) => ops.moveBalance(need("operator"), wharfId, cust(b.from), cust(b.to), amt(b.amount), tok(b.token)),
    "POST /api/limit": (_, b) => ops.setDailyLimit(need("admin"), wharfId, amt(b.amount), tok(b.token)),
    "POST /api/poll": async () => { await ctx.poll?.(); return { ok: true }; },
  };

  /** Run one route. Returns { status, body }; never throws. */
  async function handle(method, url, body) {
    const route = routes[method + " " + url.pathname];
    if (!route) return null;
    try {
      const out = await route(url.searchParams, body || {});
      if (method === "POST" && ctx.poll) ctx.poll().catch(() => {});
      return { status: 200, body: out };
    } catch (e) {
      const msg = e instanceof WharfError && e.code ? e.code.name : String(e.message || e);
      return { status: e.status || 400, body: { error: msg } };
    }
  }

  return { routes, handle };
}

export const toJson = (v) => JSON.stringify(v, (k, x) => (typeof x === "bigint" ? x.toString() : x));
