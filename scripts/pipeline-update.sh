#!/usr/bin/env bash
# CNB 流水线：跑版本数据更新，有变化则提交推回仓库
# 依赖流水线内置的 CNB_TOKEN / CNB_TOKEN_USER_NAME / CNB_REPO_URL_HTTPS
set -euo pipefail

# headOk（官方源校验）与抓取兜底依赖 curl，node 镜像未必自带
apt-get update -qq
apt-get install -y -qq curl ca-certificates

npm ci
npm run update

git config user.name "getdesk-bot"
git config user.email "bot@cnb.cool"
git add data/distros.json data/.pop-os-baseline.json data/.catalog-cache.json

if git diff --cached --quiet; then
  echo "版本数据无变化，无需提交"
  exit 0
fi

git commit -m "chore(data): 流水线自动更新版本数据 $(date '+%F %T %Z') [ci skip]"

PUSH_URL=$(echo "${CNB_REPO_URL_HTTPS}" | sed -E "s#https://#https://${CNB_TOKEN_USER_NAME}:${CNB_TOKEN}@#")
git push "$PUSH_URL" HEAD:main
echo "已推送更新的版本数据"
