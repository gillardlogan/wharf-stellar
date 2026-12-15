// The deposit watcher ("attester").
//
// Reads Stellar Asset Contract transfer events whose destination is the Wharf
// contract (for every token it is told about), takes the customer ID from the
// event's to_muxed_id (CAP-84), and calls Wharf.credit with a reference derived
// from the event ID. The contract itself enforces that the credit is backed and
// not a replay, so a buggy or restarted watcher cannot double-credit or create
// unbacked balances. Deposits made through the trustless Wharf.deposit call
// are already credited by the contract; the watcher only records them.
//
// Scanning: the first scan walks from the start ledger to now in windows of
// about 8,000 ledgers (RPC rejects wider getEvents ranges), clamped to what the
// RPC still retains. After that it follows the RPC cursor.
import { xdr, scValToNative } from "@stellar/stellar-sdk";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname } from "node:path";
import * as stellar from "./stellar.js";

const { sv, depositRef, WharfError, ledgerWindows } = stellar;
const PAGE = 100;

export class Store {
  constructor(path) {
    this.path = path;
    this.data = path && existsSync(path)
      ? JSON.parse(readFileSync(path, "utf8"))
      : { cursor: null, startLedger: null, deposits: {}, events: [] };
  }
  save() {
    if (!this.path) return;
    mkdirSync(dirname(this.path), { recursive: true });
    writeFileSync(this.path, JSON.stringify(this.data, (k, v) => (typeof v === "bigint" ? v.toString() : v), 2));
  }
}

export class Watcher {
  /**
   * @param {object} o
   * @param {string} o.wharfId     Wharf contract ID (C...)
   * @param {string[]} o.tokens    token contract IDs to watch (SACs), at most 4
   * @param {import("@stellar/stellar-sdk").Keypair|null} o.attester  signs credits; null = read-only
   * @param {Store} o.store
   * @param {Set<string>|null} [o.knownCustomers]  if set, only these IDs are credited
   * @param {number} [o.startLedger] first ledger to scan when the store is empty
   * @param {number} [o.lookback]    ledgers to look back when no startLedger (default 500)
   * @param {number} [o.window]      ledgers per getEvents window (default 8000)
   * @param {(msg:string)=>void} [o.log]
   * @param {object} [o.rpc]  { server, view, invoke }; defaults to the live testnet helpers (tests pass stubs)
   */
  constructor(o) {
    Object.assign(this, { log: () => {}, knownCustomers: null, window: 8000, lookback: 500 }, o);
    if (!this.tokens?.length || this.tokens.length > 4) throw new RangeError("watch between 1 and 4 tokens");
    this.rpc = { server: stellar.server, view: stellar.view, invoke: stellar.invoke, ...(o.rpc || {}) };
  }

  filters() {
    const toWharf = [xdr.ScVal.scvSymbol("transfer").toXDR("base64"), "*", sv.addr(this.wharfId).toXDR("base64"), "*"];
    return [
      { type: "contract", contractIds: this.tokens, topics: [toWharf] },
      { type: "contract", contractIds: [this.wharfId] },
    ];
  }

  /** Fetch new events, record them, and credit what can be credited. */
  async poll() {
    const d = this.store.data;
    if (d.cursor) {
      try {
        await this.follow();
      } catch (err) {
        // The cursor fell out of the RPC's retention window (e.g. after a long pause).
        this.log("cursor expired (" + String(err.message || err).slice(0, 80) + "), rescanning recent ledgers");
        d.cursor = null;
        d.startLedger = null;
        await this.scan();
      }
    } else {
      await this.scan();
    }
    this.store.save();
    if (this.attester) await this.creditPending();
    this.store.save();
  }

  /** First scan: windowed from the start ledger (clamped to retention) to now. */
  async scan() {
    const d = this.store.data;
    const { server } = this.rpc;
    const latest = (await server.getLatestLedger()).sequence;
    const oldest = server.getHealth ? (await server.getHealth().catch(() => ({}))).oldestLedger || 1 : 1;
    const wanted = d.startLedger || this.startLedger || latest - this.lookback;
    const from = Math.max(oldest, wanted, 1);
    d.startLedger = from;
    let cursor = null;
    for (const [start, end] of ledgerWindows(from, latest + 1, this.window)) {
      let pageCursor = null;
      for (let page = 0; page < 50; page++) {
        const req = pageCursor
          ? { cursor: pageCursor, endLedger: end, filters: this.filters(), limit: PAGE }
          : { startLedger: start, endLedger: end, filters: this.filters(), limit: PAGE };
        const res = await server.getEvents(req);
        for (const e of res.events) this.record(e);
        pageCursor = res.cursor || pageCursor;
        if (res.events.length < PAGE) break;
      }
      cursor = pageCursor || cursor;
    }
    d.cursor = cursor;
  }

  /** Later polls: page forward from the saved cursor. */
  async follow() {
    const d = this.store.data;
    for (let page = 0; page < 20; page++) {
      const res = await this.rpc.server.getEvents({ cursor: d.cursor, filters: this.filters(), limit: PAGE });
      for (const e of res.events) this.record(e);
      d.cursor = res.cursor || d.cursor;
      if (res.events.length < PAGE) break;
    }
  }

  record(e) {
    const d = this.store.data;
    const contract = String(e.contractId);
    const topics = e.topic.map((t) => scValToNative(t));
    const value = scValToNative(e.value);
    if (contract === this.wharfId) {
      if (d.events.some((x) => x.id === e.id)) return;
      d.events.push({ id: e.id, txHash: e.txHash, ledger: e.ledger, at: e.ledgerClosedAt, name: String(topics[0]), topics: topics.slice(1).map(String), data: value });
      if (d.events.length > 500) d.events.splice(0, d.events.length - 500);
      // Keep deposit status in step with what the contract did.
      // A trustless deposit: the payer called Wharf.deposit, which moved the
      // tokens and credited the customer itself. Mark its transfer as settled.
      if (topics[0] === "deposited") {
        const dep = Object.values(d.deposits).find((x) => x.txHash === e.txHash && x.token === String(topics[2]) && x.amount === String(value.amount));
        if (dep) { dep.status = "deposited"; dep.customer = String(topics[1]); dep.settleTx = e.txHash; delete dep.error; }
      }
      if (topics[0] === "credited" || topics[0] === "refunded") {
        const ref = Buffer.from(value.deposit_ref).toString("hex");
        const dep = Object.values(d.deposits).find((x) => x.ref === ref);
        if (dep) { dep.status = String(topics[0]); dep.settleTx = e.txHash; delete dep.error; }
      }
      return;
    }
    if (topics[0] !== "transfer" || String(topics[2]) !== this.wharfId) return;
    if (d.deposits[e.id]) return;
    const amount = typeof value === "object" && value !== null && "amount" in value ? value.amount : value;
    const muxed = typeof value === "object" && value !== null && value.to_muxed_id !== undefined ? value.to_muxed_id : null;
    const direct = d.events.find((x) => x.name === "deposited" && x.txHash === e.txHash && x.topics[1] === contract);
    d.deposits[e.id] = {
      id: e.id, txHash: e.txHash, ledger: e.ledger, at: e.ledgerClosedAt, token: contract,
      from: String(topics[1]), amount: String(amount), customer: muxed === null ? null : String(muxed),
      ref: Buffer.from(depositRef(e.id)).toString("hex"), status: muxed === null ? "unattributed" : "pending",
    };
    if (direct) Object.assign(d.deposits[e.id], { status: "deposited", customer: direct.topics[0], settleTx: e.txHash });
    this.log("deposit " + e.id + " customer=" + (muxed ?? "none") + " amount=" + amount + " token=" + contract.slice(0, 6));
  }

  async creditPending() {
    const { view, invoke } = this.rpc;
    for (const dep of Object.values(this.store.data.deposits)) {
      if (dep.status !== "pending") continue;
      if (this.knownCustomers && !this.knownCustomers.has(dep.customer)) { dep.status = "unknown-customer"; continue; }
      const ref = Buffer.from(dep.ref, "hex");
      if (await view(this.wharfId, "ref_used", [sv.bytes32(ref)])) { dep.status = "credited"; continue; }
      try {
        const r = await invoke(this.attester, this.wharfId, "credit", [sv.u64(dep.customer), sv.addr(dep.token), sv.i128(dep.amount), sv.bytes32(ref)]);
        dep.status = "credited"; dep.settleTx = r.hash;
        this.log("credited " + dep.customer + " +" + dep.amount + " tx " + r.hash);
      } catch (err) {
        dep.status = "error"; dep.error = err instanceof WharfError && err.code ? err.code.name : String(err.message).slice(0, 200);
        this.log("credit failed for " + dep.id + ": " + dep.error);
      }
    }
  }
}
