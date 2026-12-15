// UI renderers and token config: pure functions, no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as V from "../ui/view.js";
import { parseTokens, pickToken, formatTokens } from "../src/tokens.js";
import { ledgerWindows, xlmSac } from "../src/core.js";

const XLM = xlmSac();
const USD = "CDGJTTJ5ZDNY6SSCTNGGA3ABM2P7Q3Z4NFIISKGPWF7ADTCJ6BIIMAZZ";
const tokens = [{ code: "XLM", id: XLM }, { code: "TESTUSD", id: USD }];

test("amounts format with separators and 7 decimals", () => {
  assert.equal(V.amount(123456789012n), "12,345.6789012");
  assert.equal(V.amount("10000000"), "1");
  assert.equal(V.amount(0), "0");
  assert.equal(V.amount(null), "—");
});

test("esc neutralises HTML in every renderer input", () => {
  assert.equal(V.esc('<img src=x onerror="a">'), "&lt;img src=x onerror=&quot;a&quot;&gt;");
  const html = V.renderCustomers([{ id: "<b>1", balance: "1", address: "W<x>" }], "XLM");
  assert.ok(!html.includes("<b>1") && !html.includes("W<x>"));
});

test("invariant: held must equal owed + surplus", () => {
  assert.equal(V.invariant({ held: 30n, owed: 20n, surplus: 10n }).ok, true);
  assert.equal(V.invariant({ held: 30n, owed: 31n, surplus: -1n }).ok, false);
  assert.match(V.renderInvariant({ held: "30", owed: "30", surplus: "0", paused: false }, "XLM"), /✓/);
});

test("cards show the daily-limit bar and a disabled token", () => {
  const on = V.renderCards({ held: "100", owed: "100", surplus: "0", dailyLimit: "200", spentToday: "50" }, "XLM");
  assert.match(on, /width:25%/);
  const off = V.renderCards({ held: "0", owed: "0", surplus: "0", dailyLimit: "0", spentToday: "0" }, "TESTUSD");
  assert.match(off, /payouts disabled for TESTUSD/);
});

test("contract events read as one line each, with the right token", () => {
  const e = (name, topics, data) => V.describeEvent({ name, topics, data }, tokens);
  assert.deepEqual(e("credited", ["1001", USD], { amount: "500000000" }), { label: "Credit", text: "customer 1001 +50 TESTUSD" });
  assert.match(e("paid_out", ["1001", XLM], { to: "GABCDEFGHIJ", to_muxed_id: "7", amount: "60000000" }).text, /\(id 7\) 6 XLM$/);
  assert.match(e("moved", ["1003", "1001"], { token: XLM, amount: "10000000" }).text, /customer 1003 → customer 1001 1 XLM/);
  assert.equal(e("paused_set", [], { paused: true }).text, "contract paused");
});

test("empty states never render an empty table", () => {
  assert.match(V.renderCustomers([], "XLM"), /No customers yet/);
  assert.match(V.renderDeposits([], tokens, "x", false), /No deposits seen yet/);
  assert.match(V.renderEvents([], tokens, "x", "custom empty"), /custom empty/);
});

test("inspector explains each address kind", () => {
  assert.match(V.renderInspect({ type: "muxedContract", base: "C…", id: "1001" }, "W…"), /Muxed contract \(CAP-84\)/);
  assert.match(V.renderInspect({ type: "invalid" }, "junk"), /Not a valid Stellar address/);
  assert.match(V.renderInspect({ type: "invalid" }, ""), /Paste a G, M, C or W/);
});

test("TOKENS parsing keeps XLM first and rejects junk", () => {
  const t = parseTokens("TESTUSD:" + USD);
  assert.deepEqual(t.map((x) => x.code), ["XLM", "TESTUSD"]);
  assert.equal(pickToken(t, "testusd").id, USD);
  assert.equal(pickToken(t, undefined).code, "XLM");
  assert.throws(() => pickToken(t, "EURC"), /unknown token/);
  assert.throws(() => parseTokens("BAD CODE:" + USD), /bad token code/);
  assert.throws(() => parseTokens("USD:GABC"), /bad token contract/);
  assert.equal(formatTokens(t), "TESTUSD:" + USD);
});

test("ledger windows are half-open and cover the range exactly", () => {
  assert.deepEqual(ledgerWindows(100, 120, 8), [[100, 108], [108, 116], [116, 120]]);
  assert.deepEqual(ledgerWindows(5, 5), []);
});

test("built site has a runnable script tag and a valid config", () => {
  for (const f of ["ui/index.html", "site/index.html"]) {
    const html = readFileSync(new URL("../" + f, import.meta.url), "utf8");
    assert.ok(html.includes('<script type="module" src="app.js"></' + 'script>'), f + " script tag");
    assert.ok(!html.includes("<\\/"), f + " has an escaped closing tag");
  }
  const cfg = JSON.parse(readFileSync(new URL("../site/config.json", import.meta.url), "utf8"));
  assert.equal(cfg.mode, "live");
  assert.ok(cfg.wharfs.length >= 1 && cfg.tokens[0].code === "XLM");
});
