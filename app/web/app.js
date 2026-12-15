// Wharf console: plain ES module, no build step.
const $ = (id) => document.getElementById(id);
let S = null;
const short = (s, n = 6) => (s && s.length > 2 * n + 1 ? s.slice(0, n) + "…" + s.slice(-n) : s || "");
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const txLink = (h) => (h ? '<a target="_blank" rel="noopener" href="' + S.explorer + "/tx/" + h + '">' + short(h, 5) + "</a>" : "");

function toast(msg, bad) {
  const d = document.createElement("div");
  d.className = "t" + (bad ? " bad" : "");
  d.innerHTML = msg;
  $("toast").appendChild(d);
  setTimeout(() => d.remove(), 9000);
}

async function api(path, body) {
  const r = await fetch(path, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {});
  const j = await r.json();
  if (!r.ok) throw new Error(j.error || r.statusText);
  return j;
}

async function act(btn, path, body, label) {
  btn.disabled = true;
  try {
    const r = await api(path, body);
    toast("✔ " + esc(label) + " " + txLink(r.hash));
    setTimeout(refresh, 1500);
  } catch (e) {
    toast("✘ " + esc(label) + ": <b>" + esc(e.message) + "</b>", true);
  } finally { btn.disabled = false; }
}

function render() {
  const o = S.overview;
  $("contractLink").textContent = short(S.wharf, 8);
  $("contractLink").href = S.explorer + "/contract/" + S.wharf;
  const pct = Number(o.dailyLimit) ? Math.round((100 * Number(o.spentToday)) / Number(o.dailyLimit)) : 0;
  $("cards").innerHTML = [
    ["Held by contract", o.held + " XLM", "on-chain token balance"],
    ["Owed to customers", o.owed + " XLM", "sum of credited balances"],
    ["Unattributed", o.surplus + " XLM", "pending or refundable"],
    ["Paid out today", o.spentToday + " / " + o.dailyLimit, pct + "% of daily limit"],
    ["Paused", o.config.paused ? "yes" : "no", "admin " + short(o.config.admin, 4)],
  ].map(([k, v, s]) => '<div class="card"><span>' + k + "</span><b>" + esc(v) + "</b><span>" + esc(s) + "</span></div>").join("");

  $("custs").innerHTML = S.customers.map((c) =>
    "<tr><td>" + c.id + "</td><td>" + c.balance + ' XLM</td><td class="mono">' + esc(c.address) + "</td></tr>").join("") || '<tr><td colspan="3">No customers yet.</td></tr>';

  $("deps").innerHTML = S.deposits.map((d) =>
    "<tr><td>" + d.ledger + "</td><td>" + (d.customer ?? "<i>none</i>") + "</td><td>" + d.amount + ' XLM</td><td class="mono">' + short(d.from) +
    '</td><td><span class="pill ' + d.status + '">' + d.status + (d.error ? ": " + esc(d.error) : "") + "</span> " + txLink(d.settleTx) + "</td><td>" +
    (S.can.operate && ["unknown-customer", "unattributed", "error"].includes(d.status) ? '<button class="ghost" data-refund="' + d.id + '">Refund</button>' : txLink(d.txHash)) + "</td></tr>").join("") ||
    '<tr><td colspan="6">No deposits seen yet. Send one to a W address above.</td></tr>';

  $("evs").innerHTML = S.events.map((e) => {
    const x = e.data || {};
    const detail = e.name === "credited" ? "customer " + e.topics[0] + " +" + fmt(x.amount)
      : e.name === "paid_out" ? "customer " + e.topics[0] + " → " + short(x.to) + (x.to_muxed_id != null ? " (id " + x.to_muxed_id + ")" : "") + " " + fmt(x.amount)
      : e.name === "moved" ? e.topics[0] + " → " + e.topics[1] + " " + fmt(x.amount)
      : e.name === "refunded" ? "→ " + short(x.to) + " " + fmt(x.amount)
      : esc(JSON.stringify(x)).slice(0, 120);
    return "<tr><td>" + e.ledger + "</td><td>" + e.name + "</td><td>" + detail + "</td><td>" + txLink(e.txHash) + "</td></tr>";
  }).join("") || '<tr><td colspan="4">No contract events seen yet.</td></tr>';

  document.querySelectorAll("[data-need]").forEach((el) => el.classList.toggle("off", !S.can[el.dataset.need]));
  document.querySelectorAll("[data-refund]").forEach((b) => (b.onclick = () => act(b, "/api/refund", { depositId: b.dataset.refund }, "refund")));
}
const fmt = (stroops) => (stroops == null ? "" : (Number(stroops) / 1e7).toString() + " XLM");

async function refresh() {
  try { S = await api("/api/state"); render(); } catch (e) { toast("state: " + esc(e.message), true); }
}

async function updateW() {
  try { $("waddr").textContent = (await api("/api/deposit-address?customer=" + encodeURIComponent($("cid").value))).address; }
  catch (e) { $("waddr").textContent = e.message; }
}
$("cid").oninput = updateW;
$("copyW").onclick = () => navigator.clipboard.writeText($("waddr").textContent).then(() => toast("Copied"));
$("insp").oninput = async () => {
  const v = $("insp").value.trim();
  $("inspOut").textContent = v ? JSON.stringify(await api("/api/inspect?address=" + encodeURIComponent(v)), null, 2) : "—";
};
$("depBtn").onclick = () => act($("depBtn"), "/api/demo/deposit", { customer: $("cid").value, amount: $("depAmt").value }, "deposit for " + $("cid").value);
$("poBtn").onclick = () => act($("poBtn"), "/api/payout", { customer: $("poC").value, to: $("poTo").value.trim(), amount: $("poAmt").value }, "payout");
$("batchBtn").onclick = () => act($("batchBtn"), "/api/batch", { csv: $("batch").value }, "batch payout");
$("mvBtn").onclick = () => act($("mvBtn"), "/api/move", { from: $("mvFrom").value, to: $("mvTo").value, amount: $("mvAmt").value }, "internal move");

updateW();
refresh();
setInterval(refresh, 8000);
