// Minimal .env loader (no dependency). Values already in process.env win.
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

export const APP_DIR = join(dirname(fileURLToPath(import.meta.url)), "..");
export const ENV_PATH = join(APP_DIR, ".env");

export function loadEnv(path = ENV_PATH) {
  if (!existsSync(path)) return false;
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
  }
  return true;
}
