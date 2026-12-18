# @wharf/core

Zero-bloat JavaScript/TypeScript SDK for [Wharf](https://github.com/gillardlogan/wharf-stellar) — Protocol 30 (CAP-84) muxed contract deposit addresses (`W…`), Soroban contract reads & operation builders, and the pure-JS SHA-256 balance journal verifier.

## Quickstart (20 lines of code; the separate docs/INTEGRATION.md guide is 10 lines using app/src helpers)

See [`examples/integrate.mjs`](examples/integrate.mjs) for a runnable testnet script:

```js
import { Networks } from "@stellar/stellar-sdk";
import { WharfClient, fromStroops, toStroops } from "@wharf/core";

const wharf = new WharfClient({
  contractId: "CA7ITZC7MRUPDNAFSM6VIMVUE54KMSW5JNZFLI3ZV4M5APWYNZ3EU5YQ",
  rpcUrl: "https://soroban-testnet.stellar.org",
  networkPassphrase: Networks.TESTNET,
});

// 1. Give customer 48213 their own W… deposit address (computed offline, 0 XLM reserve)
const wAddr = wharf.depositAddress(48213);

// 2. Read live balances, owner lock status, and simulate prove_reserves()
const bal = await wharf.balance(1001, "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC");
const proof = await wharf.simulateProveReserves();
console.log({ wAddr, balanceXlm: fromStroops(bal), tokensProven: proof.reserves.length });

// 3. Build a trustless deposit() or atomic cross-Wharf settle() operation
const op = wharf.depositOp("G...", 48213, "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC", toStroops("5"));
```
