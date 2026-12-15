// npm run setup
// Creates fresh testnet keys (funded by friendbot), deploys two Wharf
// instances from wasm/wharf.wasm ("merchant" and "partner"), enables XLM and
// the TESTUSD demo token with small daily limits, and writes app/.env.
// Testnet only. The secrets it writes are throwaway testnet keys.
import { Keypair, Operation, Address, hash, StrKey } from "@stellar/stellar-sdk";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { APP_DIR, ENV_PATH } from "../src/env.js";

if (existsSync(ENV_PATH) && !process.argv.includes("--force")) {
  console.log(".env already exists. Run 'npm run setup -- --force' to replace it (or 'npm run redeploy').");
  process.exit(0);
}
const { submitOp, friendbot, sv, xlmSac, TESTNET } = await import("../src/stellar.js");
const { formatTokens } = await import("../src/tokens.js");
const { toStroops } = await import("../src/amount.js");
const { createDemoToken, enableToken } = await import("./token-lib.js");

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
  return contractId;
}

const merchant = await deployWharf("merchant");
const partner = await deployWharf("partner");

console.log("enabling XLM (daily limit " + (process.env.DAILY_LIMIT_XLM || "20") + ")…");
for (const x of await enableToken(keys.admin, [merchant, partner], xlmSac(TESTNET.passphrase), toStroops(process.env.DAILY_LIMIT_XLM || "20"))) console.log("  " + x.what + " " + x.url);

console.log("creating the TESTUSD demo token (daily limit " + (process.env.DAILY_LIMIT_TESTUSD || "40") + ")…");
const t = await createDemoToken({ holders: [keys.payer] });
for (const x of await enableToken(keys.admin, [merchant, partner], t.id, toStroops(process.env.DAILY_LIMIT_TESTUSD || "40"))) console.log("  " + x.what + " " + x.url);

const env = [
  "# Written by 'npm run setup' on " + new Date().toISOString() + ". TESTNET ONLY: throwaway keys.",
  "WHARF_ID=" + merchant,
  "PARTNER_WHARF_ID=" + partner,
  "ADMIN_SECRET=" + keys.admin.secret(),
  "OPERATOR_SECRET=" + keys.operator.secret(),
  "ATTESTER_SECRET=" + keys.attester.secret(),
  "PAYER_SECRET=" + keys.payer.secret(),
  "VIEW_SOURCE=" + keys.admin.publicKey(),
  "KNOWN_CUSTOMERS=1001,1002,1003",
  "TOKENS=" + formatTokens([{ code: "XLM" }, { code: t.code, id: t.id }]),
  "TOKEN_ISSUER_SECRET=" + t.issuer.secret(),
  "",
].join("\n");
writeFileSync(ENV_PATH, env, { mode: 0o600 });
console.log("\nupload tx " + up.url + "\nwrote " + ENV_PATH);
