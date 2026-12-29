#!/usr/bin/env bash
# GetDesk Backend v2 offline end-to-end pipeline script.
# Does NOT make external network requests, connect to production DB, or push to remote.
set -euo pipefail

npm test
npm run import:legacy
node src/pipeline/run.js --fixtures tests/fixtures/official-32.json --out data/pipeline-out
echo "Offline end-to-end pipeline finished."
