// Stellar Wallets Kit, bundled separately (site/wallet.js) and loaded only
// when a visitor presses "Pay from your wallet". Browser-extension and web
// wallets only: no WalletConnect, Ledger or Trezor, to keep the bundle small.
import { StellarWalletsKit } from "@creit.tech/stellar-wallets-kit/sdk";
import { Networks } from "@creit.tech/stellar-wallets-kit/types";
import { VarialModule } from "@creit.tech/stellar-wallets-kit/modules/varial";
import { xBullModule } from "@creit.tech/stellar-wallets-kit/modules/xbull";
import { AlbedoModule } from "@creit.tech/stellar-wallets-kit/modules/albedo";
import { LobstrModule } from "@creit.tech/stellar-wallets-kit/modules/lobstr";
import { HanaModule } from "@creit.tech/stellar-wallets-kit/modules/hana";
import { RabetModule } from "@creit.tech/stellar-wallets-kit/modules/rabet";

let ready = false;
function init() {
  if (ready) return;
  StellarWalletsKit.init({
    modules: [new VarialModule(), new xBullModule(), new AlbedoModule(), new LobstrModule(), new HanaModule(), new RabetModule()],
    network: Networks.TESTNET,
    theme: undefined,
    authModal: { showInstallLabel: true },
  });
  ready = true;
}

/** Ask the visitor to pick a wallet; resolves to { address, wallet, passphrase } (passphrase may be null if the wallet won't say). */
export async function connect() {
  init();
  const { address } = await StellarWalletsKit.authModal();
  let passphrase = null;
  try { passphrase = (await StellarWalletsKit.getNetwork()).networkPassphrase || null; } catch { /* some wallets can't report it */ }
  let wallet = "wallet";
  try { wallet = StellarWalletsKit.selectedModule.productName; } catch { /* keep the generic name */ }
  return { address, wallet, passphrase };
}

/** Sign a transaction XDR in the visitor's wallet. */
export async function sign(xdrText, address, networkPassphrase) {
  init();
  const { signedTxXdr } = await StellarWalletsKit.signTransaction(xdrText, { address, networkPassphrase });
  return signedTxXdr;
}

export async function disconnect() {
  if (ready) await StellarWalletsKit.disconnect().catch(() => {});
}
