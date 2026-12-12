"""Local operator commands for a private, shared workbench database."""

import argparse
import hashlib
import os
import re
import secrets
import sqlite3
from contextlib import closing
from getpass import getpass
from pathlib import Path


ITERATIONS = 600_000
SESSION_SCHEMA = """CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY, username TEXT NOT NULL, expires INTEGER NOT NULL)"""
MEMBERS_SCHEMA = """CREATE TABLE team_members (
    username TEXT PRIMARY KEY, display_name TEXT NOT NULL UNIQUE,
    salt BLOB NOT NULL, password_hash BLOB NOT NULL, iterations INTEGER NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)))"""


def database_path():
    directory = os.environ.get("SPORT_MODEL_TEAM_DIR", "")
    if not directory.strip():
        raise ValueError("请指定私有工作台目录 SPORT_MODEL_TEAM_DIR")
    return Path(directory).expanduser() / "team.sqlite3"


def is_private(database):
    return bool(database.execute(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='team_members'").fetchone())


def authenticate(database, username, password):
    row = database.execute("""SELECT salt, password_hash, iterations, display_name
        FROM team_members WHERE username=? AND enabled=1""", (username,)).fetchone()
    # Do the same expensive work for unknown and disabled users, outside the write lock.
    salt, digest, iterations, name = row or (bytes(16), bytes(32), ITERATIONS, None)
    proposed = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, iterations)
    if not secrets.compare_digest(proposed, digest) or not row:
        return None
    # Prevent a concurrent password reset from issuing an already revoked session.
    database.execute("BEGIN IMMEDIATE")
    valid = database.execute("""SELECT 1 FROM team_members
        WHERE username=? AND password_hash=? AND enabled=1""", (username, digest)).fetchone()
    return name if valid else None


def manage(action, username, *, display_name=None, password=None):
    path = database_path()
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,63}", username):
        raise ValueError("账号须由字母或数字开头，可包含点、下划线和连字符，最长 64 位")
    if action not in {"add", "passwd", "disable", "enable"}:
        raise ValueError("未知账号操作")
    if action == "add":
        display_name = (display_name or "").strip()
        if not display_name.isprintable() or not 1 <= len(display_name) <= 80:
            raise ValueError("请填写 1 至 80 个字符的签署姓名")
    if action in {"add", "passwd"}:
        if not password or not 12 <= len(password) <= 512 or password.isspace():
            raise ValueError("请设置 12 至 512 个字符的非空白密码")
        salt = secrets.token_bytes(16)
        digest = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, ITERATIONS)
    if action == "add":
        path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        if not path.exists():
            path.touch(mode=0o600, exist_ok=False)
    if not path.is_file():
        raise ValueError("请先用 add 初始化私有团队")
    with closing(sqlite3.connect(path, timeout=10)) as database, database:
        database.execute("BEGIN IMMEDIATE")
        if not is_private(database):
            if action != "add" or database.execute("SELECT 1 FROM sqlite_master LIMIT 1").fetchone():
                raise ValueError("不是私有团队数据库，请为私有工作台指定独立目录")
            database.execute(MEMBERS_SCHEMA)
            database.execute(SESSION_SCHEMA)
        if action == "add":
            try:
                database.execute("""INSERT INTO team_members
                    (username, display_name, salt, password_hash, iterations) VALUES (?, ?, ?, ?, ?)""",
                    (username, display_name, salt, digest, ITERATIONS))
            except sqlite3.IntegrityError as error:
                raise ValueError("账号或签署姓名已存在") from error
            return
        if action == "passwd":
            changed = database.execute("""UPDATE team_members SET salt=?, password_hash=?, iterations=?
                WHERE username=?""", (salt, digest, ITERATIONS, username))
        else:
            changed = database.execute("UPDATE team_members SET enabled=? WHERE username=?",
                                       (action == "enable", username))
        if not changed.rowcount:
            raise ValueError("账号不存在")
        # Keep all cases and signatures attributed to the original user, even after departure.
        database.execute("DELETE FROM sessions WHERE username=?", (username,))


def main():
    parser = argparse.ArgumentParser(description="维护 SPORT_MODEL_TEAM_DIR 下的私有工作台成员")
    commands = parser.add_subparsers(dest="action", required=True)
    for action, help_text in (("add", "创建账号并在首次使用时建库"), ("passwd", "重置密码"),
                              ("disable", "停用账号，保留病例"), ("enable", "重新启用账号")):
        cmd = commands.add_parser(action, help=help_text)
        cmd.add_argument("username", help="登录账号")
        if action == "add":
            cmd.add_argument("display_name", help="唯一的复核签署姓名")
    args = parser.parse_args()
    try:
        database_path()
        if args.action in {"add", "passwd"}:
            args.password = getpass("新密码（至少 12 个字符）")
            if args.password != getpass("再次输入新密码"):
                parser.error("两次密码输入不一致")
        manage(**vars(args))
    except (ValueError, sqlite3.Error, OSError) as error:
        parser.error(str(error))
    print(f"已更新账号 {args.username}")


if __name__ == "__main__":
    main()
