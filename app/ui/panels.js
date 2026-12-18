// The hosted demo's on-chain panels: "Proof of reserves" (prove_reserves()
// from the visitor's throwaway key, last_proof() and the balance journal) and
// "Settle across businesses" (the visitor opens their own Wharf from the wasm
// already on testnet, then one settle() credits customers at two other Wharfs).
import { depositAddress, sv } from "../src/core.js";
import * as P from "./pay.js";
import * as O from "./onchain.js";
import * as V from "./view.js";

const $ = (id) => document.getElementById(id);
const MY_WHARF = "wharf-demo-my-wharf";

export function initPanels({ info, config, getWharf, shared }) {
  const { server, view, tx, stepLog, ensureWallet, renderWallet } = shared;
  const ex = info.explorer;
  const xlm = info.tokens[0];
  const contract = (id, label) => '<a href="' + V.esc(ex + "/contract/" + id) + '" target="_blank" rel="noopener">' + V.esc(label || V.short(id, 4)) + "</a>";
  const codeOf = (token) => (info.tokens.find((t) => t.id === token) || { code: V.short(token, 4) }).code;
  const labelOf = (id) => (info.wharfs.find((w) => w.id === id) || { label: null }).label;

  // ---------- proof of reserves ----------

  function reservesTable(reserves) {
    if (!reserves || !reserves.length) return '<p class="hint">No tokens tracked yet.</p>';
    return '<table class="proof"><thead><tr><th>Token</th><th class="num">Held by the contract</th><th class="num">Owed to customers</th><th class="num">Surplus</th><th></th></tr></thead><tbody>' +
      reserves.map((r) => {
        const ok = BigInt(r.held) >= BigInt(r.owed);
        return "<tr><td>" + V.esc(codeOf(r.token)) + '</td><td class="num">' + V.esc(V.amount(r.held)) + '</td><td class="num">' + V.esc(V.amount(r.owed)) +
          '</td><td class="num">' + V.esc(V.amount(r.surplus)) + '</td><td class="' + (ok ? "ok" : "bad") + '">' + (ok ? "✓ held ≥ owed" : "✗ short") + "</td></tr>";
      }).join("") + "</tbody></table>";
  }

  function journalLine(j, last) {
    const behind = last ? BigInt(j.seq) - BigInt(last.journalSeq) : null;
    return '<p class="journal">Balance journal: <b>' + V.esc(j.seq) + "</b> changes, head <code>" + V.esc(j.head.slice(0, 16)) + "…</code> " + V.copyButton(j.head, "Copy journal head") +
      (behind === null ? "" : behind === 0n ? ' <span class="mute">(the last proof covers all of them)</span>' : ' <span class="mute">(' + V.esc(behind) + " since the last proof)</span>") + "</p>";
  }

  async function showReserves() {
    const wharfId = getWharf();
    try {
      const r = await O.readReserves(view, wharfId);
      if (getWharf() !== wharfId) return;
      const when = r.last && r.last.timestamp ? P.ago(new Date(r.last.timestamp * 1000).toISOString()) + " ago" : null;
      $("proofView").innerHTML =
        (r.last
          ? '<p class="hint">Last proof, read now from <code>last_proof()</code>: ledger ' + V.esc(r.last.ledger) + (when ? " (" + V.esc(when) + ")" : "") + ", covering journal entry " + V.esc(r.last.journalSeq) + ".</p>" + reservesTable(r.last.reserves)
          : '<p class="hint">No proof has been run on this Wharf yet. Press the button to run the first one.</p>') +
        journalLine(r.journal, r.last);
    } catch (e) {
      $("proofView").innerHTML = '<p class="hint bad">Couldn\'t read the proof: ' + V.esc(e.message || e) + "</p>";
    }
  }

  async function prove() {
    if (!shared.lock()) return;
    const wharfId = getWharf();
    const log = stepLog($("proveLog"));
    log.clear();
    try {
      const kp = await ensureWallet(log);
      const s = log.add("wait", "Calling <code>prove_reserves()</code> on " + V.esc(labelOf(wharfId) || "this Wharf") + " from your throwaway key, which has no role in the contract…");
      const sent = await P.sendOp(server, config.passphrase, kp, O.proveOp(wharfId));
      const proof = O.normalizeProof(sent.returnValue);
      const all = proof.reserves.every((r) => BigInt(r.held) >= BigInt(r.owed));
      log.set(s, "done", "Proved in ledger " + V.esc(sent.ledger) + ": " + tx(sent.hash) + ". The contract checked held ≥ owed for all " + V.esc(proof.reserves.length) + " tokens it tracks" + (all ? "" : " (a shortfall would have made it fail)") + ".");
      const evs = await O.txEvents(server, [wharfId], sent.ledger, sent.hash);
      const ev = evs.find((e) => e.name === "reserves_proven");
      if (ev) log.add("done", "Event <code>reserves_proven</code>: journal entry " + V.esc(String(ev.data.journal_seq)) + ", head <code>" + V.esc(O.normalizeProof({ reserves: [], journal_seq: ev.data.journal_seq, journal_head: ev.data.journal_head }).journalHead.slice(0, 16)) + "…</code>, " + V.esc(ev.data.reserves.length) + " tokens. Anyone can replay the balance events and recompute this head.");
      const after = await O.readReserves(view, wharfId);
      log.add(after.last && after.last.ledger === sent.ledger ? "done" : "bad", after.last && after.last.ledger === sent.ledger
        ? "<code>last_proof()</code> now returns this proof (ledger " + V.esc(sent.ledger) + "), stored on-chain for anyone to read."
        : "<code>last_proof()</code> doesn't show this proof yet; reload in a few seconds.");
      renderWallet();
      await showReserves();
    } catch (e) {
      log.add("bad", "Stopped: " + V.esc(e.message || e) + ". Try again.");
    } finally {
      shared.unlock();
    }
  }

  // ---------- settle across businesses ----------

  /** The two reference Wharfs that receive the legs: Merchant and Harbour. */
  function destinations() {
    const byLabel = (l) => info.wharfs.find((w) => w.label === l);
    return [byLabel("Merchant") || info.wharfs[0], byLabel("Harbour") || info.wharfs[info.wharfs.length - 1]];
  }

  async function myWharf(kp, log) {
    const saved = localStorage.getItem(MY_WHARF);
    if (saved) {
      const cfg = await view(saved, "config", []).catch(() => null);
      if (cfg && String(cfg.operator) === kp.publicKey()) {
        log.add("done", "Using the Wharf your browser opened earlier: " + contract(saved) + ". You are its admin and operator.");
        return saved;
      }
    }
    const s = log.add("wait", "Opening your own Wharf: a new contract instance from the wasm already on testnet (<code>" + V.esc(config.wasmHash.slice(0, 8)) + "…</code>), with your key as admin, operator and attester…");
    const salt = crypto.getRandomValues(new Uint8Array(32));
    const made = await P.sendOp(server, config.passphrase, kp, O.createWharfOp(kp.publicKey(), config.wasmHash, salt));
    const id = String(made.returnValue);
    log.set(s, "done", "Your Wharf " + contract(id) + " is live: " + tx(made.hash) + ".");
    const l = log.add("wait", "Enabling XLM payouts on it (daily limit 10 XLM)…");
    const lim = await P.sendOp(server, config.passphrase, kp, O.limitOp(id, xlm.id, 10_0000000n));
    log.set(l, "done", "Daily limit set: " + tx(lim.hash) + ".");
    localStorage.setItem(MY_WHARF, id);
    return id;
  }

  async function settle() {
    if (!shared.lock()) return;
    const log = stepLog($("settleLog"));
    log.clear();
    $("settleOut").innerHTML = "";
    try {
      const kp = await ensureWallet(log);
      const mine = await myWharf(kp, log);
      const [d1, d2] = destinations();
      const legs = [
        { customer: 1, wharf: d1.id, toCustomer: d1.customers[0], amount: 4000000n },
        { customer: 1, wharf: d2.id, toCustomer: d2.customers[0], amount: 3000000n },
      ];
      const need = legs.reduce((a, l) => a + l.amount, 0n);
      const have = BigInt(await view(mine, "balance", [sv.u64(1), sv.addr(xlm.id)]));
      if (have < need) {
        const s = log.add("wait", "Paying 1 XLM into customer 1 of your Wharf with <code>deposit()</code>, so there is a balance to settle from…");
        const dep = await P.sendOp(server, config.passphrase, kp, P.depositOp(mine, kp.publicKey(), 1, xlm.id, 1_0000000n));
        log.set(s, "done", "Customer 1 of your Wharf holds " + V.esc(V.amount(dep.returnValue)) + " XLM: " + tx(dep.hash) + ".");
      }
      const before = await Promise.all(legs.map((l) => view(l.wharf, "balance", [sv.u64(l.toCustomer), sv.addr(xlm.id)])));
      const s = log.add("wait", "One <code>settle()</code> on your Wharf: " + legs.map((l) => V.esc(V.amount(l.amount)) + " XLM to customer " + V.esc(l.toCustomer) + " at " + V.esc(labelOf(l.wharf))).join(" and ") + ". One transaction, one signature (yours, as your Wharf's operator)…");
      const sent = await P.sendOp(server, config.passphrase, kp, O.settleOp(mine, xlm.id, legs));
      log.set(s, "done", "Settled in ledger " + V.esc(sent.ledger) + ": " + tx(sent.hash) + ".");
      const evs = await O.txEvents(server, [mine, d1.id, d2.id], sent.ledger, sent.hash);
      const rows = O.settlementLegs(evs, mine);
      const credited = rows.filter((r) => r.creditedBalance !== null).length;
      log.add(credited === legs.length ? "done" : "bad", credited === legs.length
        ? "Both destination Wharfs credited their customer inside that same transaction, through their own <code>deposit()</code>: no keeper, no attester, no memo."
        : "Found " + credited + " of " + legs.length + " credits in the transaction's events; the explorer link above shows the full transaction.");
      $("settleOut").innerHTML = '<table class="proof"><thead><tr><th>Leg</th><th>Paid to</th><th class="num">Amount</th><th class="num">Their balance</th></tr></thead><tbody>' +
        rows.map((r, i) => "<tr><td>Your customer " + V.esc(r.from) + "</td><td>Customer " + V.esc(r.toCustomer) + " at " + contract(r.toWharf, labelOf(r.toWharf) || V.short(r.toWharf, 4)) +
          ' <span class="mute mono">' + V.esc(V.short(depositAddress(r.toWharf, r.toCustomer), 5)) + '</span></td><td class="num">' + V.esc(V.amount(r.amount)) + ' XLM</td><td class="num">' +
          (r.creditedBalance !== null ? V.esc(V.amount(before[i])) + " → <b>" + V.esc(V.amount(r.creditedBalance)) + "</b>" : "—") + "</td></tr>").join("") +
        "</tbody></table>";
      renderWallet();
    } catch (e) {
      log.add("bad", "Stopped: " + V.esc(e.message || e) + ". Nothing was settled; settle() is all or nothing. Try again.");
    } finally {
      shared.unlock();
    }
  }

  const [d1, d2] = destinations();
  $("settleWho").innerHTML = "customer " + V.esc(d1.customers[0]) + " at " + contract(d1.id, d1.label) + " and customer " + V.esc(d2.customers[0]) + " at " + contract(d2.id, d2.label);
  $("proveBtn").onclick = prove;
  $("settleBtn").onclick = settle;
  showReserves();
  return { onWharfChange: showReserves };
}
