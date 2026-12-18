// Offline tests for the on-chain panels' helpers (ui/onchain.js) and the
// wallet-signer path of sendOp (ui/pay.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { Keypair, Networks, TransactionBuilder, Account, scValToNative, nativeToScVal, Address, xdr } from "@stellar/stellar-sdk";
import * as O from "../ui/onchain.js";
import * as P from "../ui/pay.js";

const M = "CA7ITZC7MRUPDNAFSM6VIMVUE54KMSW5JNZFLI3ZV4M5APWYNZ3EU5YQ";
const H = "CCFGZH2FHFYD6FBAYCZIX76K33MC3TMCQVV7PALIAGY72WBSDX6KTR25";
const MINE = "CBELQDJSYQ6M2TZWDVKCSLCNACMQMBVCVRVUJXYMQ257G7DLMZMRLJ7R";
const XLM = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";

test("normalizeProof turns a ReservesProof into strings and a hex head", () => {
  const p = O.normalizeProof({ reserves: [{ token: XLM, held: 5n, owed: 4n, surplus: 1n }], journal_seq: 8n, journal_head: new Uint8Array(32).fill(171), ledger: 10, timestamp: 1797300000n });
  assert.deepEqual(p.reserves, [{ token: XLM, held: "5", owed: "4", surplus: "1" }]);
  assert.equal(p.journalSeq, "8");
  assert.equal(p.journalHead, "ab".repeat(32));
  assert.equal(p.ledger, 10);
  assert.equal(O.normalizeProof(undefined), null);
});

test("readReserves reads last_proof, journal and tokens with plain views", async () => {
  const calls = [];
  const view = async (id, fn) => { calls.push(fn); return { last_proof: undefined, journal: [3n, new Uint8Array(32)], tokens: [XLM] }[fn]; };
  const r = await O.readReserves(view, M);
  assert.equal(r.last, null);
  assert.deepEqual(r.journal, { seq: "3", head: "00".repeat(32) });
  assert.deepEqual(r.tokens, [XLM]);
  assert.deepEqual(calls.sort(), ["journal", "last_proof", "tokens"]);
});

test("settle legs encode as SettleLeg structs with sorted keys", () => {
  const leg = scValToNative(O.settleLeg(1, M, 1001, 4000000n));
  assert.deepEqual(Object.keys(leg), ["amount", "customer", "to_customer", "wharf"]);
  assert.equal(leg.wharf, M);
  assert.equal(leg.to_customer, 1001n);
  const op = O.settleOp(MINE, XLM, [{ customer: 1, wharf: M, toCustomer: 1001, amount: 1n }, { customer: 1, wharf: H, toCustomer: 9, amount: 2n }]);
  const tx = new TransactionBuilder(new Account(Keypair.random().publicKey(), "1"), { fee: "100", networkPassphrase: Networks.TESTNET }).addOperation(op).setTimeout(30).build();
  const call = TransactionBuilder.fromXDR(tx.toXDR(), Networks.TESTNET).operations[0].func.value;
  assert.equal(String(call.functionName), "settle");
  assert.equal(scValToNative(call.args[1]).length, 2);
});

test("createWharfOp deploys the given wasm with the visitor as admin, operator and attester", () => {
  const kp = Keypair.random();
  const op = O.createWharfOp(kp.publicKey(), "33b15a49bc240c16a6f052fd69d6a4eb90253a68898ed4bd625094d82e2edb26", new Uint8Array(32).fill(7));
  const tx = new TransactionBuilder(new Account(kp.publicKey(), "1"), { fee: "100", networkPassphrase: Networks.TESTNET }).addOperation(op).setTimeout(30).build();
  const back = TransactionBuilder.fromXDR(tx.toXDR(), Networks.TESTNET).operations[0];
  assert.equal(back.type, "invokeHostFunction");
  const j = JSON.parse(JSON.stringify(back.func, (k, v) => (typeof v === "bigint" ? String(v) : v))).create_contract_v2;
  assert.equal(j.executable.wasm, "33b15a49bc240c16a6f052fd69d6a4eb90253a68898ed4bd625094d82e2edb26");
  assert.equal(j.contract_id_preimage.address.salt, "07".repeat(32));
  assert.deepEqual(j.constructor_args.map((a) => a.address.toUpperCase()), [kp.publicKey(), kp.publicKey(), kp.publicKey()]);
});

test("settlementLegs pairs each settled event with the destination's deposited event", () => {
  const evs = [
    { contract: MINE, name: "settled", topics: [1n, XLM], data: { to_wharf: M, to_customer: 1001n, amount: 4000000n, balance: 6000000n, by_owner: false } },
    { contract: M, name: "deposited", topics: [1001n, XLM], data: { from: MINE, amount: 4000000n, balance: 311500000n } },
    { contract: MINE, name: "settled", topics: [1n, XLM], data: { to_wharf: H, to_customer: 9n, amount: 3000000n, balance: 3000000n, by_owner: false } },
    { contract: H, name: "deposited", topics: [9n, XLM], data: { from: MINE, amount: 3000000n, balance: 13000000n } },
  ];
  const legs = O.settlementLegs(evs, MINE);
  assert.deepEqual(legs.map((l) => [l.toWharf, l.toCustomer, l.amount, l.creditedBalance]), [[M, "1001", "4000000", "311500000"], [H, "9", "3000000", "13000000"]]);
  assert.equal(O.settlementLegs(evs.slice(0, 1), MINE)[0].creditedBalance, null, "a leg without a matching credit shows no balance");
});

test("decodeEvent reads base64 topics and value", () => {
  const e = O.decodeEvent({ contractId: M, txHash: "ab", id: "1", ledger: 5,
    topic: [nativeToScVal("deposited", { type: "symbol" }).toXDR("base64"), nativeToScVal(9n, { type: "u64" }).toXDR("base64")],
    value: nativeToScVal({ amount: 7n }, { type: { amount: ["symbol", "i128"] } }).toXDR("base64") });
  assert.equal(e.name, "deposited");
  assert.deepEqual(e.topics, [9n]);
  assert.equal(e.data.amount, 7n);
});

test("xlmBalance reads both the old balance() method and stellar-sdk 17's plain field", async () => {
  assert.equal(await P.xlmBalance({ getAccountEntry: async () => ({ balance: () => 5n }) }, "G"), 5n);
  assert.equal(await P.xlmBalance({ getAccountEntry: async () => ({ balance: 7n }) }, "G"), 7n);
  assert.equal(await P.xlmBalance({ getAccountEntry: async () => { throw new Error("no account"); } }, "G"), null);
});

test("sendOp signs with a wallet signer when given one, and never with a key", async () => {
  const kp = Keypair.random();
  let signedBy = null;
  const signer = { publicKey: () => kp.publicKey(), signXdr: async (x) => { const t = TransactionBuilder.fromXDR(x, Networks.TESTNET); t.sign(kp); signedBy = "wallet"; return t.toXDR(); } };
  const server = {
    getAccount: async (pk) => new Account(pk, "1"),
    sendTransaction: async (tx) => { assert.equal(tx.signatures.length, 1); return { status: "PENDING", hash: tx.hash().toString("hex") }; },
    pollTransaction: async () => ({ status: "SUCCESS", ledger: 9 }),
  };
  const out = await P.sendOp(server, Networks.TESTNET, signer, P.memoPaymentOp(Keypair.random().publicKey(), "1"));
  assert.equal(signedBy, "wallet");
  assert.equal(out.ledger, 9);
});
