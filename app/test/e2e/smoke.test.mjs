// Browser smoke test: loads the built static site (app/site) in headless
// Chromium with every network call stubbed (Soroban RPC, GitHub API,
// friendbot), and checks the page renders the treasury, customers, events,
// the W-address generator and the inspector with no page errors.
// Run: npm run test:e2e   (needs a Chromium for playwright-core; see CI)
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { join, extname, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { depositAddress } from "../../src/core.js";
import { TransactionBuilder, scValToNative, xdr, Networks, SorobanDataBuilder, nativeToScVal, Address } from "@stellar/stellar-sdk";

const SITE = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "site");
const config = JSON.parse(await readFile(join(SITE, "config.json"), "utf8"));
const snapshot = JSON.parse(await readFile(join(SITE, "journal-snapshot.json"), "utf8"));
const MERCHANT = config.wharfs[0].id;
const XLM = 10_000_000n;
const SEQ = Math.max(6_255_666, snapshot.snapshotLedger);
const G = "GDKHOCHKRVSUW23POTFMPB55VPSPJYFKD24CJVM5YVT5W4UWNPVCQ6DY";

// What each contract view returns in the stub.
const i128 = (n) => nativeToScVal(n, { type: "i128" });
const views = {
  owed: () => i128(120n * XLM),
  surplus: () => i128(3n * XLM),
  daily_limit: () => i128(500n * XLM),
  spent_today: () => i128(25n * XLM),
  balance: ([customer]) => i128((BigInt(customer) % 100n) * XLM),
  ref_used: () => nativeToScVal(false),
  config: () => nativeToScVal({ admin: new Address(G), attester: new Address(G), operator: new Address(G), paused: false }),
  // On-chain features: proof of reserves, journal, owners and locks.
  tokens: () => xdr.ScVal.scvVec(config.tokens.map((t) => new Address(t.id).toScVal())),
  journal: (_args, cid) => {
    const e = snapshot.wharfs[cid];
    const seq = e ? BigInt(e.expectedSeq) : 9n;
    const head = e ? Buffer.from(e.expectedHead, "hex") : Buffer.alloc(32, 0xab);
    return xdr.ScVal.scvVec([nativeToScVal(seq, { type: "u64" }), xdr.ScVal.scvBytes(head)]);
  },
  prove_reserves: (_args, cid) => views.last_proof(_args, cid),
  last_proof: () => nativeToScVal({
    journal_head: xdr.ScVal.scvBytes(Buffer.alloc(32, 0xab)), journal_seq: nativeToScVal(8n, { type: "u64" }), ledger: nativeToScVal(SEQ - 5, { type: "u32" }),
    reserves: xdr.ScVal.scvVec(config.tokens.map((t, i) => nativeToScVal({ held: i128(BigInt(100 + i) * XLM), owed: i128(100n * XLM), surplus: i128(BigInt(i) * XLM), token: new Address(t.id) }))),
    timestamp: nativeToScVal(1797300000n, { type: "u64" }),
  }),
  owner: ([customer]) => (String(customer) === "1001" ? new Address(G).toScVal() : xdr.ScVal.scvVoid()),
  locked: ([customer]) => nativeToScVal(String(customer) === "1001"),
  transfer: () => xdr.ScVal.scvVoid(),
};
// A real testnet account entry (the memo-demo pooled account), so the fake wallet's account "exists".
const WALLET = "GASQ5AXA2WZ4GPBEVXIFVHVWUBPXIHKNYN6CLEX77WNPVPBOPGTGJ4JY";
const WALLET_KEY = "AAAAAAAAAAAlDoLg1bPDPCSt0FqetqBfdB1Nw3wlkv/9mvq8LnmmZA==";
const WALLET_ENTRY = { key: WALLET_KEY, xdr: "AAAAAAAAAAAlDoLg1bPDPCSt0FqetqBfdB1Nw3wlkv/9mvq8LnmmZAAAABdLcdiAAF9yDwAAAAAAAAAAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAA", lastModifiedLedgerSeq: 6256378, extXdr: "AAAAAA==" };
// Stands in for site/wallet.js (Stellar Wallets Kit): connects as WALLET, records what it is asked to sign, then declines.
const FAKE_WALLET_JS = "export async function connect() { return { address: " + JSON.stringify(WALLET) + ", wallet: 'Test wallet', passphrase: " + JSON.stringify(Networks.TESTNET) + " }; }\n" +
  "export async function sign(x, address, passphrase) { window.__signRequest = { x, address, passphrase }; throw new Error('User declined in the test wallet'); }\nexport async function disconnect() {}\n";

const event = {
  type: "contract", ledger: SEQ - 20, ledgerClosedAt: "2026-12-15T02:47:58Z", contractId: MERCHANT,
  id: "0004294967296000-0000000001", pagingToken: "0004294967296000-0000000001", inSuccessfulContractCall: true,
  txHash: "2d9d13a24b7a1575e1d2e48b6e71b7a01069a8b2674e06c0902845883610bd7f",
  topic: [nativeToScVal("credited", { type: "symbol" }), nativeToScVal(1001n, { type: "u64" }), new Address(config.tokens[0].id).toScVal()].map((v) => v.toXDR("base64")),
  value: nativeToScVal({ amount: XLM }, { type: { amount: ["symbol", "i128"] } }).toXDR("base64"),
};

export const calls = [];
function rpcResult(method, params) {
  calls.push(method);
  switch (method) {
    case "getHealth": return { status: "healthy", latestLedger: Math.max(SEQ, snapshot.snapshotLedger), oldestLedger: Math.max(SEQ, snapshot.snapshotLedger) - 100, ledgerRetentionWindow: 120960 };
    case "getNetwork": return { passphrase: Networks.TESTNET, protocolVersion: 30 };
    case "getLedgerEntries": return { entries: (params.keys || []).includes(WALLET_KEY) ? [WALLET_ENTRY] : [], latestLedger: SEQ };
    case "getEvents": return { events: (params.cursor || params.limit === 200) ? [] : [event], latestLedger: SEQ, cursor: "0004294967296000-0000000001" };
    case "simulateTransaction": {
      const call = TransactionBuilder.fromXDR(params.transaction, Networks.TESTNET).operations[0].func.value;
      const fn = String(call.functionName);
      const cid = Address.fromScAddress(call.contractAddress).toString();
      const retval = views[fn] ? views[fn](call.args.map((a) => scValToNative(a)), cid) : null;
      if (!retval) return { error: "no stub for " + fn, latestLedger: SEQ };
      return { latestLedger: SEQ, minResourceFee: "100", transactionData: new SorobanDataBuilder().build().toXDR("base64"), results: [{ auth: [], xdr: retval.toXDR("base64") }] };
    }
    default: return null;
  }
}

let server, browser, base;
before(async () => {
  server = createServer(async (req, res) => {
    const path = join(SITE, decodeURIComponent(new URL(req.url, "http://x").pathname).replace(/\/$/, "/index.html"));
    try {
      const body = await readFile(path);
      const type = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" }[extname(path)] || "application/octet-stream";
      res.writeHead(200, { "content-type": type }).end(body);
    } catch { res.writeHead(404).end(); }
  }).listen(0);
  base = "http://127.0.0.1:" + server.address().port + "/";
  // CHROME_PATH lets it use an installed Chrome instead of a Playwright download.
  browser = await chromium.launch({ args: ["--no-sandbox"], executablePath: process.env.CHROME_PATH || undefined });
});
after(async () => { await browser?.close(); server?.close(); });

test("the live demo renders from a stubbed RPC with no page errors", { timeout: 90000 }, async () => {
  const mark = (m) => process.env.SMOKE_DEBUG && console.log("[smoke]", m);
  const page = await browser.newPage({ viewport: { width: 1366, height: 900 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route(/soroban-testnet\.stellar\.org/, async (route) => {
    const body = JSON.parse(route.request().postData() || "{}");
    let result;
    try { result = rpcResult(body.method, body.params || {}); } catch (e) { result = null; errors.push("stub: " + e.message); }
    const reply = result && result.error && body.method === "simulateTransaction" ? { jsonrpc: "2.0", id: body.id, result } :
      result ? { jsonrpc: "2.0", id: body.id, result } : { jsonrpc: "2.0", id: body.id, error: { code: -32601, message: "not stubbed" } };
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(reply) });
  });
  await page.route(/api\.github\.com/, (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ workflow_runs: [{ status: "in_progress", event: "workflow_dispatch", html_url: "https://github.com/x/y/actions/runs/1", created_at: "2026-12-15T02:38:38Z", updated_at: "2026-12-15T02:38:38Z" }] }) }));
  await page.route(/friendbot|horizon/, (route) => route.abort());

  await page.goto(base);
  // Treasury cards come from the contract views: held = owed + surplus = 123 XLM.
  page.on("console", (m) => process.env.SMOKE_DEBUG && console.log("[console]", m.type(), m.text()));
  await page.waitForSelector("#cards .card .v", { timeout: 20000 }).catch(async (e) => {
    console.log("calls:", calls.join(","), "banner:", JSON.stringify(await page.$eval("#banner", (b) => b.innerText).catch(() => "")), "errors:", errors);
    throw e;
  });
  const cards = await page.$eval("#cards", (e) => e.innerText);
  assert.match(cards, /123/, "held (owed + surplus) shown");
  assert.match(cards, /120/, "owed shown");
  mark("Customers table");
  // Customers table: one row per configured customer, each with its own W address.
  await page.waitForFunction(() => document.querySelectorAll("#custs tr").length > 0, null, { timeout: 15000 });
  const custs = await page.$$eval("#custs tr", (rows) => rows.map((r) => r.innerText));
  assert.equal(custs.length, config.wharfs[0].customers.length);
  assert.ok(custs.every((r) => /W[A-Z2-7]/.test(r)), "every customer row has a W address");
  mark("Recent events");
  // Recent events: the stubbed credit event.
  await page.waitForFunction(() => /customer 1001/.test(document.querySelector("#evs")?.innerText || ""), null, { timeout: 15000 }).catch(async (e) => {
    console.log("events:", JSON.stringify(await page.$eval("#evs", (x) => x.innerText)), JSON.stringify(await page.$eval("#evHint", (x) => x.innerText)), calls.filter((c) => c !== "simulateTransaction" && c !== "getLedgerEntries"), errors);
    throw e;
  });
  mark("W-address generat");
  // W-address generator: offline, deterministic.
  await page.fill("#cid", "48213");
  await page.waitForFunction(() => document.querySelector("#waddr").innerText.startsWith("W"), null, { timeout: 5000 });
  const w = await page.$eval("#waddr", (e) => e.innerText.trim());
  assert.equal(w.length, 69);
  mark("Inspector");
  // Inspector decodes that W address back to contract + ID.
  await page.fill("#insp", w);
  await page.waitForFunction(() => /48213/.test(document.querySelector("#inspOut").innerText), null, { timeout: 5000 });
  mark("Keeper line");
  // Keeper line uses the GitHub API stub.
  await page.waitForFunction(() => /running/.test(document.querySelector("#keeperLine")?.innerText || ""), null, { timeout: 15000 });
  mark("Proof of reserves");
  // Proof of reserves panel: last_proof() and journal() from the stub.
  await page.waitForFunction(() => /Balance journal/.test(document.querySelector("#proofView")?.innerText || ""), null, { timeout: 15000 });
  const proof = await page.$eval("#proofView", (e) => e.innerText);
  assert.match(proof, /ledger \d+/);
  assert.equal((proof.match(/held ≥ owed/g) || []).length, config.tokens.length, "one row per tracked token");
  assert.match(proof, /10\s+changes/);
  // All-3-Wharfs simulated prove_reserves + browser SHA-256 journal replay.
  await page.waitForFunction(() => /Harbour/.test(document.querySelector("#allReservesView")?.innerText || ""), null, { timeout: 15000 });
  const allRes = await page.$eval("#allReservesView", (e) => e.innerText);
  assert.match(allRes, /Merchant/);
  assert.match(allRes, /Partner/);
  assert.match(allRes, /Harbour/);
  assert.equal((allRes.match(/✓ seq/g) || []).length, 3, "all 3 Wharfs journal heads verified in browser");
  mark("Owners");
  // Owner and lock per customer.
  const row1001 = await page.$eval("#custs tr", (r) => r.innerText);
  assert.match(row1001, /locked/);
  // Two-business sandbox button is present.
  assert.match(await page.$eval("#settleBtn", (e) => e.innerText), /Run two businesses/);
  mark("Wallet pay");
  // Pay from your wallet: the kit bundle is replaced by a fake that records the signing request and declines.
  await page.route(/\/wallet\.js$/, (route) => route.fulfill({ contentType: "text/javascript", body: FAKE_WALLET_JS }));
  await page.click("#payWallet");
  await page.waitForFunction(() => /Stopped:/.test(document.querySelector("#payLog")?.innerText || ""), null, { timeout: 15000 });
  const payLog = await page.$eval("#payLog", (e) => e.innerText);
  assert.match(payLog, /Connected Test wallet/);
  assert.match(payLog, /User declined in the test wallet/);
  assert.match(payLog, /Nothing was sent/);
  const req = await page.evaluate(() => window.__signRequest);
  assert.equal(req.address, WALLET);
  assert.equal(req.passphrase, Networks.TESTNET);
  const call = TransactionBuilder.fromXDR(req.x, Networks.TESTNET).operations[0].func.value;
  assert.equal(String(call.functionName), "transfer", "the wallet is asked to sign a plain token transfer");
  assert.equal(scValToNative(call.args[1]), depositAddress(MERCHANT, config.wharfs[0].customers[0]), "to customer's W address");
  assert.ok(!calls.includes("sendTransaction"), "nothing is sent when the wallet declines");
  assert.deepEqual(errors, [], "no uncaught page errors");
  assert.ok(calls.includes("simulateTransaction") && calls.includes("getEvents"));
  await page.close();
});
