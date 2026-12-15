// npm run add-token
// Adds the TESTUSD demo token to the Wharf instances already in app/.env:
// creates the issuer, gives the demo payer a trustline and 1,000 TESTUSD,
// deploys the asset's SAC, sets a daily limit on both Wharfs and appends
// TOKENS / TOKEN_ISSUER_SECRET to .env. Testnet only.
import { Keypair } from "@stellar/stellar-sdk";
import { appendFileSync } from "node:fs";
import { loadEnv, ENV_PATH } from "../src/env.js";
loadEnv();
const { TESTNET } = await import("../src/stellar.js");
const { parseTokens, formatTokens } = await import("../src/tokens.js");
const { toStroops } = await import("../src/amount.js");
const { createDemoToken, enableToken, DEMO_CODE } = await import("./token-lib.js");

if (!process.env.WHARF_ID) { console.error("No app/.env. Run 'npm run setup' first."); process.exit(1); }
const tokens = parseTokens(process.env.TOKENS, TESTNET.passphrase);
if (tokens.some((t) => t.code === DEMO_CODE)) { console.log(DEMO_CODE + " already configured: " + tokens.find((t) => t.code === DEMO_CODE).id); process.exit(0); }

const admin = Keypair.fromSecret(process.env.ADMIN_SECRET);
const payer = Keypair.fromSecret(process.env.PAYER_SECRET);
const t = await createDemoToken({ holders: [payer] });
const wharfs = [process.env.WHARF_ID, process.env.PARTNER_WHARF_ID].filter(Boolean);
const limits = await enableToken(admin, wharfs, t.id, toStroops(process.env.DAILY_LIMIT_TESTUSD || "40"));
for (const x of [...t.txs, ...limits]) console.log("  " + x.what.padEnd(36) + " " + x.url);

const next = formatTokens([...tokens, { code: t.code, id: t.id }]);
appendFileSync(ENV_PATH, "TOKENS=" + next + "\nTOKEN_ISSUER_SECRET=" + t.issuer.secret() + "\n");
console.log("appended TOKENS=" + next + " to " + ENV_PATH);
