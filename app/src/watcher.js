// The deposit watcher ("attester").
//
// Reads Stellar Asset Contract transfer events whose destination is the Wharf
// contract, takes the customer ID from the event's to_muxed_id (CAP-84), and
// calls Wharf.credit with a reference derived from the event ID. The contract
// itself enforces that the credit is backed and not a replay, so a buggy or
// restarted watcher cannot double-credit or create unbacked balances.
import { xdr, scValToNative } from "@stellar/stellar-sdk";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname } from "node:path";
import { server, sv, depositRef, invoke, view, WharfError } from "./stellar.js";

export class Store {
  constructor(path) {
    this.path = path;
    this.data = existsSync(path)
      ? JSON.parse(readFileSync(path, "utf8"))
      : { cursor: null, startLedger: null, deposits: {}, events: [] };
  }
  save() {
    mkdirSync(dirname(this.path), { recursive: true });
    writeFileSync(this.path, JSON.stringify(this.data, (k, v) => (typeof v === "bigint" ? v.toString() : v), 2));
  }
}

export class Watcher {
  /**
   * @param {object} o
   * @param {string} o.wharfId     Wharf contract ID (C...)
   * @param {string[]} o.tokens    token contract IDs to watch (SACs)
   * @param {import("@stellar/stellar-sdk").Keypair|null} o.attester  signs credits; null = read-only
   * @param {Store} o.store
   * @param {Set<string>|null} o.knownCustomers  if set, only these IDs are credited
   * @param {number} [o.startLedger] first ledger to scan when the store is empty
   * @param {number} [o.lookback]    ledgers to look back when no startLedger (default 500)
   * @param {(msg:string)=>void} [o.log]
   */
  constructor(o) {
    Object.assign(this, { log: () => {}, knownCustomers: null }, o);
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
    if (!d.cursor && !d.startLedger) {
      // RPC limits how far one getEvents call may scan, so start close to now
      // unless told otherwise (e.g. the contract's deploy ledger).
      const latest = await server.getLatestLedger();
      d.startLedger = this.startLedger || Math.max(1, latest.sequence - (this.lookback || 500));
    }
    for (let page = 0; page < 20; page++) {
      const req = d.cursor
        ? { cursor: d.cursor, filters: this.filters(), limit: 100 }
        : { startLedger: d.startLedger, filters: this.filters(), limit: 100 };
      const res = await server.getEvents(req);
      for (const e of res.events) this.record(e);
      d.cursor = res.cursor || d.cursor;
      if (res.events.length < 100) break;
    }
    this.store.save();
    if (this.attester) await this.creditPending();
    this.store.save();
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
      if (topics[0] === "credited" || topics[0] === "refunded") {
        const ref = Buffer.from(value.deposit_ref).toString("hex");
        const dep = Object.values(d.deposits).find((x) => x.ref === ref);
        if (dep) { dep.status = String(topics[0]); dep.settleTx = e.txHash; }
      }
      return;
    }
    if (topics[0] !== "transfer" || String(topics[2]) !== this.wharfId) return;
    if (d.deposits[e.id]) return;
    const amount = typeof value === "object" && value !== null && "amount" in value ? value.amount : value;
    const muxed = typeof value === "object" && value !== null && value.to_muxed_id !== undefined ? value.to_muxed_id : null;
    d.deposits[e.id] = {
      id: e.id, txHash: e.txHash, ledger: e.ledger, at: e.ledgerClosedAt, token: contract,
      from: String(topics[1]), amount: String(amount), customer: muxed === null ? null : String(muxed),
      ref: depositRef(e.id).toString("hex"), status: muxed === null ? "unattributed" : "pending",
    };
    this.log("deposit " + e.id + " customer=" + (muxed ?? "none") + " amount=" + amount);
  }

  async creditPending() {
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
