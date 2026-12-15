// Offline unit tests: no network needed.  npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import { depositAddress, inspectAddress, muxedAccountAddress, depositRef, decodeError, sv } from "../src/stellar.js";
import { toStroops, fromStroops, parseBatchCsv } from "../src/amount.js";

const C = "CA7ITZC7MRUPDNAFSM6VIMVUE54KMSW5JNZFLI3ZV4M5APWYNZ3EU5YQ";

test("W address round-trips contract ID and customer ID", () => {
  for (const id of [0n, 1n, 1001n, 2n ** 32n, 2n ** 64n - 1n]) {
    const w = depositAddress(C, id);
    assert.ok(w.startsWith("W"));
    assert.ok(StrKey.isValidMuxedContract(w));
    assert.deepEqual(inspectAddress(w), { type: "muxedContract", base: C, id: id.toString() });
  }
});

test("known W vector from testnet", () => {
  assert.equal(depositAddress(C, 1001), "WA7ITZC7MRUPDNAFSM6VIMVUE54KMSW5JNZFLI3ZV4M5APWYNZ3EUAAAAAAAAAAD5FVAY");
});

test("different customers get different addresses on the same contract", () => {
  assert.notEqual(depositAddress(C, 1), depositAddress(C, 2));
});

test("depositAddress rejects bad input", () => {
  assert.throws(() => depositAddress("GABC", 1));
  assert.throws(() => depositAddress(C, -1));
  assert.throws(() => depositAddress(C, 2n ** 64n));
});

test("inspectAddress classifies G, M, C, W and junk", () => {
  const g = Keypair.random().publicKey();
  const m = muxedAccountAddress(g, 77);
  assert.equal(inspectAddress(g).type, "account");
  assert.deepEqual(inspectAddress(m), { type: "muxedAccount", base: g, id: "77" });
  assert.equal(inspectAddress(C).type, "contract");
  assert.equal(inspectAddress("hello").type, "invalid");
  assert.equal(inspectAddress(C.slice(0, -1) + "A").type, "invalid"); // bad checksum
});

test("ScVal address accepts all four kinds", () => {
  const g = Keypair.random().publicKey();
  for (const a of [g, muxedAccountAddress(g, 1), C, depositAddress(C, 9)]) assert.ok(sv.addr(a));
});

test("deposit refs are stable and unique per event", () => {
  assert.deepEqual(depositRef("1-0"), depositRef("1-0"));
  assert.notDeepEqual(depositRef("1-0"), depositRef("1-1"));
  assert.equal(depositRef("x").length, 32);
});

test("amount conversion", () => {
  assert.equal(toStroops("1"), 10_000_000n);
  assert.equal(toStroops("0.0000001"), 1n);
  assert.equal(toStroops("12.5"), 125_000_000n);
  assert.equal(fromStroops(125_000_000n), "12.5");
  assert.equal(fromStroops(0n), "0");
  for (const bad of ["-1", "1.00000001", "abc", "", "1e3"]) assert.throws(() => toStroops(bad));
});

test("batch CSV parsing reports every bad line", () => {
  const g = Keypair.random().publicKey();
  const { items, errors } = parseBatchCsv("# header\n1001," + g + ",2\nx," + g + ",1\n1002,nope,1\n1003," + depositAddress(C, 5) + ",abc\n", inspectAddress);
  assert.equal(items.length, 1);
  assert.equal(items[0].amount, 20_000_000n);
  assert.equal(errors.length, 3);
});

test("contract error codes decode to names", () => {
  assert.deepEqual(decodeError("HostError: Error(Contract, #3)"), { n: 3, name: "Unbacked" });
  assert.equal(decodeError("something else"), null);
});
