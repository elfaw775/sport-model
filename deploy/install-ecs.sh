#!/usr/bin/env bash
# EQUIVISION 团队版一键部署脚本（Ubuntu 24.04 / Debian 12，Python 3.12）
#
# 用法（在仓库根目录，用有 sudo 权限的普通用户执行，例如 ubuntu）：
#   sudo bash deploy/install-ecs.sh
#
# 可选环境变量：
#   PORT=8765                         监听端口
#   TEAM_DIR=/home/ubuntu/equivision-private   团队数据目录（team.sqlite3 所在）
#   SERVICE_USER=ubuntu               运行服务的用户
#
# 部署完成后：
#   1) 阿里云安全组放行 TCP $PORT（来源建议限制为团队 IP 段）
#   2) 浏览器打开 http://<ECS公网IP>:$PORT/#new
#   3) 创建账号（交互输入密码，至少 12 位）：
#        cd <仓库目录>
#        sudo -u <SERVICE_USER> SPORT_MODEL_TEAM_DIR=<TEAM_DIR> .venv/bin/python -m backend.team add alice "Alice"
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PORT="${PORT:-8765}"
DEMO_MODE="${DEMO_MODE:-0}"   # DEMO_MODE=1：公开演示模式（默认 4 个账号，SPORT_MODEL_TEAM_DIR 不设）
ADMINS="${ADMINS:-}"          # 可选：模型评测看板管理员账号（逗号分隔，如 wangyiyi,alice）；留空=无人可看

# 运行服务的用户：优先 SERVICE_USER，其次 sudo 前的用户，再次 ubuntu
if [ -z "${SERVICE_USER:-}" ]; then
  if [ -n "${SUDO_USER:-}" ] && [ "${SUDO_USER}" != "root" ]; then
    SERVICE_USER="$SUDO_USER"
  elif id ubuntu >/dev/null 2>&1; then
    SERVICE_USER=ubuntu
  else
    echo "无法确定运行服务的用户，请用 SERVICE_USER=xxx 指定" >&2
    exit 1
  fi
fi
SERVICE_HOME="$(getent passwd "$SERVICE_USER" | cut -d: -f6)"
TEAM_DIR="${TEAM_DIR:-$SERVICE_HOME/equivision-private}"
VENV="$REPO_DIR/.venv"

echo "==> 仓库目录:   $REPO_DIR"
echo "==> 运行用户:   $SERVICE_USER (home: $SERVICE_HOME)"
echo "==> 团队数据:   $TEAM_DIR"
echo "==> 监听端口:   $PORT"

[ "$(id -u)" -eq 0 ] || { echo "请用 sudo 运行本脚本" >&2; exit 1; }

run_as_user() {
  if [ "$SERVICE_USER" = "root" ]; then
    "$@"
  else
    sudo -u "$SERVICE_USER" "$@"
  fi
}

# 1) 系统依赖
if command -v apt-get >/dev/null 2>&1; then
  apt-get update -y
  apt-get install -y python3.12-venv python3-pip git curl
elif command -v dnf >/dev/null 2>&1; then
  dnf install -y python3.12 python3-pip git curl
fi
PYTHON_BIN="$(command -v python3.12 || echo python3)"
echo "==> Python: $($PYTHON_BIN --version)"

# 2) 虚拟环境与依赖（服务端 numpy 2.x，勿与训练环境混用）
if [ ! -x "$VENV/bin/python" ]; then
  run_as_user "$PYTHON_BIN" -m venv "$VENV"
fi
# 阿里云 ECS 内网源（不占公网带宽，更快）；不在 ECS 上时回退到公网镜像
PIP_MIRROR="${PIP_INDEX_URL:-}"
if [ -z "$PIP_MIRROR" ]; then
  if curl -s -m 3 -o /dev/null http://mirrors.cloud.aliyuncs.com/pypi/simple/; then
    PIP_MIRROR="http://mirrors.cloud.aliyuncs.com/pypi/simple/"
  else
    PIP_MIRROR="https://mirrors.aliyun.com/pypi/simple/"
  fi
fi
run_as_user "$VENV/bin/python" -m pip install --upgrade pip -i "$PIP_MIRROR" >/dev/null || true
if ! run_as_user "$VENV/bin/python" -m pip install -i "$PIP_MIRROR" -r "$REPO_DIR/backend/requirements.txt"; then
  echo "==> 镜像源安装失败，改用默认 PyPI 重试…"
  run_as_user "$VENV/bin/python" -m pip install -r "$REPO_DIR/backend/requirements.txt"
fi
echo "==> 依赖安装完成"

# 3) 团队数据目录（演示模式下不需要）
if [ "$DEMO_MODE" = "1" ]; then
  echo "==> 演示模式：使用默认 4 个公开账号，数据在 $REPO_DIR/var/cases.sqlite3"
else
  mkdir -p "$TEAM_DIR"
  chown -R "$SERVICE_USER":"$SERVICE_USER" "$TEAM_DIR"
fi

# 4) systemd 服务（单 worker：SQLite + 每个 worker 各自加载一份模型）
UNIT_TEAM_ENV="Environment=SPORT_MODEL_TEAM_DIR=$TEAM_DIR"
if [ "$DEMO_MODE" = "1" ]; then
  UNIT_TEAM_ENV="# demo mode: SPORT_MODEL_TEAM_DIR intentionally unset"
fi
# 重装时如果没重新传 ADMINS，就沿用旧单元里的管理员名单，避免悄悄把看板关掉。
if [ -z "$ADMINS" ] && [ -f /etc/systemd/system/equivision.service ]; then
  ADMINS="$(sed -n 's/^Environment=SPORT_MODEL_ADMINS=//p' /etc/systemd/system/equivision.service | head -n 1)"
fi
UNIT_ADMIN_ENV=""
if [ -n "$ADMINS" ]; then
  UNIT_ADMIN_ENV="Environment=SPORT_MODEL_ADMINS=$ADMINS"
fi
cat > /etc/systemd/system/equivision.service <<EOF
[Unit]
Description=EQUIVISION equine X-ray workbench (FastAPI + SQLite + ONNX Runtime CPU)
After=network.target

[Service]
Type=simple
User=$SERVICE_USER
WorkingDirectory=$REPO_DIR
$UNIT_TEAM_ENV
$UNIT_ADMIN_ENV
Environment=PYTHONUNBUFFERED=1
ExecStart=$VENV/bin/python -m uvicorn backend.app:app --host 0.0.0.0 --port $PORT --workers 1
Restart=on-failure
RestartSec=3
# 简单的内存保护（2C4G 可留默认，这里不设硬上限）
# MemoryMax=3G

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable equivision.service
systemctl restart equivision.service

sleep 2
systemctl --no-pager --lines=5 status equivision.service || true

# 5) 自动更新（默认开启）：systemd timer 每 2 分钟检查 origin/main，
#    有更新就 git reset +（依赖变了才）pip install + 重启服务。
#    不想自动更新就 AUTO_UPDATE=0 运行本脚本，或之后 systemctl disable --now equivision-update.timer
if [ "${AUTO_UPDATE:-1}" = "1" ] && git -C "$REPO_DIR" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
cat > /etc/systemd/system/equivision-update.service <<EOF
[Unit]
Description=EQUIVISION auto update (git fetch + reset + restart)
After=network-online.target
Wants=network-online.target

[Service]
Type=oneshot
Environment=REPO_DIR=$REPO_DIR
ExecStart=/bin/bash $REPO_DIR/deploy/auto-update.sh
EOF
cat > /etc/systemd/system/equivision-update.timer <<EOF
[Unit]
Description=Check EQUIVISION updates every 2 minutes

[Timer]
OnBootSec=1min
OnUnitActiveSec=2min
AccuracySec=15s
Unit=equivision-update.service

[Install]
WantedBy=timers.target
EOF
systemctl daemon-reload
systemctl enable --now equivision-update.timer
fi

echo ""
echo "=============================================================="
echo "✅ EQUIVISION 团队版已启动"
echo "   本机检查:  curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:$PORT/static/index.html"
PUBLIC_IP="$(curl -s -m 5 https://api.ipify.org || true)"
[ -n "$PUBLIC_IP" ] && echo "   外网地址:  http://$PUBLIC_IP:$PORT/#new  （需先在阿里云安全组放行 TCP $PORT）"
echo "   查看日志:  sudo journalctl -u equivision -f"
echo "   重启服务:  sudo systemctl restart equivision"
echo "   自动更新:  已启用（每 2 分钟检查 GitHub main，有更新自动拉取+重启）"
echo "              日志: sudo journalctl -u equivision-update -f"
echo "              关闭: sudo systemctl disable --now equivision-update.timer"
echo ""
if [ "$DEMO_MODE" = "1" ]; then
  echo "📌 演示模式：用默认账号登录（密码 = 账号 + sportsHorse）："
  echo "   wangyiyi / wangyiyisportsHorse    zhushijia / zhushijiasportsHorse"
  echo "   alimire  / alimiresportsHorse     liqihang / liqihangsportsHorse"
  echo "   四人共享病例，数据: $REPO_DIR/var/cases.sqlite3"
  echo "📌 备份：cd $REPO_DIR && $VENV/bin/python scripts/backup_cases.py $REPO_DIR/var/snapshot-01.sqlite3"
else
  echo "📌 还不能登录——请先创建账号（密码至少 12 位）："
  echo "   cd $REPO_DIR"
  echo "   sudo -u $SERVICE_USER SPORT_MODEL_TEAM_DIR=$TEAM_DIR $VENV/bin/python -m backend.team add alice \"Alice\""
  echo "   其他账号重复上面的 add 命令即可（如 12 个同学就建 12 个）"
  echo "📌 备份数据（含原片与账号）："
  echo "   cd $REPO_DIR && SPORT_MODEL_TEAM_DIR=$TEAM_DIR $VENV/bin/python scripts/backup_cases.py $TEAM_DIR/snapshot-01.sqlite3"
fi
if [ -n "$ADMINS" ]; then
  echo "📌 模型评测看板（仅管理员，需登录）: http://<本机IP>:$PORT/admin/evaluation"
  echo "   管理员账号: $ADMINS"
fi
echo "=============================================================="
