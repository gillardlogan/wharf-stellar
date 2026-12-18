// Pure Wharf helpers shared by Node (server, watcher, scripts) and the browser
// (static read-only site). No Node built-ins here, so esbuild can bundle it.
import {
  Address, Account, MuxedAccount, Contract, TransactionBuilder, BASE_FEE, rpc, xdr,
  nativeToScVal, scValToNative, StrKey, encodeMuxedContractAddress, hash, Asset,
} from "@stellar/stellar-sdk";

export const NETWORKS = {
  testnet: {
    rpcUrl: "https://soroban-testnet.stellar.org",
    passphrase: "Test SDF Network ; September 2015",
    explorer: "https://stellar.expert/explorer/testnet",
  },
};

/** Native XLM's Stellar Asset Contract ID on a network. */
export const xlmSac = (passphrase = NETWORKS.testnet.passphrase) => Asset.native().contractId(passphrase);

// ---------- addresses ----------

/** The deposit address for one customer: Wharf contract ID + customer ID. */
export function depositAddress(contractId, customerId) {
  if (!StrKey.isValidContract(String(contractId))) throw new TypeError("not a contract ID: " + contractId);
  const id = BigInt(customerId);
  if (id < 0n || id > 0xffffffffffffffffn) throw new RangeError("customer ID must fit in 64 bits");
  return encodeMuxedContractAddress(contractId, id.toString());
}

/** An exchange-style muxed account address (M...): G account + ID. */
export function muxedAccountAddress(g, id) {
  return new MuxedAccount(new Account(g, "0"), String(BigInt(id))).accountId();
}

/** Classify any Stellar address string: G, M, C or W. */
export function inspectAddress(s) {
  const str = String(s || "").trim();
  if (StrKey.isValidEd25519PublicKey(str)) return { type: "account", base: str, id: null };
  if (StrKey.isValidContract(str)) return { type: "contract", base: str, id: null };
  if (StrKey.isValidMed25519PublicKey(str)) {
    const raw = StrKey.decodeMed25519PublicKey(str);
    return { type: "muxedAccount", base: StrKey.encodeEd25519PublicKey(raw.subarray(0, 32)), id: readId(raw) };
  }
  if (StrKey.isValidMuxedContract(str)) {
    const raw = StrKey.decodeMuxedContract(str);
    return { type: "muxedContract", base: StrKey.encodeContract(raw.subarray(0, 32)), id: readId(raw) };
  }
  return { type: "invalid", base: null, id: null };
}

// SEP-23 layout: 32-byte key or contract ID, then the 64-bit ID big-endian.
function readId(raw) {
  return new DataView(raw.buffer, raw.byteOffset + 32, 8).getBigUint64(0).toString();
}

// ---------- ScVal ----------

export const sv = {
  addr: (s) => new Address(s).toScVal(), // accepts G, M, C and W
  u64: (n) => nativeToScVal(BigInt(n), { type: "u64" }),
  i128: (n) => nativeToScVal(BigInt(n), { type: "i128" }),
  bool: (b) => xdr.ScVal.scvBool(!!b),
  bytes32: (buf) => xdr.ScVal.scvBytes(Buffer.from(buf)),
  /** Struct as ScMap; keys must be sorted, as the host requires. */
  struct: (obj) =>
    xdr.ScVal.scvMap(
      Object.keys(obj).sort().map((k) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: obj[k] })),
    ),
  vec: (arr) => xdr.ScVal.scvVec(arr),
};
export const native = scValToNative;

/** Deposit reference: sha256 of the RPC event ID (unique per ledger/tx/op/event). */
export function depositRef(eventId) {
  return hash(Buffer.from("wharf-deposit:" + eventId, "utf8"));
}

// ---------- errors ----------

export const ERRORS = [
  null, "InvalidAmount", "RefAlreadyUsed", "Unbacked", "InsufficientBalance", "DailyLimitExceeded",
  "Paused", "InsufficientSurplus", "BadBatch", "TokenNotEnabled", "SelfPayout",
  "NoOwner", "OwnerAlreadyBound", "CustomerLocked", "Insolvent", "TooManyTokens", "NotSettled",
];

/** Turn "Error(Contract, #5)" in a host error into a named Wharf error. */
export function decodeError(msg) {
  const m = /Error\(Contract, #(\d+)\)/.exec(String(msg));
  if (!m) return null;
  const n = Number(m[1]);
  return { n, name: ERRORS[n] || "Unknown" };
}

// ---------- read-only calls ----------

/** A placeholder source for simulations; it does not need to exist on-chain. */
export const VIEW_SOURCE_DEFAULT = "GDKHOCHKRVSUW23POTFMPB55VPSPJYFKD24CJVM5YVT5W4UWNPVCQ6DY";

/**
 * Build a read-only caller: simulates a contract call and returns the native
 * result. Works with any rpc.Server (or a stub with simulateTransaction/getAccount).
 */
export function makeViewer(server, passphrase, defaultSource = VIEW_SOURCE_DEFAULT) {
  return async function view(contractId, method, args = [], sourcePk) {
    const source = sourcePk || defaultSource;
    const acct = server.getAccount ? await server.getAccount(source).catch(() => null) : null;
    const account = acct || new Account(source, "0");
    const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: passphrase })
      .addOperation(new Contract(contractId).call(method, ...args))
      .setTimeout(30)
      .build();
    const sim = await server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim)) throw new Error(method + " failed: " + sim.error);
    return sim.result ? scValToNative(sim.result.retval) : undefined;
  };
}

/** Everything the treasury cards show for one token, from contract views only. */
export async function readOverview(view, wharfId, token) {
  const [owed, surplus, limit, spent, config] = await Promise.all([
    view(wharfId, "owed", [sv.addr(token)]),
    view(wharfId, "surplus", [sv.addr(token)]),
    view(wharfId, "daily_limit", [sv.addr(token)]),
    view(wharfId, "spent_today", [sv.addr(token)]),
    view(wharfId, "config", []),
  ]);
  return { token, held: BigInt(owed) + BigInt(surplus), owed: BigInt(owed), surplus: BigInt(surplus), dailyLimit: BigInt(limit), spentToday: BigInt(spent), config };
}

// ---------- event windows ----------

/**
 * Split the ledger range [from, toExclusive) into half-open windows of at most
 * size ledgers, for getEvents (whose endLedger is exclusive). RPC rejects very
 * wide scans; about 8,000 ledgers per call works on testnet.
 */
export function ledgerWindows(from, toExclusive, size = 8000) {
  const out = [];
  if (!(toExclusive > from) || size < 1) return out;
  for (let s = from; s < toExclusive; s += size) out.push([s, Math.min(toExclusive, s + size)]);
  return out;
}
