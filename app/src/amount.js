// Token amounts: Stellar assets use 7 decimals. Keep everything as bigint stroops.
export const DECIMALS = 7n;
const ONE = 10n ** DECIMALS;

/** "12.5" -> 125000000n. Rejects more than 7 decimals, negatives and junk. */
export function toStroops(s) {
  const str = String(s).trim();
  if (!/^\d+(\.\d{1,7})?$/.test(str)) throw new RangeError("bad amount: " + s);
  const [w, f = ""] = str.split(".");
  return BigInt(w) * ONE + BigInt(f.padEnd(7, "0"));
}

/** 125000000n -> "12.5" */
export function fromStroops(n) {
  const v = BigInt(n);
  const neg = v < 0n;
  const a = neg ? -v : v;
  const f = (a % ONE).toString().padStart(7, "0").replace(/0+$/, "");
  return (neg ? "-" : "") + (a / ONE).toString() + (f ? "." + f : "");
}

/**
 * Parse a batch CSV: "customer,destination,amount" per line, '#' comments.
 * Returns { items, errors }. Never throws on bad lines, so a UI can show them all.
 */
export function parseBatchCsv(text, inspect) {
  const items = [], errors = [];
  String(text).split(/\r?\n/).forEach((line, i) => {
    const t = line.trim();
    if (!t || t.startsWith("#")) return;
    const [c, to, amt] = t.split(",").map((x) => (x || "").trim());
    const n = i + 1;
    if (!/^\d+$/.test(c || "")) return errors.push("line " + n + ": customer must be a number");
    const kind = inspect(to).type;
    if (kind === "invalid") return errors.push("line " + n + ": bad destination address");
    try { items.push({ customer: c, to, amount: toStroops(amt), kind }); }
    catch { errors.push("line " + n + ": bad amount"); }
  });
  return { items, errors };
}
