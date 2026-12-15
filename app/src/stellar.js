// Thin helpers over @stellar/stellar-sdk: one place for RPC, signing and
// ScVal conversion, so the rest of the app reads like plain business logic.
import {
  Address, Account, MuxedAccount, Contract, Keypair, TransactionBuilder, BASE_FEE, rpc, xdr,
  nativeToScVal, scValToNative, StrKey, encodeMuxedContractAddress,
} from "@stellar/stellar-sdk";
import { createHash } from "node:crypto";

export const TESTNET = {
  rpcUrl: process.env.RPC_URL || "https://soroban-testnet.stellar.org",
  passphrase: process.env.NETWORK_PASSPHRASE || "Test SDF Network ; September 2015",
  explorer: "https://stellar.expert/explorer/testnet",
};

export const server = new rpc.Server(TESTNET.rpcUrl);

// ---------- addresses ----------

/** The deposit address for one customer: Wharf contract ID + customer ID. */
export function depositAddress(contractId, customerId) {
  if (!StrKey.isValidContract(contractId)) throw new TypeError("not a contract ID: " + contractId);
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
  return createHash("sha256").update("wharf-deposit:" + eventId).digest();
}

// ---------- calls ----------

/** Read-only contract call via simulation. */
export async function view(contractId, method, args = [], sourcePk) {
  const source = sourcePk || process.env.VIEW_SOURCE || "GDKHOCHKRVSUW23POTFMPB55VPSPJYFKD24CJVM5YVT5W4UWNPVCQ6DY";
  const acct = await server.getAccount(source).catch(() => null);
  const account = acct || { accountId: () => source, sequenceNumber: () => "0", incrementSequenceNumber() {} };
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: TESTNET.passphrase })
    .addOperation(new Contract(contractId).call(method, ...args))
    .setTimeout(30)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(method + " failed: " + sim.error);
  return sim.result ? scValToNative(sim.result.retval) : undefined;
}

/** Sign and submit one contract call; waits for the result. */
export async function invoke(keypair, contractId, method, args = []) {
  return submitOp(keypair, new Contract(contractId).call(method, ...args), method);
}

export async function submitOp(keypair, op, label = "tx") {
  const account = await server.getAccount(keypair.publicKey());
  let tx = new TransactionBuilder(account, { fee: "1000000", networkPassphrase: TESTNET.passphrase })
    .addOperation(op)
    .setTimeout(60)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new WharfError(label, decodeError(sim.error), sim.error);
  tx = rpc.assembleTransaction(tx, sim).build();
  tx.sign(keypair);
  const sent = await server.sendTransaction(tx);
  if (sent.status === "ERROR") throw new Error(label + " rejected: " + JSON.stringify(sent.errorResult?.result()?.switch()?.name));
  const done = await server.pollTransaction(sent.hash, { attempts: 30 });
  if (done.status !== "SUCCESS") throw new Error(label + " failed on-chain: " + done.status + " " + sent.hash);
  const ret = done.returnValue ? scValToNative(done.returnValue) : undefined;
  return { hash: sent.hash, ledger: done.ledger, result: ret, url: TESTNET.explorer + "/tx/" + sent.hash };
}

export class WharfError extends Error {
  constructor(label, code, raw) {
    super(label + ": " + (code ? code.name + " (#" + code.n + ")" : "simulation failed"));
    this.code = code;
    this.raw = raw;
  }
}

export const ERRORS = [
  null, "InvalidAmount", "RefAlreadyUsed", "Unbacked", "InsufficientBalance", "DailyLimitExceeded",
  "Paused", "InsufficientSurplus", "BadBatch", "TokenNotEnabled", "SelfPayout",
];

/** Turn "Error(Contract, #5)" in a host error into a named Wharf error. */
export function decodeError(msg) {
  const m = /Error\(Contract, #(\d+)\)/.exec(String(msg));
  if (!m) return null;
  const n = Number(m[1]);
  return { n, name: ERRORS[n] || "Unknown" };
}

export function keypairFromEnv(name) {
  const s = process.env[name];
  return s ? Keypair.fromSecret(s) : null;
}

export async function friendbot(pk) {
  await server.requestAirdrop(pk);
}
