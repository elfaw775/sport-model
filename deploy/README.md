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

然后创建账号（每个成员一条，**交互输入密码，至少 12 位**）：

```bash
sudo -u ubuntu SPORT_MODEL_TEAM_DIR=/home/ubuntu/equivision-private \
  .venv/bin/python -m backend.team add alice "Alice"
```

浏览器打开：**http://<ECS公网IP>:8765/#new**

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
