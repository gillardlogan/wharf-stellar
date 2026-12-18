// The hosted demo's interactive panels: "Pay as a customer" and
// "Memo vs W address". Real testnet transactions from a throwaway browser wallet.
import { rpc } from "@stellar/stellar-sdk";
import { makeViewer, depositAddress, sv } from "../src/core.js";
import { toStroops } from "../src/amount.js";
import * as P from "./pay.js";
import * as V from "./view.js";

const $ = (id) => document.getElementById(id);

export function initTry({ info, config, getWharf, refresh, getState }) {
  const server = new rpc.Server(config.rpcUrl);
  const view = makeViewer(server, config.passphrase);
  const xlm = info.tokens[0];
  const ex = info.explorer;
  const tx = (h, label) => '<a href="' + V.esc(ex + "/tx/" + h) + '" target="_blank" rel="noopener">' + V.esc(label || V.short(h, 5)) + "</a>";
  let wallet = P.loadWallet(localStorage);
  let busy = false;

  // ---------- wallet ----------

  async function renderWallet() {
    if (!wallet) {
      $("wallet").innerHTML = '<span class="mute">No test wallet yet: one is made in your browser on your first payment.</span>';
      return;
    }
    const bal = await P.xlmBalance(server, wallet.publicKey());
    $("wallet").innerHTML = "Your test wallet <code>" + V.esc(V.short(wallet.publicKey(), 5)) + "</code> " + V.copyButton(wallet.publicKey(), "Copy wallet address") +
      ' · <b>' + (bal === null ? "not funded yet" : V.esc(V.amount(bal)) + " XLM") + "</b>" +
      ' <button type="button" class="ghost small" id="newWallet" title="Make a fresh throwaway wallet">New</button>';
    $("newWallet").onclick = () => { if (!busy) { wallet = null; localStorage.removeItem("wharf-demo-testnet-key"); renderWallet(); } };
  }

  async function ensureWallet(log) {
    if (wallet && (await P.xlmBalance(server, wallet.publicKey())) !== null) return wallet;
    wallet = wallet || P.newWallet(localStorage);
    const s = log.add("wait", "Making a throwaway testnet wallet in your browser and asking friendbot for free test XLM…");
    await P.fund(fetch, wallet.publicKey());
    log.set(s, "done", "Test wallet <code>" + V.esc(V.short(wallet.publicKey(), 5)) + "</code> funded by friendbot (testnet XLM has no value).");
    renderWallet();
    return wallet;
  }

  // ---------- step log ----------

  let runs = 0;
  function stepLog(el) {
    const steps = [];
    const me = String(++runs);
    el.dataset.run = me;
    // A newer run in the same panel takes over; an older one stops drawing.
    const draw = () => { if (el.dataset.run === me) el.innerHTML = V.renderSteps(steps); };
    return {
      add(state, html) { steps.push({ state, html }); draw(); return steps.length - 1; },
      set(i, state, html) { steps[i] = { state, html }; draw(); },
      clear() { steps.length = 0; draw(); },
    };
  }

  function amountStroops() {
    const v = $("payAmt").value.trim();
    try {
      const s = toStroops(v);
      if (s <= 0n || s > toStroops("100")) throw new Error();
      return { s, text: v };
    } catch { return null; }
  }

  function fillCustomers() {
    const w = info.wharfs.find((x) => x.id === getWharf());
    $("payC").innerHTML = w.customers.map((c) => '<option value="' + V.esc(c) + '">' + V.esc(c) + "</option>").join("");
    $("vsWho").textContent = w.customers[0];
  }

  let keeper = null;
  async function keeperLine() {
    if (!config.keeper) return "";
    try {
      keeper = (await P.keeperStatus(fetch, config.keeper.repo, config.keeper.workflow)) || keeper;
      if (!keeper) return "";
      return ' Last keeper run: <a href="' + V.esc(keeper.url) + '" target="_blank" rel="noopener">' + P.ago(keeper.at) + " ago</a>.";
    } catch { return ""; }
  }

  /** "Keeper: last run 3 min ago (scheduled) · last credit 4 min ago: customer 1001 +1 XLM" */
  async function renderKeeper() {
    if (!config.keeper) return;
    await keeperLine();
    const st = getState && getState();
    const c = st ? P.lastCredit(st.events) : null;
    const parts = [];
    if (keeper && keeper.status === "in_progress") parts.push('Keeper (W-address payments only): <a href="' + V.esc(keeper.url) + '" target="_blank" rel="noopener">running now</a>');
    else if (keeper) parts.push('Keeper (W-address payments only): ' + V.esc(config.keeper.every || "scheduled") + ', last run <a href="' + V.esc(keeper.url) + '" target="_blank" rel="noopener">' + P.ago(keeper.at) + " ago</a>");
    else parts.push("Keeper (W-address payments only): " + V.esc(config.keeper.every || "scheduled"));
    if (c) parts.push("last credit " + (c.at ? P.ago(c.at) + " ago" : "in ledger " + V.esc(c.ledger)) + ": " + V.esc(V.describeEvent(c, info.tokens).text) + " " + tx(c.txHash));
    $("keeperLine").innerHTML = parts.join(" · ") + '. <span class="mute"><b>Pay via deposit()</b> never waits for it.</span>';
  }

  /** After a W-address payment: decode the event, then wait for the keeper's credit. */
  async function followW(log, wharfId, customer, sent, beforeBal, { quietWait = false } = {}) {
    const f = log.add("wait", "Reading the transfer event back from the ledger…");
    const t = await P.findTransfer(server, xlm.id, wharfId, sent.ledger, sent.hash);
    log.set(f, "done", "Transfer event decoded: <code>to</code> = Wharf contract " + V.esc(V.short(t.to, 4)) +
      ", <code>to_muxed_id</code> = <b>" + V.esc(t.toMuxedId) + "</b>, amount " + V.esc(V.amount(t.amount)) + " XLM. The network itself recorded which customer paid.");
    const known = info.wharfs.find((x) => x.id === wharfId).customers.includes(String(t.toMuxedId));
    const k = quietWait ? null : log.add("wait", "Waiting for the keeper to credit customer " + V.esc(customer) + ". The keeper (Wharf's watcher) runs " + V.esc(config.keeper.every || "on a schedule") + ", so this can take a while. The money is already in the contract, attributed by the transfer event. You can leave this tab open, or use <b>Pay via deposit()</b> next time to be credited at once." + (await keeperLine()));
    const base = log;
    const waitStart = Date.now();
    const ok = await P.waitForRef(view, wharfId, t.ref, {
      everyMs: 10000,
      onTick: (ms) => { if (k !== null) base.set(k, "wait", "Waiting for the keeper to credit customer " + V.esc(customer) + " · " + V.esc(V.elapsed(ms)) + " so far. If the keeper is between runs, the next one picks this up."); },
    });
    if (!known) return;
    if (!ok) { if (k !== null) log.set(k, "bad", "Not credited yet after 45 minutes; the keeper hasn't run since. The money is safe in the contract, attributed to customer " + V.esc(customer) + " by its transfer event, and is credited when the keeper runs again."); return; }
    const st = await P.findSettlement(server, wharfId, sent.ledger, t.ref).catch(() => null);
    const after = await view(wharfId, "balance", [sv.u64(customer), sv.addr(xlm.id)]).catch(() => null);
    const creditedHtml = "Credited by the keeper" + (st ? " in " + tx(st.txHash) : "") + " (" + V.esc(V.elapsed(Date.now() - waitStart)) + " after the event was read): customer " + V.esc(customer) + " " +
      (after !== null ? V.esc(V.amount(beforeBal)) + " → <b>" + V.esc(V.amount(after)) + " XLM</b>" : "credited") + ". The contract checked the credit was backed and the deposit hadn't been credited before.";
    if (k !== null) log.set(k, "done", creditedHtml);
    else if (quietWait) log.add("done", creditedHtml);
    refresh({ quiet: true });
    renderWallet();
    keeperLine();
  }

  // ---------- pay as a customer ----------

  async function pay(kind) {
    if (busy) return;
    const a = amountStroops();
    if (!a) { $("payHint").textContent = "Enter an amount between 0.0000001 and 100 XLM."; return; }
    $("payHint").textContent = "";
    const customer = $("payC").value, wharfId = getWharf();
    const log = stepLog($("payLog"));
    log.clear();
    busy = true; setBusy(true);
    try {
      const kp = await ensureWallet(log);
      const beforeBal = await view(wharfId, "balance", [sv.u64(customer), sv.addr(xlm.id)]);
      if (kind === "w") {
        const w = depositAddress(wharfId, customer);
        const s = log.add("wait", "Sending " + V.esc(a.text) + " XLM to customer " + V.esc(customer) + "'s W address <code>" + V.esc(V.short(w, 6)) + "</code>, a plain token transfer any wallet can make…");
        const sent = await P.sendOp(server, config.passphrase, kp, P.transferOp(xlm.id, kp.publicKey(), w, a.s));
        log.set(s, "done", "Payment confirmed in ledger " + V.esc(sent.ledger) + ": " + tx(sent.hash) + ". No memo.");
        renderWallet();
        busy = false; setBusy(false);
        await followW(log, wharfId, customer, sent, beforeBal);
      } else {
        const s = log.add("wait", "Calling <code>deposit(" + V.esc(V.short(kp.publicKey(), 3)) + ", " + V.esc(customer) + ", XLM, " + V.esc(a.text) + ")</code> on the Wharf contract…");
        const sent = await P.sendOp(server, config.passphrase, kp, P.depositOp(wharfId, kp.publicKey(), customer, xlm.id, a.s));
        log.set(s, "done", "Confirmed in ledger " + V.esc(sent.ledger) + ": " + tx(sent.hash) + ". One transaction, signed only by your wallet.");
        log.add("done", "Credited in the same transaction, no keeper or attester involved: customer " + V.esc(customer) + " " + V.esc(V.amount(beforeBal)) + " → <b>" + V.esc(V.amount(sent.returnValue)) + " XLM</b>.");
        renderWallet();
        refresh({ quiet: true });
      }
    } catch (e) {
      log.add("bad", "Stopped: " + V.esc(e.message || e) + ". Nothing was taken from a customer; try again.");
    } finally {
      busy = false; setBusy(false);
    }
  }

  // ---------- memo vs W ----------

  async function vsRun() {
    if (busy) return;
    const wharfId = getWharf();
    const w0 = info.wharfs.find((x) => x.id === wharfId);
    const customer = w0.customers[0];
    const mistake = $("vsMistake").value;
    const memoSent = mistake === "typo" ? (w0.customers[1] || "1010") : null;
    const amountText = "1";
    const memoLog = stepLog($("vsMemoLog")), wLog = stepLog($("vsWLog"));
    let active = memoLog;
    memoLog.clear(); wLog.clear();
    $("vsMemoOut").innerHTML = ""; $("vsWOut").innerHTML = "";
    busy = true; setBusy(true);
    try {
      const kp = await ensureWallet(memoLog);
      const m = memoLog.add("wait", "Paying " + amountText + " XLM to the pooled account " + (memoSent ? "with memo " + V.esc(memoSent) + " (meant to type " + V.esc(customer) + ")" : "and forgetting the memo") + "…");
      const sent = await P.sendOp(server, config.passphrase, kp, P.memoPaymentOp(config.memoDemo.account, amountText), { memo: P.textMemo(memoSent) });
      const memoOnChain = P.memoOf(sent.envelope, config.passphrase);
      memoLog.set(m, "done", "Arrived: " + tx(sent.hash) + ". Memo on the ledger: <b>" + (memoOnChain === null ? "none" : V.esc(memoOnChain)) + "</b>.");
      const match = P.matchMemo(memoOnChain, w0.customers, customer);
      $("vsMemoOut").innerHTML = V.renderOutcome(false, match.customer === null ? "Unattributed" : "Wrong customer", match.text);

      active = wLog;
      const w = depositAddress(wharfId, customer);
      const before = await view(wharfId, "balance", [sv.u64(customer), sv.addr(xlm.id)]);
      const s = wLog.add("wait", "Paying " + amountText + " XLM to customer " + V.esc(customer) + "'s own address <code>" + V.esc(V.short(w, 6)) + "</code>. There's no memo to forget…");
      const sent2 = await P.sendOp(server, config.passphrase, kp, P.transferOp(xlm.id, kp.publicKey(), w, toStroops(amountText)));
      wLog.set(s, "done", "Arrived: " + tx(sent2.hash) + ".");
      const t = await P.findTransfer(server, xlm.id, wharfId, sent2.ledger, sent2.hash);
      $("vsWOut").innerHTML = V.renderOutcome(true, "Customer " + V.esc(t.toMuxedId), "The transfer event carries <code>to_muxed_id = " + V.esc(t.toMuxedId) + "</code>, written by the network. The keeper credits it on its next run.");
      renderWallet();
      busy = false; setBusy(false);
      // Side-by-side panel: the result card already says the keeper credits on its
      // next run, so don't add a second "Waiting for the keeper…" line under it.
      // Show the keeper credit only once it has actually landed.
      await followW(wLog, wharfId, customer, sent2, before, { quietWait: true });
    } catch (e) {
      active.add("bad", "Stopped: " + V.esc(e.message || e) + ". Try again.");
    } finally {
      busy = false; setBusy(false);
    }
  }

  // ---------- pay from the visitor's own wallet (Stellar Wallets Kit) ----------

  let kit = null;
  const loadKit = async () => (kit = kit || (await import(new URL("./wallet.js", import.meta.url).href)));

  async function payFromWallet() {
    if (busy) return;
    const a = amountStroops();
    if (!a) { $("payHint").textContent = "Enter an amount between 0.0000001 and 100 XLM."; return; }
    $("payHint").textContent = "";
    const customer = $("payC").value, wharfId = getWharf();
    const log = stepLog($("payLog"));
    log.clear();
    busy = true; setBusy(true);
    try {
      const c = log.add("wait", "Opening the wallet picker (Varial, formerly Freighter; xBull; Albedo; LOBSTR; Hana; Rabet)…");
      const K = await loadKit();
      const who = await K.connect();
      if (who.passphrase && who.passphrase !== config.passphrase) throw new Error(who.wallet + " is on another network. Switch it to Testnet and try again");
      log.set(c, "done", "Connected " + V.esc(who.wallet) + ": <code>" + V.esc(V.short(who.address, 5)) + "</code>" + (who.passphrase ? " on Testnet." : ". The wallet didn't report its network; it must be on Testnet."));
      if ((await P.xlmBalance(server, who.address)) === null) {
        const f = log.add("wait", "This account doesn't exist on testnet yet; asking friendbot for free test XLM…");
        await P.fund(fetch, who.address);
        log.set(f, "done", "Funded by friendbot (testnet XLM has no value).");
      }
      const beforeBal = await view(wharfId, "balance", [sv.u64(customer), sv.addr(xlm.id)]);
      const w = depositAddress(wharfId, customer);
      const s = log.add("wait", "Approve the payment in " + V.esc(who.wallet) + ": " + V.esc(a.text) + " XLM to customer " + V.esc(customer) + "'s W address <code>" + V.esc(V.short(w, 6)) + "</code>…");
      const signer = { publicKey: () => who.address, signXdr: (x) => K.sign(x, who.address, config.passphrase) };
      const sent = await P.sendOp(server, config.passphrase, signer, P.transferOp(xlm.id, who.address, w, a.s));
      log.set(s, "done", "Signed in " + V.esc(who.wallet) + " and confirmed in ledger " + V.esc(sent.ledger) + ": " + tx(sent.hash) + ". No memo.");
      busy = false; setBusy(false);
      await followW(log, wharfId, customer, sent, beforeBal);
    } catch (e) {
      const msg = String((e && (e.message || e.error?.message)) || e);
      log.add("bad", "Stopped: " + V.esc(msg) + ". Nothing was sent. The throwaway-wallet buttons above still work without any wallet.");
    } finally {
      busy = false; setBusy(false);
    }
  }

  function setBusy(b) {
    for (const id of ["payW", "payD", "payWallet", "vsRun", "proveBtn", "settleBtn"]) if ($(id)) $(id).disabled = b;
  }

  $("payW").onclick = () => pay("w");
  $("payD").onclick = () => pay("d");
  if ($("payWallet")) $("payWallet").onclick = payFromWallet;
  $("vsRun").onclick = vsRun;
  $("vsAcct").textContent = V.short(config.memoDemo.account, 5);
  fillCustomers();
  renderWallet();
  renderKeeper();
  setInterval(() => document.visibilityState === "visible" && renderKeeper(), 60000);
  // Shared with the on-chain panels (ui/panels.js): one wallet, one busy flag.
  const shared = {
    server, view, tx, stepLog, ensureWallet, renderWallet,
    lock() { if (busy) return false; busy = true; setBusy(true); return true; },
    unlock() { busy = false; setBusy(false); },
  };
  return { onWharfChange: fillCustomers, onState: renderKeeper, shared };
}
