// Independent verifier for Wharf's on-chain balance journal.
// Pure JS (uses Web Crypto subtle.digest + stellar-sdk), so it runs identically
// in Node (npm run verify-journal) and in the browser (live demo).
//
// Formula in contracts/wharf/src/lib.rs (change_bal):
//   head = sha256(head || seq u64 BE || customer u64 BE || token ScVal XDR || delta i128 BE)
// Starting from seq = 0, head = 32 zero bytes.
import { Address, scValToNative, xdr } from "@stellar/stellar-sdk";

export const ZERO_HEAD = "0".repeat(64);

const hex = (b) => Array.from(b instanceof Uint8Array ? b : new Uint8Array(b), (x) => x.toString(16).padStart(2, "0")).join("");
const fromHex = (h) => new Uint8Array(h.match(/../g).map((x) => parseInt(x, 16)));

function u64BE(n) {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, BigInt(n), false);
  return b;
}

function i128BE(n) {
  let v = BigInt(n);
  if (v < 0n) v = (1n << 128n) + v;
  const b = new Uint8Array(16);
  const dv = new DataView(b.buffer);
  dv.setBigUint64(0, v >> 64n, false);
  dv.setBigUint64(8, v & 0xffffffffffffffffn, false);
  return b;
}

/** Decode a raw RPC event (or snapshot event) into 0, 1 or 2 balance deltas. */
export function deltasFromEvent(ev) {
  let name, topics, data;
  if (ev.name && ev.topics && ev.data !== undefined) {
    ({ name, topics, data } = ev);
  } else {
    const rawTopics = (ev.topic || []).map((t) => (typeof t === "string" ? scValToNative(xdr.ScVal.fromXDR(t, "base64")) : scValToNative(t)));
    name = String(rawTopics[0] || "");
    topics = rawTopics.slice(1);
    data = typeof ev.value === "string" ? scValToNative(xdr.ScVal.fromXDR(ev.value, "base64")) : scValToNative(ev.value);
  }
  const meta = { event: name, ledger: Number(ev.ledger || 0), txHash: ev.txHash || "", id: ev.id || "" };
  if (name === "credited" || name === "deposited") {
    return [{ ...meta, customer: String(topics[0]), token: String(topics[1]), delta: String(data.amount) }];
  }
  if (name === "paid_out" || name === "withdrawn" || name === "settled") {
    return [{ ...meta, customer: String(topics[0]), token: String(topics[1]), delta: String(-BigInt(data.amount)) }];
  }
  if (name === "moved") {
    const amt = BigInt(data.amount);
    const token = String(data.token);
    return [
      { ...meta, customer: String(topics[0]), token, delta: String(-amt) },
      { ...meta, customer: String(topics[1]), token, delta: String(amt) },
    ];
  }
  return [];
}

/** Replay a sequence of balance deltas and return { seq, head, balances, owedByToken }. */
export async function replayJournal(deltas, { startSeq = 0n, startHead = ZERO_HEAD } = {}) {
  let seq = BigInt(startSeq);
  let head = fromHex(startHead);
  const balances = new Map();
  const owedByToken = new Map();
  const tokenXdrCache = new Map();

  for (const d of deltas) {
    seq += 1n;
    const customer = BigInt(d.customer);
    const delta = BigInt(d.delta);
    const token = String(d.token);
    let tokenXdr = tokenXdrCache.get(token);
    if (!tokenXdr) {
      tokenXdr = new Uint8Array(new Address(token).toScVal().toXDR());
      tokenXdrCache.set(token, tokenXdr);
    }
    const seqB = u64BE(seq);
    const custB = u64BE(customer);
    const deltaB = i128BE(delta);
    const pre = new Uint8Array(head.length + 8 + 8 + tokenXdr.length + 16);
    let off = 0;
    pre.set(head, off); off += head.length;
    pre.set(seqB, off); off += 8;
    pre.set(custB, off); off += 8;
    pre.set(tokenXdr, off); off += tokenXdr.length;
    pre.set(deltaB, off);
    head = new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", pre));

    const k = customer.toString() + ":" + token;
    balances.set(k, (balances.get(k) || 0n) + delta);
    owedByToken.set(token, (owedByToken.get(token) || 0n) + delta);
  }
  return { seq: seq.toString(), head: hex(head), balances, owedByToken };
}

/**
 * Fetch all balance-changing events for a contract from Soroban RPC across
 * [startLedger, endLedger] in RPC-sized ledger windows (default 10,000 ledgers).
 */
export async function fetchContractDeltas(server, contractId, startLedger, endLedger, { windowSize = 10000 } = {}) {
  const filters = [{ type: "contract", contractIds: [contractId] }];
  const deltas = [];
  if (startLedger > endLedger) return deltas;
  for (let start = startLedger; start <= endLedger; start += windowSize) {
    const end = Math.min(start + windowSize, endLedger + 1);
    let cursor = null;
    while (true) {
      const req = cursor
        ? { filters, cursor, limit: 200 }
        : { filters, startLedger: start, endLedger: end, limit: 200 };
      const r = await server.getEvents(req);
      const evs = r.events || [];
      for (const e of evs) {
        if (Number(e.ledger) >= end) continue;
        for (const d of deltasFromEvent(e)) deltas.push(d);
      }
      if (evs.length < 200 || !r.cursor || r.cursor === cursor) break;
      cursor = r.cursor;
    }
  }
  return deltas;
}

/**
 * Merge committed snapshot deltas with newer live RPC deltas, deduplicating by
 * event id (preserving both halves of a moved event).
 */
export function mergeDeltas(snapshotDeltas = [], liveDeltas = []) {
  const seen = new Set();
  const out = [];
  const keyOf = (d, idxInEvent) =>
    d.id
      ? d.id + "#" + idxInEvent
      : [d.ledger, d.txHash, d.event, d.customer, d.token, d.delta].join(":");
  const addList = (list) => {
    const counts = new Map();
    for (const d of list) {
      const c = counts.get(d.id || "") || 0;
      counts.set(d.id || "", c + 1);
      const k = keyOf(d, c);
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(d);
    }
  };
  addList(snapshotDeltas);
  addList(liveDeltas);
  out.sort((a, b) => (a.ledger - b.ledger) || String(a.id || "").localeCompare(String(b.id || "")));
  return out;
}

/**
 * Verify one Wharf's journal against on-chain journal() + simulated prove_reserves().
 * Uses committed snapshot deltas (for history beyond RPC retention) plus any newer
 * live RPC events.
 */
export async function verifyWharfJournal(server, view, wharfId, { snapshot = null, health = null } = {}) {
  const h = health || (await server.getHealth());
  const [journalRaw, simProof] = await Promise.all([
    view(wharfId, "journal", []),
    view(wharfId, "prove_reserves", []),
  ]);
  const onChainSeq = String(journalRaw[0]);
  const onChainHead = hex(journalRaw[1]);

  const snapDeltas = snapshot?.deltas || [];
  const scanStart = snapshot?.snapshotLedger
    ? Math.max(snapshot.snapshotLedger + 1, Number(h.oldestLedger))
    : Number(h.oldestLedger);
  const liveDeltas = scanStart <= Number(h.latestLedger)
    ? await fetchContractDeltas(server, wharfId, scanStart, Number(h.latestLedger))
    : [];
  const merged = mergeDeltas(snapDeltas, liveDeltas);
  const startLedger = snapshot?.journalStartLedger || 0;
  const relevant = startLedger ? merged.filter((d) => d.ledger >= startLedger) : merged;
  const replayed = await replayJournal(relevant);

  const reserves = (simProof?.reserves || []).map((r) => ({
    token: String(r.token),
    held: String(r.held),
    owed: String(r.owed),
    surplus: String(r.surplus),
    solvent: BigInt(r.held) >= BigInt(r.owed),
  }));

  let owedMatches = null;
  if (snapshot?.fullHistory) {
    owedMatches = reserves.every((r) => (replayed.owedByToken.get(r.token) || 0n) === BigInt(r.owed));
  }

  return {
    wharfId,
    onChainSeq,
    onChainHead,
    replayedSeq: replayed.seq,
    replayedHead: replayed.head,
    headMatches: replayed.head === onChainHead && replayed.seq === onChainSeq,
    fullHistory: !!snapshot?.fullHistory,
    owedMatches,
    reserves,
    allSolvent: reserves.every((r) => r.solvent),
    deltasCount: relevant.length,
    fromSnapshot: snapDeltas.length,
    fromLiveRpc: liveDeltas.length,
  };
}
