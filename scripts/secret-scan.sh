#!/usr/bin/env bash
# Run before every push. Fails (exit 1) if the repository, its full history or
# the commits about to be pushed contain anything that looks like a secret.
#   scripts/secret-scan.sh
set -uo pipefail
cd "$(dirname "$0")/.."
fail=0
say() { printf '%s\n' "$*"; }
bad() { say "FAIL: $*"; fail=1; }

# 1. Stellar secret seeds (S + 55 base32 chars) in tracked files and in every commit.
if git grep -nE '\bS[A-Z2-7]{55}\b' -- . ':!scripts/secret-scan.sh' >/dev/null; then
  bad "Stellar secret seed in tracked files:"; git grep -nE '\bS[A-Z2-7]{55}\b' -- . ':!scripts/secret-scan.sh' | cut -c1-80
fi
if git log --all -p | grep -E '^\+.*\bS[A-Z2-7]{55}\b' | grep -v 'secret-scan.sh' >/dev/null; then
  bad "Stellar secret seed somewhere in git history"
fi

# 2. .env files (only .env.example may be tracked) and other key material.
if git ls-files | grep -E '(^|/)\.env($|\.)' | grep -vE '\.env\.example$' >/dev/null; then
  bad ".env file is tracked:"; git ls-files | grep -E '(^|/)\.env($|\.)' | grep -vE '\.env\.example$'
fi
if git log --all --name-only --format= | grep -E '(^|/)\.env$' >/dev/null; then
  bad ".env appears in git history"
fi
if git ls-files | grep -E '\.(pem|key|p12|pfx)$|id_rsa|id_ed25519' >/dev/null; then
  bad "private key file tracked"
fi

# 3. The values in the local app/.env must not appear anywhere in tracked files.
if [ -f app/.env ]; then
  while IFS='=' read -r k v; do
    case "$k" in *SECRET*) ;; *) continue ;; esac
    [ -n "$v" ] || continue
    if git grep -nF "$v" >/dev/null; then bad "value of $k from app/.env found in tracked files"; fi
    if git log --all -p | grep -F "$v" >/dev/null; then bad "value of $k from app/.env found in git history"; fi
  done < <(grep -E '^[A-Z0-9_]+=' app/.env)
fi

# 4. Common API tokens and private keys.
if git grep -nE 'ghp_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|AKIA[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{10,}' -- . ':!scripts/secret-scan.sh' >/dev/null; then
  bad "API token or private key block in tracked files"
fi

# 5. Uncommitted changes are not pushed, but say so.
if [ -n "$(git status --porcelain)" ]; then say "note: working tree has uncommitted changes (not part of a push)"; fi

if [ "$fail" = 0 ]; then say "secret scan: clean ($(git rev-parse --short HEAD), $(git rev-list --count HEAD) commits, $(git ls-files | wc -l) tracked files)"; fi
exit "$fail"
