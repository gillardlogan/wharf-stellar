// Console API with stub chain operations: routing, validation, read-only mode.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createApi } from "../src/api.js";
import { Keypair } from "@stellar/stellar-sdk";
import { xlmSac, depositAddress } from "../src/core.js";

const WHARF = "CA7ITZC7MRUPDNAFSM6VIMVUE54KMSW5JNZFLI3ZV4M5APWYNZ3EU5YQ";
const XLM = xlmSac();
const USD = "CDGJTTJ5ZDNY6SSCTNGGA3ABM2P7Q3Z4NFIISKGPWF7ADTCJ6BIIMAZZ";
const G = Keypair.random().publicKey();

function setup(keys = { operator: "op", payer: "payer", admin: "admin", attester: "att" }) {
  const calls = [];
  const rec = (name) => async (...a) => { calls.push([name, ...a]); return { hash: "ab".repeat(32) }; };
  const ops = {
    overview: async (w, token) => ({ held: 30n, owed: 20n, surplus: 10n, dailyLimit: 100n, spentToday: 5n, config: { paused: false }, token }),
    balanceOf: async (w, id, token) => (token === USD ? 7n : BigInt(id)),
    deposit: rec("deposit"), payout: rec("payout"), batchPayout: rec("batchPayout"), refund: rec("refund"), moveBalance: rec("moveBalance"), setDailyLimit: rec("setDailyLimit"),
  };
  const store = { data: { deposits: { "e1": { id: "e1", customer: null, from: G, amount: "20000000", ref: "00".repeat(32), token: USD, status: "unattributed", ledger: 9 } }, events: [{ name: "credited", topics: ["1002", XLM] }] } };
  const api = createApi({ wharfId: WHARF, tokens: [{ code: "XLM", id: XLM }, { code: "TESTUSD", id: USD }], keys, ops, store, known: new Set(["1001"]), explorer: "https://x" });
  const call = (method, path, body) => api.handle(method, new URL(path, "http://localhost"), body);
  return { call, calls };
}

test("state lists known and seen customers with per-token balances", async () => {
  const { call } = setup();
  const r = await call("GET", "/api/state?token=TESTUSD");
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.customers.map((c) => [c.id, c.balance]), [["1001", "7"], ["1002", "7"]]);
  assert.equal(r.body.customers[0].address, depositAddress(WHARF, 1001));
  assert.equal(r.body.overview.held, 30n);
});

test("payout validates input before touching the chain", async () => {
  const { call, calls } = setup();
  assert.equal((await call("POST", "/api/payout", { customer: "x", to: G, amount: "1" })).status, 400);
  assert.equal((await call("POST", "/api/payout", { customer: "1001", to: "nope", amount: "1" })).body.error, "bad destination address");
  assert.equal((await call("POST", "/api/payout", { customer: "1001", to: G, amount: "1.12345678" })).body.error, "bad amount: 1.12345678");
  assert.equal(calls.length, 0);
  const ok = await call("POST", "/api/payout", { customer: "1001", to: G, amount: "2.5", token: USD });
  assert.equal(ok.status, 200);
  assert.deepEqual(calls[0].slice(2), [WHARF, "1001", G, 25000000n, USD]);
});

test("refund uses the deposit's own token and sender", async () => {
  const { call, calls } = setup();
  await call("POST", "/api/refund", { depositId: "e1" });
  assert.deepEqual(calls[0].slice(2), [WHARF, G, 20000000n, "00".repeat(32), USD]);
  assert.equal((await call("POST", "/api/refund", { depositId: "nope" })).status, 404);
});

test("batch CSV errors are reported line by line", async () => {
  const { call } = setup();
  const r = await call("POST", "/api/batch", { csv: "1001," + G + ",1\nabc," + G + ",1\n1002,bad,1" });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /line 2: customer must be a number; line 3: bad destination address/);
});

test("read-only mode refuses writes with 403", async () => {
  const { call, calls } = setup({});
  const r = await call("POST", "/api/demo/deposit", { customer: "1001", amount: "1" });
  assert.equal(r.status, 403);
  assert.match(r.body.error, /read-only/);
  assert.equal(calls.length, 0);
  const info = await call("GET", "/api/info");
  assert.deepEqual(info.body.can, { attest: false, operate: false, demoDeposit: false, admin: false });
});

test("unknown routes and tokens", async () => {
  const { call } = setup();
  assert.equal(await call("GET", "/api/nope"), null);
  assert.equal((await call("GET", "/api/state?token=EURC")).status, 400);
});
