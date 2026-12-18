// npm run build
// Bundles the UI (ui/) into app/site/: index.html, style.css, app.js and
// config.json. app/site is committed, so the demo can be hosted on any static
// host (GitHub Pages) and the console serves the same files.
import { build } from "esbuild";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const APP = join(dirname(fileURLToPath(import.meta.url)), "..");
const UI = join(APP, "ui"), OUT = join(APP, "site");
mkdirSync(OUT, { recursive: true });

await build({
  entryPoints: [join(UI, "app.js")],
  outfile: join(OUT, "app.js"),
  bundle: true,
  minify: true,
  format: "esm",
  platform: "browser",
  target: ["es2022"],
  inject: [join(UI, "buffer-shim.js")],
  define: { global: "globalThis" },
  legalComments: "none",
  logLevel: "warning",
});
// The wallet kit is its own bundle, fetched only when a visitor connects a wallet.
await build({
  entryPoints: [join(UI, "wallet.js")],
  outfile: join(OUT, "wallet.js"),
  bundle: true,
  minify: true,
  format: "esm",
  platform: "browser",
  target: ["es2022"],
  inject: [join(UI, "buffer-shim.js")],
  define: { global: "globalThis" },
  legalComments: "none",
  logLevel: "warning",
});
for (const f of ["index.html", "style.css"]) copyFileSync(join(UI, f), join(OUT, f));
// Re-serialise config.json so a typo fails the build instead of the live page.
writeFileSync(join(OUT, "config.json"), JSON.stringify(JSON.parse(readFileSync(join(UI, "config.json"), "utf8")), null, 2) + "\n");
writeFileSync(join(OUT, "journal-snapshot.json"), JSON.stringify(JSON.parse(readFileSync(join(UI, "journal-snapshot.json"), "utf8")), null, 2) + "\n");
writeFileSync(join(OUT, ".nojekyll"), "");
const kb = (f) => Math.round(readFileSync(join(OUT, f)).length / 1024);
console.log("built app/site (" + kb("app.js") + " KB app.js, " + kb("wallet.js") + " KB wallet.js)");
