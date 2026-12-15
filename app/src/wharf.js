// High-level Wharf operations used by the server, the demo and the scripts.
// Every call names its token explicitly (a Stellar Asset Contract ID).
import { TESTNET, sv, view, invoke, depositAddress, readOverview, xlmSac } from "./stellar.js";

export const XLM_SAC = xlmSac(TESTNET.passphrase);

export const overview = (wharfId, token) => readOverview(view, wharfId, token);

export const balanceOf = (wharfId, customer, token) =>
  view(wharfId, "balance", [sv.u64(customer), sv.addr(token)]);

/** Customer pays into their W address (what any wallet or exchange would do). */
export const deposit = (payer, wharfId, customer, amount, token) =>
  invoke(payer, token, "transfer", [sv.addr(payer.publicKey()), sv.addr(depositAddress(wharfId, customer)), sv.i128(amount)]);

/** Trustless path: the payer calls Wharf.deposit, which moves the tokens and credits in one call. */
export const depositDirect = (payer, wharfId, customer, amount, token) =>
  invoke(payer, wharfId, "deposit", [sv.addr(payer.publicKey()), sv.u64(customer), sv.addr(token), sv.i128(amount)]);

export const payout = (operator, wharfId, customer, to, amount, token) =>
  invoke(operator, wharfId, "payout", [sv.u64(customer), sv.addr(token), sv.addr(to), sv.i128(amount)]);

export const batchPayout = (operator, wharfId, items, token) =>
  invoke(operator, wharfId, "batch_payout", [
    sv.addr(token),
    sv.vec(items.map((it) => sv.struct({ amount: sv.i128(it.amount), customer: sv.u64(it.customer), to: sv.addr(it.to) }))),
  ]);

export const refund = (operator, wharfId, to, amount, refHex, token) =>
  invoke(operator, wharfId, "refund_unattributed", [sv.addr(token), sv.addr(to), sv.i128(amount), sv.bytes32(Buffer.from(refHex, "hex"))]);

export const moveBalance = (operator, wharfId, from, to, amount, token) =>
  invoke(operator, wharfId, "move_balance", [sv.u64(from), sv.u64(to), sv.addr(token), sv.i128(amount)]);

export const setDailyLimit = (admin, wharfId, amount, token) =>
  invoke(admin, wharfId, "set_daily_limit", [sv.addr(token), sv.i128(amount)]);

export const credit = (attester, wharfId, customer, amount, refBuf, token) =>
  invoke(attester, wharfId, "credit", [sv.u64(customer), sv.addr(token), sv.i128(amount), sv.bytes32(refBuf)]);
