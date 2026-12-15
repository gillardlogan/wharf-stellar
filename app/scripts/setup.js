// npm run setup
// Creates fresh testnet keys (funded by friendbot), deploys two Wharf
// instances from wasm/wharf.wasm ("merchant" and "partner"), enables XLM
// payouts with a small daily limit, and writes everything to app/.env.
// Testnet only. The secrets it writes are throwaway testnet keys.
import { Keypair, Operation, Address, hash, StrKey } from "@stellar/stellar-sdk";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { submitOp, friendbot, sv } from "../src/stellar.js";
import { setDailyLimit } from "../src/wharf.js";
import { toStroops } from "../src/amount.js";
import { APP_DIR, ENV_PATH } from "../src/env.js";

if (existsSync(ENV_PATH) && !process.argv.includes("--force")) {
  console.log(".env already exists. Run 'npm run setup -- --force' to replace it.");
  process.exit(0);
}

const wasm = readFileSync(join(APP_DIR, "wasm", "wharf.wasm"));
console.log("wasm sha256", createHash("sha256").update(wasm).digest("hex"));

const keys = { admin: Keypair.random(), operator: Keypair.random(), attester: Keypair.random(), payer: Keypair.random() };
console.log("funding 4 testnet accounts with friendbot…");
await Promise.all(Object.values(keys).map((k) => friendbot(k.publicKey())));

console.log("uploading wasm…");
const up = await submitOp(keys.admin, Operation.uploadContractWasm({ wasm }), "upload");
const wasmHash = hash(wasm);

async function deployWharf(label) {
  const r = await submitOp(
    keys.admin,
    Operation.createCustomContract({
      address: new Address(keys.admin.publicKey()),
      wasmHash,
      salt: randomBytes(32),
      constructorArgs: [sv.addr(keys.admin.publicKey()), sv.addr(keys.operator.publicKey()), sv.addr(keys.attester.publicKey())],
    }),
    "deploy " + label,
  );
  const contractId = String(r.result); // scValToNative turns the returned Address into "C..."
  if (!StrKey.isValidContract(contractId)) throw new Error("unexpected deploy result: " + contractId);
  console.log(label.padEnd(9), contractId, r.url);
  return { id: contractId, tx: r.hash };
}

const merchant = await deployWharf("merchant");
const partner = await deployWharf("partner");

const limit = toStroops(process.env.DAILY_LIMIT_XLM || "20");
const l1 = await setDailyLimit(keys.admin, merchant.id, limit);
const l2 = await setDailyLimit(keys.admin, partner.id, limit);

const env = [
  "# Written by 'npm run setup' on " + new Date().toISOString() + ". TESTNET ONLY: throwaway keys.",
  "WHARF_ID=" + merchant.id,
  "PARTNER_WHARF_ID=" + partner.id,
  "ADMIN_SECRET=" + keys.admin.secret(),
  "OPERATOR_SECRET=" + keys.operator.secret(),
  "ATTESTER_SECRET=" + keys.attester.secret(),
  "PAYER_SECRET=" + keys.payer.secret(),
  "VIEW_SOURCE=" + keys.admin.publicKey(),
  "KNOWN_CUSTOMERS=1001,1002,1003",
  "",
].join("\n");
writeFileSync(ENV_PATH, env, { mode: 0o600 });
console.log("\nupload tx", up.url, "\nlimit txs", l1.hash, l2.hash, "\nwrote", ENV_PATH);
