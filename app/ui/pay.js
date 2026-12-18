// Browser-side payments for the hosted demo: a throwaway testnet wallet made in
// the browser (funded by friendbot), real transfers to W addresses, a
// deposit() call, and a classic memo payment for the side-by-side panel.
// No DOM here, so the logic is testable in Node with a stub RPC.
import { Keypair, Contract, TransactionBuilder, Operation, Asset, Memo, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import { sv, decodeError, depositRef } from "../src/core.js";

export const FRIENDBOT = "https://friendbot.stellar.org/?addr=";
const KEY = "wharf-demo-testnet-key";

/** A per-browser throwaway testnet key (localStorage). Never a real-money key. */
export function loadWallet(storage) {
  const s = storage && storage.getItem(KEY);
  try { return s ? Keypair.fromSecret(s) : null; } catch { return null; }
}
export function newWallet(storage) {
  const kp = Keypair.random();
  if (storage) storage.setItem(KEY, kp.secret());
  return kp;
}

/** Fund with friendbot; an already-funded account is fine. */
export async function fund(fetchFn, publicKey) {
  const r = await fetchFn(FRIENDBOT + encodeURIComponent(publicKey));
  if (r.ok) return true;
  const body = await r.text().catch(() => "");
  if (/already funded|createAccountAlreadyExist|op_already_exists/i.test(body)) return true;
  throw new Error("friendbot couldn't fund the test wallet (HTTP " + r.status + ")");
}

/** XLM balance of a classic account, in stroops (BigInt), or null if it doesn't exist yet. */
export async function xlmBalance(server, publicKey) {
  try {
    const e = await server.getAccountEntry(publicKey);
    const b = typeof e.balance === "function" ? e.balance() : e.balance; // stellar-sdk 17 returns a plain field
    return BigInt(b.toString());
  } catch { return null; }
}

/**
 * Build, (simulate,) sign, send and wait for one operation. 'signer' is a
 * Keypair, or a wallet: { publicKey(): string, signXdr(xdr): Promise<string> }.
 */
export async function sendOp(server, passphrase, signer, op, { memo } = {}) {
  const account = await server.getAccount(signer.publicKey());
  let b = new TransactionBuilder(account, { fee: "1000000", networkPassphrase: passphrase }).addOperation(op).setTimeout(60);
  if (memo) b = b.addMemo(memo);
  let tx = b.build();
  if (tx.operations[0].type === "invokeHostFunction") {
    const sim = await server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim)) {
      const code = decodeError(sim.error);
      throw new Error(code ? code.name : "the network rejected the simulation");
    }
    tx = rpc.assembleTransaction(tx, sim).build();
  }
  if (typeof signer.signXdr === "function") tx = TransactionBuilder.fromXDR(await signer.signXdr(tx.toXDR()), passphrase);
  else tx.sign(signer);
  const sent = await server.sendTransaction(tx);
  if (sent.status === "ERROR") throw new Error("the network rejected the transaction");
  const done = await server.pollTransaction(sent.hash, { attempts: 40, sleepStrategy: () => 1000 });
  if (done.status !== "SUCCESS") throw new Error("transaction " + done.status);
  return { hash: sent.hash, ledger: done.ledger, returnValue: done.returnValue ? scValToNative(done.returnValue) : undefined, envelope: done.envelopeXdr };
}

/** Plain SAC transfer to a W address: what any wallet does. */
export const transferOp = (token, from, to, stroops) =>
  new Contract(token).call("transfer", sv.addr(from), sv.addr(to), sv.i128(stroops));

/** The trustless path: Wharf.deposit(from, customer, token, amount). */
export const depositOp = (wharfId, from, customer, token, stroops) =>
  new Contract(wharfId).call("deposit", sv.addr(from), sv.u64(customer), sv.addr(token), sv.i128(stroops));

/** Classic XLM payment with an optional text memo (the memo-deposit way). */
export const memoPaymentOp = (destination, amountText) =>
  Operation.payment({ destination, asset: Asset.native(), amount: amountText });
export const textMemo = (s) => (s ? Memo.text(String(s)) : null);

/** Read the memo back from a confirmed transaction's envelope (XDR object or base64). */
export function memoOf(envelope, passphrase) {
  const b64 = typeof envelope === "string" ? envelope : envelope.toXDR("base64");
  let tx = TransactionBuilder.fromXDR(b64, passphrase);
  if (tx.innerTransaction) tx = tx.innerTransaction;
  const m = tx.memo;
  if (!m || m.type === "none" || m.value === null || m.value === undefined) return null;
  if (m.type === "text") return typeof m.value === "string" ? m.value : new TextDecoder().decode(m.value);
  return String(m.value);
}

/** Decode a SAC transfer event: destination, to_muxed_id and amount. */
export function decodeTransfer(e) {
  const topics = e.topic.map((t) => scValToNative(t));
  const value = scValToNative(e.value);
  const muxed = value && typeof value === "object" && value.to_muxed_id !== undefined ? String(value.to_muxed_id) : null;
  const amount = value && typeof value === "object" && "amount" in value ? value.amount : value;
  return { id: e.id, txHash: e.txHash, ledger: e.ledger, from: String(topics[1]), to: String(topics[2]), toMuxedId: muxed, amount: String(amount) };
}

/** Find this transaction's transfer into the Wharf contract (retries while the RPC indexes it). */
export async function findTransfer(server, token, wharfId, ledger, txHash, { tries = 8, waitMs = 1500 } = {}) {
  const topic = [xdr.ScVal.scvSymbol("transfer").toXDR("base64"), "*", sv.addr(wharfId).toXDR("base64"), "*"];
  for (let i = 0; i < tries; i++) {
    const res = await server.getEvents({ startLedger: ledger, endLedger: ledger + 1, filters: [{ type: "contract", contractIds: [token], topics: [topic] }], limit: 50 });
    const e = res.events.find((x) => x.txHash === txHash);
    if (e) return { ...decodeTransfer(e), ref: Buffer.from(depositRef(e.id)).toString("hex") };
    await new Promise((r) => setTimeout(r, waitMs));
  }
  throw new Error("couldn't find the transfer event yet");
}

/** Wait until the contract has used this deposit reference (credited or refunded). */
export async function waitForRef(view, wharfId, refHex, { everyMs = 10000, timeoutMs = 45 * 60000, onTick, signal } = {}) {
  const t0 = Date.now();
  for (;;) {
    if (signal && signal.aborted) return false;
    if (await view(wharfId, "ref_used", [sv.bytes32(Buffer.from(refHex, "hex"))]).catch(() => false)) return true;
    if (Date.now() - t0 > timeoutMs) return false;
    if (onTick) onTick(Date.now() - t0);
    await new Promise((r) => setTimeout(r, everyMs));
  }
}

/** The credited or refunded event for a deposit reference, searching from a ledger on. */
export async function findSettlement(server, wharfId, fromLedger, refHex) {
  const res = await server.getEvents({ startLedger: fromLedger, filters: [{ type: "contract", contractIds: [wharfId] }], limit: 200 });
  for (const e of res.events) {
    const name = String(scValToNative(e.topic[0]));
    if (name !== "credited" && name !== "refunded") continue;
    const v = scValToNative(e.value);
    if (v && v.deposit_ref && Buffer.from(v.deposit_ref).toString("hex") === refHex) return { name, txHash: e.txHash, ledger: e.ledger, balance: v.balance !== undefined ? String(v.balance) : null };
  }
  return null;
}

/** How a business that relies on memos would match this payment. */
export function matchMemo(memo, customers, intended) {
  if (memo === null || memo === "") return { customer: null, outcome: "missing", text: "No memo, so nobody knows whose money this is. It sits in the pooled account until someone files a support ticket." };
  if (!customers.includes(String(memo))) return { customer: null, outcome: "unknown", text: "Memo " + memo + " matches no customer. The money sits unattributed in the pool." };
  if (String(memo) !== String(intended)) return { customer: String(memo), outcome: "wrong", text: "Memo " + memo + " belongs to a different customer, so customer " + memo + " gets credited instead of " + intended + "." };
  return { customer: String(memo), outcome: "ok", text: "Memo matches customer " + memo + "." };
}

/** Last run of the keeper workflow, from the public GitHub API (best effort). */
export async function keeperStatus(fetchFn, repo, workflow) {
  const r = await fetchFn("https://api.github.com/repos/" + repo + "/actions/workflows/" + workflow + "/runs?per_page=5", { headers: { accept: "application/vnd.github+json" } });
  if (!r.ok) return null;
  const runs = (await r.json()).workflow_runs || [];
  // A running loop beats a newer queued or cancelled duplicate; otherwise the newest finished run.
  const run = runs.find((x) => x.status === "in_progress") || runs.find((x) => x.status === "completed" && x.conclusion !== "cancelled") || runs[0];
  return run ? { at: run.run_started_at || run.created_at, status: run.status, conclusion: run.conclusion, url: run.html_url, event: run.event } : null;
}

/** The newest "credited" event in a list of contract events (newest first), or null. */
export function lastCredit(events) {
  return (events || []).find((e) => e.name === "credited") || null;
}

/** "under a minute" / "4 min" / "2 h 5 min" ago, from an ISO time. */
export function ago(iso, now = Date.now()) {
  const m = Math.max(0, Math.round((now - Date.parse(iso)) / 60000));
  if (!Number.isFinite(m)) return "";
  if (m < 1) return "under a minute";
  return m < 60 ? m + " min" : Math.floor(m / 60) + " h " + (m % 60) + " min";
}
