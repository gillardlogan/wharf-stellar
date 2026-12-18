// Data sources for the UI. Both return the same shapes, so app.js doesn't care
// where the numbers come from:
//  - liveSource: the browser reads Stellar testnet directly over RPC (static site,
//    read-only). Balances and limits come from contract views, so it never
//    depends on how much event history the RPC still keeps.
//  - consoleSource: the local Node console (npm start), which also runs the
//    watcher and holds testnet keys for write actions.
import { rpc, scValToNative } from "@stellar/stellar-sdk";
import { makeViewer, readOverview, depositAddress, sv, ledgerWindows } from "../src/core.js";

const jsonSafe = (v) => JSON.parse(JSON.stringify(v, (k, x) => (typeof x === "bigint" ? x.toString() : x)));

export function liveSource(config) {
  const server = new rpc.Server(config.rpcUrl);
  const view = makeViewer(server, config.passphrase);
  const activity = new Map(); // wharfId -> { events, cursor, scannedAt }

  async function balances(wharfId, ids, token) {
    return Promise.all(ids.map(async (id) => ({
      id: String(id), address: depositAddress(wharfId, id), balance: String(await view(wharfId, "balance", [sv.u64(id), sv.addr(token)])),
      ...(await ownership(wharfId, id)),
    })));
  }

  /** Owner key and lock, from the contract (older wasm without these views: none). */
  async function ownership(wharfId, id) {
    try {
      const [owner, locked] = await Promise.all([view(wharfId, "owner", [sv.u64(id)]), view(wharfId, "locked", [sv.u64(id)])]);
      return { owner: owner ? String(owner) : null, locked: !!locked };
    } catch { return { owner: null, locked: false }; }
  }

  /** Best effort: the contract's own events still inside the RPC retention window. */
  async function recentEvents(wharfId) {
    const filters = [{ type: "contract", contractIds: [wharfId] }];
    let a = activity.get(wharfId);
    const toRow = (e) => ({
      id: e.id, txHash: e.txHash, ledger: e.ledger, at: e.ledgerClosedAt,
      name: String(scValToNative(e.topic[0])), topics: e.topic.slice(1).map((t) => String(scValToNative(t))), data: jsonSafe(scValToNative(e.value)),
    });
    if (!a) {
      const health = await server.getHealth(); // latestLedger and oldestLedger in one call
      a = { events: [], cursor: null };
      for (const [start, end] of ledgerWindows(health.oldestLedger + 10, health.latestLedger + 1, 8000)) {
        const res = await server.getEvents({ startLedger: start, endLedger: end, filters, limit: 100 });
        a.events.push(...res.events.map(toRow));
        a.cursor = res.cursor || a.cursor;
      }
      activity.set(wharfId, a);
    } else if (a.cursor) {
      const res = await server.getEvents({ cursor: a.cursor, filters, limit: 100 });
      a.events.push(...res.events.map(toRow));
      a.cursor = res.cursor || a.cursor;
    }
    return a.events.slice(-40).reverse();
  }

  return {
    mode: "live",
    async init() {
      return { network: config.network, explorer: config.explorer, wharfs: config.wharfs, tokens: config.tokens, evidence: config.evidence || [], can: {}, config };
    },
    async state(wharfId, token) {
      const w = config.wharfs.find((x) => x.id === wharfId);
      const [o, customers] = await Promise.all([readOverview(view, wharfId, token), balances(wharfId, w.customers, token)]);
      let events = [], eventsError = null;
      try { events = await recentEvents(wharfId); } catch (e) { eventsError = String(e.message || e); }
      return { overview: jsonSafe({ ...o, paused: o.config.paused }), customers, deposits: null, events, eventsError };
    },
    async balance(wharfId, id, token) {
      return (await balances(wharfId, [id], token))[0];
    },
  };
}

async function api(path, body) {
  const r = await fetch(path, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {});
  const j = await r.json().catch(() => ({ error: r.statusText }));
  if (!r.ok) throw new Error(j.error || r.statusText);
  return j;
}

export function consoleSource(info) {
  const q = (o) => new URLSearchParams(o).toString();
  return {
    mode: "console",
    async init() { return info; },
    state: (wharfId, token) => api("/api/state?" + q({ token })),
    balance: (wharfId, id, token) => api("/api/balance?" + q({ customer: id, token })),
    act: (path, body) => api(path, body),
  };
}

/**
 * One request decides the mode: on a static host config.json is the committed
 * file (live, read-only); the local console serves its own config.json with
 * mode "console" and the write actions its keys allow.
 */
export async function detectSource() {
  const r = await fetch("./config.json", { cache: "no-store" });
  if (!r.ok) throw new Error("config.json missing (HTTP " + r.status + ")");
  const config = await r.json();
  return config.mode === "console" ? consoleSource(config) : liveSource(config);
}
