// The hosted demo's on-chain panels:
// 1. "Proof of reserves & browser journal verifier": simulates prove_reserves()
//    for all three Wharfs (Merchant, Partner, Harbour), recomputes each Wharf's
//    SHA-256 balance journal head in the browser from the committed snapshot +
//    live RPC events, and lets visitors submit a real prove_reserves() tx.
// 2. "Run two businesses in your browser (sandbox)": deploys two fresh Wharf
//    contracts (Business A & Business B) from the on-chain wasm using the
//    visitor's throwaway key, then runs deposit(), settle() across them, and
//    prove_reserves() on both — with an explorer link per step and no keeper.
import { depositAddress, sv } from "../src/core.js";
import { verifyWharfJournal, deltasFromEvent, replayJournal } from "../src/journal.js";
import * as P from "./pay.js";
import * as O from "./onchain.js";
import * as V from "./view.js";

const $ = (id) => document.getElementById(id);

export function initPanels({ info, config, getWharf, shared }) {
  const { server, view, tx, stepLog, ensureWallet, renderWallet } = shared;
  const ex = info.explorer;
  const xlm = info.tokens[0];
  const contract = (id, label) => '<a href="' + V.esc(ex + "/contract/" + id) + '" target="_blank" rel="noopener">' + V.esc(label || V.short(id, 4)) + "</a>";
  const codeOf = (token) => (info.tokens.find((t) => t.id === token) || { code: V.short(token, 4) }).code;
  const labelOf = (id) => (info.wharfs.find((w) => w.id === id) || { label: null }).label;

  let snapshotPromise = null;
  function loadSnapshot() {
    if (!snapshotPromise) {
      snapshotPromise = fetch("./journal-snapshot.json", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : { wharfs: {} }))
        .catch(() => ({ wharfs: {} }));
    }
    return snapshotPromise;
  }

  // ---------- proof of reserves (all 3 Wharfs + selected Wharf) ----------

  function reservesTable(reserves) {
    if (!reserves || !reserves.length) return '<p class="hint">No tokens tracked yet.</p>';
    return '<table class="proof"><thead><tr><th>Token</th><th class="num">Held by the contract</th><th class="num">Owed to customers</th><th class="num">Surplus</th><th></th></tr></thead><tbody>' +
      reserves.map((r) => {
        const ok = BigInt(r.held) >= BigInt(r.owed);
        return '<tr><td data-label="Token">' + V.esc(codeOf(r.token)) + '</td><td class="num" data-label="Held by the contract">' + V.esc(V.amount(r.held)) + '</td><td class="num" data-label="Owed to customers">' + V.esc(V.amount(r.owed)) +
          '</td><td class="num" data-label="Surplus">' + V.esc(V.amount(r.surplus)) + '</td><td class="' + (ok ? "ok" : "bad") + '" data-label="Status">' + (ok ? "✓ held ≥ owed" : "✗ short") + "</td></tr>";
      }).join("") + "</tbody></table>";
  }

  function journalLine(j, last) {
    const behind = last ? BigInt(j.seq) - BigInt(last.journalSeq) : null;
    return '<p class="journal">Balance journal: <b>' + V.esc(j.seq) + "</b> changes, head <code>" + V.esc(j.head.slice(0, 16)) + "…</code> " + V.copyButton(j.head, "Copy journal head") +
      (behind === null ? "" : behind === 0n ? ' <span class="mute">(the last proof covers all of them)</span>' : ' <span class="mute">(' + V.esc(behind) + " since the last proof)</span>") + "</p>";
  }

  async function showAllReserves() {
    const el = $("allReservesView");
    if (!el) return;
    el.innerHTML = '<p class="hint">Simulating <code>prove_reserves()</code> and replaying SHA-256 journals for all 3 Wharfs…</p>';
    try {
      const [snap, health] = await Promise.all([loadSnapshot(), server.getHealth()]);
      const rows = await Promise.all(
        info.wharfs.map(async (w) => {
          try {
            const res = await verifyWharfJournal(server, view, w.id, { snapshot: snap.wharfs?.[w.id], health });
            return { w, res, err: null };
          } catch (e) {
            return { w, res: null, err: e.message || String(e) };
          }
        })
      );
      el.innerHTML =
        '<table class="proof"><thead><tr><th>Wharf</th><th>Simulated reserves (live)</th><th>Journal (recomputed in browser)</th></tr></thead><tbody>' +
        rows.map(({ w, res, err }) => {
          if (err || !res) {
            return '<tr><td data-label="Wharf">' + contract(w.id, w.label) + '</td><td colspan="2" class="bad">' + V.esc(err || "failed") + "</td></tr>";
          }
          const tokensHtml = res.reserves.length
            ? res.reserves.map((r) =>
                '<span class="' + (r.solvent ? "ok" : "bad") + '">' +
                V.esc(codeOf(r.token)) + ": " + V.esc(V.amount(r.held)) + " / " + V.esc(V.amount(r.owed)) +
                (r.solvent ? " ✓" : " ✗") + "</span>"
              ).join("<br>")
            : '<span class="mute">none</span>';
          const jStatus = res.headMatches
            ? '<span class="ok">✓ seq ' + V.esc(res.replayedSeq) + " · <code>" + V.esc(res.replayedHead.slice(0, 12)) + "…</code></span>" +
              (res.fullHistory && res.owedMatches ? ' <span class="mute">(full history)</span>' : ' <span class="mute">(post-upgrade)</span>')
            : '<span class="bad">✗ replay ' + V.esc(res.replayedSeq) + " vs on-chain " + V.esc(res.onChainSeq) + "</span>";
          return '<tr><td data-label="Wharf">' + contract(w.id, w.label) + '</td><td data-label="Simulated reserves (live)">' + tokensHtml + '</td><td data-label="Journal (recomputed in browser)">' + jStatus + "</td></tr>";
        }).join("") +
        "</tbody></table>";
    } catch (e) {
      el.innerHTML = '<p class="hint bad">Couldn\'t verify all Wharfs: ' + V.esc(e.message || e) + "</p>";
    }
  }

  async function showReserves() {
    const wharfId = getWharf();
    try {
      const r = await O.readReserves(view, wharfId);
      if (getWharf() !== wharfId) return;
      const when = r.last && r.last.timestamp ? P.ago(new Date(r.last.timestamp * 1000).toISOString()) + " ago" : null;
      $("proofView").innerHTML =
        (r.last
          ? '<p class="hint">Selected Wharf (' + V.esc(labelOf(wharfId) || V.short(wharfId, 4)) + ') — last stored <code>last_proof()</code>: ledger ' + V.esc(r.last.ledger) + (when ? " (" + V.esc(when) + ")" : "") + ", covering journal entry " + V.esc(r.last.journalSeq) + ".</p>" + reservesTable(r.last.reserves)
          : '<p class="hint">No on-chain proof has been stored on this Wharf yet. Press "Prove reserves on-chain" to store one.</p>') +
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
      if (ev) log.add("done", "Event <code>reserves_proven</code>: journal entry " + V.esc(String(ev.data.journal_seq)) + ", head <code>" + V.esc(O.normalizeProof({ reserves: [], journal_seq: ev.data.journal_seq, journal_head: ev.data.journal_head }).journalHead.slice(0, 16)) + "…</code>, " + V.esc(ev.data.reserves.length) + " tokens.");
      const after = await O.readReserves(view, wharfId);
      log.add(after.last && after.last.ledger === sent.ledger ? "done" : "bad", after.last && after.last.ledger === sent.ledger
        ? "<code>last_proof()</code> now returns this proof (ledger " + V.esc(sent.ledger) + "), stored on-chain for anyone to read."
        : "<code>last_proof()</code> doesn't show this proof yet; reload in a few seconds.");
      renderWallet();
      await Promise.all([showReserves(), showAllReserves()]);
    } catch (e) {
      log.add("bad", "Stopped: " + V.esc(e.message || e) + ". Try again.");
    } finally {
      shared.unlock();
    }
  }

  // ---------- Run two businesses in your browser (sandbox) ----------

  async function runTwoBusinesses() {
    if (!shared.lock()) return;
    const log = stepLog($("settleLog"));
    log.clear();
    $("settleOut").innerHTML = "";
    const t0 = Date.now();
    try {
      const kp = await ensureWallet(log);

      // 1. Deploy Business A
      const sA = log.add("wait", "Deploying <b>Business A</b> (fresh Wharf contract from wasm <code>" + V.esc(config.wasmHash.slice(0, 8)) + "…</code>)…");
      const madeA = await P.sendOp(server, config.passphrase, kp, O.createWharfOp(kp.publicKey(), config.wasmHash, crypto.getRandomValues(new Uint8Array(32))));
      const idA = String(madeA.returnValue);
      log.set(sA, "done", "Business A live: " + contract(idA, "Business A") + " · " + tx(madeA.hash));

      // 2. Deploy Business B
      const sB = log.add("wait", "Deploying <b>Business B</b> (second fresh Wharf contract from the same wasm)…");
      const madeB = await P.sendOp(server, config.passphrase, kp, O.createWharfOp(kp.publicKey(), config.wasmHash, crypto.getRandomValues(new Uint8Array(32))));
      const idB = String(madeB.returnValue);
      log.set(sB, "done", "Business B live: " + contract(idB, "Business B") + " · " + tx(madeB.hash));

      // 3. Enable XLM on Business A and Business B
      const sLA = log.add("wait", "Enabling XLM (daily limit 10 XLM) on Business A…");
      const limA = await P.sendOp(server, config.passphrase, kp, O.limitOp(idA, xlm.id, 10_0000000n));
      log.set(sLA, "done", "Business A XLM enabled: " + tx(limA.hash));

      const sLB = log.add("wait", "Enabling XLM (daily limit 10 XLM) on Business B…");
      const limB = await P.sendOp(server, config.passphrase, kp, O.limitOp(idB, xlm.id, 10_0000000n));
      log.set(sLB, "done", "Business B XLM enabled: " + tx(limB.hash));

      // 4. Deposit 2 XLM into Business A customer 1 via trustless deposit()
      const sDep = log.add("wait", "Depositing 2 XLM into Business A customer 1 via <code>deposit()</code> (no keeper)…");
      const dep = await P.sendOp(server, config.passphrase, kp, P.depositOp(idA, kp.publicKey(), 1, xlm.id, 2_0000000n));
      log.set(sDep, "done", "Business A customer 1 credited <b>" + V.esc(V.amount(dep.returnValue)) + " XLM</b> in one tx: " + tx(dep.hash));

      // 5. Atomic settle() from Business A -> Business B (two customers in one tx)
      const legs = [
        { customer: 1, wharf: idB, toCustomer: 101, amount: 6_000000n },
        { customer: 1, wharf: idB, toCustomer: 102, amount: 4_000000n },
      ];
      const sSet = log.add("wait", "Calling <code>settle()</code> on Business A: 0.6 XLM → Business B #101 and 0.4 XLM → Business B #102 in one atomic transaction…");
      const sent = await P.sendOp(server, config.passphrase, kp, O.settleOp(idA, xlm.id, legs));
      log.set(sSet, "done", "Settled atomically in ledger " + V.esc(sent.ledger) + ": " + tx(sent.hash));

      // 6. Prove reserves on both Business A and Business B
      const sPA = log.add("wait", "Calling <code>prove_reserves()</code> on Business A…");
      const pA = await P.sendOp(server, config.passphrase, kp, O.proveOp(idA));
      const proofA = O.normalizeProof(pA.returnValue);
      log.set(sPA, "done", "Business A proved solvent (held = owed = " + V.esc(V.amount(proofA.reserves[0]?.owed || "0")) + " XLM, journal seq " + V.esc(proofA.journalSeq) + "): " + tx(pA.hash));

      const sPB = log.add("wait", "Calling <code>prove_reserves()</code> on Business B…");
      const pB = await P.sendOp(server, config.passphrase, kp, O.proveOp(idB));
      const proofB = O.normalizeProof(pB.returnValue);
      log.set(sPB, "done", "Business B proved solvent (held = owed = " + V.esc(V.amount(proofB.reserves[0]?.owed || "0")) + " XLM, journal seq " + V.esc(proofB.journalSeq) + "): " + tx(pB.hash));

      // 7. Recompute both full-history journal heads from events in the browser
      const [depEvs, setEvs] = await Promise.all([
        O.txEvents(server, [idA], dep.ledger, dep.hash),
        O.txEvents(server, [idA, idB], sent.ledger, sent.hash),
      ]);
      const deltasA = [...depEvs, ...setEvs.filter((e) => e.contract === idA)].flatMap((e) => deltasFromEvent(e));
      const deltasB = setEvs.filter((e) => e.contract === idB).flatMap((e) => deltasFromEvent(e));
      const [repA, repB] = await Promise.all([replayJournal(deltasA), replayJournal(deltasB)]);
      const bothOk = repA.head === proofA.journalHead && repB.head === proofB.journalHead;
      log.add(bothOk ? "done" : "bad", (bothOk
        ? "Finished in " + V.esc(V.elapsed(Date.now() - t0)) + " with zero keeper. Both SHA-256 journal heads recomputed in your browser and matched on-chain proofs."
        : "Finished in " + V.esc(V.elapsed(Date.now() - t0)) + ", but browser journal replay did not match on-chain head."));

      const rows = O.settlementLegs(setEvs, idA);
      $("settleOut").innerHTML =
        '<table class="proof"><thead><tr><th>From</th><th>Credited at Business B</th><th class="num">Amount</th><th class="num">New balance</th></tr></thead><tbody>' +
        rows.map((r) =>
          '<tr><td data-label="From">Business A #' + V.esc(r.from) + '</td><td data-label="Credited at Business B">Customer '  + V.esc(r.toCustomer) + " at " + contract(r.toWharf, "Business B") +
          ' <span class="mute mono">' + V.esc(V.short(depositAddress(r.toWharf, r.toCustomer), 5)) + '</span></td><td class="num" data-label="Amount">' +
          V.esc(V.amount(r.amount)) + ' XLM</td><td class="num" data-label="New balance"><b>' +
          (r.creditedBalance !== null ? V.esc(V.amount(r.creditedBalance)) + " XLM" : "—") + "</b></td></tr>"
        ).join("") +
        "</tbody></table>";
      // Keep the whole settlement table (both Business B customer rows) in view.
      $("settleOut").scrollIntoView({ block: "nearest", behavior: "smooth" });
      renderWallet();
    } catch (e) {
      log.add("bad", "Stopped: " + V.esc(e.message || e) + ". Nothing was half-settled; try again.");
    } finally {
      shared.unlock();
    }
  }

  $("proveBtn").onclick = prove;
  if ($("verifyAllBtn")) $("verifyAllBtn").onclick = showAllReserves;
  $("settleBtn").onclick = runTwoBusinesses;
  showReserves();
  showAllReserves();
  return { onWharfChange: showReserves };
}
