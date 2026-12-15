// Watcher against a stub RPC that serves real XDR events: windowed first scan,
// crediting from to_muxed_id, restart safety and cursor expiry.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Keypair, nativeToScVal, scValToNative, xdr, Address } from "@stellar/stellar-sdk";
import { Watcher, Store } from "../src/watcher.js";
import { xlmSac, depositRef } from "../src/core.js";

const WHARF = "CA7ITZC7MRUPDNAFSM6VIMVUE54KMSW5JNZFLI3ZV4M5APWYNZ3EU5YQ";
const XLM = xlmSac();
const PAYER = Keypair.random().publicKey();

const transfer = (id, ledger, amount, muxedId) => ({
  id, ledger, txHash: id.padEnd(64, "0"), ledgerClosedAt: "2026-12-15T00:00:00Z", contractId: XLM,
  topic: [xdr.ScVal.scvSymbol("transfer"), new Address(PAYER).toScVal(), new Address(WHARF).toScVal(), nativeToScVal("native")],
  value: muxedId === null
    ? nativeToScVal(BigInt(amount), { type: "i128" })
    : xdr.ScVal.scvMap([
        new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("amount"), val: nativeToScVal(BigInt(amount), { type: "i128" }) }),
        new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("to_muxed_id"), val: nativeToScVal(BigInt(muxedId), { type: "u64" }) }),
      ]),
});

/** A tiny in-memory RPC: events by ledger, getEvents honouring start/end/cursor. */
function stubRpc(events, { latest = 30000, oldest = 1000, maxSpan = 10000 } = {}) {
  const calls = [];
  const used = new Set();
  const credits = [];
  const server = {
    getLatestLedger: async () => ({ sequence: latest }),
    getHealth: async () => ({ oldestLedger: oldest }),
    getEvents: async (req) => {
      calls.push(req);
      if (req.cursor === "expired") throw new Error("cursor is older than retention");
      if (!req.cursor && req.endLedger && req.endLedger - req.startLedger > maxSpan) throw new Error("range too wide");
      const after = req.cursor ? Number(req.cursor) : req.startLedger - 1;
      const end = req.endLedger ?? Infinity;
      const hits = events.filter((e) => e.ledger > after && e.ledger < end && (req.cursor ? true : e.ledger >= req.startLedger)).slice(0, req.limit);
      const last = hits.length ? hits[hits.length - 1].ledger : Math.min(end - 1, latest);
      return { events: hits, cursor: String(last) };
    },
  };
  const view = async (contract, method, [ref]) => (method === "ref_used" ? used.has(Buffer.from(scValToNative(ref)).toString("hex")) : null);
  const invoke = async (kp, contract, method, args) => {
    const ref = Buffer.from(scValToNative(args[3])).toString("hex");
    if (used.has(ref)) throw new Error("RefAlreadyUsed");
    used.add(ref);
    credits.push({ customer: String(scValToNative(args[0])), ref });
    return { hash: "c".repeat(64) };
  };
  return { server, view, invoke, calls, credits, used };
}

const watcher = (rpc, store, extra = {}) =>
  new Watcher({ wharfId: WHARF, tokens: [XLM], attester: Keypair.random(), store, knownCustomers: new Set(["1001", "1002"]), startLedger: 2000, rpc, ...extra });

test("first scan walks the range in windows the RPC accepts", async () => {
  const rpc = stubRpc([transfer("e1", 2500, 120000000, 1001), transfer("e2", 21000, 80000000, 1002)]);
  const store = new Store(null);
  await watcher(rpc, store).poll();
  const ranges = rpc.calls.filter((c) => c.startLedger).map((c) => [c.startLedger, c.endLedger]);
  assert.deepEqual(ranges, [[2000, 10000], [10000, 18000], [18000, 26000], [26000, 30001]]);
  assert.deepEqual(rpc.credits.map((c) => c.customer), ["1001", "1002"]);
  assert.equal(rpc.credits[0].ref, Buffer.from(depositRef("e1")).toString("hex"));
  assert.equal(store.data.deposits.e1.status, "credited");
});

test("start ledger is clamped to what the RPC still retains", async () => {
  const rpc = stubRpc([], { oldest: 5000 });
  await watcher(rpc, new Store(null)).poll();
  assert.equal(rpc.calls[0].startLedger, 5000);
});

test("unknown IDs and memo-less deposits are left for refund, never credited", async () => {
  const rpc = stubRpc([transfer("e1", 2100, 20000000, 999999), transfer("e2", 2200, 10000000, null)]);
  const store = new Store(null);
  await watcher(rpc, store).poll();
  assert.equal(rpc.credits.length, 0);
  assert.equal(store.data.deposits.e1.status, "unknown-customer");
  assert.equal(store.data.deposits.e2.status, "unattributed");
});

test("a restarted watcher with lost state does not credit twice", async () => {
  const events = [transfer("e1", 2500, 120000000, 1001)];
  const rpc = stubRpc(events);
  await watcher(rpc, new Store(null)).poll();
  await watcher(rpc, new Store(null)).poll(); // fresh store, same chain
  assert.equal(rpc.credits.length, 1);
});

test("an expired cursor triggers a rescan instead of a crash", async () => {
  const rpc = stubRpc([transfer("e1", 29990, 50000000, 1001)]);
  const store = new Store(null);
  store.data.cursor = "expired";
  const w = watcher(rpc, store, { startLedger: undefined, lookback: 100 });
  await w.poll();
  assert.equal(rpc.credits.length, 1);
  assert.notEqual(store.data.cursor, "expired");
});

test("follows the cursor after the first scan", async () => {
  const events = [transfer("e1", 2500, 10000000, 1001)];
  const rpc = stubRpc(events);
  const store = new Store(null);
  const w = watcher(rpc, store);
  await w.poll();
  events.push(transfer("e2", 30005, 30000000, 1002)); // a later ledger
  rpc.calls.length = 0;
  await w.poll();
  assert.ok(rpc.calls.every((c) => c.cursor && !c.startLedger));
  assert.deepEqual(rpc.credits.map((c) => c.customer), ["1001", "1002"]);
});

test("trustless deposits are recorded as settled and never credited again", async () => {
  // Wharf.deposit emits the SAC transfer (to the plain contract address, no
  // to_muxed_id) and then its own "deposited" event in the same transaction.
  const t = transfer("e9", 2300, 50000000, null);
  const deposited = {
    id: "e9b", ledger: 2300, txHash: t.txHash, ledgerClosedAt: t.ledgerClosedAt, contractId: WHARF,
    topic: [xdr.ScVal.scvSymbol("deposited"), nativeToScVal(1002n, { type: "u64" }), new Address(XLM).toScVal()],
    value: xdr.ScVal.scvMap([
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("amount"), val: nativeToScVal(50000000n, { type: "i128" }) }),
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("balance"), val: nativeToScVal(50000000n, { type: "i128" }) }),
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("from"), val: new Address(PAYER).toScVal() }),
    ]),
  };
  for (const order of [[t, deposited], [deposited, t]]) {
    const rpc = stubRpc(order);
    const store = new Store(null);
    await watcher(rpc, store).poll();
    assert.equal(rpc.credits.length, 0);
    assert.equal(store.data.deposits.e9.status, "deposited");
    assert.equal(store.data.deposits.e9.customer, "1002");
  }
});
