// npm run upgrade
// Uploads app/wasm/wharf.wasm and upgrades the Wharf contracts in app/.env
// (WHARF_ID and PARTNER_WHARF_ID) to it with the admin key. Contract IDs,
// balances and history stay the same, so the live site needs no change.
// Testnet only.
import { Operation, hash } from "@stellar/stellar-sdk";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { loadEnv, APP_DIR } from "../src/env.js";

if (!loadEnv()) { console.error("No app/.env. Run 'npm run setup' first."); process.exit(1); }
const { submitOp, invoke, view, sv, keypairFromEnv, server } = await import("../src/stellar.js");

const admin = keypairFromEnv("ADMIN_SECRET");
const wasm = readFileSync(join(APP_DIR, "wasm", "wharf.wasm"));
const wasmHash = hash(wasm);
console.log("wasm sha256", createHash("sha256").update(wasm).digest("hex"));

const up = await submitOp(admin, Operation.uploadContractWasm({ wasm }), "upload");
console.log("upload    ", up.url);

for (const [label, id] of [["merchant", process.env.WHARF_ID], ["partner", process.env.PARTNER_WHARF_ID]]) {
  if (!id) continue;
  const r = await invoke(admin, id, "upgrade", [sv.bytes32(wasmHash)]);
  const live = createHash("sha256").update(await server.getContractWasmByContractId(id)).digest("hex");
  const cfg = await view(id, "config", []);
  console.log(label.padEnd(10), id, r.url, "on-chain wasm " + live.slice(0, 12) + "…", "paused=" + cfg.paused);
}
