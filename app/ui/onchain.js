// On-chain features for the hosted demo, without DOM so Node tests can drive
// them with a stub RPC: prove_reserves() from any key, last_proof() and the
// balance journal, a visitor-owned Wharf made from the deployed wasm, and a
// cross-business settle() whose legs credit customers at other Wharfs.
import { Address, Contract, Operation, scValToNative, xdr } from "@stellar/stellar-sdk";
import { sv } from "../src/core.js";

const hex = (b) => Array.from(b instanceof Uint8Array ? b : new Uint8Array(b), (x) => x.toString(16).padStart(2, "0")).join("");
const fromHex = (h) => new Uint8Array(h.match(/../g).map((x) => parseInt(x, 16)));

/** A ReservesProof (native) in plain JSON-able form: amounts as strings, head as hex. */
export function normalizeProof(p) {
  if (!p) return null;
  return {
    reserves: (p.reserves || []).map((r) => ({ token: String(r.token), held: String(r.held), owed: String(r.owed), surplus: String(r.surplus) })),
    journalSeq: String(p.journal_seq ?? p.journalSeq),
    journalHead: typeof p.journal_head === "string" ? p.journal_head : hex(p.journal_head),
    ledger: p.ledger !== undefined ? Number(p.ledger) : null,
    timestamp: p.timestamp !== undefined ? Number(p.timestamp) : null,
  };
}

/** What anyone can read without signing: last proof, journal (seq, head) and tracked tokens. */
export async function readReserves(view, wharfId) {
  const [last, journal, tokens] = await Promise.all([
    view(wharfId, "last_proof", []).catch(() => undefined),
    view(wharfId, "journal", []),
    view(wharfId, "tokens", []).catch(() => []),
  ]);
  return { last: normalizeProof(last), journal: { seq: String(journal[0]), head: hex(journal[1]) }, tokens: (tokens || []).map(String) };
}

export const proveOp = (wharfId) => new Contract(wharfId).call("prove_reserves");
export const limitOp = (wharfId, token, stroops) => new Contract(wharfId).call("set_daily_limit", sv.addr(token), sv.i128(stroops));

/** SettleLeg { amount, customer, to_customer, wharf } (keys sorted by sv.struct). */
export const settleLeg = (customer, wharf, toCustomer, stroops) =>
  sv.struct({ customer: sv.u64(customer), wharf: sv.addr(wharf), to_customer: sv.u64(toCustomer), amount: sv.i128(stroops) });
export const settleOp = (wharfId, token, legs) =>
  new Contract(wharfId).call("settle", sv.addr(token), sv.vec(legs.map((l) => settleLeg(l.customer, l.wharf, l.toCustomer, l.amount))));

/** Deploy a new Wharf from the wasm already on testnet, with the visitor as admin, operator and attester. */
export function createWharfOp(owner, wasmHashHex, salt) {
  return Operation.createCustomContract({
    address: new Address(owner),
    wasmHash: Buffer.from(fromHex(wasmHashHex)),
    salt: Buffer.from(salt),
    constructorArgs: [sv.addr(owner), sv.addr(owner), sv.addr(owner)],
  });
}

/** Decode one contract event from getEvents into { contract, name, topics, data, txHash }. */
export function decodeEvent(e) {
  const topic = e.topic.map((t) => (typeof t === "string" ? xdr.ScVal.fromXDR(t, "base64") : t));
  const value = typeof e.value === "string" ? xdr.ScVal.fromXDR(e.value, "base64") : e.value;
  return {
    contract: String(e.contractId), name: String(scValToNative(topic[0])), topics: topic.slice(1).map((t) => scValToNative(t)),
    data: scValToNative(value), txHash: e.txHash, id: e.id, ledger: e.ledger,
  };
}

/** The given contracts' events from one transaction (looked up by ledger, retried while the RPC indexes it). */
export async function txEvents(server, contractIds, ledger, txHash, { tries = 8, waitMs = 1500 } = {}) {
  for (let i = 0; i < tries; i++) {
    const res = await server.getEvents({ startLedger: ledger, endLedger: ledger + 1, filters: [{ type: "contract", contractIds }], limit: 100 });
    const mine = res.events.filter((e) => e.txHash === txHash).map(decodeEvent);
    if (mine.length) return mine;
    await new Promise((r) => setTimeout(r, waitMs));
  }
  return [];
}

/** Pair each settle leg with the credit it made at the destination Wharf, all from one transaction's events. */
export function settlementLegs(events, sourceId) {
  const settled = events.filter((e) => e.name === "settled" && e.contract === sourceId);
  const credits = events.filter((e) => e.name === "deposited" && e.contract !== sourceId);
  return settled.map((s, i) => {
    const toWharf = String(s.data.to_wharf), toCustomer = String(s.data.to_customer), amount = String(s.data.amount);
    const credit = credits.find((c) => c.contract === toWharf && String(c.topics[0]) === toCustomer && String(c.data.amount) === amount && !c._used);
    if (credit) credit._used = true;
    return { from: String(s.topics[0]), toWharf, toCustomer, amount, creditedBalance: credit ? String(credit.data.balance) : null, i };
  });
}
