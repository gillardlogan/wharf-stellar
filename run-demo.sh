#!/usr/bin/env bash
# One command: install, test, deploy fresh testnet contracts, run the demo.
set -euo pipefail
cd "$(dirname "$0")/app"
node -e 'const [a,b]=process.versions.node.split(".").map(Number); if(a<22||(a===22&&b<12)){console.error("Node 22.12+ required");process.exit(1)}'
npm install --no-audit --no-fund
npm test
npm run setup
npm run demo
echo
echo "Now run: cd app && npm start   (console on http://127.0.0.1:8787)"
