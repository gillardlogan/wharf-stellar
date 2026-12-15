# Testnet evidence

Repository: https://github.com/gillardlogan/wharf-stellar

All on Stellar **testnet** (Protocol 30), 15 December 2026 (UTC dates on the explorer show 15 Dec 2026, 00:20–00:45 UTC). Built and deployed during the Full Orbit submission period.

## Contracts

| Contract | ID |
|---|---|
| Wharf "merchant" (demo instance) | [`CA7ITZC7MRUPDNAFSM6VIMVUE54KMSW5JNZFLI3ZV4M5APWYNZ3EU5YQ`](https://stellar.expert/explorer/testnet/contract/CA7ITZC7MRUPDNAFSM6VIMVUE54KMSW5JNZFLI3ZV4M5APWYNZ3EU5YQ) |
| Wharf "partner" (receives a W payout) | [`CBELQDJSYQ6M2TZWDVKCSLCNACMQMBVCVRVUJXYMQ257G7DLMZMRLJ7R`](https://stellar.expert/explorer/testnet/contract/CBELQDJSYQ6M2TZWDVKCSLCNACMQMBVCVRVUJXYMQ257G7DLMZMRLJ7R) |
| Wharf first deployment (Stellar CLI) | [`CDWBUYWBKW6LNOP7GUDGHSJR6OX6W6ZCJIRNJQMGY66T63WCL6W34T3C`](https://stellar.expert/explorer/testnet/contract/CDWBUYWBKW6LNOP7GUDGHSJR6OX6W6ZCJIRNJQMGY66T63WCL6W34T3C) |
| Native XLM Stellar Asset Contract (testnet) | `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC` |

Wasm hash for all three: `98abb960e16517ba8caa128d3c9ca814b7ca9e55ec45cbe1954403ac2cc2a473` (= sha256 of `app/wasm/wharf.wasm`).

Example deposit address (customer 1001 on the merchant contract):
`WA7ITZC7MRUPDNAFSM6VIMVUE54KMSW5JNZFLI3ZV4M5APWYNZ3EUAAAAAAAAAAD5FVAY`

## Transactions

| What it proves | Tx |
|---|---|
| Upload wasm (hash 98abb960…a473) | [a0a2d144f8…](https://stellar.expert/explorer/testnet/tx/a0a2d144f8482b41c9f6791ee31827ab4255fe0e64691406646406082ca79ab5) |
| Deploy merchant Wharf with constructor (admin/operator/attester) | [58bf6d9283…](https://stellar.expert/explorer/testnet/tx/58bf6d928314f331a6710ef0140b0759e583e89f6f1e298806bae98be52db572) |
| Deploy partner Wharf | [48b855871d…](https://stellar.expert/explorer/testnet/tx/48b855871d29bffc42dc9a1c424566a0efeb98d560d8291211531a45e87ee728) |
| set_daily_limit 20 XLM (merchant) | [49cdd22306…](https://stellar.expert/explorer/testnet/tx/49cdd223061dfd53780d0243c412ef8bba4608e03ff5ef54487e13d100b307e4) |
| set_daily_limit 20 XLM (partner) | [4159c41ed4…](https://stellar.expert/explorer/testnet/tx/4159c41ed4b4b4d5426c74439a104702dd305c78762d434bffc55ec8301e98e6) |
| Customer 1001 pays 12 XLM to its W address (SAC transfer, event carries to_muxed_id 1001) | [a82fba17c6…](https://stellar.expert/explorer/testnet/tx/a82fba17c686d1b65025081c625c0d7a4a8b1baf5b6788b8cdb99f46a279ebd0) |
| Customer 1002 pays 8 XLM to its W address | [ad7fd4c960…](https://stellar.expert/explorer/testnet/tx/ad7fd4c960006f0652269ffc86670a6c48f35e148e52b17e0fbbc68f24a2cbe7) |
| Customer 1003 pays 3 XLM to its W address | [e58d42516c…](https://stellar.expert/explorer/testnet/tx/e58d42516cb9efc3ee0324e046dee8f6a9ba9613b33e36dd3ae886742003ac43) |
| Unknown ID 999999 pays 2 XLM (left unattributed) | [9d1c68e621…](https://stellar.expert/explorer/testnet/tx/9d1c68e62104b8d69fe714390d9f3ce60b4a3e3a9431d4292212ef79a8e9cf72) |
| Watcher credits 1001 (+12) | [31f8a9f3e9…](https://stellar.expert/explorer/testnet/tx/31f8a9f3e938d813992438ae2ee0de0641732906d3c12e6dafb0deed9c31eb51) |
| Watcher credits 1002 (+8) | [e255b509a8…](https://stellar.expert/explorer/testnet/tx/e255b509a89c1e8b452139581946e7056edb79a58abd13f7bf96f6cb0c8a038b) |
| Watcher credits 1003 (+3) | [b3138ec62d…](https://stellar.expert/explorer/testnet/tx/b3138ec62d013c0cb703802b323ee05c304fab534a5f0d51d82b78d96c4668a3) |
| Atomic batch_payout: 6 XLM to an M address (exchange user id 7) + 5 XLM to the partner's W address (customer 55) | [1302a7a467…](https://stellar.expert/explorer/testnet/tx/1302a7a4670c7b9b78b50712013a249ce7d5c85baffb316743dbce0e52f607c0) |
| Partner's watcher credits its customer 55 (+5) from the to_muxed_id in the batch's transfer event | [3e968192e1…](https://stellar.expert/explorer/testnet/tx/3e968192e12a3c6e209c9073ad9dce63be5cb124c116ca220e1dcdff0cce2b57) |
| refund_unattributed: 2 XLM back to the sender of the wrong-ID deposit | [af007de467…](https://stellar.expert/explorer/testnet/tx/af007de46735e0dd0f16165054b18babff87a090643cf801ec8d914f237ccc20) |
| move_balance 1 XLM from 1003 to 1001 | [f68ed9d067…](https://stellar.expert/explorer/testnet/tx/f68ed9d0676ba945c1636622708fb81efc2abf762c39cba408e019a7c72de6c4) |
| Console 'Simulate payment' button: 1003 pays 1.5 XLM; watcher in the server credits it automatically | [d158882e72…](https://stellar.expert/explorer/testnet/tx/d158882e722ab8e335a87645c806df879004c6653d155d1a31cecf5a5ddbe028) |
| …and the automatic credit | [5e622ecbf9…](https://stellar.expert/explorer/testnet/tx/5e622ecbf9e69713a9ea8c68b413a96431b55737ff9b53e6d2ce1775feacd270) |
| Catch-up: restarted watcher found 3 deposits a crashed earlier run never credited and credited them (1001 +12) | [8d24ec54e6…](https://stellar.expert/explorer/testnet/tx/8d24ec54e6b66e800c60e66cac967fc3f2d0d2ee36ae435b29464235b187b27b) |
| Catch-up credit 1002 +8 | [ddda85d5a2…](https://stellar.expert/explorer/testnet/tx/ddda85d5a2c4538fb5ff978d386b602fafc8b83952605c68370ad474a6eda2d2) |
| Catch-up credit 1003 +3 (already-credited deposits were skipped via ref_used) | [bb44336806…](https://stellar.expert/explorer/testnet/tx/bb44336806e31fa766d1d39ce00928ce92ccc0d0c5c1f03782d5830818ab6178) |
| Console refund of the earlier unknown-ID deposit; books end at held 36.5 = owed 36.5, surplus 0 | [4ed8d1e4dd…](https://stellar.expert/explorer/testnet/tx/4ed8d1e4dd1fd229030c5f41a3e2d8e97a9ae6c8a9cb799743022eaea560ab31) |

First deployment, via the CLI: deploy [a3f6e8da…](https://stellar.expert/explorer/testnet/tx/a3f6e8da694d6a40912d8561a41b0b54ce9b4172e8943c03657e4251a02a5b61) / [acc80914…](https://stellar.expert/explorer/testnet/tx/acc809143f074030c4864f0680a86d7604d79fdc95b78b606027d6080991a8cd), and a first 25 XLM payment to a W address [5193626e…](https://stellar.expert/explorer/testnet/tx/5193626efc5a7d15d1e2449f3b6d8fecfeeee1f3203e3a152a322fbac0eeffd5) whose transfer event reads `{ amount: 250000000, to_muxed_id: 42 }`.

## Clean-clone run (what a judge would do)

`git clone` into an empty folder, then `./run-demo.sh`: installed, passed the 10 unit tests, deployed fresh contracts and ran the whole demo with no manual steps. Books ended at held 12 = owed 12, surplus 0.

| What | ID / tx |
|---|---|
| Merchant Wharf | [`CDBIKKBBJZMA7EPZYO3VD3WIZ7UAT6YS742EKT5UKXNA4FWV6ISSBWOO`](https://stellar.expert/explorer/testnet/contract/CDBIKKBBJZMA7EPZYO3VD3WIZ7UAT6YS742EKT5UKXNA4FWV6ISSBWOO) |
| Partner Wharf | [`CDALIOMGAOE6Q6IBHBWUHMRHQYXPEXGTWH5VDNXPZSDD5GPIIPPVTFVO`](https://stellar.expert/explorer/testnet/contract/CDALIOMGAOE6Q6IBHBWUHMRHQYXPEXGTWH5VDNXPZSDD5GPIIPPVTFVO) |
| Batch payout to M + W | [377044b0d3…](https://stellar.expert/explorer/testnet/tx/377044b0d3762aa0a9f7f4ca5684d3c9eb2877f4c003692141debb9a04057964) |
| Partner credits customer 55 | [2b40fe113e…](https://stellar.expert/explorer/testnet/tx/2b40fe113edbeb267c89b0d60b671e643feb26f091d3f8e84ec0ebf5b56966e7) |
| Refund of wrong-ID deposit | [0880c2ef77…](https://stellar.expert/explorer/testnet/tx/0880c2ef771270e830493567c657e89becd7a9d38737a8c6a599e97ae3b4acee) |

## Expected rejections (simulated, so no tx hash)

The demo also shows the contract refusing, with named errors: a credit with no backing deposit (`Unbacked`), a replayed deposit reference (`RefAlreadyUsed`), a payout past the daily limit (`DailyLimitExceeded`) and a payout above a customer's balance (`InsufficientBalance`). Run `npm run demo` to see them against your own fresh deployment.

## Note on the first demo run

The first `npm run demo` crashed after its four deposits because the RPC refused a `getEvents` scan that was too wide (fixed: the watcher now starts near the current ledger or a given start ledger). Those 25 XLM sat in the contract's surplus, visible in the console as unattributed, until a restarted watcher with `WATCH_START_LEDGER` caught up, credited the three valid deposits and left the unknown-ID one for refund. That is listed above as the catch-up transactions.
