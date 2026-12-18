// @wharf/core — Protocol 30 (CAP-84) W-address helpers, Wharf Soroban client,
// and pure-JS SHA-256 balance journal verifier.
import {
  Account,
  Address,
  Contract,
  MuxedAccount,
  StrKey,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";

const DUMMY = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
export const DECIMALS = 7n;
const ONE = 10n ** DECIMALS;
export const ZERO_HEAD = "0".repeat(64);

export const ERRORS = [
  null,
  "InvalidAmount",
  "RefAlreadyUsed",
  "Unbacked",
  "InsufficientBalance",
  "DailyLimitExceeded",
  "Paused",
  "InsufficientSurplus",
  "BadBatch",
  "TokenNotEnabled",
  "SelfPayout",
  "NoOwner",
  "OwnerAlreadyBound",
  "CustomerLocked",
  "Insolvent",
  "TooManyTokens",
  "NotSettled",
];

/** Decode "Error(Contract, #N)" into { n, name }. */
export function decodeError(msg) {
  const m = /Error\(Contract, #(\d+)\)/.exec(String(msg));
  if (!m) return null;
  const n = Number(m[1]);
  return { n, name: ERRORS[n] || "Unknown" };
}

/** "12.5" -> 125000000n stroops. */
export function toStroops(s) {
  const str = String(s).trim();
  if (!/^\d+(\.\d{1,7})?$/.test(str)) throw new RangeError("bad amount: " + s);
  const [w, f = ""] = str.split(".");
  return BigInt(w) * ONE + BigInt(f.padEnd(7, "0"));
}

/** 125000000n stroops -> "12.5". */
export function fromStroops(n) {
  const v = BigInt(n);
  const neg = v < 0n;
  const a = neg ? -v : v;
  const f = (a % ONE).toString().padStart(7, "0").replace(/0+$/, "");
  return (neg ? "-" : "") + (a / ONE).toString() + (f ? "." + f : "");
}

/** Compute a customer's deterministic CAP-84 muxed contract deposit address (W…). */
export function depositAddress(contractId, customerId) {
  if (!StrKey.isValidContract(contractId)) throw new RangeError("not a contract ID: " + contractId);
  const id = BigInt(customerId);
  if (id < 0n || id > 0xffffffffffffffffn) throw new RangeError("customer ID must be a u64");
  const raw = StrKey.decodeContract(contractId);
  const payload = new Uint8Array(raw.length + 8);
  payload.set(raw, 0);
  new DataView(payload.buffer).setBigUint64(raw.length, id, false);
  return StrKey.encodeMuxedContract(payload);
}

/** Classify any Stellar address: classic (G), muxed account (M), contract (C), muxed contract (W), or invalid. */
export function inspectAddress(str) {
  const s = String(str || "").trim();
  if (StrKey.isValidEd25519PublicKey(s)) return { type: "classic", address: s };
  if (StrKey.isValidContract(s)) return { type: "contract", address: s };
  if (StrKey.isValidMed25519PublicKey(s)) {
    const m = MuxedAccount.fromAddress(s, "0");
    return { type: "muxed_account", address: s, base: m.baseAccount().accountId(), id: m.id() };
  }
  if (StrKey.isValidMuxedContract(s)) {
    const buf = StrKey.decodeMuxedContract(s);
    const id = new DataView(buf.buffer, buf.byteOffset + 32, 8).getBigUint64(0, false);
    return {
      type: "muxed_contract",
      address: s,
      contract: StrKey.encodeContract(buf.subarray(0, 32)),
      id: id.toString(),
    };
  }
  return { type: "invalid", address: s };
}

/** Encode a G, M, C, or W address as an ScVal. */
export function scAddr(s) {
  return Address.fromString(s).toScVal();
}

export const sv = {
  addr: scAddr,
  u64: (n) => nativeToScVal(BigInt(n), { type: "u64" }),
  i128: (n) => nativeToScVal(BigInt(n), { type: "i128" }),
  bool: (b) => nativeToScVal(Boolean(b)),
  bytes32: (b) => xdr.ScVal.scvBytes(b instanceof Uint8Array ? b : new Uint8Array(b)),
  vec: (items) => xdr.ScVal.scvVec(items),
  struct: (fields) =>
    xdr.ScVal.scvMap(
      Object.keys(fields)
        .sort()
        .map((k) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: fields[k] })),
    ),
};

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

/** Decode a Wharf contract event into 0, 1, or 2 balance journal deltas. */
export function deltasFromEvent(ev) {
  const rawTopics = ev.topics || (ev.topic || []).map((t) => (typeof t === "string" ? scValToNative(xdr.ScVal.fromXDR(t, "base64")) : scValToNative(t)));
  const name = ev.name || String(rawTopics[0] || "");
  const topics = ev.name ? rawTopics : rawTopics.slice(1);
  const data = ev.data !== undefined ? ev.data : (typeof ev.value === "string" ? scValToNative(xdr.ScVal.fromXDR(ev.value, "base64")) : scValToNative(ev.value));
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

/** Independently replay Wharf's SHA-256 balance journal in Node or browser. */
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
    const pre = new Uint8Array(head.length + 8 + 8 + tokenXdr.length + 16);
    let off = 0;
    pre.set(head, off); off += head.length;
    pre.set(u64BE(seq), off); off += 8;
    pre.set(u64BE(customer), off); off += 8;
    pre.set(tokenXdr, off); off += tokenXdr.length;
    pre.set(i128BE(delta), off);
    head = new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", pre));
    const k = customer.toString() + ":" + token;
    balances.set(k, (balances.get(k) || 0n) + delta);
    owedByToken.set(token, (owedByToken.get(token) || 0n) + delta);
  }
  return { seq: seq.toString(), head: hex(head), balances, owedByToken };
}

/** Client for reading Wharf views and building Soroban operations. */
export class WharfClient {
  constructor({ contractId, rpcUrl, networkPassphrase, server }) {
    if (!StrKey.isValidContract(contractId)) throw new RangeError("bad contractId");
    this.contractId = contractId;
    this.passphrase = networkPassphrase;
    this.server = server || new rpc.Server(rpcUrl);
    this.contract = new Contract(contractId);
  }

  depositAddress(customerId) {
    return depositAddress(this.contractId, customerId);
  }

  async view(fn, args = []) {
    const tx = new TransactionBuilder(new Account(DUMMY, "0"), {
      fee: "100",
      networkPassphrase: this.passphrase,
    })
      .addOperation(this.contract.call(fn, ...args))
      .setTimeout(30)
      .build();
    const sim = await this.server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim)) {
      const dec = decodeError(sim.error);
      throw new Error(dec ? dec.name + " (#" + dec.n + ")" : sim.error);
    }
    return scValToNative(sim.result.retval);
  }

  balance(customerId, tokenId) { return this.view("balance", [sv.u64(customerId), sv.addr(tokenId)]); }
  owed(tokenId) { return this.view("owed", [sv.addr(tokenId)]); }
  surplus(tokenId) { return this.view("surplus", [sv.addr(tokenId)]); }
  dailyLimit(tokenId) { return this.view("daily_limit", [sv.addr(tokenId)]); }
  owner(customerId) { return this.view("owner", [sv.u64(customerId)]); }
  locked(customerId) { return this.view("locked", [sv.u64(customerId)]); }
  async journal() {
    const [seq, head] = await this.view("journal", []);
    return { seq: String(seq), head: hex(head) };
  }
  simulateProveReserves() { return this.view("prove_reserves", []); }

  // Operation builders (ready for TransactionBuilder.addOperation)
  depositOp(from, customerId, tokenId, stroops) {
    return this.contract.call("deposit", sv.addr(from), sv.u64(customerId), sv.addr(tokenId), sv.i128(stroops));
  }
  creditOp(customerId, tokenId, stroops, depositRefBytes32) {
    return this.contract.call("credit", sv.u64(customerId), sv.addr(tokenId), sv.i128(stroops), sv.bytes32(depositRefBytes32));
  }
  payoutOp(customerId, tokenId, toAddress, stroops) {
    return this.contract.call("payout", sv.u64(customerId), sv.addr(tokenId), sv.addr(toAddress), sv.i128(stroops));
  }
  settleOp(tokenId, legs) {
    const enc = legs.map((l) =>
      sv.struct({
        amount: sv.i128(l.amount),
        customer: sv.u64(l.customer),
        to_customer: sv.u64(l.toCustomer),
        wharf: sv.addr(l.wharf),
      }),
    );
    return this.contract.call("settle", sv.addr(tokenId), sv.vec(enc));
  }
  proveReservesOp() { return this.contract.call("prove_reserves"); }
  bindOwnerOp(customerId, ownerAddress) { return this.contract.call("bind_owner", sv.u64(customerId), sv.addr(ownerAddress)); }
  withdrawOp(customerId, tokenId, toAddress, stroops) {
    return this.contract.call("withdraw", sv.u64(customerId), sv.addr(tokenId), sv.addr(toAddress), sv.i128(stroops));
  }
  setLockedOp(customerId, locked) { return this.contract.call("set_locked", sv.u64(customerId), sv.bool(locked)); }
}
