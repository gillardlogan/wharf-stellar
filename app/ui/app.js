// Wharf UI. One front end for both the hosted read-only site and the local
// console; sources.js decides where data comes from.
import { depositAddress, inspectAddress } from "../src/core.js";
import { toStroops } from "../src/amount.js";
import * as V from "./view.js";
import { detectSource } from "./sources.js";
import { initTry } from "./try.js";
import { initPanels } from "./panels.js";

const $ = (id) => document.getElementById(id);
const REFRESH_MS = 15000;
const ui = { source: null, info: null, wharf: null, token: null, state: null, loading: false, tryPanel: null };

function toast(html, bad = false) {
  const d = document.createElement("div");
  d.className = "t" + (bad ? " bad" : "");
  d.innerHTML = html;
  $("toast").appendChild(d);
  setTimeout(() => d.remove(), bad ? 12000 : 7000);
}

function banner(html, bad = false) {
  const b = $("banner");
  b.hidden = !html;
  b.className = "banner" + (bad ? " bad" : "");
  b.innerHTML = html || "";
}

const currentWharf = () => ui.info.wharfs.find((w) => w.id === ui.wharf);
const txLink = (h) => (h ? '<a href="' + V.esc(ui.info.explorer + "/tx/" + h) + '" target="_blank" rel="noopener">' + V.short(h, 5) + "</a>" : "");

// ---------- header controls ----------

function renderControls() {
  $("wharfSel").innerHTML = ui.info.wharfs.map((w) =>
    '<option value="' + V.esc(w.id) + '"' + (w.id === ui.wharf ? " selected" : "") + ">" + V.esc(w.label + " · " + V.short(w.id, 4)) + "</option>").join("");
  $("wharfSel").parentElement.hidden = ui.info.wharfs.length < 2;
  $("tokenSeg").innerHTML = ui.info.tokens.map((t) =>
    '<button type="button" role="tab" data-token="' + V.esc(t.id) + '" aria-selected="' + (t.id === ui.token.id) + '">' + V.esc(t.code) + "</button>").join("");
  $("net").textContent = ui.info.network === "testnet" ? "Testnet" : ui.info.network;
}

// ---------- deposit address + inspector (pure, offline) ----------

function renderAddress() {
  const raw = $("cid").value.trim();
  $("waddrCopy").innerHTML = "";
  $("lookup").textContent = "";
  if (!/^\d+$/.test(raw)) { $("waddr").textContent = "Enter a whole number from 0 to 18446744073709551615."; $("waddrParts").textContent = ""; return; }
  try {
    const w = depositAddress(ui.wharf, raw);
    $("waddr").textContent = w;
    $("waddrCopy").innerHTML = V.copyButton(w, "Copy deposit address");
    $("waddrParts").innerHTML = "Contract " + V.esc(V.short(ui.wharf, 6)) + " + customer ID " + V.esc(raw) + ". Send any " + V.esc(ui.token.code) + " here from any wallet: no memo needed.";
    lookupBalance(raw);
  } catch (e) {
    $("waddr").textContent = e.message;
    $("waddrParts").textContent = "";
  }
}

let lookupSeq = 0;
async function lookupBalance(id) {
  const seq = ++lookupSeq;
  try {
    const c = await ui.source.balance(ui.wharf, id, ui.token.id);
    if (seq !== lookupSeq) return;
    $("lookup").innerHTML = "On-chain balance for customer " + V.esc(id) + ": <b>" + V.esc(V.amount(c.balance)) + " " + V.esc(ui.token.code) + "</b>";
  } catch {
    if (seq === lookupSeq) $("lookup").textContent = "";
  }
}

function renderInspector() {
  const v = $("insp").value;
  $("inspOut").innerHTML = V.renderInspect(inspectAddress(v), v);
}

// ---------- state ----------

function skeleton() {
  $("cards").innerHTML = '<div class="card skeleton"></div>'.repeat(4);
  $("invariant").textContent = "Reading the contract on Stellar testnet…";
}

function render() {
  const s = ui.state, code = ui.token.code;
  $("cards").innerHTML = V.renderCards(s.overview, code);
  $("invariant").innerHTML = V.renderInvariant(s.overview, code);
  $("custs").innerHTML = V.renderCustomers(s.customers, code);
  if (s.deposits) $("deps").innerHTML = V.renderDeposits(s.deposits, ui.info.tokens, ui.info.explorer, !!ui.info.can.operate);
  const empty = ui.source.mode === "live"
    ? "No activity in the last few days. The testnet RPC keeps about 7 days of events; the verified history is in the list above."
    : "No contract events seen yet.";
  $("evs").innerHTML = V.renderEvents(s.events, ui.info.tokens, ui.info.explorer, empty);
  $("evHint").textContent = s.eventsError
    ? "Couldn't load recent events from the RPC (" + s.eventsError + "). Balances above are unaffected."
    : ui.source.mode === "live" ? "Recent events from the RPC, all tokens. Balances above come from contract reads, not from this list." : "Events seen by the console's watcher, all tokens.";
  document.querySelectorAll("[data-refund]").forEach((b) => (b.onclick = () => act(b, "/api/refund", { depositId: b.dataset.refund }, "Refund")));
}

async function refresh({ quiet = false } = {}) {
  if (ui.loading) return;
  ui.loading = true;
  if (!quiet) skeleton();
  try {
    ui.state = await ui.source.state(ui.wharf, ui.token.id);
    render();
    if (ui.tryPanel) ui.tryPanel.onState();
    if (/^\d+$/.test($("cid").value.trim())) lookupBalance($("cid").value.trim());
    if ($("banner").classList.contains("bad")) setModeBanner();
  } catch (e) {
    if (!quiet || !ui.state) {
      $("cards").innerHTML = "";
      $("invariant").textContent = "";
    }
    banner("Couldn't read the contract from Stellar testnet: " + V.esc(e.message || e) + ' <button type="button" class="ghost small" id="retry">Try again</button>', true);
    $("retry").onclick = () => refresh();
  } finally {
    ui.loading = false;
  }
}

function setModeBanner() {
  banner(ui.source.mode === "live"
    ? "<b>Live on Stellar testnet.</b> Your browser reads the deployed Wharf contracts directly: no server. Pay a customer below from a throwaway test wallet made in your browser (free test XLM, nothing to install). Operator actions such as payouts run in the local console (see the README)."
    : "<b>Local console.</b> Connected to " + V.esc(V.short(ui.wharf, 6)) + " with testnet keys from app/.env. Every action is a real testnet transaction.");
}

// ---------- console actions ----------

async function act(btn, path, body, label) {
  btn.disabled = true;
  try {
    const r = await ui.source.act(path, { ...body, token: ui.token.id });
    toast("✓ " + V.esc(label) + " confirmed " + txLink(r.hash));
    setTimeout(() => refresh({ quiet: true }), 1200);
  } catch (e) {
    toast("✗ " + V.esc(label) + " rejected: <b>" + V.esc(e.message) + "</b>", true);
  } finally {
    btn.disabled = false;
  }
}

function checkAmount(v) {
  try { toStroops(v); return true; } catch { toast("Enter an amount like 2 or 2.5 (up to 7 decimals).", true); return false; }
}

function wireConsole() {
  document.querySelectorAll("[data-need]").forEach((el) => el.classList.toggle("off", el.dataset.need !== "console" && !ui.info.can[el.dataset.need]));
  $("depBtn").onclick = () => checkAmount($("depAmt").value) && act($("depBtn"), "/api/demo/deposit", { customer: $("cid").value.trim(), amount: $("depAmt").value.trim() }, "Deposit for customer " + $("cid").value.trim());
  $("poBtn").onclick = () => checkAmount($("poAmt").value) && act($("poBtn"), "/api/payout", { customer: $("poC").value.trim(), to: $("poTo").value.trim(), amount: $("poAmt").value.trim() }, "Payout");
  $("batchBtn").onclick = () => act($("batchBtn"), "/api/batch", { csv: $("batch").value }, "Batch payout");
  $("mvBtn").onclick = () => checkAmount($("mvAmt").value) && act($("mvBtn"), "/api/move", { from: $("mvFrom").value.trim(), to: $("mvTo").value.trim(), amount: $("mvAmt").value.trim() }, "Move");
  $("batch").placeholder = "1001," + V.short("M…", 2) + ",2\n1002,W…,1.5";
}

// ---------- boot ----------

async function boot() {
  document.addEventListener("click", (e) => {
    const c = e.target.closest("[data-copy]");
    if (c) navigator.clipboard.writeText(c.dataset.copy).then(() => toast("Copied to clipboard"), () => toast("Copy failed: select the text instead", true));
    const t = e.target.closest("[data-token]");
    if (t && t.dataset.token !== ui.token.id) {
      ui.token = ui.info.tokens.find((x) => x.id === t.dataset.token);
      renderControls(); renderAddress(); refresh();
    }
  });
  $("wharfSel").onchange = () => { ui.wharf = $("wharfSel").value; renderAddress(); setModeBanner(); refresh(); if (ui.tryPanel) ui.tryPanel.onWharfChange(); if (ui.panels) ui.panels.onWharfChange(); };
  $("cid").oninput = renderAddress;
  $("insp").oninput = renderInspector;

  skeleton();
  try {
    ui.source = await detectSource();
    ui.info = await ui.source.init();
  } catch (e) {
    banner("Couldn't start the demo: " + V.esc(e.message || e) + ' <button type="button" class="ghost small" onclick="location.reload()">Reload</button>', true);
    return;
  }
  document.body.dataset.mode = ui.source.mode;
  ui.wharf = ui.info.wharfs[0].id;
  ui.token = ui.info.tokens[0];
  if (ui.source.mode === "live") {
    $("evidence").innerHTML = V.renderEvidence(ui.info.evidence, ui.info.explorer);
    if (ui.info.config.memoDemo) ui.tryPanel = initTry({ info: ui.info, config: ui.info.config, getWharf: () => ui.wharf, refresh, getState: () => ui.state });
    if (ui.tryPanel && ui.info.config.wasmHash) ui.panels = initPanels({ info: ui.info, config: ui.info.config, getWharf: () => ui.wharf, shared: ui.tryPanel.shared });
  }
  else wireConsole();
  renderControls();
  setModeBanner();
  renderAddress();
  renderInspector();
  await refresh();
  setInterval(() => document.visibilityState === "visible" && refresh({ quiet: true }), REFRESH_MS);
}

boot();
