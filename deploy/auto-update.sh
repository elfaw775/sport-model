#!/usr/bin/env bash
# EQUIVISION 自动更新脚本
#
# 由 ECS 上的 systemd timer（equivision-update.timer，默认每 2 分钟）执行，
# 也可以手动执行：bash deploy/auto-update.sh
#
# 逻辑：fetch origin/main → 和本地 HEAD 比较 → 变了就 reset --hard 到最新，
#       requirements.txt 变化时重装依赖，然后重启 equivision 服务。
# 前提：仓库是 git clone（有 .git）且能访问 GitHub（公开仓库无需凭据）。
set -euo pipefail

REPO_DIR="${REPO_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
BRANCH="${BRANCH:-main}"
LOG_TAG="equivision-update"

cd "$REPO_DIR"

# 防止定时器和手动执行同时跑
exec 9>/run/equivision-update.lock
flock -n 9 || exit 0

git fetch --quiet origin "$BRANCH" || { echo "$(date -Is) [$LOG_TAG] git fetch 失败（网络问题），跳过本次"; exit 0; }

OLD="$(git rev-parse HEAD)"
NEW="$(git rev-parse FETCH_HEAD)"
if [ "$OLD" = "$NEW" ]; then
  exit 0
fi

OLD_REQ="$(git rev-parse "HEAD:backend/requirements.txt" 2>/dev/null || true)"
git reset --hard --quiet "$NEW"
NEW_REQ="$(git rev-parse "HEAD:backend/requirements.txt" 2>/dev/null || true)"

echo "$(date -Is) [$LOG_TAG] 更新 $OLD -> $NEW ($(git log -1 --format='%s'))"

if [ "$OLD_REQ" != "$NEW_REQ" ]; then
  echo "$(date -Is) [$LOG_TAG] requirements.txt 有变化，安装依赖…"
  "$REPO_DIR/.venv/bin/python" -m pip install --quiet -r "$REPO_DIR/backend/requirements.txt"
fi

systemctl restart equivision.service
echo "$(date -Is) [$LOG_TAG] 服务已重启"
