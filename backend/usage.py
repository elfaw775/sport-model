"""Small first-party access log for the internal /evaluation page.

The FastAPI middleware records non-static requests in SQLite (UTC timestamps,
plus a UTC+8 calendar day). The internal page shows today's page views,
unique IPs, request count, errors, a 7-day strip, top paths/IPs and recent
requests. No third-party script and no raw patient data are involved.
"""

from datetime import UTC, datetime, timedelta, timezone

CN_TZ = timezone(timedelta(hours=8))
KEEP_DAYS = 90

SCHEMA = """CREATE TABLE IF NOT EXISTS access_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT NOT NULL,
    day TEXT NOT NULL,
    method TEXT NOT NULL,
    path TEXT NOT NULL,
    status INTEGER NOT NULL,
    duration_ms INTEGER NOT NULL,
    ip TEXT NOT NULL,
    username TEXT,
    page INTEGER NOT NULL DEFAULT 0
)"""

SKIP_PREFIXES = ("/static/", "/samples/")
SKIP_PATHS = {"/favicon.ico", "/api/usage", "/api/model-evals"}


def should_record(path):
    """Skip cache-able assets and the dashboard's own polling calls."""
    return path not in SKIP_PATHS and not path.startswith(SKIP_PREFIXES)


def prepare(database):
    database.execute(SCHEMA)
    database.execute("CREATE INDEX IF NOT EXISTS access_log_day ON access_log(day, id)")
    # Best-effort retention: only the most recent 90 days stay in SQLite.
    cutoff = (datetime.now(UTC) - timedelta(days=KEEP_DAYS)).isoformat(timespec="seconds")
    database.execute("DELETE FROM access_log WHERE created_at < ?", (cutoff,))


def record(database, *, method, path, status, duration_ms, ip, username=None, page=False, now=None):
    now = now or datetime.now(UTC)
    if now.tzinfo is None:
        now = now.replace(tzinfo=UTC)
    database.execute(
        """INSERT INTO access_log
           (created_at, day, method, path, status, duration_ms, ip, username, page)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
        (now.isoformat(timespec="seconds"), now.astimezone(CN_TZ).date().isoformat(),
         method, path, int(status), max(0, int(duration_ms)), ip or "", username,
         int(bool(page))),
    )


def summary(database, now=None):
    now = now or datetime.now(UTC)
    if now.tzinfo is None:
        now = now.replace(tzinfo=UTC)
    today = now.astimezone(CN_TZ).date()
    day = today.isoformat()
    row = database.execute(
        """SELECT COUNT(*) AS requests,
                  COALESCE(SUM(page), 0) AS pageviews,
                  COUNT(DISTINCT CASE WHEN page=1 THEN ip END) AS visitors,
                  COALESCE(SUM(CASE WHEN status >= 400 THEN 1 ELSE 0 END), 0) AS errors
           FROM access_log WHERE day=?""", (day,)).fetchone()
    summary = {key: int(row[key]) for key in ("requests", "pageviews", "visitors", "errors")}

    start = today - timedelta(days=6)
    daily = {today.isoformat(): summary}
    for item in database.execute(
            """SELECT day, COUNT(*) AS requests, COALESCE(SUM(page), 0) AS pageviews,
                      COUNT(DISTINCT CASE WHEN page=1 THEN ip END) AS visitors,
                      COALESCE(SUM(CASE WHEN status >= 400 THEN 1 ELSE 0 END), 0) AS errors
               FROM access_log WHERE day>=? AND day<=? GROUP BY day""",
            (start.isoformat(), day)):
        daily[item["day"]] = {key: int(item[key]) for key in
                              ("requests", "pageviews", "visitors", "errors")}
    days = []
    for offset in range(6, -1, -1):
        current = (today - timedelta(days=offset)).isoformat()
        item = daily.get(current, {"requests": 0, "pageviews": 0, "visitors": 0, "errors": 0})
        days.append({"day": current, **item})

    top_paths = [{"path": item["path"], "count": int(item["count"])} for item in database.execute(
        """SELECT path, COUNT(*) AS count FROM access_log WHERE day=?
           GROUP BY path ORDER BY count DESC, path LIMIT 8""", (day,))]
    top_ips = [{"ip": item["ip"], "count": int(item["count"])} for item in database.execute(
        """SELECT ip, COUNT(*) AS count FROM access_log WHERE day=?
           GROUP BY ip ORDER BY count DESC, ip LIMIT 5""", (day,))]
    recent = [{
        "created_at": item["created_at"], "method": item["method"], "path": item["path"],
        "status": int(item["status"]), "duration_ms": int(item["duration_ms"]),
        "ip": item["ip"], "username": item["username"], "page": bool(item["page"]),
    } for item in database.execute(
        """SELECT created_at, method, path, status, duration_ms, ip, username, page
           FROM access_log ORDER BY id DESC LIMIT 20""")]

    return {"today": day, "summary": summary, "daily": days,
            "top_paths": top_paths, "top_ips": top_ips, "recent": recent}
