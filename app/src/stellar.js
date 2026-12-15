// Node-side Stellar helpers: RPC client, signing and submission. The pure,
// browser-safe helpers live in core.js and are re-exported from here.
import { Contract, Keypair, TransactionBuilder, rpc, scValToNative } from "@stellar/stellar-sdk";
import { NETWORKS, makeViewer, decodeError, VIEW_SOURCE_DEFAULT } from "./core.js";

export {
  depositAddress, muxedAccountAddress, inspectAddress, sv, native, depositRef,
  ERRORS, decodeError, ledgerWindows, readOverview, xlmSac,
} from "./core.js";

export const TESTNET = {
  rpcUrl: process.env.RPC_URL || NETWORKS.testnet.rpcUrl,
  passphrase: process.env.NETWORK_PASSPHRASE || NETWORKS.testnet.passphrase,
  explorer: NETWORKS.testnet.explorer,
};

export const server = new rpc.Server(TESTNET.rpcUrl);

/** Read-only contract call via simulation. */
export const view = makeViewer(server, TESTNET.passphrase, process.env.VIEW_SOURCE || VIEW_SOURCE_DEFAULT);

/** Sign and submit one contract call; waits for the result. */
export async function invoke(keypair, contractId, method, args = []) {
  return submitOp(keypair, new Contract(contractId).call(method, ...args), method);
}

/** Build, simulate, sign and submit a single-operation transaction. */
export async function submitOp(keypair, op, label = "tx") {
  const account = await server.getAccount(keypair.publicKey());
  let tx = new TransactionBuilder(account, { fee: "1000000", networkPassphrase: TESTNET.passphrase })
    .addOperation(op)
    .setTimeout(60)
    .build();
  // Classic operations (trustlines, payments) don't need simulation.
  if (tx.operations[0].type === "invokeHostFunction") {
    const sim = await server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim)) throw new WharfError(label, decodeError(sim.error), sim.error);
    tx = rpc.assembleTransaction(tx, sim).build();
  }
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

export function keypairFromEnv(name) {
  const s = process.env[name];
  return s ? Keypair.fromSecret(s) : null;
}

export async function friendbot(pk) {
  await server.requestAirdrop(pk);
}
