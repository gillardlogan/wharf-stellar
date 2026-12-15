# Testnet evidence

Repository: https://github.com/gillardlogan/wharf-stellar

All on Stellar **testnet** (Protocol 30), from 15 December 2026 (the explorer shows UTC; New Zealand time is UTC+13). Built and deployed during the Full Orbit submission period. Sections are in the order the work happened; the table below is the **current state**.

## Current state

| | |
|---|---|
| Merchant Wharf (the live demo's default) | [`CA7ITZC7MRUPDNAFSM6VIMVUE54KMSW5JNZFLI3ZV4M5APWYNZ3EU5YQ`](https://stellar.expert/explorer/testnet/contract/CA7ITZC7MRUPDNAFSM6VIMVUE54KMSW5JNZFLI3ZV4M5APWYNZ3EU5YQ) |
| Partner Wharf | [`CBELQDJSYQ6M2TZWDVKCSLCNACMQMBVCVRVUJXYMQ257G7DLMZMRLJ7R`](https://stellar.expert/explorer/testnet/contract/CBELQDJSYQ6M2TZWDVKCSLCNACMQMBVCVRVUJXYMQ257G7DLMZMRLJ7R) |
| Wasm both run | `6c3a38d5a804b1ed6d8616371e81b30a2b9bcbe3d6f01c3c8a8a7de60de39baa` (= sha256 of the committed `app/wasm/wharf.wasm`; adds `deposit()`). Both were first deployed with `98abb960…a473` and upgraded in place on 15 Dec 2026 (section "Trustless deposit()" below), keeping their IDs, balances and history. |
| Attester | Keeper key `GC2E4VPIXBCHWMXBFRV6T7GTMFL334DZYAOYCPHG3UOYHHIBFKKXOZIN` (testnet only; its secret is a GitHub Actions secret), used by the scheduled [keeper workflow](https://github.com/gillardlogan/wharf-stellar/actions/workflows/keeper.yml) |
| Tokens | XLM (`CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`), TESTUSD (`CDGJTTJ5ZDNY6SSCTNGGA3ABM2P7Q3Z4NFIISKGPWF7ADTCJ6BIIMAZZ`, self-issued testnet asset) |
| Memo-comparison pooled account | `GASQ5AXA2WZ4GPBEVXIFVHVWUBPXIHKNYN6CLEX77WNPVPBOPGTGJ4JY` (a plain testnet account used only by the live demo's memo panel) |

Every hash in this file was checked against the network when it was recorded.

## Contracts as first deployed (15 Dec 2026, 00:20–00:45 UTC)

| Contract | ID |
|---|---|
| Wharf "merchant" (demo instance) | [`CA7ITZC7MRUPDNAFSM6VIMVUE54KMSW5JNZFLI3ZV4M5APWYNZ3EU5YQ`](https://stellar.expert/explorer/testnet/contract/CA7ITZC7MRUPDNAFSM6VIMVUE54KMSW5JNZFLI3ZV4M5APWYNZ3EU5YQ) |
| Wharf "partner" (receives a W payout) | [`CBELQDJSYQ6M2TZWDVKCSLCNACMQMBVCVRVUJXYMQ257G7DLMZMRLJ7R`](https://stellar.expert/explorer/testnet/contract/CBELQDJSYQ6M2TZWDVKCSLCNACMQMBVCVRVUJXYMQ257G7DLMZMRLJ7R) |
| Wharf first deployment (Stellar CLI) | [`CDWBUYWBKW6LNOP7GUDGHSJR6OX6W6ZCJIRNJQMGY66T63WCL6W34T3C`](https://stellar.expert/explorer/testnet/contract/CDWBUYWBKW6LNOP7GUDGHSJR6OX6W6ZCJIRNJQMGY66T63WCL6W34T3C) |
| Native XLM Stellar Asset Contract (testnet) | `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC` |

Wasm hash at first deployment, for all three: `98abb960e16517ba8caa128d3c9ca814b7ca9e55ec45cbe1954403ac2cc2a473`. The merchant and partner contracts now run `6c3a38d5…9baa` (upgraded in place, see below); the first CLI deployment `CDWBUY…34T3C` was never upgraded and still runs `98abb960`.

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
| Console 'simulate payment' (sent through the console's JSON API; the page's own script was broken at the time, see BUILD_LOG): 1003 pays 1.5 XLM; the server's watcher credits it automatically | [d158882e72…](https://stellar.expert/explorer/testnet/tx/d158882e722ab8e335a87645c806df879004c6653d155d1a31cecf5a5ddbe028) |
| …and the automatic credit | [5e622ecbf9…](https://stellar.expert/explorer/testnet/tx/5e622ecbf9e69713a9ea8c68b413a96431b55737ff9b53e6d2ce1775feacd270) |
| Catch-up: restarted watcher found 3 deposits a crashed earlier run never credited and credited them (1001 +12) | [8d24ec54e6…](https://stellar.expert/explorer/testnet/tx/8d24ec54e6b66e800c60e66cac967fc3f2d0d2ee36ae435b29464235b187b27b) |
| Catch-up credit 1002 +8 | [ddda85d5a2…](https://stellar.expert/explorer/testnet/tx/ddda85d5a2c4538fb5ff978d386b602fafc8b83952605c68370ad474a6eda2d2) |
| Catch-up credit 1003 +3 (already-credited deposits were skipped via ref_used) | [bb44336806…](https://stellar.expert/explorer/testnet/tx/bb44336806e31fa766d1d39ce00928ce92ccc0d0c5c1f03782d5830818ab6178) |
| Console refund of the earlier unknown-ID deposit; books end at held 36.5 = owed 36.5, surplus 0 | [4ed8d1e4dd…](https://stellar.expert/explorer/testnet/tx/4ed8d1e4dd1fd229030c5f41a3e2d8e97a9ae6c8a9cb799743022eaea560ab31) |

First deployment, via the CLI: deploy [a3f6e8da…](https://stellar.expert/explorer/testnet/tx/a3f6e8da694d6a40912d8561a41b0b54ce9b4172e8943c03657e4251a02a5b61) / [acc80914…](https://stellar.expert/explorer/testnet/tx/acc809143f074030c4864f0680a86d7604d79fdc95b78b606027d6080991a8cd), and a first 25 XLM payment to a W address [5193626e…](https://stellar.expert/explorer/testnet/tx/5193626efc5a7d15d1e2449f3b6d8fecfeeee1f3203e3a152a322fbac0eeffd5) whose transfer event reads `{ amount: 250000000, to_muxed_id: 42 }`.

## Clean-clone run (what a judge would do)

`git clone` into an empty folder, then `./run-demo.sh`: installed, passed the offline tests (10 at the time), deployed fresh contracts and ran the whole demo with no manual steps. Books ended at held 12 = owed 12, surplus 0.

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

## Second token: TESTUSD on the reference deployment (15 Dec 2026, about 13:50–14:16 NZDT)

TESTUSD is a self-issued **testnet** asset (no value) that stands in for a stablecoin. Issuer `GDKXIBJUR5HBK4CO5QIMHQT6SOTYXG2HYPXBNALEY3V2R77QAOUCJVAU`, Stellar Asset Contract [`CDGJTTJ5ZDNY6SSCTNGGA3ABM2P7Q3Z4NFIISKGPWF7ADTCJ6BIIMAZZ`](https://stellar.expert/explorer/testnet/contract/CDGJTTJ5ZDNY6SSCTNGGA3ABM2P7Q3Z4NFIISKGPWF7ADTCJ6BIIMAZZ). Added with `npm run add-token`.

| What it proves | Tx |
|---|---|
| Demo payer opens a TESTUSD trustline | [bd6441595a…](https://stellar.expert/explorer/testnet/tx/bd6441595aa194979604ff4961c8482d40303117a517f5bc4f7309c6eff3eb65) |
| Issuer sends the payer 1,000 TESTUSD | [8a534cbdf8…](https://stellar.expert/explorer/testnet/tx/8a534cbdf86a6e55da829744ee4d4411158a5ba0ce5e6164c73264528167bc0f) |
| TESTUSD wrapped in its Stellar Asset Contract | [313e27125b…](https://stellar.expert/explorer/testnet/tx/313e27125b5a7bead479d51f27897c9574bc2483391c2becbe4177b4ce65096d) |
| Merchant Wharf enables TESTUSD with its own daily limit (40) | [52111014aa…](https://stellar.expert/explorer/testnet/tx/52111014aa296a9da90b78285c07ce6ce960ef0c9c311fdd2b33eedfb986f347) |
| Partner Wharf enables TESTUSD (40) | [dec682680d…](https://stellar.expert/explorer/testnet/tx/dec682680d60f70ddb1d3dd333ac6bb5a7118908de85b5c82ddd9120bea15fe2) |

Made from the console UI (`npm start`, TESTUSD tab, "Send to this address" button), each credited automatically by the console's watcher:

| What it proves | Deposit | Watcher credit |
|---|---|---|
| Customer 1001 pays 50 TESTUSD to the same W address it uses for XLM | [80880ee2bc…](https://stellar.expert/explorer/testnet/tx/80880ee2bc258e6d4a9a0ab9cfe1780c9c1b2eddca1f52f76b93ea9303358f8e) | [af67c5de0a…](https://stellar.expert/explorer/testnet/tx/af67c5de0a24c4b9e05c7f541b0da0672f6a62f68a87f5f34af1878b67140d05) |
| Customer 1002 pays 20 TESTUSD | [585d1d583e…](https://stellar.expert/explorer/testnet/tx/585d1d583ea17a643e5b48fdedcb2e09ea09f865aedc57bb801acf628bf99a2c) | [12d3cb7c62…](https://stellar.expert/explorer/testnet/tx/12d3cb7c6209079c5b6beb8c676520b4cca062c8029fd698afbb227be012b886) |
| Customer 1003 pays 12.5 TESTUSD | [3d3ab2dcf4…](https://stellar.expert/explorer/testnet/tx/3d3ab2dcf48fabedbba8e8398a2f3c31fa058ed259fce12a32c023cc01007c23) | [55dbc47b13…](https://stellar.expert/explorer/testnet/tx/55dbc47b137cd0e67c3945e9cda9741d4ead4cd1c7f53367e2c64310fdd5438c) |

Recorded in the [demo video](wharf-demo.mp4) (console UI, real transactions):

| What it proves | Tx |
|---|---|
| Customer 1003 pays 5 TESTUSD; watcher credits it | [923d371cad…](https://stellar.expert/explorer/testnet/tx/923d371cadb958e35978943dc4165abcb07c8de8e3a33e4a624094033944dbc9) → [02ae0ee9d9…](https://stellar.expert/explorer/testnet/tx/02ae0ee9d95ec0b602968611796e0b5417c897e1b4ec75990e8487c71284bb45) |
| Someone pays 2 TESTUSD to ID 777 (not a customer): left unattributed, not credited | [f0fea35e7d…](https://stellar.expert/explorer/testnet/tx/f0fea35e7d63413560e765a7af0906edb48e5e80dcd6fd6029d245e0cc7780cf) |
| One-click refund of that deposit to its sender | [2d2d843c78…](https://stellar.expert/explorer/testnet/tx/2d2d843c786f452dd2a3add537d66e723f3127744fb5e451e41c2769d719042e) |
| Atomic batch: 4 TESTUSD to an M address (user id 7) + 3 TESTUSD to a G account | [760f0345a4…](https://stellar.expert/explorer/testnet/tx/760f0345a47b92e5d7de60f5f93b59627828fb062e114d97001bb8b783adcd4d) |
| A 500 TESTUSD payout is refused with `DailyLimitExceeded` | simulated and rejected, so no tx |

## Re-runnable demo: clean clone, interrupted run, three more runs (15 Dec 2026, about 14:00–14:20 NZDT)

A fresh `git clone` of commit `2667218` ran `npm ci`, `npm test` and `npm run setup`, then `npm run demo` was **killed after 40 seconds** (mid-way through step 5) and run again three times (runs 2 and 3 on the same commit, run 4 after a cosmetic fix to how the demo rounds a raised limit). Every later run started by reconciling what the killed run left behind and ended with the books balanced for both tokens (for example `XLM held 22 = owed 22 + unattributed 0`, `TESTUSD held 40 = owed 40 + unattributed 0`), with exit code 0.

| What | ID / tx |
|---|---|
| Merchant Wharf (clean clone) | [`CA3EYZUDRTWYS4ROLV5W7O5SUUSQG7ZMGFXPZWSWMM35XDPUQSXGFYKW`](https://stellar.expert/explorer/testnet/contract/CA3EYZUDRTWYS4ROLV5W7O5SUUSQG7ZMGFXPZWSWMM35XDPUQSXGFYKW) |
| Partner Wharf (clean clone) | [`CCERSYHMOZBTRNAOEJMSHOPZRI637POO2GNBOZ757PSUI3ZPPFOOXIUG`](https://stellar.expert/explorer/testnet/contract/CCERSYHMOZBTRNAOEJMSHOPZRI637POO2GNBOZ757PSUI3ZPPFOOXIUG) |
| TESTUSD SAC (clean clone) | [`CDIFFZWVEUBYII5KMLVB75PCLYJMT2B34LXO4BC7SG4DJADGCH4C2LBQ`](https://stellar.expert/explorer/testnet/contract/CDIFFZWVEUBYII5KMLVB75PCLYJMT2B34LXO4BC7SG4DJADGCH4C2LBQ) |
| Run 2, step 0: refund of the unknown-ID deposit the killed run left as unattributed | [7f50b8fc41…](https://stellar.expert/explorer/testnet/tx/7f50b8fc419bd8bfdcf1c97653c5ba6dab74f5ae592ffcfa4f703bfb75a17fdb) |
| Run 2: admin raises today's XLM limit so the batch fits (the demo says so) | [57b7236680…](https://stellar.expert/explorer/testnet/tx/57b7236680b78db1d9466314b44e6305f07b3f6023cac4ce32ea965634617167) |
| Run 2: atomic batch to an M address and the partner's W address | [4e6d1ea303…](https://stellar.expert/explorer/testnet/tx/4e6d1ea303e9154701fab74c7a7d4205bf1df12079df8c36de96a4c50e2bca15) |
| Run 2: 1001 deposits 50 TESTUSD | [b51971dafb…](https://stellar.expert/explorer/testnet/tx/b51971dafb5080460f875ca69ece3f405833d17dd598510f0e33f9fe9ac7a6d4) |
| Run 2: 30 TESTUSD payout to a G account | [8c73682112…](https://stellar.expert/explorer/testnet/tx/8c736821128b63c78758c6fd3c7aede356ba887624c437ec1927542800efd32c) |
| Run 2: XLM has its own limit, 2 XLM payout succeeds after TESTUSD hit its limit | [6581c05704…](https://stellar.expert/explorer/testnet/tx/6581c05704e1ef0d234e97983d937766dedef5037ad494ff20961a4a2b8a4605) |


## Activity refresh with `npm run refresh` (15 Dec 2026, about 14:26 NZDT)

`npm run refresh` adds fresh activity to the reference merchant Wharf without redeploying, so the contract IDs stay the same. For each token, customer 1001 deposits 1, the watcher credits it, and 1 is paid back to the payer. Customer balances and books end where they started (XLM 36.5 = 36.5, TESTUSD 80.5 = 80.5; customer 1001 stays at 19 XLM and 46 TESTUSD).

| What | Tx |
|---|---|
| 1001 deposits 1 XLM | [d193004194…](https://stellar.expert/explorer/testnet/tx/d19300419483a97178636f0443b6dd892413e920305aa54cab72711fc6741c8e) |
| Watcher credits 1001 (+1 XLM) | [ee999218c3…](https://stellar.expert/explorer/testnet/tx/ee999218c3b5256e62a93b5a68a372fda24f9fc07e5f252e7bacde6517f86fa0) |
| Pay 1 XLM from 1001 back to the payer | [64369d9d40…](https://stellar.expert/explorer/testnet/tx/64369d9d409bf0bc913a7699c28a7dc728652412c1e63998d59e25541007c9ea) |
| 1001 deposits 1 TESTUSD | [70035b53e8…](https://stellar.expert/explorer/testnet/tx/70035b53e83101bab81d4be6aa97c17a9fa8474293102aba01c2fd740cead586) |
| Watcher credits 1001 (+1 TESTUSD) | [fe0eb0a7cf…](https://stellar.expert/explorer/testnet/tx/fe0eb0a7cfde4bfa8f6c1fd981369e1b38d57e94965dda0a695748ec8601ecbb) |
| Pay 1 TESTUSD from 1001 back to the payer | [d345b7fcbb…](https://stellar.expert/explorer/testnet/tx/d345b7fcbbc14edb367221814d564ac8e4bd66db41c0736062c6a6a17265b763) |

## Trustless deposit(): upgrade and first payments (15 Dec 2026, about 14:39–14:45 NZDT)

The reference contracts were upgraded in place with `npm run upgrade` to wasm `6c3a38d5a804b1ed6d8616371e81b30a2b9bcbe3d6f01c3c8a8a7de60de39baa`, which adds `deposit(from, customer, token, amount)`. Contract IDs, balances and history are unchanged. The script read back each contract's on-chain wasm after the upgrade, and both report the new hash.

| What it proves | Tx |
|---|---|
| Upload the new wasm | [04830bec78…](https://stellar.expert/explorer/testnet/tx/04830bec7850e280008fc25da1cbcee65873b171f7d3de80ed5491664c7ad133) |
| Admin upgrades the merchant Wharf (same ID, same state) | [0c5670852b…](https://stellar.expert/explorer/testnet/tx/0c5670852b17e892da969446e648ca4c2fe94cbdc8dcbfc314520964082e2fa4) |
| Admin upgrades the partner Wharf | [3ace05fab7…](https://stellar.expert/explorer/testnet/tx/3ace05fab7ad465fb585ab9888c6e65529fede65c992ac539740be071b256198) |
| Customer 1002 pays 2 XLM by calling `deposit()`: tokens moved and 1002 credited (11 → 13 XLM) in one transaction signed only by the payer, no attester | [82ca08b0ec…](https://stellar.expert/explorer/testnet/tx/82ca08b0ec86be3f707f404fa77477a0aabd5f818103b030fb98e2167eaaff59) |
| Same for 5 TESTUSD (1002: 17 → 22 TESTUSD); books stay at held = owed, surplus 0 | [3596db4031…](https://stellar.expert/explorer/testnet/tx/3596db40316e793da5690d51f59116ca0142dc66772901c39c5bcc88f6b99979) |
| `npm run demo` step 3b on the upgraded contract: 1003 pays 2 XLM through `deposit()` (9.5 → 11.5 XLM). The demo ended with XLM held 50.5 = owed 50.5 and TESTUSD 125.5 = 125.5, unattributed 0, exit code 0 | [a3879e9ac7…](https://stellar.expert/explorer/testnet/tx/a3879e9ac7695c3e85fac8bf53e55056781f2728a549fefddf00adfa4aa08df4) |

The watcher saw both payments as a transfer with no `to_muxed_id` plus Wharf's `deposited` event in the same transaction, and recorded them as "Paid via contract". It didn't credit them or leave them as unattributed.

## Keeper, browser payments and memo vs W (15 Dec 2026, about 14:46–15:00 NZDT)

A dedicated testnet-only keeper key `GC2E4VPIXBCHWMXBFRV6T7GTMFL334DZYAOYCPHG3UOYHHIBFKKXOZIN` became the attester of both reference contracts. Its secret is a GitHub Actions secret (`KEEPER_SECRET`) and is not in the repository. The memo comparison pays a separate testnet account, `GASQ5AXA2WZ4GPBEVXIFVHVWUBPXIHKNYN6CLEX77WNPVPBOPGTGJ4JY`, which stands in for a business's pooled account.

| What it proves | Tx |
|---|---|
| Admin makes the keeper key the merchant Wharf's attester (`set_roles`) | [5dcfd06052…](https://stellar.expert/explorer/testnet/tx/5dcfd060520f8bf92e4ea2c0cf73dc9ae89d9ca0968ca09ac7a5ebacabd7f5a6) |
| Same for the partner Wharf | [35623115c4…](https://stellar.expert/explorer/testnet/tx/35623115c4ece5879b59152db914f2b273db21aebb3b7cfdac0472bf34f10afc) |
| Hosted-site code, run locally in headless Chromium: "Pay via deposit()" from a fresh browser wallet credits customer 1001 in the same transaction (24 → 25 XLM) | [39a60f3bb2…](https://stellar.expert/explorer/testnet/tx/39a60f3bb2b549692deabe9945f87696160797c1b40934cb9f922f79c9c59c72) |
| Memo vs W, left side: 1 XLM to the pooled account with the memo forgotten; the page reads the memo back from the ledger as "none", so the payment can't be attributed | [68a3b1e14f…](https://stellar.expert/explorer/testnet/tx/68a3b1e14ff2ce57d538064ea319da90693bf952f69d94f377a7f570ecdfd20d) |
| Memo vs W, right side: 1 XLM to customer 1001's W address; the page decodes `to_muxed_id = 1001` from the transfer event | [87939be3b7…](https://stellar.expert/explorer/testnet/tx/87939be3b7256574308ae698f3dafc9405b03fa0d913b2b4019f50dc66652db2) |
| The keeper, running in GitHub Actions ([run 49441933940](https://github.com/gillardlogan/wharf-stellar/actions/runs/49441933940)), credits that W payment to customer 1001 | [aeb754d8d1…](https://stellar.expert/explorer/testnet/tx/aeb754d8d1a77e7e8a2411857a087d5be1bf0d57ca83934b01df6c32f7f18299) |

## Visitor payment credited by the hosted keeper (15 Dec 2026, 15:47 NZDT)

A visitor-style run on the live site (headless Chromium on https://gillardlogan.github.io/wharf-stellar/, "Pay as a customer", W address): a fresh browser wallet sent 1 XLM to customer 1001's W address with no memo, and the hosted keeper credited it 10 seconds later. Nobody ran anything by hand between the two; the credit came from the keeper loop on GitHub Actions ([run 49448450097](https://github.com/gillardlogan/wharf-stellar/actions/runs/49448450097)).

| Step | Transaction | Time (NZDT) |
| --- | --- | --- |
| Browser wallet GD4LR…X2O6 pays 1 XLM to the Merchant W address for customer 1001 (ledger 6255843) | [78ab09f4…4945d](https://stellar.expert/explorer/testnet/tx/78ab09f497eb68aa666210607cef15f7e46099e688e1c2c003601a332bc4945d) | 15:47:48 |
| Keeper GC2E4…OZIN credits customer 1001, 27 → 28 XLM (ledger 6255845) | [2d9d13a2…0bd7f](https://stellar.expert/explorer/testnet/tx/2d9d13a24b7a1575e1d2e48b6e71b7a01069a8b2674e06c0902845883610bd7f) | 15:47:58 |

How the keeper runs: `keeper-loop.yml` is one Actions job that checks every minute for about 5 h 40 min, then starts its own next run. Its first run was started by hand (`workflow_dispatch`); after that it restarts itself, and an hourly schedule restarts it if the chain breaks. The 5-minute scheduled `keeper.yml` is a backstop. At the time of this payment GitHub had not yet started any scheduled run of either workflow (they were added about an hour earlier, and GitHub can delay schedules on new workflows), so this credit came from the loop, not from a cron run.

A second visitor-style run at 16:39 NZDT, after the site started showing how long the keeper takes:

| Step | Transaction | Time (NZDT) |
| --- | --- | --- |
| Browser wallet GAIXJ…BSXQ pays 1 XLM to customer 1001's W address (ledger 6256462) | [4424e4ed…2f612f](https://stellar.expert/explorer/testnet/tx/4424e4edc58f2f09ce4720562c9daf91460fa53e81ae7f22bca69cc3552f612f) | 16:39:23 |
| Keeper credits customer 1001, 30 → 31 XLM (ledger 6256473) | [4f42058e…96f59f2](https://stellar.expert/explorer/testnet/tx/4f42058ecb2e9e6f3a3c7cb8281a30c849bb7bdefb4df77dfac96bb5d96f59f2) | 16:40:18 |

As of 16:45 NZDT GitHub had still not started any scheduled run of either keeper workflow (0 runs with event `schedule` about 2.5 hours after they were added), so every hosted credit so far came from the self-restarting loop.

