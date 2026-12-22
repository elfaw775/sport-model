# 阿里云 ECS 部署（团队版）

一台 ECS 即可：FastAPI + SQLite + ONNX Runtime CPU + 前端静态文件都在同一个进程里。
**不需要 GPU、不需要 RDS/Redis/对象存储、不需要 Node。**

## 规格建议

| 项 | 建议 |
|---|---|
| 实例 | 阿里云 ECS **2 核 4G 经济型 e**（复用「个人版 300 元免费试用」，约 1181 小时） |
| 镜像 | **Ubuntu 24.04 LTS**（自带 Python 3.12） |
| 磁盘 | 默认 40G ESSD Entry 足够（仓库 + 模型约 0.5G，病例每张几十 KB） |
| 网络 | 分配**公网 IPv4**；安全组放行 **TCP 8765**（来源尽量限制为团队 IP 段） |
| 进程 | **单 uvicorn worker**（SQLite 不适合多进程写；多 worker 会重复加载模型） |

## 部署步骤

在 ECS 上（Ubuntu 用户，如 `ubuntu`）：

```bash
sudo apt update && sudo apt install -y git
git clone --depth 1 https://github.com/elfaw775/sport-model.git
cd sport-model
sudo bash deploy/install-ecs.sh
```

脚本会：装 Python 依赖 → 建 `.venv` → 创建团队数据目录
`/home/ubuntu/equivision-private` → 写 `/etc/systemd/system/equivision.service` 并启动。

### 演示模式（不建的自建账号，用默认 4 个账号）

如果只想用 GitHub Pages 相同的那 4 个默认账号（密码 = 账号 + `sportsHorse`：
`wangyiyi`、`zhushijia`、`alimire`、`liqihang`），运行时加 `DEMO_MODE=1`，
脚本不会写 `SPORT_MODEL_TEAM_DIR`，数据落在仓库下 `var/cases.sqlite3`，四人共享：

```bash
DEMO_MODE=1 sudo -E bash deploy/install-ecs.sh
```

> 演示模式的密码是公开的，只适合内网/临时演示，别对公网长期开放。

### 管理员模型评测看板

FastAPI 服务版还带一个只读看板：`http://<ECS公网IP>:8765/admin/evaluation`。访问它需要用 **`SPORT_MODEL_ADMINS`** 中列出的账号登录（逗号分隔，如 `wangyiyi,alice`）；不配置时任何账号都看不到（403）。配置好后，管理员登录会在左侧看到「模型评测」入口。

```bash
# 安装时一并写入管理员账号
DEMO_MODE=1 ADMINS=wangyiyi bash deploy/install-ecs.sh

# 已装好的服务：给单元补一行，然后重载重启
sed -i '/^Environment=PYTHONUNBUFFERED=1/i Environment=SPORT_MODEL_ADMINS=wangyiyi' /etc/systemd/system/equivision.service
systemctl daemon-reload && systemctl restart equivision
```

`install-ecs.sh` 重跑且未传 `ADMINS` 时会沿用旧单元里的名单。看板是静态数据快照（`backend/evaluation.py`），不进入 GitHub Pages 静态站；数据更新需修改该文件并重新部署。

然后创建账号（每个成员一条，**交互输入密码，至少 12 位**）：

```bash
sudo -u ubuntu SPORT_MODEL_TEAM_DIR=/home/ubuntu/equivision-private \
  .venv/bin/python -m backend.team add alice "Alice"
```

浏览器打开：**http://<ECS公网IP>:8765/#new**

## 自动更新（默认已开，无需任何 GitHub 配置）

`install-ecs.sh` 会装一个 systemd timer `equivision-update.timer`，**每 2 分钟**执行
`deploy/auto-update.sh`：

1. `git fetch origin main`，和本地 HEAD 比较
2. 有更新 → `git reset --hard` 到最新 main
3. `backend/requirements.txt` 变了才重新 `pip install`
4. `systemctl restart equivision.service`

之后你只要 `git push` 到 GitHub 的 `main`，最多 2 分钟 ECS 自动更新，不用再 SSH。

```bash
sudo journalctl -u equivision-update -f      # 看自动更新日志
sudo systemctl disable --now equivision-update.timer   # 关闭自动更新
sudo systemctl enable --now equivision-update.timer    # 重新开启

# 首次安装时不想开自动更新：AUTO_UPDATE=0 sudo -E bash deploy/install-ecs.sh
```

> 前提：ECS 上是 `git clone` 的仓库（有 `.git`）且仓库公开（`git fetch` 不需要凭据）。
> 如果以后改成私有仓库，需要给 ECS 配一个只读 deploy key。

## 可选：GitHub Actions 推送即部署（SSH）

仓库里还有 `.github/workflows/deploy-ecs.yml`，push 到 main 后由 GitHub Actions
SSH 到 ECS 触发同一个 `auto-update.sh`（比 timer 更快、且能看 Actions 日志）。
**默认关闭**，需要在 GitHub 仓库里一次性配置：

1. **Settings → Secrets and variables → Actions → Secrets**
   - `ECS_HOST`：ECS 公网 IP（如 `47.111.117.31`）
   - `ECS_USER`：SSH 用户（如 `root`）
   - `ECS_SSH_KEY`：对应私钥全文（PEM，含 BEGIN/END 行；若用密钥对登录就用下载的那个）
2. **Variables** 新建：
   - `ECS_AUTO_DEPLOY` = `true`（不设则 workflow 直接跳过）
   - 可选 `ECS_REPO_DIR` = ECS 上仓库路径（默认 `/root/sport-model`）
3. ECS 安全组放行 TCP 22 给 GitHub runner 来源（简单做法 `0.0.0.0/0`，并确保只允许密钥登录、禁用 root 密码登录）

> 注意：如果 ECS 是「自定义密码」登录且没装 SSH 公钥，需要先把公钥加到
> ECS 的 `/root/.ssh/authorized_keys`，Actions 才能用密钥 SSH 进去。
> 用 timer 自动更新则完全不需要这个步骤。

## 域名 / HTTPS 说明

- 阿里云**按量付费试用实例不支持国内 ICP 备案** → 大陆地域只能用 **IP:端口** 访问。
- 需要域名 + HTTPS 时：用**包年包月**实例做 ICP 备案，或把实例放到**香港地域**（免备案）。
- 纯 HTTP 下**不要**设 `SPORT_MODEL_SECURE_COOKIE=1`（那是给 HTTPS 反向代理用的）。

## 运维

```bash
sudo journalctl -u equivision -f          # 日志
sudo systemctl restart equivision          # 重启
sudo systemctl status equivision           # 状态

# 备份（含原片、账号密码哈希、签署记录；剔除会话）
cd ~/sport-model && SPORT_MODEL_TEAM_DIR=$HOME/equivision-private \
  .venv/bin/python scripts/backup_cases.py $HOME/equivision-private/snapshot-01.sqlite3

# 新增账号
cd ~/sport-model && sudo -u ubuntu SPORT_MODEL_TEAM_DIR=$HOME/equivision-private \
  .venv/bin/python -m backend.team add bob "Bob"

# 忘记密码 / 停用
cd ~/sport-model && sudo -u ubuntu SPORT_MODEL_TEAM_DIR=$HOME/equivision-private \
  .venv/bin/python -m backend.team passwd alice
cd ~/sport-model && sudo -u ubuntu SPORT_MODEL_TEAM_DIR=$HOME/equivision-private \
  .venv/bin/python -m backend.team disable alice
```

## 说明与限制

- **数据都在本机**：`$SPORT_MODEL_TEAM_DIR/team.sqlite3`（含原片 BLOB）。没有自动备份，
  记得定期跑 `backup_cases.py` 并拷到别处。
- 不设 `SPORT_MODEL_TEAM_DIR` 就启动会变成**公开演示版**（demo 账号），团队部署必须设。
- 后端环境 numpy 2.x，与训练环境（numpy<2, ultralytics）**不要共用 venv**。
- 这台 ECS 只做推理服务，**不要在上面训练**。
- 20 人左右偶发访问足够；极端同时 20 路推理会在 2 vCPU 上排队（每张约 0.2–1 秒）。
