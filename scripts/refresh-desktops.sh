#!/usr/bin/env bash
set -euo pipefail
npm run update:desktops
git add -- data/desktop-releases.json
if git diff --cached --quiet; then exit 0; fi
git -c user.name=getdesk-bot -c user.email=bot@getdesk.top commit -m "Refresh desktop images and checksums [ci skip]" -- data/desktop-releases.json
# Use the job credential in memory, never in the remote URL.
export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=http.extraHeader
GIT_CONFIG_VALUE_0="Authorization: Basic $(printf '%s:%s' "$CNB_TOKEN_USER_NAME" "$CNB_TOKEN" | base64 -w0)"
export GIT_CONFIG_VALUE_0
git push "$CNB_REPO_URL_HTTPS" HEAD:main
