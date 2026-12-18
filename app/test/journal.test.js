import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { deltasFromEvent, mergeDeltas, replayJournal, verifyWharfJournal, ZERO_HEAD } from "../src/journal.js";

const XLM = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
const snap = JSON.parse(readFileSync(new URL("../data/journal-snapshot.json", import.meta.url), "utf8"));

test("committed journal snapshot replays to every Wharf's expected SHA-256 head", async () => {
  const entries = Object.values(snap.wharfs);
  assert.equal(entries.length, 3);
  for (const e of entries) {
    const rep = await replayJournal(e.deltas);
    assert.equal(rep.seq, e.expectedSeq, e.label + " seq");
    assert.equal(rep.head, e.expectedHead, e.label + " head");
  }
});

test("deltasFromEvent decodes positive, negative and two-sided moved events", () => {
  assert.deepEqual(
    deltasFromEvent({ name: "deposited", topics: [1001n, XLM], data: { amount: 500n }, ledger: 10, txHash: "a", id: "e1" }),
    [{ event: "deposited", ledger: 10, txHash: "a", id: "e1", customer: "1001", token: XLM, delta: "500" }],
  );
  assert.deepEqual(
    deltasFromEvent({ name: "settled", topics: [1001n, XLM], data: { amount: 200n }, ledger: 11, txHash: "b", id: "e2" }),
    [{ event: "settled", ledger: 11, txHash: "b", id: "e2", customer: "1001", token: XLM, delta: "-200" }],
  );
  assert.deepEqual(
    deltasFromEvent({ name: "moved", topics: [1n, 2n], data: { token: XLM, amount: 75n }, ledger: 12, txHash: "c", id: "e3" }),
    [
      { event: "moved", ledger: 12, txHash: "c", id: "e3", customer: "1", token: XLM, delta: "-75" },
      { event: "moved", ledger: 12, txHash: "c", id: "e3", customer: "2", token: XLM, delta: "75" },
    ],
  );
  assert.deepEqual(deltasFromEvent({ name: "reserves_proven", topics: [], data: {}, ledger: 13 }), []);
});

test("mergeDeltas deduplicates snapshot + live events while keeping both halves of moved", () => {
  const m1 = { event: "moved", ledger: 12, txHash: "c", id: "e3", customer: "1", token: XLM, delta: "-75" };
  const m2 = { event: "moved", ledger: 12, txHash: "c", id: "e3", customer: "2", token: XLM, delta: "75" };
  const d3 = { event: "deposited", ledger: 14, txHash: "d", id: "e4", customer: "2", token: XLM, delta: "100" };
  const merged = mergeDeltas([m1, m2], [m1, m2, d3]);
  assert.equal(merged.length, 3);
  assert.equal(merged[0].delta, "-75");
  assert.equal(merged[1].delta, "75");
  assert.equal(merged[2].id, "e4");
});

test("verifyWharfJournal checks simulated prove_reserves and recomputed journal head", async () => {
  const harbour = Object.values(snap.wharfs).find((w) => w.label === "Harbour");
  const headBytes = new Uint8Array(harbour.expectedHead.match(/../g).map((x) => parseInt(x, 16)));
  const server = {
    getHealth: async () => ({ oldestLedger: harbour.snapshotLedger, latestLedger: harbour.snapshotLedger }),
    getEvents: async () => ({ events: [] }),
  };
  const rep = await replayJournal(harbour.deltas);
  const owed = rep.owedByToken.get(XLM);
  const view = async (_id, fn) => {
    if (fn === "journal") return [BigInt(harbour.expectedSeq), headBytes];
    if (fn === "prove_reserves") return { reserves: [{ token: XLM, held: owed, owed, surplus: 0n }] };
    throw new Error("unexpected " + fn);
  };
  const res = await verifyWharfJournal(server, view, harbour.id, { snapshot: harbour });
  assert.equal(res.headMatches, true);
  assert.equal(res.allSolvent, true);
  assert.equal(res.owedMatches, true);
  assert.equal(res.replayedHead, harbour.expectedHead);
  assert.notEqual(res.replayedHead, ZERO_HEAD);
});
