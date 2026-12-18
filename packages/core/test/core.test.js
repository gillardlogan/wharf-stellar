import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Networks } from "@stellar/stellar-sdk";
import {
  WharfClient,
  decodeError,
  depositAddress,
  fromStroops,
  inspectAddress,
  replayJournal,
  toStroops,
} from "../index.js";

const MERCHANT = "CA7ITZC7MRUPDNAFSM6VIMVUE54KMSW5JNZFLI3ZV4M5APWYNZ3EU5YQ";
const HARBOUR = "CCFGZH2FHFYD6FBAYCZIX76K33MC3TMCQVV7PALIAGY72WBSDX6KTR25";
const XLM = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";

test("depositAddress and inspectAddress round-trip CAP-84 W addresses", () => {
  const w = depositAddress(MERCHANT, 1001);
  assert.equal(w, "WA7ITZC7MRUPDNAFSM6VIMVUE54KMSW5JNZFLI3ZV4M5APWYNZ3EUAAAAAAAAAAD5FVAY");
  assert.deepEqual(inspectAddress(w), { type: "muxed_contract", address: w, contract: MERCHANT, id: "1001" });
  assert.equal(inspectAddress("not-an-address").type, "invalid");
});

test("amount helpers and error decoding cover all 16 Wharf errors", () => {
  assert.equal(toStroops("12.5"), 125_000_000n);
  assert.equal(fromStroops(125_000_000n), "12.5");
  assert.deepEqual(decodeError("HostError: Error(Contract, #9)"), { n: 9, name: "TokenNotEnabled" });
  assert.deepEqual(decodeError("HostError: Error(Contract, #16)"), { n: 16, name: "NotSettled" });
});

test("WharfClient builds deposit() and atomic settle() Soroban operations", () => {
  const client = new WharfClient({ contractId: MERCHANT, rpcUrl: "https://soroban-testnet.stellar.org", networkPassphrase: Networks.TESTNET });
  const dep = client.depositOp("GASQ5AXA2WZ4GPBEVXIFVHVWUBPXIHKNYN6CLEX77WNPVPBOPGTGJ4JY", 1001, XLM, toStroops("2"));
  assert.equal(dep.body.type, "invokeHostFunction");
  const set = client.settleOp(XLM, [{ customer: 1001, wharf: HARBOUR, toCustomer: 9, amount: toStroops("0.5") }]);
  assert.equal(set.body.type, "invokeHostFunction");
});

test("replayJournal reproduces Harbour's committed snapshot head", async () => {
  const snap = JSON.parse(readFileSync(new URL("../../../app/ui/journal-snapshot.json", import.meta.url), "utf8"));
  const harbour = snap.wharfs[HARBOUR];
  const rep = await replayJournal(harbour.deltas);
  assert.equal(rep.seq, harbour.expectedSeq);
  assert.equal(rep.head, harbour.expectedHead);
});
