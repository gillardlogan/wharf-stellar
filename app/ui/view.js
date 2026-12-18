// Pure renderers: state in, HTML strings out. No DOM access, so they are unit
// tested in Node (test/view.test.js) and shared by the live site and console.
import { fromStroops } from "../src/amount.js";

export const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

export const short = (s, n = 6) => {
  const str = String(s ?? "");
  return str.length > 2 * n + 1 ? str.slice(0, n) + "…" + str.slice(-n) : str;
};

/** Format stroops with thousands separators: 123456789012n -> "12,345.6789012". */
export function amount(stroops) {
  if (stroops === null || stroops === undefined || stroops === "") return "—";
  const [w, f] = fromStroops(stroops).split(".");
  const neg = w.startsWith("-");
  const whole = (neg ? w.slice(1) : w).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return (neg ? "-" : "") + whole + (f ? "." + f : "");
}

const tokenCode = (tokens, id) => tokens.find((t) => t.id === String(id))?.code || short(id, 4);
const link = (explorer, kind, id, text) =>
  id ? '<a href="' + esc(explorer + "/" + kind + "/" + id) + '" target="_blank" rel="noopener">' + esc(text ?? short(id, 5)) + "</a>" : "";

export const copyButton = (value, label = "Copy") =>
  '<button type="button" class="icon-btn" data-copy="' + esc(value) + '" title="Copy to clipboard" aria-label="' + esc(label) + '"><svg class="copy-ic" viewBox="0 0 16 16" width="13" height="13" aria-hidden="true" focusable="false"><rect x="5.5" y="5.5" width="8" height="8" rx="1.6" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M10.5 3.5v-.4A1.6 1.6 0 0 0 8.9 1.5H3.1a1.6 1.6 0 0 0-1.6 1.6v5.8a1.6 1.6 0 0 0 1.6 1.6h.4" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg></button>';

// ---------- treasury ----------

/** held = owed + surplus must hold and surplus must not be negative. */
export function invariant(o) {
  const held = BigInt(o.held), owed = BigInt(o.owed), surplus = BigInt(o.surplus);
  return { ok: held === owed + surplus && surplus >= 0n && held >= owed, held, owed, surplus };
}

export function renderCards(o, code) {
  const limit = BigInt(o.dailyLimit), spent = BigInt(o.spentToday);
  const pct = limit > 0n ? Number((spent * 1000n) / limit) / 10 : 0;
  const inv = invariant(o);
  const cards = [
    { k: "Held by the contract", v: amount(o.held), s: code + " on-chain token balance" },
    { k: "Owed to customers", v: amount(o.owed), s: code + " in customer balances" },
    { k: "Unattributed", v: amount(o.surplus), s: inv.surplus > 0n ? "waiting for credit or refund" : "nothing waiting" },
    {
      k: "Paid out today",
      v: amount(o.spentToday),
      s: limit > 0n ? "of " + amount(limit) + " " + code + " daily limit" : "payouts disabled for " + code,
      bar: limit > 0n ? Math.min(100, pct) : null,
    },
  ];
  return cards.map((c) =>
    '<div class="card"><span class="k">' + esc(c.k) + '</span><b class="v">' + esc(c.v) + "</b>" +
    (c.bar !== undefined && c.bar !== null ? '<span class="bar"><i style="width:' + c.bar + '%"></i></span>' : "") +
    '<span class="s">' + esc(c.s) + "</span></div>").join("");
}

export function renderInvariant(o, code) {
  const inv = invariant(o);
  return (inv.ok ? '<span class="ok">✓</span> ' : '<span class="bad">✗</span> ') +
    "Books balance: held " + esc(amount(inv.held)) + " = owed " + esc(amount(inv.owed)) + " + unattributed " + esc(amount(inv.surplus)) + " " + esc(code) +
    (o.paused ? ' · <span class="bad">contract paused</span>' : "");
}

// ---------- customers ----------

export function renderCustomers(list, code) {
  if (!list.length) return '<tr class="empty"><td colspan="4">No customers yet. Pick an ID above to create a deposit address.</td></tr>';
  return list.map((c) =>
    "<tr><td>" + esc(c.id) + '</td><td class="num">' + esc(amount(c.balance)) + " " + esc(code) +
    '</td><td class="mono">' + esc(short(c.address, 10)) + " " + copyButton(c.address, "Copy deposit address") + "</td><td>" + ownerCell(c) + "</td></tr>").join("");
}

/** "—" (operator-managed), or the owner key with a lock badge when the owner has locked out the operator. */
export function ownerCell(c) {
  if (!c.owner) return '<span class="mute" title="No owner bound: the operator manages this balance">—</span>';
  return '<span class="mono" title="' + esc(c.owner) + '">' + esc(short(c.owner, 4)) + "</span>" +
    (c.locked ? ' <span class="pill locked" title="The owner locked this balance: operator payouts, moves and settlements from it are refused">locked</span>' : ' <span class="pill" title="Owner bound; the operator can still pay out">unlocked</span>');
}

// ---------- deposits (console) ----------

const STATUS = {
  credited: "Credited", deposited: "Paid via contract", pending: "Pending", refunded: "Refunded", error: "Error",
  "unknown-customer": "Unknown customer", unattributed: "No customer ID",
};

export function renderDeposits(list, tokens, explorer, canRefund) {
  if (!list.length) return '<tr class="empty"><td colspan="6">No deposits seen yet. Send one to a deposit address above.</td></tr>';
  return list.map((d) => {
    const refundable = canRefund && ["unknown-customer", "unattributed", "error"].includes(d.status);
    return "<tr><td>" + link(explorer, "tx", d.txHash, String(d.ledger)) + "</td><td>" + (d.customer === null || d.customer === undefined ? '<i class="mute">none</i>' : esc(d.customer)) +
      '</td><td class="num">' + esc(amount(d.amount)) + " " + esc(tokenCode(tokens, d.token)) + '</td><td class="mono">' + esc(short(d.from)) +
      '</td><td><span class="pill ' + esc(d.status) + '">' + esc(STATUS[d.status] || d.status) + "</span>" + (d.error ? ' <span class="mute">' + esc(d.error) + "</span>" : "") +
      "</td><td>" + (refundable ? '<button type="button" class="ghost small" data-refund="' + esc(d.id) + '">Refund</button>' : link(explorer, "tx", d.settleTx)) + "</td></tr>";
  }).join("");
}

// ---------- contract activity ----------

/** Turn a raw Wharf contract event into one readable line. */
export function describeEvent(e, tokens) {
  const x = e.data || {};
  const t = e.topics || [];
  const amt = (v, tok) => amount(v) + " " + tokenCode(tokens, tok);
  const dest = (to, id) => short(to, 4) + (id !== null && id !== undefined ? " (id " + id + ")" : "");
  switch (e.name) {
    case "credited": return { label: "Credit", text: "customer " + t[0] + " +" + amt(x.amount, t[1]) };
    case "deposited": return { label: "Deposit", text: "customer " + t[0] + " +" + amt(x.amount, t[1]) + " paid via contract by " + short(x.from, 4) + " (no attester)" };
    case "paid_out": return { label: "Payout", text: "customer " + t[0] + " → " + dest(x.to, x.to_muxed_id) + " " + amt(x.amount, t[1]) };
    case "moved": return { label: "Move", text: "customer " + t[0] + " → customer " + t[1] + " " + amt(x.amount, x.token) };
    case "refunded": return { label: "Refund", text: "→ " + dest(x.to, x.to_muxed_id) + " " + amt(x.amount, t[0]) };
    case "limit_set": return { label: "Limit", text: "daily limit " + amt(x.daily_limit ?? x, t[0]) };
    case "roles_set": return { label: "Roles", text: "admin, operator and attester updated" };
    case "paused_set": return { label: "Pause", text: x.paused ? "contract paused" : "contract resumed" };
    default: return { label: e.name, text: "" };
  }
}

export function renderEvents(list, tokens, explorer, emptyHtml) {
  if (!list.length) return '<tr class="empty"><td colspan="4">' + (emptyHtml || "No contract activity yet.") + "</td></tr>";
  return list.map((e) => {
    const d = describeEvent(e, tokens);
    return "<tr><td>" + esc(e.ledger) + '</td><td><span class="tag">' + esc(d.label) + "</span></td><td>" + esc(d.text) + "</td><td>" + link(explorer, "tx", e.txHash) + "</td></tr>";
  }).join("");
}

// ---------- evidence (live site) ----------

export function renderEvidence(list, explorer) {
  return list.map((x) => "<li>" + link(explorer, "tx", x.tx, short(x.tx, 6)) + " <span>" + esc(x.what) + "</span></li>").join("");
}

// ---------- address inspector ----------

const KIND = {
  account: ["G", "Account", "A classic Stellar account."],
  contract: ["C", "Contract", "A smart contract, such as a Wharf treasury."],
  muxedAccount: ["M", "Muxed account", "An account plus a 64-bit ID: how exchanges tag users today."],
  muxedContract: ["W", "Muxed contract (CAP-84)", "A contract plus a 64-bit ID: one Wharf deposit address."],
};

export function renderInspect(info, input) {
  if (!String(input || "").trim()) return '<p class="mute">Paste a G, M, C or W address to see what it is.</p>';
  if (info.type === "invalid") return '<p class="bad">Not a valid Stellar address. Check for a missing or extra character.</p>';
  const [letter, name, about] = KIND[info.type];
  return '<div class="kind"><span class="letter">' + letter + "</span><div><b>" + esc(name) + '</b><p class="mute">' + esc(about) + "</p></div></div>" +
    '<dl><dt>Base</dt><dd class="mono">' + esc(info.base) + "</dd>" + (info.id !== null ? "<dt>ID</dt><dd>" + esc(info.id) + "</dd>" : "") + "</dl>";
}

// ---------- interactive panels (live site) ----------

const STEP_ICON = { done: "✓", wait: "", bad: "!" };

/** A list of steps: done (✓), waiting (spinner) or stopped (!). */
export function renderSteps(steps) {
  return steps.map((x) => '<li class="step ' + esc(x.state) + '"><span class="ic" aria-hidden="true">' + STEP_ICON[x.state] + "</span><div>" + x.html + "</div></li>").join("");
}

/** The result card at the bottom of each side of the memo-vs-W panel. */
export function renderOutcome(good, title, html) {
  return '<div class="outcome ' + (good ? "good" : "badc") + '"><b>' + (good ? "✓ " : "✗ ") + esc(title) + "</b><p>" + html + "</p></div>";
}

/** 75000 -> "1 min 15 s" */
export function elapsed(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? s + " s" : Math.floor(s / 60) + " min " + (s % 60) + " s";
}
