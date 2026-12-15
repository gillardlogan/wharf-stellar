// Helpers for the demo's second token: a self-issued testnet asset wrapped in
// its Stellar Asset Contract (SAC). It stands in for a stablecoin and has no
// value. Wharf treats it exactly like XLM: any SAC works once the admin sets a
// daily limit for it.
import { Asset, Keypair, Operation, xdr } from "@stellar/stellar-sdk";
import { submitOp, friendbot, server, TESTNET } from "../src/stellar.js";
import { setDailyLimit } from "../src/wharf.js";

export const DEMO_CODE = "TESTUSD";

/** Create an issuer, give each holder a trustline and a balance, deploy the SAC. */
export async function createDemoToken({ code = DEMO_CODE, holders = [], mint = "1000", issuer = Keypair.random(), log = console.log }) {
  await friendbot(issuer.publicKey());
  const asset = new Asset(code, issuer.publicKey());
  const txs = [];
  for (const h of holders) {
    txs.push({ what: "trustline " + code + " for " + h.publicKey().slice(0, 6), ...(await submitOp(h, Operation.changeTrust({ asset }), "trustline")) });
    txs.push({ what: "issue " + mint + " " + code + " to " + h.publicKey().slice(0, 6), ...(await submitOp(issuer, Operation.payment({ destination: h.publicKey(), asset, amount: mint }), "issue")) });
  }
  const id = asset.contractId(TESTNET.passphrase);
  const exists = await server.getContractData(id, xdr.ScVal.scvLedgerKeyContractInstance()).then(() => true, () => false);
  if (!exists) txs.push({ what: "deploy " + code + " Stellar Asset Contract", ...(await submitOp(issuer, Operation.createStellarAssetContract({ asset }), "deploy SAC")) });
  log("token " + code + " issuer " + issuer.publicKey() + " SAC " + id);
  return { code, id, issuer, txs };
}

/** Enable payouts of a token on each Wharf by giving it a daily limit. */
export async function enableToken(admin, wharfIds, tokenId, limitStroops) {
  const txs = [];
  for (const w of wharfIds) txs.push({ what: "set_daily_limit on " + w.slice(0, 6), ...(await setDailyLimit(admin, w, limitStroops, tokenId)) });
  return txs;
}
