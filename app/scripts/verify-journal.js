#!/usr/bin/env node
// npm run verify-journal [-- --offline] [-- --update-snapshot]
//
// Independently replays Wharf's balance journal from a committed event snapshot
// plus any newer live events from Soroban RPC, checks that the recomputed
// SHA-256 head equals journal() on-chain, and simulates prove_reserves() on all
// three reference Wharfs (Merchant, Partner, Harbour).
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { rpc } from "@stellar/stellar-sdk";
import { makeViewer } from "../src/core.js";
import { fromStroops } from "../src/amount.js";
import { fetchContractDeltas, mergeDeltas, replayJournal, verifyWharfJournal } from "../src/journal.js";

const here = dirname(fileURLToPath(import.meta.url));
const appDir = resolve(here, "..");
const config = JSON.parse(readFileSync(resolve(appDir, "ui/config.json"), "utf8"));
const snapPath = resolve(appDir, "data/journal-snapshot.json");
const args = new Set(process.argv.slice(2));
const offline = args.has("--offline");
const update = args.has("--update-snapshot");

const tokenCode = (id) => (config.tokens.find((t) => t.id === id) || { code: id.slice(0, 6) }).code;

function loadSnapshot() {
  if (!existsSync(snapPath)) return { generatedAt: null, rpcUrl: config.rpcUrl, wharfs: {} };
  return JSON.parse(readFileSync(snapPath, "utf8"));
}

async function runOffline() {
  const snap = loadSnapshot();
  let ok = true;
  console.log("Offline journal replay from app/data/journal-snapshot.json (snapshot ledger " + snap.snapshotLedger + "):");
  for (const w of config.wharfs) {
    const entry = snap.wharfs[w.id];
    if (!entry) { console.error("MISSING snapshot for", w.label); ok = false; continue; }
    const rep = await replayJournal(entry.deltas);
    const match = rep.head === entry.expectedHead && rep.seq === entry.expectedSeq;
    console.log("  " + w.label.padEnd(9) + " seq=" + rep.seq.padEnd(3) + " head=" + rep.head.slice(0, 16) + "… " + (match ? "OK (matches snapshot head)" : "MISMATCH"));
    if (!match) ok = false;
  }
  if (!ok) process.exit(1);
}

async function runUpdate() {
  const server = new rpc.Server(config.rpcUrl);
  const view = makeViewer(server, config.passphrase);
  const health = await server.getHealth();
  const prev = loadSnapshot();
  const next = {
    generatedAt: new Date().toISOString(),
    rpcUrl: config.rpcUrl,
    snapshotLedger: Number(health.latestLedger),
    wharfs: {},
  };

  for (const w of config.wharfs) {
    const [seqRaw, headBuf] = await view(w.id, "journal", []);
    const seq = Number(seqRaw);
    const head = Buffer.from(headBuf).toString("hex");
    const prevEntry = prev.wharfs?.[w.id];
    const live = await fetchContractDeltas(server, w.id, Number(health.oldestLedger), Number(health.latestLedger));
    const merged = mergeDeltas(prevEntry?.deltas || [], live);
    const tail = seq === 0 ? [] : merged.slice(-seq);
    const rep = await replayJournal(tail);
    if (rep.head !== head || Number(rep.seq) !== seq) {
      throw new Error("Could not reproduce " + w.label + " head: got " + rep.head + " vs " + head);
    }
    const fullHistory = w.label === "Harbour" || merged.length === seq;
    next.wharfs[w.id] = {
      id: w.id,
      label: w.label,
      fullHistory,
      journalStartLedger: tail.length ? tail[0].ledger : Number(health.latestLedger),
      snapshotLedger: Number(health.latestLedger),
      expectedSeq: String(seq),
      expectedHead: head,
      deltas: tail,
    };
    console.log("Captured " + w.label + ": seq=" + seq + ", head=" + head.slice(0, 16) + "…, fullHistory=" + fullHistory);
  }
  mkdirSync(dirname(snapPath), { recursive: true });
  writeFileSync(snapPath, JSON.stringify(next, null, 2) + "\n");
  console.log("Wrote " + snapPath);
}

async function runLive() {
  const server = new rpc.Server(config.rpcUrl);
  const view = makeViewer(server, config.passphrase);
  const health = await server.getHealth();
  const snap = loadSnapshot();
  console.log("Verifying Wharf journals + prove_reserves() on testnet (RPC ledgers " + health.oldestLedger + ".." + health.latestLedger + "):\n");
  let allOk = true;
  for (const w of config.wharfs) {
    const res = await verifyWharfJournal(server, view, w.id, { snapshot: snap.wharfs?.[w.id], health });
    const status = res.headMatches && res.allSolvent && (res.owedMatches !== false);
    if (!status) allOk = false;
    console.log(w.label + " (" + w.id + ")");
    console.log("  Journal:  seq=" + res.replayedSeq + " (on-chain " + res.onChainSeq + "), head=" + res.replayedHead);
    console.log("  Replay:   " + (res.headMatches ? "OK — recomputed SHA-256 head matches on-chain journal()" : "MISMATCH") + " (" + res.fromSnapshot + " snapshot + " + res.fromLiveRpc + " live RPC deltas)");
    console.log("  History:  " + (res.fullHistory ? "full history from deployment; replayed sum == owed: " + (res.owedMatches ? "OK" : "MISMATCH") : "upgraded contract (journal starts at wasm 33b15a49 upgrade; pre-upgrade balances covered by on-chain prove_reserves)"));
    for (const r of res.reserves) {
      console.log("  Reserve:  " + tokenCode(r.token).padEnd(8) + " held=" + fromStroops(r.held) + "  owed=" + fromStroops(r.owed) + "  surplus=" + fromStroops(r.surplus) + "  " + (r.solvent ? "OK (held >= owed)" : "INSOLVENT"));
    }
    console.log("");
  }
  if (!allOk) {
    console.error("Journal verification FAILED.");
    process.exit(1);
  }
  console.log("All 3 Wharfs verified: journal heads match and held >= owed for every tracked token.");
}

if (offline) await runOffline();
else if (update) await runUpdate();
else await runLive();
