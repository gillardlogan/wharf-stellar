// The hosted demo's payment helpers (ui/pay.js) against stubs: no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Keypair, Account, TransactionBuilder, Operation, Asset, Memo, nativeToScVal, scValToNative, xdr, Address } from "@stellar/stellar-sdk";
import * as P from "../ui/pay.js";
import * as V from "../ui/view.js";
import { xlmSac, depositRef, NETWORKS } from "../src/core.js";

const WHARF = "CA7ITZC7MRUPDNAFSM6VIMVUE54KMSW5JNZFLI3ZV4M5APWYNZ3EU5YQ";
const XLM = xlmSac();
const PASS = NETWORKS.testnet.passphrase;
const PAYER = Keypair.random().publicKey();

const transferEvent = (id, txHash, muxedId) => ({
  id, txHash, ledger: 100, contractId: XLM,
  topic: [xdr.ScVal.scvSymbol("transfer"), new Address(PAYER).toScVal(), new Address(WHARF).toScVal(), nativeToScVal("native")],
  value: xdr.ScVal.scvMap([
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("amount"), val: nativeToScVal(10000000n, { type: "i128" }) }),
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("to_muxed_id"), val: nativeToScVal(BigInt(muxedId), { type: "u64" }) }),
  ]),
});

test("memo matching: missing, unknown, wrong customer, correct", () => {
  const c = ["1001", "1002", "1003"];
  assert.equal(P.matchMemo(null, c, "1001").outcome, "missing");
  assert.equal(P.matchMemo("1010", c, "1001").outcome, "unknown");
  const w = P.matchMemo("1002", c, "1001");
  assert.equal(w.outcome, "wrong");
  assert.equal(w.customer, "1002");
  assert.equal(P.matchMemo("1001", c, "1001").outcome, "ok");
});

test("memoOf reads the memo back from a transaction envelope", () => {
  const kp = Keypair.random();
  const build = (memo) => {
    const b = new TransactionBuilder(new Account(kp.publicKey(), "1"), { fee: "100", networkPassphrase: PASS })
      .addOperation(Operation.payment({ destination: PAYER, asset: Asset.native(), amount: "1" })).setTimeout(30);
    if (memo) b.addMemo(memo);
    return b.build().toEnvelope();
  };
  assert.equal(P.memoOf(build(Memo.text("1002")), PASS), "1002");
  assert.equal(P.memoOf(build(null), PASS), null);
  assert.equal(P.memoOf(build(Memo.id("42")).toXDR("base64"), PASS), "42");
});

test("decodeTransfer and findTransfer pick this transaction's event and its to_muxed_id", async () => {
  const ev = [transferEvent("e1", "a".repeat(64), 1002), transferEvent("e2", "b".repeat(64), 1001)];
  const calls = [];
  const server = { getEvents: async (req) => { calls.push(req); return { events: ev }; } };
  const t = await P.findTransfer(server, XLM, WHARF, 100, "b".repeat(64), { tries: 1 });
  assert.equal(t.toMuxedId, "1001");
  assert.equal(t.to, WHARF);
  assert.equal(t.amount, "10000000");
  assert.equal(t.ref, Buffer.from(depositRef("e2")).toString("hex"));
  assert.deepEqual([calls[0].startLedger, calls[0].endLedger], [100, 101]);
  await assert.rejects(P.findTransfer(server, XLM, WHARF, 100, "c".repeat(64), { tries: 2, waitMs: 1 }));
});

test("waitForRef polls ref_used until the keeper has credited", async () => {
  let n = 0;
  const view = async (id, method, [ref]) => { assert.equal(method, "ref_used"); assert.equal(Buffer.from(scValToNative(ref)).toString("hex"), "ab".repeat(32)); return ++n >= 3; };
  const ticks = [];
  assert.equal(await P.waitForRef(view, WHARF, "ab".repeat(32), { everyMs: 1, onTick: (ms) => ticks.push(ms) }), true);
  assert.equal(n, 3);
  assert.equal(ticks.length, 2);
  assert.equal(await P.waitForRef(async () => false, WHARF, "ab".repeat(32), { everyMs: 1, timeoutMs: 5 }), false);
});

test("friendbot: success and already-funded both count as funded", async () => {
  assert.equal(await P.fund(async () => ({ ok: true }), PAYER), true);
  assert.equal(await P.fund(async () => ({ ok: false, status: 400, text: async () => "createAccountAlreadyExist" }), PAYER), true);
  await assert.rejects(P.fund(async () => ({ ok: false, status: 503, text: async () => "down" }), PAYER), /friendbot/);
});

test("the browser wallet lives in storage and is a valid key", () => {
  const store = new Map();
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
  assert.equal(P.loadWallet(storage), null);
  const kp = P.newWallet(storage);
  assert.equal(P.loadWallet(storage).publicKey(), kp.publicKey());
});

test("keeper status comes from the public GitHub API, and failures are quiet", async () => {
  const ok = async (url) => ({ ok: true, json: async () => ({ workflow_runs: [{ run_started_at: "2026-12-15T02:00:00Z", status: "completed", conclusion: "success", html_url: "https://github.com/x", event: "schedule" }] }), url });
  assert.deepEqual(await P.keeperStatus(ok, "o/r", "keeper.yml"), { at: "2026-12-15T02:00:00Z", status: "completed", conclusion: "success", url: "https://github.com/x", event: "schedule" });
  assert.equal(await P.keeperStatus(async () => ({ ok: false }), "o/r", "keeper.yml"), null);
  const runs = [{ status: "completed", conclusion: "cancelled", created_at: "2026-12-15T03:00:00Z" }, { status: "in_progress", run_started_at: "2026-12-15T02:38:00Z", html_url: "https://github.com/run", event: "workflow_dispatch" }];
  const loop = await P.keeperStatus(async () => ({ ok: true, json: async () => ({ workflow_runs: runs }) }), "o/r", "keeper-loop.yml");
  assert.equal(loop.status, "in_progress", "a running loop wins over a newer cancelled run");
});

test("step and outcome renderers, elapsed time", () => {
  assert.match(V.renderSteps([{ state: "done", html: "a" }, { state: "wait", html: "b" }]), /step done.*step wait/s);
  assert.match(V.renderOutcome(false, "<x>", "t"), /&lt;x&gt;/);
  assert.equal(V.elapsed(75000), "1 min 15 s");
  assert.equal(V.elapsed(4000), "4 s");
});

test("last credit and relative times for the keeper line", () => {
  const evs = [{ name: "paid_out" }, { name: "credited", txHash: "a", at: "2026-12-15T02:00:00Z" }, { name: "credited", txHash: "b" }];
  assert.equal(P.lastCredit(evs).txHash, "a");
  assert.equal(P.lastCredit([]), null);
  const now = Date.parse("2026-12-15T02:00:00Z");
  assert.equal(P.ago("2026-12-15T01:59:40Z", now), "under a minute");
  assert.equal(P.ago("2026-12-15T01:56:00Z", now), "4 min");
  assert.equal(P.ago("2026-12-14T23:55:00Z", now), "2 h 5 min");
});
