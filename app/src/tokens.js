// Token registry. Wharf itself is token-agnostic: any Stellar Asset Contract
// (or SEP-41 token) works once the admin sets a daily limit for it. The app
// keeps a short list of the tokens it shows, in the TOKENS env variable:
//   TOKENS=XLM:CDLZ...,TESTUSD:CB4X...
import { StrKey } from "@stellar/stellar-sdk";
import { xlmSac } from "./core.js";

/** Parse "CODE:CONTRACT,CODE:CONTRACT". XLM is always first and always present. */
export function parseTokens(str, passphrase) {
  const xlm = { code: "XLM", id: xlmSac(passphrase) };
  const out = [xlm];
  for (const part of String(str || "").split(",").map((s) => s.trim()).filter(Boolean)) {
    const [code, id] = part.split(":").map((s) => (s || "").trim());
    if (!/^[A-Za-z0-9]{1,12}$/.test(code || "")) throw new RangeError("bad token code in TOKENS: " + part);
    if (!StrKey.isValidContract(id || "")) throw new RangeError("bad token contract in TOKENS: " + part);
    if (out.some((t) => t.id === id)) continue;
    out.push({ code, id });
  }
  return out;
}

export const formatTokens = (tokens) => tokens.filter((t) => t.code !== "XLM").map((t) => t.code + ":" + t.id).join(",");

/** Find a token by code or contract ID; falls back to the first (XLM). */
export function pickToken(tokens, key) {
  if (!key) return tokens[0];
  const t = tokens.find((x) => x.id === key || x.code.toLowerCase() === String(key).toLowerCase());
  if (!t) throw Object.assign(new Error("unknown token: " + key), { status: 400 });
  return t;
}
