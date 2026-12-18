// Run from repo root: NODE_PATH=app/node_modules node packages/core/examples/integrate.mjs
import { Networks } from "@stellar/stellar-sdk";
import { WharfClient, fromStroops, inspectAddress, toStroops } from "../index.js";

const XLM = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
const wharf = new WharfClient({
  contractId: "CA7ITZC7MRUPDNAFSM6VIMVUE54KMSW5JNZFLI3ZV4M5APWYNZ3EU5YQ",
  rpcUrl: "https://soroban-testnet.stellar.org",
  networkPassphrase: Networks.TESTNET,
});

// 1. Deterministic CAP-84 W… deposit address for any customer ID (computed offline)
const wAddr = wharf.depositAddress(48213);
console.log("Customer 48213 deposit address:", wAddr, inspectAddress(wAddr));

// 2. Read live on-chain balance, customer 2001 lock state, and simulate prove_reserves()
const [bal1001, locked2001, journal, proof] = await Promise.all([
  wharf.balance(1001, XLM),
  wharf.locked(2001),
  wharf.journal(),
  wharf.simulateProveReserves(),
]);
console.log("Customer 1001 balance:", fromStroops(bal1001), "XLM | Customer 2001 locked:", locked2001);
console.log("Journal seq:", journal.seq, "head:", journal.head.slice(0, 16) + "… | Tokens proven:", proof.reserves.length);

// 3. Build a trustless deposit() operation ready for any Stellar wallet to sign
const op = wharf.depositOp("GASQ5AXA2WZ4GPBEVXIFVHVWUBPXIHKNYN6CLEX77WNPVPBOPGTGJ4JY", 48213, XLM, toStroops("5"));
console.log("Built deposit() op:", op.body.type);
