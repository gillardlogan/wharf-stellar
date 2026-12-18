// node scripts/browser-flows.js
// Runs the live site's new on-chain flows from Node, against testnet, with a
// throwaway friendbot key and the same functions the browser uses
// (ui/pay.js, ui/onchain.js): prove_reserves() on the merchant, a visitor-owned
// Wharf deployed from the on-chain wasm, and a settle() that credits customers
// at two other Wharfs in one transaction. Prints every tx link.
import { readFileSync } from "node:fs";
import { rpc, Keypair } from "@stellar/stellar-sdk";
import { makeViewer } from "../src/core.js";
import * as P from "../ui/pay.js";
import * as O from "../ui/onchain.js";

const config = JSON.parse(readFileSync(new URL("../ui/config.json", import.meta.url)));
const server = new rpc.Server(config.rpcUrl);
const view = makeViewer(server, config.passphrase);
const XLM = config.tokens[0].id;
const [merchant, , harbour] = config.wharfs;
const link = (h) => config.explorer + "/tx/" + h;
const kp = Keypair.random();
await P.fund(fetch, kp.publicKey());
console.log("throwaway key", kp.publicKey());

const before = await O.readReserves(view, merchant.id);
console.log("merchant journal before:", before.journal.seq, before.journal.head.slice(0, 16));
const proved = await P.sendOp(server, config.passphrase, kp, O.proveOp(merchant.id));
console.log("prove_reserves on merchant:", link(proved.hash));
const proof = O.normalizeProof(proved.returnValue);
for (const r of proof.reserves) console.log("  ", r.token.slice(0, 6), "held", r.held, "owed", r.owed);
const after = await O.readReserves(view, merchant.id);
console.log("last_proof ledger", after.last.ledger, "== tx ledger", proved.ledger, after.last.ledger === proved.ledger);

const salt = crypto.getRandomValues(new Uint8Array(32));
const made = await P.sendOp(server, config.passphrase, kp, O.createWharfOp(kp.publicKey(), config.wasmHash, salt));
const mine = made.returnValue;
console.log("visitor Wharf", mine, link(made.hash));
console.log("set_daily_limit:", link((await P.sendOp(server, config.passphrase, kp, O.limitOp(mine, XLM, 10_0000000n))).hash));
console.log("deposit 2 XLM for customer 1:", link((await P.sendOp(server, config.passphrase, kp, P.depositOp(mine, kp.publicKey(), 1, XLM, 2_0000000n))).hash));
const legs = [{ customer: 1, wharf: merchant.id, toCustomer: merchant.customers[0], amount: 5000000n }, { customer: 1, wharf: harbour.id, toCustomer: harbour.customers[0], amount: 5000000n }];
const settled = await P.sendOp(server, config.passphrase, kp, O.settleOp(mine, XLM, legs));
console.log("settle:", link(settled.hash));
const evs = await O.txEvents(server, [mine, merchant.id, harbour.id], settled.ledger, settled.hash);
for (const l of O.settlementLegs(evs, mine)) console.log("  from customer", l.from, "->", l.toWharf.slice(0, 6) + "#" + l.toCustomer, l.amount, "credited, balance now", l.creditedBalance);
