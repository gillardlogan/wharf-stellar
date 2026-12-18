import type { rpc, xdr } from "@stellar/stellar-sdk";

export declare const DECIMALS: bigint;
export declare const ZERO_HEAD: string;
export declare const ERRORS: readonly (string | null)[];

export declare function decodeError(msg: unknown): { n: number; name: string } | null;
export declare function toStroops(s: string | number | bigint): bigint;
export declare function fromStroops(n: string | number | bigint): string;
export declare function depositAddress(contractId: string, customerId: string | number | bigint): string;
export declare function inspectAddress(str: string):
  | { type: "classic"; address: string }
  | { type: "contract"; address: string }
  | { type: "muxed_account"; address: string; base: string; id: string }
  | { type: "muxed_contract"; address: string; contract: string; id: string }
  | { type: "invalid"; address: string };
export declare function scAddr(s: string): xdr.ScVal;

export interface JournalDelta {
  event: string;
  ledger: number;
  txHash: string;
  id: string;
  customer: string;
  token: string;
  delta: string;
}

export declare function deltasFromEvent(ev: Record<string, unknown>): JournalDelta[];
export declare function replayJournal(
  deltas: JournalDelta[],
  opts?: { startSeq?: bigint | number | string; startHead?: string },
): Promise<{ seq: string; head: string; balances: Map<string, bigint>; owedByToken: Map<string, bigint> }>;

export interface SettleLegInput {
  customer: string | number | bigint;
  wharf: string;
  toCustomer: string | number | bigint;
  amount: string | number | bigint;
}

export declare class WharfClient {
  contractId: string;
  passphrase: string;
  server: rpc.Server;
  constructor(opts: { contractId: string; rpcUrl?: string; networkPassphrase: string; server?: rpc.Server });
  depositAddress(customerId: string | number | bigint): string;
  view(fn: string, args?: xdr.ScVal[]): Promise<unknown>;
  balance(customerId: string | number | bigint, tokenId: string): Promise<bigint>;
  owed(tokenId: string): Promise<bigint>;
  surplus(tokenId: string): Promise<bigint>;
  dailyLimit(tokenId: string): Promise<bigint>;
  owner(customerId: string | number | bigint): Promise<string | undefined>;
  locked(customerId: string | number | bigint): Promise<boolean>;
  journal(): Promise<{ seq: string; head: string }>;
  simulateProveReserves(): Promise<unknown>;
  depositOp(from: string, customerId: string | number | bigint, tokenId: string, stroops: bigint): xdr.Operation;
  creditOp(customerId: string | number | bigint, tokenId: string, stroops: bigint, depositRefBytes32: Uint8Array): xdr.Operation;
  payoutOp(customerId: string | number | bigint, tokenId: string, toAddress: string, stroops: bigint): xdr.Operation;
  settleOp(tokenId: string, legs: SettleLegInput[]): xdr.Operation;
  proveReservesOp(): xdr.Operation;
  bindOwnerOp(customerId: string | number | bigint, ownerAddress: string): xdr.Operation;
  withdrawOp(customerId: string | number | bigint, tokenId: string, toAddress: string, stroops: bigint): xdr.Operation;
  setLockedOp(customerId: string | number | bigint, locked: boolean): xdr.Operation;
}
