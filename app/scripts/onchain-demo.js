// node scripts/onchain-demo.js <check|upgrade|demo>
// Testnet only. Demonstrates the on-chain features added in feat/onchain:
// owner binding, owner withdraw, lock, withdraw_to_wharf, cross-Wharf settle(),
// reconcile() and prove_reserves(). 'upgrade' uploads app/wasm/wharf.wasm and
// upgrades WHARF_ID and PARTNER_WHARF_ID in place (admin key), then re-sets
// each token's daily limit (same value) so the token joins the proof of reserves.
import { Address, Contract, Keypair, Operation, TransactionBuilder, authorizeEntry, hash, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { loadEnv, APP_DIR } from "../src/env.js";

if (!loadEnv()) { console.error("No app/.env. Run 'npm run setup' first."); process.exit(1); }
const { submitOp, invoke, view, sv, keypairFromEnv, server, TESTNET, friendbot } = await import("../src/stellar.js");

const XLM = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
const TESTUSD = process.env.TESTUSD_SAC || "CDGJTTJ5ZDNY6SSCTNGGA3ABM2P7Q3Z4NFIISKGPWF7ADTCJ6BIIMAZZ";
const admin = keypairFromEnv("ADMIN_SECRET");
const operator = keypairFromEnv("OPERATOR_SECRET");
const attester = keypairFromEnv("ATTESTER_SECRET");
const M = process.env.WHARF_ID, P = process.env.PARTNER_WHARF_ID;
const OUT = process.env.EVIDENCE_OUT || join(APP_DIR, "data", "onchain-evidence.json");
const S = (n) => BigInt(Math.round(n * 1e7)); // XLM to stroops
const log = [];
function rec(what, r) { console.log(what.padEnd(64), r.url || r); log.push({ what, hash: r.hash, url: r.url, ledger: r.ledger, result: r.result }); }
function save(extra = {}) {
  const prev = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : {};
  writeFileSync(OUT, JSON.stringify({ ...prev, ...extra, log: [...(prev.log || []), ...log] }, (k, v) => typeof v === "bigint" ? v.toString() : v, 2));
}
const j = (v) => JSON.stringify(v, (k, x) => typeof x === "bigint" ? x.toString() : x);

/** Invoke with auth entries signed by extra keys (the source signs the envelope). */
async function invokeMulti(source, signers, contractId, method, args) {
  const call = new Contract(contractId).call(method, ...args);
  const mk = async (op) => new TransactionBuilder(await server.getAccount(source.publicKey()), { fee: "2000000", networkPassphrase: TESTNET.passphrase }).addOperation(op).setTimeout(120).build();
  const sim = await server.simulateTransaction(await mk(call));
  if (rpc.Api.isSimulationError(sim)) throw new Error(method + " simulation: " + sim.error);
  const until = (await server.getLatestLedger()).sequence + 100;
  const auth = [];
  for (const raw of sim.result.auth) {
    const e = typeof raw === "string" ? xdr.SorobanAuthorizationEntry.fromXDR(raw, "base64") : raw;
    // stellar-sdk 17 exposes XDR fields as properties; Protocol 30 uses address_v2 credentials.
    const cred = typeof e.credentials === "function" ? e.credentials() : e.credentials;
    const inner = cred.addressV2 ?? cred.address;
    if (!inner) { auth.push(e); continue; } // source-account credentials
    let who;
    try { who = Address.fromScAddress(inner.address).toString(); } catch { who = JSON.parse(JSON.stringify(inner.address)); }
    const kp = signers.find((k) => k.publicKey() === who);
    if (!kp) throw new Error("no signer for " + who);
    auth.push(await authorizeEntry(e, kp, until, TESTNET.passphrase));
  }
  let tx = await mk(Operation.invokeContractFunction({ contract: contractId, function: method, args, auth }));
  const sim2 = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim2)) throw new Error(method + " re-simulation: " + sim2.error);
  tx = rpc.assembleTransaction(tx, sim2).build();
  tx.sign(source);
  const sent = await server.sendTransaction(tx);
  if (sent.status === "ERROR") throw new Error(method + " rejected");
  const done = await server.pollTransaction(sent.hash, { attempts: 30 });
  if (done.status !== "SUCCESS") throw new Error(method + " failed on-chain " + sent.hash);
  return { hash: sent.hash, ledger: done.ledger, result: done.returnValue ? scValToNative(done.returnValue) : undefined, url: TESTNET.explorer + "/tx/" + sent.hash };
}

async function wasmOf(id) { return createHash("sha256").update(await server.getContractWasmByContractId(id)).digest("hex"); }
// Throwaway testnet keys are kept in app/data (gitignored) so a run can resume.
const KEYS = join(APP_DIR, "data", "onchain-keys.json");
async function fundedKey(label) {
  const saved = existsSync(KEYS) ? JSON.parse(readFileSync(KEYS, "utf8")) : {};
  if (saved[label]) { const k = Keypair.fromSecret(saved[label]); console.log(label.padEnd(10), k.publicKey(), "(saved)"); return k; }
  const k = Keypair.random(); await friendbot(k.publicKey());
  writeFileSync(KEYS, JSON.stringify({ ...saved, [label]: k.secret() }, null, 2), { mode: 0o600 });
  console.log(label.padEnd(10), k.publicKey()); return k;
}
const leg = (customer, wharf, to_customer, amount) => sv.struct({ customer: sv.u64(customer), wharf: sv.addr(wharf), to_customer: sv.u64(to_customer), amount: sv.i128(amount) });

const phase = process.argv[2] || "check";
if (phase === "check") {
  for (const [label, id] of [["merchant", M], ["partner", P]]) {
    const cfg = await view(id, "config", []);
    console.log(label, id, "wasm", (await wasmOf(id)).slice(0, 12), "admin ok", cfg.admin === admin.publicKey(), "operator ok", cfg.operator === operator.publicKey(), "paused", cfg.paused);
    for (const t of [XLM, TESTUSD]) console.log("  ", t.slice(0, 6), "limit", await view(id, "daily_limit", [sv.addr(t)]), "spent", await view(id, "spent_today", [sv.addr(t)]), "owed", await view(id, "owed", [sv.addr(t)]), "surplus", await view(id, "surplus", [sv.addr(t)]));
  }
  for (const c of [1001, 1002, 1003]) console.log("bal", c, await view(M, "balance", [sv.u64(c), sv.addr(XLM)]));
} else if (phase === "upgrade") {
  const wasm = readFileSync(join(APP_DIR, "wasm", "wharf.wasm"));
  console.log("wasm sha256", createHash("sha256").update(wasm).digest("hex"));
  rec("upload wasm", await submitOp(admin, Operation.uploadContractWasm({ wasm }), "upload"));
  for (const [label, id] of [["merchant", M], ["partner", P]]) {
    rec("upgrade " + label + " in place", await invoke(admin, id, "upgrade", [sv.bytes32(hash(wasm))]));
    console.log("  on-chain wasm", await wasmOf(id));
    for (const t of [XLM, TESTUSD]) {
      const lim = await view(id, "daily_limit", [sv.addr(t)]);
      if (BigInt(lim) > 0n) rec("re-set daily limit " + label + " " + (t === XLM ? "XLM" : "TESTUSD") + " (" + lim + ", unchanged) so it joins prove_reserves", await invoke(admin, id, "set_daily_limit", [sv.addr(t), sv.i128(lim)]));
    }
    console.log("  tokens", j(await view(id, "tokens", [])));
  }
  save({ wasm: createHash("sha256").update(wasm).digest("hex") });
} else if (phase === "demo") {
  const wasm = readFileSync(join(APP_DIR, "wasm", "wharf.wasm"));
  const owner = await fundedKey("owner");
  const stranger = await fundedKey("stranger");
  const C = 2001;
  // A third Wharf ("harbour"), so one settlement fans out to two other businesses.
  let H = process.env.HARBOUR_ID;
  if (!H) {
  const dep = await submitOp(admin, Operation.createCustomContract({
    address: new Address(admin.publicKey()), wasmHash: hash(wasm), salt: randomBytes(32),
    constructorArgs: [sv.addr(admin.publicKey()), sv.addr(operator.publicKey()), sv.addr(attester.publicKey())],
  }), "deploy harbour");
  H = dep.result; rec("deploy a third Wharf 'harbour' " + H, dep);
  rec("harbour: set_daily_limit XLM 20", await invoke(admin, H, "set_daily_limit", [sv.addr(XLM), sv.i128(S(20))]));
  }
  if (!process.env.SKIP_DEPOSIT) rec("owner pays 10 XLM into customer " + C + " via trustless deposit()", await invoke(owner, M, "deposit", [sv.addr(owner.publicKey()), sv.u64(C), sv.addr(XLM), sv.i128(S(10))]));
  rec("bind_owner(" + C + ", owner): co-signed by operator AND owner", await invokeMulti(owner, [operator], M, "bind_owner", [sv.u64(C), sv.addr(owner.publicKey())]));
  try { await invoke(operator, M, "bind_owner", [sv.u64(C), sv.addr(operator.publicKey())]); console.log("UNEXPECTED rebind"); }
  catch (e) { console.log("re-bind by operator refused:", e.message.slice(0, 120)); log.push({ what: "operator re-bind refused (simulated)", note: e.message.slice(0, 200) }); }
  rec("owner withdraws 2 XLM to its own G account (no operator)", await invoke(owner, M, "withdraw", [sv.u64(C), sv.addr(XLM), sv.addr(owner.publicKey()), sv.i128(S(2))]));
  rec("owner locks customer " + C + " against operator outflows", await invoke(owner, M, "set_locked", [sv.u64(C), sv.bool(true)]));
  try { await invoke(operator, M, "payout", [sv.u64(C), sv.addr(XLM), sv.addr(operator.publicKey()), sv.i128(S(1))]); console.log("UNEXPECTED payout"); }
  catch (e) { console.log("operator payout from locked customer refused:", e.message.slice(0, 160)); log.push({ what: "operator payout from locked customer refused (simulated)", note: e.message.slice(0, 200) }); }
  rec("locked owner moves 1 XLM to its account 2001 at the partner Wharf (withdraw_to_wharf)", await invoke(owner, M, "withdraw_to_wharf", [sv.u64(C), sv.addr(XLM), sv.addr(P), sv.u64(C), sv.i128(S(1))]));
  rec("settle(): 1001 -> partner#55 0.5 XLM, 1002 -> harbour#9 0.5 XLM, 1001 -> harbour#10 0.25 XLM (one tx)", await invoke(operator, M, "settle", [sv.addr(XLM), sv.vec([leg(1001, P, 55, S(0.5)), leg(1002, H, 9, S(0.5)), leg(1001, H, 10, S(0.25))])]));
  try { await invoke(operator, M, "settle", [sv.addr(XLM), sv.vec([leg(1001, P, 55, S(0.1)), leg(C, H, 9, S(0.1))])]); console.log("UNEXPECTED settle"); }
  catch (e) { console.log("settle whose 2nd leg debits the locked customer refused as a whole:", e.message.slice(0, 160)); log.push({ what: "settle whose second leg debits the locked customer refused as a whole (simulated)", note: e.message.slice(0, 200) }); }
  rec("stranger runs reconcile(XLM) on the merchant", await invoke(stranger, M, "reconcile", [sv.addr(XLM)]));
  for (const [label, id] of [["merchant", M], ["partner", P], ["harbour", H]]) rec("stranger runs prove_reserves() on " + label, await invoke(stranger, id, "prove_reserves", []));
  const after = {
    owner: owner.publicKey(), harbour: H,
    merchant_2001: await view(M, "balance", [sv.u64(C), sv.addr(XLM)]),
    partner_2001: await view(P, "balance", [sv.u64(C), sv.addr(XLM)]),
    partner_55: await view(P, "balance", [sv.u64(55), sv.addr(XLM)]),
    harbour_9: await view(H, "balance", [sv.u64(9), sv.addr(XLM)]),
    harbour_10: await view(H, "balance", [sv.u64(10), sv.addr(XLM)]),
    locked_2001: await view(M, "locked", [sv.u64(C)]),
    owner_2001: await view(M, "owner", [sv.u64(C)]),
    merchant_proof: await view(M, "last_proof", []),
  };
  console.log(j(after));
  save({ demo: after });
}
