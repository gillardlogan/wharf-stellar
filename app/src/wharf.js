// High-level Wharf operations used by the server, the demo and the tests.
import { Asset } from "@stellar/stellar-sdk";
import { TESTNET, sv, view, invoke, depositAddress } from "./stellar.js";

export const XLM_SAC = Asset.native().contractId(TESTNET.passphrase);

export async function overview(wharfId, token = XLM_SAC) {
  const [owed, surplus, limit, spent, config] = await Promise.all([
    view(wharfId, "owed", [sv.addr(token)]),
    view(wharfId, "surplus", [sv.addr(token)]),
    view(wharfId, "daily_limit", [sv.addr(token)]),
    view(wharfId, "spent_today", [sv.addr(token)]),
    view(wharfId, "config", []),
  ]);
  return { token, held: owed + surplus, owed, surplus, dailyLimit: limit, spentToday: spent, config };
}

export const balanceOf = (wharfId, customer, token = XLM_SAC) =>
  view(wharfId, "balance", [sv.u64(customer), sv.addr(token)]);

/** Customer pays into their W address (what any wallet or exchange would do). */
export const deposit = (payer, wharfId, customer, amount, token = XLM_SAC) =>
  invoke(payer, token, "transfer", [sv.addr(payer.publicKey()), sv.addr(depositAddress(wharfId, customer)), sv.i128(amount)]);

export const payout = (operator, wharfId, customer, to, amount, token = XLM_SAC) =>
  invoke(operator, wharfId, "payout", [sv.u64(customer), sv.addr(token), sv.addr(to), sv.i128(amount)]);

export const batchPayout = (operator, wharfId, items, token = XLM_SAC) =>
  invoke(operator, wharfId, "batch_payout", [
    sv.addr(token),
    sv.vec(items.map((it) => sv.struct({ amount: sv.i128(it.amount), customer: sv.u64(it.customer), to: sv.addr(it.to) }))),
  ]);

export const refund = (operator, wharfId, to, amount, refHex, token = XLM_SAC) =>
  invoke(operator, wharfId, "refund_unattributed", [sv.addr(token), sv.addr(to), sv.i128(amount), sv.bytes32(Buffer.from(refHex, "hex"))]);

export const moveBalance = (operator, wharfId, from, to, amount, token = XLM_SAC) =>
  invoke(operator, wharfId, "move_balance", [sv.u64(from), sv.u64(to), sv.addr(token), sv.i128(amount)]);

export const setDailyLimit = (admin, wharfId, amount, token = XLM_SAC) =>
  invoke(admin, wharfId, "set_daily_limit", [sv.addr(token), sv.i128(amount)]);

export const credit = (attester, wharfId, customer, amount, refBuf, token = XLM_SAC) =>
  invoke(attester, wharfId, "credit", [sv.u64(customer), sv.addr(token), sv.i128(amount), sv.bytes32(refBuf)]);
