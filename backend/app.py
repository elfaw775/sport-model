import hashlib
import io
import json
import math
import os
import secrets
import sqlite3
import time
from contextlib import asynccontextmanager, contextmanager
from datetime import UTC, datetime
from pathlib import Path
from typing import Literal, NamedTuple
from uuid import UUID

from fastapi import Depends, FastAPI, File, Form, HTTPException, Query, Request, Response, UploadFile
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from PIL import Image, ImageOps, UnidentifiedImageError
from pydantic import BaseModel, ConfigDict, Field

from . import analysis, annotations, evaluation, horses, team, usage
from .demo_library import demo_library
from .annotations import ImagePoint
from .annotation_export import annotated_png
from . import layer_export
from .models.registry import MODEL_SLOTS
from .report_export import report_html, signed_evidence


ROOT = Path(__file__).resolve().parents[1]
COOKIE = "equivision_session"
SESSION_TTL = 8 * 3600
MAX_BYTES = 10 * 1024 * 1024
MIMES = {"JPEG": "image/jpeg", "PNG": "image/png", "WEBP": "image/webp"}
TEAM = {"wangyiyi": "王一伊", "zhushijia": "朱诗嘉", "alimire": "阿里米热", "liqihang": "李其杭"}
CASE_FIELDS = """number, slot_id, pending_detector, owner AS created_by, horse_id, horse_name, comment, visit_revision, created_at, archived_at, status,
    detections, model, threshold, screening, analyzed_at, reviewer, review_note, reviewed_at, empty_review_confirmed, annotation_revision"""
CASE_SCHEMA = """CREATE TABLE IF NOT EXISTS cases (
    number INTEGER PRIMARY KEY AUTOINCREMENT, owner TEXT NOT NULL,
    horse_name TEXT NOT NULL, comment TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL,
    archived_at TEXT, status TEXT NOT NULL DEFAULT 'registered', detections TEXT NOT NULL DEFAULT '[]',
    model TEXT, threshold REAL, screening TEXT, analyzed_at TEXT, reviewer TEXT, review_note TEXT, reviewed_at TEXT,
    empty_review_confirmed INTEGER NOT NULL DEFAULT 0, annotation_revision INTEGER NOT NULL DEFAULT 0
)"""
IMAGES_SCHEMA = """CREATE TABLE IF NOT EXISTS case_images (
    case_number INTEGER NOT NULL REFERENCES cases(number) ON DELETE CASCADE,
    position INTEGER NOT NULL, filename TEXT NOT NULL, projection TEXT NOT NULL,
    quality_confirmed INTEGER NOT NULL, width INTEGER NOT NULL, height INTEGER NOT NULL,
    quality TEXT NOT NULL DEFAULT '未确认', metadata_reviewer TEXT, metadata_reviewed_at TEXT,
    mime TEXT NOT NULL, original BLOB NOT NULL, PRIMARY KEY(case_number, position)
)"""
Projection = Literal["正位", "侧位", "斜位", "正位+侧位", "正位+斜位", "背内侧-掌外侧斜位", "背外侧-掌内侧斜位", "其他"]


def prepare_database(database, default_demo):
    database.execute("BEGIN IMMEDIATE")
    database.execute(team.SESSION_SCHEMA)
    legacy = "original" in {row["name"] for row in database.execute("PRAGMA table_info(cases)")}
    if legacy:
        high_water = database.execute("SELECT seq FROM sqlite_sequence WHERE name='cases'").fetchone()
        database.execute("ALTER TABLE cases RENAME TO cases_v1")
    database.execute(CASE_SCHEMA)
    horses.prepare(database)
    case_columns = {row["name"] for row in database.execute("PRAGMA table_info(cases)")}
    if "slot_id" not in case_columns:
        database.execute(f"ALTER TABLE cases ADD COLUMN slot_id TEXT NOT NULL DEFAULT '{analysis.LEGACY_SLOT_ID}'")
    if "pending_detector" not in case_columns:
        database.execute("ALTER TABLE cases ADD COLUMN pending_detector TEXT")
    if "empty_review_confirmed" not in case_columns:
        database.execute("ALTER TABLE cases ADD COLUMN empty_review_confirmed INTEGER NOT NULL DEFAULT 0")
    if "screening" not in case_columns:
        database.execute("ALTER TABLE cases ADD COLUMN screening TEXT")
    if "visit_revision" not in case_columns:
        database.execute("ALTER TABLE cases ADD COLUMN visit_revision INTEGER NOT NULL DEFAULT 0")
    if "annotation_revision" not in case_columns:
        database.execute("ALTER TABLE cases ADD COLUMN annotation_revision INTEGER NOT NULL DEFAULT 0")
    database.execute(IMAGES_SCHEMA)
    if legacy:
        database.execute("""INSERT INTO cases(number, owner, horse_name, created_at, status, detections,
            model, threshold, analyzed_at, reviewer, review_note, reviewed_at, archived_at)
            SELECT number, owner, horse_name, created_at, status, detections, model, threshold,
            analyzed_at, reviewer, review_note, reviewed_at, CASE WHEN status='reviewed' THEN reviewed_at END
            FROM cases_v1""")
        database.execute("""INSERT INTO case_images(case_number, position, filename, projection,
            quality_confirmed, width, height, mime, original) SELECT number, 0, filename, projection,
            quality_confirmed, width, height, mime, original FROM cases_v1""")
        database.execute("DROP TABLE cases_v1")
        if high_water:
            database.execute("UPDATE sqlite_sequence SET seq = max(seq, ?) WHERE name='cases'", (high_water["seq"],))
    database.execute("CREATE INDEX IF NOT EXISTS cases_owner ON cases(owner, number)")
    image_columns = {row["name"] for row in database.execute("PRAGMA table_info(case_images)")}
    if "metadata_revision" not in image_columns:
        database.execute("ALTER TABLE case_images ADD COLUMN metadata_revision INTEGER NOT NULL DEFAULT 0")
    if "quality" not in image_columns:
        database.execute("ALTER TABLE case_images ADD COLUMN quality TEXT NOT NULL DEFAULT '未确认'")
        database.execute("ALTER TABLE case_images ADD COLUMN metadata_reviewer TEXT")
        database.execute("ALTER TABLE case_images ADD COLUMN metadata_reviewed_at TEXT")
    database.execute("""CREATE TABLE IF NOT EXISTS image_measurements (
        id INTEGER PRIMARY KEY AUTOINCREMENT, case_number INTEGER NOT NULL, position INTEGER NOT NULL,
        kind TEXT NOT NULL, points TEXT NOT NULL, value REAL NOT NULL, created_by TEXT NOT NULL, created_at TEXT NOT NULL,
        FOREIGN KEY (case_number,position) REFERENCES case_images(case_number,position) ON DELETE CASCADE)""")
    database.execute("CREATE INDEX IF NOT EXISTS measurements_image ON image_measurements(case_number,position)")
    annotations.prepare(database)
    analysis.prepare(database)
    evaluation.prepare(database)
    usage.prepare(database)
    database.execute("""CREATE TABLE IF NOT EXISTS signed_reports (
        case_number INTEGER PRIMARY KEY REFERENCES cases(number) ON DELETE CASCADE,
        evidence TEXT NOT NULL)""")
    database.execute("""CREATE TABLE IF NOT EXISTS case_reports (
        case_number INTEGER PRIMARY KEY REFERENCES cases(number) ON DELETE CASCADE, findings TEXT NOT NULL,
        conclusion TEXT NOT NULL, author TEXT NOT NULL, updated_at TEXT NOT NULL, revision INTEGER NOT NULL)""")
    if "verdict" not in {row["name"] for row in database.execute("PRAGMA table_info(case_reports)")}:
        database.execute("ALTER TABLE case_reports ADD COLUMN verdict TEXT")
    if default_demo and database.execute("PRAGMA user_version").fetchone()[0] == 0:
        database.execute("UPDATE cases SET owner='wangyiyi' WHERE owner='demo'")
        database.execute("UPDATE horses SET owner='wangyiyi' WHERE owner='demo'")
        for username, name in TEAM.items():
            database.execute("UPDATE cases SET owner=? WHERE owner=?", (username, name))
            database.execute("UPDATE horses SET owner=? WHERE owner=?", (username, name))
        database.execute("DELETE FROM sessions")
        database.execute("PRAGMA user_version=1")


class Member(NamedTuple):
    username: str
    display_name: str


class Credentials(BaseModel):
    username: str = Field(min_length=1, max_length=128)
    password: str = Field(min_length=1, max_length=512)


class ModelEvalInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    model: str = Field(min_length=1, max_length=120)
    screen_accuracy: float = Field(ge=0, le=1)
    box_accuracy: float = Field(ge=0, le=1)
    train_images: int = Field(ge=0, le=100_000_000)
    test_images: int = Field(ge=0, le=100_000_000)
    note: str = Field(default="", max_length=300)


class Review(BaseModel):
    model_config = ConfigDict(extra="forbid")
    note: str = Field(max_length=2000)
    annotation_revision: int = Field(default=0, ge=0, strict=True)
    review_context: str | None = Field(default=None, pattern=r"^[0-9a-f]{64}$")
    empty_review_confirmed: bool = Field(default=False, strict=True)


class ReportDraft(BaseModel):
    model_config = ConfigDict(extra="forbid")
    findings: str = Field(default="", max_length=4000)
    conclusion: str = Field(default="", max_length=2000)
    verdict: Literal["fracture_seen", "no_fracture", "uncertain"] | None = None
    revision: int = Field(ge=0, strict=True)

    def content(self, report):
        # A verdict-only edit must not erase prose saved by an earlier client.
        fields = self.model_fields_set
        if not fields.intersection({"findings", "conclusion", "verdict"}):
            raise HTTPException(422, "请提供复核内容")
        return (self.findings.strip() if "findings" in fields else report["findings"],
                self.conclusion.strip() if "conclusion" in fields else report["conclusion"],
                self.verdict if "verdict" in fields else report.get("verdict"))


class ReportConfirmation(ReportDraft):
    empty_review_confirmed: bool = Field(default=False, strict=True)
    annotation_revision: int = Field(default=0, ge=0, strict=True)
    review_context: str | None = Field(default=None, pattern=r"^[0-9a-f]{64}$")


class ImageReview(BaseModel):
    metadata_revision: int | None = Field(default=None, ge=0, le=2**63-2, strict=True)
    projection: Projection | Literal["未确认"] | None = None
    quality: Literal["未确认", "良好", "一般", "不适合"] | None = None


class Measurement(BaseModel):
    kind: Literal["distance", "angle"]
    points: list[ImagePoint] = Field(min_length=2, max_length=3)

    def value(self, width, height):
        if any(p.x >= width or p.y >= height for p in self.points):
            raise HTTPException(422, "测量点超出原图范围")
        if len(self.points) != (2 if self.kind == "distance" else 3):
            raise HTTPException(422, "距离需要两个点，角度需要三个点")
        if any(a == b for a, b in zip(self.points, self.points[1:])):
            raise HTTPException(422, "相邻测量点不能重合")
        a, b = self.points[:2]
        if self.kind == "distance":
            return math.hypot(a.x - b.x, a.y - b.y)
        c = self.points[2]
        angle = abs(math.degrees(math.atan2(a.y - b.y, a.x - b.x) - math.atan2(c.y - b.y, c.x - b.x)))
        return min(angle, 360 - angle)


class Visit(BaseModel):
    horse_name: str = Field(min_length=1, max_length=80)
    horse_id: str | None = None
    follow_up_of: str | None = None
    comment: str = Field(default="", max_length=4000)
    slot_id: str = analysis.DEFAULT_SLOT_ID
    detector: str | None = None


class VisitUpdate(BaseModel):
    visit_revision: int | None = Field(default=None, ge=0, le=2**63-2, strict=True)
    horse_id: str | None = None
    horse_name: str | None = Field(default=None, min_length=1, max_length=80)
    comment: str | None = Field(default=None, max_length=4000)


def timestamp():
    return datetime.now(UTC).isoformat(timespec="seconds")


def token_hash(token):
    return hashlib.sha256(token.encode()).hexdigest()


def case_number(identifier):
    digits = identifier.removeprefix("EV-")
    if not digits.isascii() or not digits.isdecimal() or not 6 <= len(digits) <= 18:
        raise HTTPException(404, "未找到此病例")
    number = int(digits)
    if identifier != f"EV-{number:06d}":
        raise HTTPException(404, "未找到此病例")
    return number


def image_position(image_id):
    if image_id == "primary":
        return 0
    if image_id.isascii() and image_id.isdecimal() and len(image_id) <= 18 and not image_id.startswith("0"):
        return int(image_id)
    raise HTTPException(404, "未找到此影像")


def load_cases(database, owners, number=None):
    if not database.in_transaction:
        database.execute("BEGIN")
    condition, params = horses.scope(owners)
    if number is not None:
        condition += " AND number = ?"
        params += (number,)
    records = {}
    for row in database.execute(f"SELECT {CASE_FIELDS} FROM cases WHERE {condition} ORDER BY number DESC", params):
        case = dict(row)
        key = case.pop("number")
        case.update(horse_code=horses.code(case["horse_id"]), horse_history=[])
        if case["pending_detector"] is None:
            del case["pending_detector"]
        case.update(id=f"EV-{key:06d}", detections=json.loads(case["detections"]), images=[],
                    screening=json.loads(case["screening"]) if case["screening"] is not None else None,
                    empty_review_confirmed=bool(case["empty_review_confirmed"]),
                    has_image=False, filename=None, projection=None, width=None, height=None, quality_confirmed=False)
        case["report"] = {"findings": "", "conclusion": case["review_note"] or "", "author": case["reviewer"],
                          "updated_at": case["reviewed_at"], "revision": 0}
        records[key] = case
    for row in database.execute(f"""SELECT case_number, findings, conclusion, author, updated_at, revision, verdict
        FROM case_reports JOIN cases ON number=case_number WHERE {condition}""", params):
        report = dict(row)
        if report["verdict"] is None:
            del report["verdict"]
        records[report.pop("case_number")]["report"] = report
    images = {}
    for row in database.execute(f"""SELECT case_number, position, filename, projection, width, height, quality_confirmed,
        quality, metadata_reviewer, metadata_reviewed_at, metadata_revision, result
        FROM case_images LEFT JOIN image_analyses USING (case_number, position)
        JOIN cases ON number=case_number WHERE {condition} ORDER BY case_number, position""", params):
        image = dict(row)
        key = image.pop("case_number")
        case = records[key]
        position = image.pop("position")
        result = image.pop("result")
        image["quality_confirmed"] = bool(image["quality_confirmed"])
        if position == 0:
            case.update(image, has_image=True)
        if result is not None:
            image["analysis"] = json.loads(result)
        image["id"] = str(position) if position else "primary"
        image["url"] = f"/api/cases/{case['id']}/images/{image['id']}"
        image["measurements"] = []
        image["annotations"] = []
        images[key, position] = image
        case["images"].append(image)
    for row in database.execute(f"""SELECT case_number, position, id, kind, points, value, created_by,
        image_measurements.created_at FROM image_measurements JOIN cases ON number=case_number
        WHERE {condition} ORDER BY id""", params):
        mark = dict(row)
        image = images[mark.pop("case_number"), mark.pop("position")]
        mark.update(id=str(mark["id"]), points=json.loads(mark["points"]), unit="px" if mark["kind"] == "distance" else "°")
        image["measurements"].append(mark)
    for row in database.execute(f"""SELECT case_number, position, id, kind, label, points, revision,
        assist_model, assist_index,
        image_annotations.created_by, image_annotations.created_at, updated_by, updated_at
        FROM image_annotations JOIN cases ON number=case_number
        WHERE {condition} AND deleted=0 ORDER BY image_annotations.rowid""", params):
        mark = dict(row)
        image = images[mark.pop("case_number"), mark.pop("position")]
        model, index = mark.pop("assist_model"), mark.pop("assist_index")
        if index is not None:
            mark["ai_assist"] = {"candidate_index": index, "model": model}
        mark.update(source="manual", points=json.loads(mark["points"]))
        image["annotations"].append(mark)
    return [analysis.normalize(case) for case in records.values()]


def read_signed_evidence(database, number):
    row = database.execute("SELECT evidence FROM signed_reports WHERE case_number=?", (number,)).fetchone()
    return analysis.normalize(json.loads(row["evidence"])) if row else None


def original(database, number, owner, position=0):
    row = database.execute(
        """SELECT original, mime, status FROM case_images JOIN cases ON number=case_number
           WHERE number=? AND owner=? AND position=?""", (number, owner, position)
    ).fetchone()
    if row is None:
        raise HTTPException(404, "未找到此影像")
    return row


def editable_image(database, number, owner, position):
    database.execute("BEGIN IMMEDIATE")
    row = database.execute("""SELECT width, height, status, metadata_revision FROM case_images JOIN cases ON number=case_number
        WHERE number=? AND owner=? AND position=?""", (number, owner, position)).fetchone()
    if row is None:
        raise HTTPException(404, "未找到此影像")
    if row["status"] == "reviewed":
        raise HTTPException(409, "病例已复核，阅片记录只读")
    return row


def store_report(database, number, case, draft, author, *, confirmed_empty=False):
    if not case["has_image"] or case["status"] == "reviewed":
        raise HTTPException(409, "请在上传影像后、确认复核前编辑报告")
    report = case["report"]
    findings, conclusion, verdict = draft.content(report)
    if draft.revision != report["revision"]:
        raise HTTPException(409, "报告已更新，请重新读取病例后核对")
    if not (findings or conclusion or verdict or confirmed_empty):
        raise HTTPException(422, "请填写目标判定、影像所见或人工结论")
    if confirmed_empty or (findings, conclusion, verdict) != (report["findings"], report["conclusion"], report.get("verdict")):
        database.execute("""INSERT INTO case_reports(case_number,findings,conclusion,verdict,author,updated_at,revision)
            VALUES (?,?,?,?,?,?,?) ON CONFLICT(case_number) DO UPDATE SET findings=excluded.findings,
            conclusion=excluded.conclusion, author=excluded.author, updated_at=excluded.updated_at,
            verdict=excluded.verdict, revision=excluded.revision""",
                         (number, findings, conclusion, verdict, author, timestamp(), draft.revision + 1))


def review_context(case):
    # A review covers the film set, its interpretation, and the visit identity.
    keys = ("id", "slot_id", "horse_id", "horse_name", "comment", "images", "screening", "detections", "threshold", "model")
    evidence = {key: case[key] for key in keys}
    encoded = json.dumps(evidence, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(encoded.encode("utf-8")).hexdigest()


def inspect_image(payload):
    try:
        with Image.open(io.BytesIO(payload), formats=tuple(MIMES)) as image:
            if max(image.size) > 8000 or image.width * image.height > 24_000_000:
                raise HTTPException(413, "影像超过尺寸限制（最长边 8000 像素，总计 2400 万像素）")
            if getattr(image, "n_frames", 1) != 1:
                raise HTTPException(422, "请上传单帧影像")
            mime = MIMES[image.format]
            image.load()
            width, height = ImageOps.exif_transpose(image).size
            return mime, width, height
    except Image.DecompressionBombError as error:
        raise HTTPException(413, "影像超过尺寸限制") from error
    except (UnidentifiedImageError, OSError, SyntaxError, ValueError) as error:
        raise HTTPException(422, "无法读取影像，请上传完整的 PNG、JPEG 或 WebP 文件") from error


def attachment(image, projection, quality_confirmed):
    if not quality_confirmed:
        raise HTTPException(422, "请先确认影像质量")
    payload = image.file.read(MAX_BYTES + 1)
    if len(payload) > MAX_BYTES:
        raise HTTPException(413, "文件不能超过 10 MiB")
    mime, width, height = inspect_image(payload)
    filename = Path((image.filename or "影像").replace("\\", "/")).name[:255] or "影像"
    return filename, projection, 1, width, height, mime, payload


def save_attachment(database, number, owner, values, slot_id):
    inserted = database.execute("""INSERT INTO case_images(case_number,position,filename,projection,quality_confirmed,width,height,mime,original)
        SELECT number, COALESCE((SELECT MAX(position)+1 FROM case_images WHERE case_number=number), 0),
        ?, ?, ?, ?, ?, ?, ? FROM cases WHERE number=? AND owner=? AND slot_id=?""", (*values, number, owner, slot_id))
    if not inserted.rowcount:
        raise HTTPException(409, "检查项目已变更，请核对后重新上传")
    database.execute("""UPDATE cases SET status='uploaded', archived_at=NULL
        WHERE number=? AND owner=? AND status='registered'""", (number, owner))


def create_app(data_dir=None, *, research_v3=False):
    # The shipped ASGI app stays V2-only, including on machines with an old opt-in variable.
    enabled = ("v2", "v3") if research_v3 else ("v2",)
    private = "SPORT_MODEL_TEAM_DIR" in os.environ
    custom = any(key in os.environ for key in
                 ("SPORT_MODEL_USERNAME", "SPORT_MODEL_PASSWORD", "SPORT_MODEL_DISPLAY_NAME"))
    if private and custom:
        raise ValueError("私有团队模式不能同时配置单用户账号")
    if private:
        path = team.database_path() if data_dir is None else Path(data_dir) / "team.sqlite3"
    else:
        path = Path(data_dir or os.environ.get("SPORT_MODEL_DATA_DIR", ROOT / "var")) / "cases.sqlite3"
    demo_catalog, demo_files = demo_library(ROOT / "training/data/sporthorse_v2")
    demo_urls = {demo_files[item["filename"]]: item["url"] for item in demo_catalog}
    default_demo = not (private or custom)
    if private:
        accounts = None
    elif default_demo:
        accounts = {username: (username + "sportsHorse", name) for username, name in TEAM.items()}
    else:
        username = os.environ.get("SPORT_MODEL_USERNAME", "demo")
        password = os.environ.get("SPORT_MODEL_PASSWORD", "")
        display_name = os.environ.get("SPORT_MODEL_DISPLAY_NAME", "王一伊")
        if username in TEAM or username in TEAM.values() or not all((username, password, display_name)):
            raise ValueError("自定义账号名不能使用团队保留账号，且账号、密码和显示名不能为空")
        accounts = {username: (password, display_name)}
    secure_cookie = os.environ.get("SPORT_MODEL_SECURE_COOKIE") == "1"

    @contextmanager
    def connect():
        # Do not silently create an empty database when a private volume is missing.
        source = path.resolve().as_uri() + "?mode=rw" if private else path
        connection = sqlite3.connect(source, timeout=10, uri=private)
        connection.row_factory = sqlite3.Row
        connection.execute("PRAGMA foreign_keys = ON")
        try:
            with connection:
                yield connection
        finally:
            connection.close()

    @asynccontextmanager
    async def lifespan(_app):
        if private:
            if not path.is_file():
                raise ValueError("请先执行 python -m backend.team add 初始化私有团队")
        else:
            path.parent.mkdir(parents=True, exist_ok=True)
        with connect() as database:
            if private != team.is_private(database):
                raise ValueError("数据库与当前账号模式不符，请核对工作台目录")
            database.execute("PRAGMA journal_mode = WAL")
            prepare_database(database, default_demo)
        yield

    api = FastAPI(title="EQUIVISION 运动马影像工作台", lifespan=lifespan)

    @api.middleware("http")
    async def protect_api(request: Request, call_next):
        if request.url.path.startswith("/api/"):
            origin = request.headers.get("origin")
            if request.method in {"POST", "PUT", "PATCH", "DELETE"} and origin and origin != str(request.base_url).rstrip("/"):
                return JSONResponse({"detail": "仅接受同源操作"}, status_code=403)
            size = request.headers.get("content-length", "")
            if size.isdigit() and int(size) > MAX_BYTES + 65536:
                return JSONResponse({"detail": "文件不能超过 10 MiB"}, status_code=413)
        started = time.perf_counter()
        result = await call_next(request)
        result.headers["X-Content-Type-Options"] = "nosniff"
        if request.url.path.startswith("/api/"):
            result.headers["Cache-Control"] = "no-store"
        if usage.should_record(request.url.path):
            try:
                username = None
                if request.cookies.get(COOKIE):
                    try:
                        username = current_user(request).username
                    except HTTPException:
                        pass
                with connect() as database:
                    usage.record(
                        database,
                        method=request.method,
                        path=request.url.path,
                        status=result.status_code,
                        duration_ms=round((time.perf_counter() - started) * 1000),
                        ip=request.client.host if request.client else "",
                        username=username,
                        page=(request.method == "GET" and result.status_code < 400
                              and str(result.headers.get("content-type", "")).startswith("text/html")),
                    )
            except Exception:
                # Usage analytics must never break a normal response.
                pass
        return result

    def current_user(request: Request):
        token = request.cookies.get(COOKIE)
        if token:
            with connect() as database:
                params = (token_hash(token), int(time.time()))
                if private:
                    row = database.execute("""SELECT username, display_name FROM sessions
                        JOIN team_members USING (username)
                        WHERE token_hash=? AND expires>? AND enabled=1""", params).fetchone()
                    if row:
                        return Member(*row)
                else:
                    row = database.execute("SELECT username FROM sessions WHERE token_hash=? AND expires>?",
                                           params).fetchone()
                    if row and row["username"] in accounts:
                        return Member(row["username"], accounts[row["username"]][1])
        raise HTTPException(401, "请先登录工作台")

    def record_owner(identifier: str, _user: Member = Depends(current_user)):
        with connect() as database:
            query = "SELECT owner FROM cases WHERE number=?"
            if private:
                query += " AND owner IN (SELECT username FROM team_members)"
            case = database.execute(query, (case_number(identifier),)).fetchone()
        if case is None or (not private and case["owner"] not in accounts):
            raise HTTPException(404, "未找到此病例")
        return case["owner"]

    @api.get("/api/login-options")
    def login_options():
        return TEAM if default_demo else {}

    @api.get("/api/model-slots")
    def model_slots():
        return MODEL_SLOTS

    @api.get("/api/model-catalog")
    def model_catalog():
        return analysis.catalog(enabled)

    async def check_upload_slot(request: Request, slot_id: str = Form(analysis.DEFAULT_SLOT_ID)):
        # Missing fields are legacy uploads. Empty or repeated values are not.
        form = await request.form()
        supplied, keys = form.getlist("slot_id"), form.getlist("detector")
        if (supplied and supplied != [slot_id]) or len(keys) > 1:
            raise HTTPException(422, "请指定一个有效的检查项目。")
        if keys and "identifier" in request.path_params:
            raise HTTPException(422, "补充影像不能另选定位模型。")
        return analysis.resolve(slot_id, keys[0] if keys else None, enabled=enabled)

    @api.get("/samples/{filename}", include_in_schema=False)
    def public_example_film(filename: str):
        # Only these two published study films are used by the standalone public reports.
        source = demo_files.get(filename) if filename in {"XR-018.jpg", "XR-079.jpg"} else None
        if source is None or not source.is_file():
            raise HTTPException(404, "未找到此公开示例")
        return Response(source.read_bytes(), media_type="image/jpeg")

    @api.get("/api/demo-images", dependencies=[Depends(current_user)])
    def list_demo_images():
        return demo_catalog

    @api.get("/api/demo-images/{filename}", dependencies=[Depends(current_user)])
    def demo_image(filename: str):
        source = demo_files.get(filename)
        if source is None:
            raise HTTPException(404, "未找到此研究样片")
        if not source.is_file():
            raise HTTPException(404, "当前安装未包含此研究样片")
        headers = {"Content-Location": demo_urls[source]} if source in demo_urls else {}
        return Response(source.read_bytes(), headers=headers,
                        media_type="image/png" if source.suffix == ".png" else "image/jpeg")

    @api.post("/api/login")
    def login(credentials: Credentials, request: Request, response: Response):
        username = credentials.username
        now = int(time.time())
        token = secrets.token_urlsafe(32)
        with connect() as database:
            if private:
                name = team.authenticate(database, username, credentials.password)
            else:
                account = accounts.get(username)
                name = account[1] if account and secrets.compare_digest(
                    account[0].encode(), credentials.password.encode()) else None
            if not name:
                raise HTTPException(401, "账号或密码不正确")
            database.execute("DELETE FROM sessions WHERE expires <= ? OR token_hash = ?",
                             (now, token_hash(request.cookies.get(COOKIE, ""))))
            database.execute("INSERT INTO sessions VALUES (?, ?, ?)", (token_hash(token), username, now + SESSION_TTL))
        response.set_cookie(COOKIE, token, httponly=True, secure=secure_cookie, samesite="strict", max_age=SESSION_TTL)
        return {"username": username, "display_name": name}

    @api.get("/api/me")
    def me(user: Member = Depends(current_user)):
        identity = user._asdict()
        if private:
            identity["private_team"] = True
        return identity

    @api.get("/api/model-evals")
    def model_eval_runs():
        with connect() as database:
            runs = evaluation.runs(database)
        return {"latest": runs[0] if runs else None, "runs": runs}

    @api.post("/api/model-evals", status_code=201)
    def submit_model_eval(payload: ModelEvalInput):
        with connect() as database:
            return evaluation.record(database, **payload.model_dump())

    @api.get("/api/usage")
    def access_summary():
        with connect() as database:
            return usage.summary(database)

    @api.get("/evaluation", include_in_schema=False)
    def evaluation_page():
        return FileResponse(ROOT / "frontend/evaluation.html",
                            headers={"Cache-Control": "no-store"})

    @api.post("/api/logout", status_code=204)
    def logout(request: Request):
        with connect() as database:
            database.execute("DELETE FROM sessions WHERE token_hash = ?", (token_hash(request.cookies.get(COOKIE, "")),))
        response = Response(status_code=204)
        response.delete_cookie(COOKIE, httponly=True, secure=secure_cookie, samesite="strict")
        return response

    def read_case(database, number, owner):
        records = load_cases(database, (owner,), number)
        if not records:
            raise HTTPException(404, "未找到此病例")
        case = records[0]
        case["horse_history"] = horses.history(database, accounts, case["horse_id"], number)
        return case

    def create_case(database, owner, name, comment, spec, horse_id, follow_up_of):
        if not name.strip():
            raise HTTPException(422, "请填写马匹名称或编号")
        previous = case_number(follow_up_of) if follow_up_of is not None else None
        database.execute("BEGIN IMMEDIATE")
        now = timestamp()
        link = horses.resolve(database, accounts, owner, name, now, horse_id, previous)
        return database.execute("""INSERT INTO cases(owner,horse_id,horse_name,comment,created_at,slot_id,pending_detector)
            VALUES (?,?,?,?,?,?,?)""", (owner, link, name.strip(), comment.strip(), now, spec["slot_id"], spec["key"])).lastrowid

    @api.get("/api/horses", dependencies=[Depends(current_user)])
    def list_horses(q: str = ""):
        with connect() as database:
            return horses.summaries(database, accounts, q)

    @api.post("/api/visits", status_code=201)
    def visit(visit: Visit, user: Member = Depends(current_user)):
        spec = analysis.resolve(visit.slot_id, visit.detector, enabled=enabled)
        owner = user.username
        with connect() as database:
            number = create_case(database, owner, visit.horse_name, visit.comment, spec, visit.horse_id, visit.follow_up_of)
            return read_case(database, number, owner)

    @api.post("/api/cases", status_code=201)
    def upload(image: UploadFile = File(), horse_name: str = Form(min_length=1, max_length=80),
               projection: Projection = Form(), quality_confirmed: bool = Form(),
               horse_id: str | None = Form(None), follow_up_of: str | None = Form(None),
               spec: dict = Depends(check_upload_slot), user: Member = Depends(current_user)):
        values = attachment(image, projection, quality_confirmed)
        owner = user.username
        with connect() as database:
            number = create_case(database, owner, horse_name, "", spec, horse_id, follow_up_of)
            save_attachment(database, number, owner, values, spec["slot_id"])
            return read_case(database, number, owner)

    @api.get("/api/cases", dependencies=[Depends(current_user)])
    def cases():
        with connect() as database:
            return load_cases(database, accounts)

    @api.get("/api/cases/{identifier}")
    def case_detail(identifier: str, owner: str = Depends(record_owner), include_signed_evidence: bool = False):
        number = case_number(identifier)
        with connect() as database:
            case = read_case(database, number, owner)
            if include_signed_evidence:
                if case["status"] == "analyzed":
                    case["review_context"] = review_context(case)
                elif case["status"] == "reviewed":
                    case["signed_evidence"] = read_signed_evidence(database, number)
            return case

    @api.patch("/api/cases/{identifier}")
    def edit(identifier: str, update: VisitUpdate, owner: str = Depends(record_owner)):
        if update.horse_name is None and update.comment is None and update.horse_id is None:
            raise HTTPException(422, "请填写需要更新的资料")
        if update.horse_name is not None and not update.horse_name.strip():
            raise HTTPException(422, "请填写马匹名称或编号")
        number = case_number(identifier)
        if private and update.visit_revision is None:
            raise HTTPException(409, "缺少就诊记录版本，请刷新后重试")
        with connect() as database:
            database.execute("BEGIN IMMEDIATE")
            old = database.execute("SELECT horse_id, horse_name, visit_revision FROM cases WHERE number=? AND owner=?",
                                   (number, owner)).fetchone()
            if not old or (update.visit_revision is not None and update.visit_revision != old["visit_revision"]):
                raise HTTPException(409, "就诊记录已变化，请刷新后核对")
            name = (update.horse_name or old["horse_name"]).strip()
            link = old["horse_id"]
            if update.horse_id is not None:
                link = (horses.require(database, accounts, update.horse_id) if update.horse_id
                        else horses.create(database, owner, name, timestamp()))
            database.execute("""UPDATE cases SET horse_id=?, horse_name=?, comment=COALESCE(?, comment),
                visit_revision=visit_revision+1 WHERE number=?""",
                             (link, name, update.comment.strip() if update.comment is not None else None, number))
            if link != old["horse_id"]:
                horses.prune(database, old["horse_id"])
            return read_case(database, number, owner)

    @api.delete("/api/cases/{identifier}", status_code=204)
    def delete(identifier: str, owner: str = Depends(record_owner)):
        with connect() as database:
            deleted = database.execute("DELETE FROM cases WHERE number=? AND owner=? RETURNING horse_id",
                                       (case_number(identifier), owner)).fetchone()
            if not deleted:
                raise HTTPException(404, "未找到此病例")
            horses.prune(database, deleted["horse_id"])
        return Response(status_code=204)

    @api.post("/api/cases/{identifier}/archive")
    def archive(identifier: str, owner: str = Depends(record_owner)):
        number = case_number(identifier)
        with connect() as database:
            changed = database.execute("""UPDATE cases SET archived_at=COALESCE(archived_at, ?)
                WHERE number=? AND owner=? AND (archived_at IS NOT NULL OR status='reviewed'
                OR NOT EXISTS (SELECT 1 FROM case_images WHERE case_number=cases.number))""", (timestamp(), number, owner))
            case = read_case(database, number, owner)
            if not changed.rowcount:
                raise HTTPException(409, "有影像的病例须完成分析并确认人工复核后才能归档")
            return case

    @api.post("/api/cases/{identifier}/images", status_code=201)
    def add_image(identifier: str, image: UploadFile = File(), projection: Projection = Form(),
                  quality_confirmed: bool = Form(), spec: dict = Depends(check_upload_slot),
                  owner: str = Depends(record_owner)):
        number = case_number(identifier)
        values = attachment(image, projection, quality_confirmed)
        with connect() as database:
            save_attachment(database, number, owner, values, spec["slot_id"])
            return read_case(database, number, owner)

    @api.get("/api/cases/{identifier}/images/{image_id}")
    def visit_image(identifier: str, image_id: str, owner: str = Depends(record_owner)):
        with connect() as database:
            row = original(database, case_number(identifier), owner, image_position(image_id))
        return Response(row["original"], media_type=row["mime"])

    @api.patch("/api/cases/{identifier}/images/{image_id}")
    def review_image(identifier: str, image_id: str, update: ImageReview, owner: str = Depends(record_owner),
                     user: Member = Depends(current_user)):
        if update.quality is None and update.projection is None:
            raise HTTPException(422, "请选择体位或影像质量")
        number, position = case_number(identifier), image_position(image_id)
        with connect() as database:
            image = editable_image(database, number, owner, position)
            if (private or update.metadata_revision is not None) and update.metadata_revision != image["metadata_revision"]:
                raise HTTPException(409, "影像信息已变化，请刷新后核对")
            database.execute("""UPDATE case_images SET projection=COALESCE(?, projection), quality=COALESCE(?, quality),
                metadata_reviewer=?, metadata_reviewed_at=?, metadata_revision=metadata_revision+1
                WHERE case_number=? AND position=?""",
                (update.projection, update.quality, user.display_name, timestamp(), number, position))
            return read_case(database, number, owner)

    @api.post("/api/cases/{identifier}/images/{image_id}/measurements", status_code=201)
    def add_measurement(identifier: str, image_id: str, measurement: Measurement, owner: str = Depends(record_owner),
                        user: Member = Depends(current_user)):
        number, position = case_number(identifier), image_position(image_id)
        with connect() as database:
            image = editable_image(database, number, owner, position)
            value = measurement.value(image["width"], image["height"])
            points = json.dumps([p.model_dump() for p in measurement.points], allow_nan=False)
            database.execute("""INSERT INTO image_measurements(case_number,position,kind,points,value,created_by,created_at)
                VALUES (?,?,?,?,?,?,?)""", (number, position, measurement.kind, points, value, user.display_name, timestamp()))
            return read_case(database, number, owner)

    @api.delete("/api/cases/{identifier}/images/{image_id}/measurements/{measurement_id}")
    def remove_measurement(identifier: str, image_id: str, measurement_id: str, owner: str = Depends(record_owner)):
        number, position = case_number(identifier), image_position(image_id)
        with connect() as database:
            editable_image(database, number, owner, position)
            changed = database.execute("DELETE FROM image_measurements WHERE case_number=? AND position=? AND id=?",
                                       (number, position, measurement_id))
            if not changed.rowcount:
                raise HTTPException(404, "未找到此影像的测量记录")
            return read_case(database, number, owner)

    @api.put("/api/cases/{identifier}/images/{image_id}/annotations/{annotation_id}")
    def save_annotation(identifier: str, image_id: str, annotation_id: UUID, edit: annotations.AnnotationEdit,
                        owner: str = Depends(record_owner), user: Member = Depends(current_user)):
        number, position = case_number(identifier), image_position(image_id)
        with connect() as database:
            image = editable_image(database, number, owner, position)
            if "ai_assist" in edit.model_fields_set:
                films = read_case(database, number, owner)["images"]
                film = next(item for item in films if item["id"] == image_id)
                annotations.validate_assist(edit, film["analysis"])
            annotations.save(database, (number, position, str(annotation_id)), edit, image, user.display_name, timestamp())
            return read_case(database, number, owner)

    @api.delete("/api/cases/{identifier}/images/{image_id}/annotations/{annotation_id}")
    def delete_annotation(identifier: str, image_id: str, annotation_id: UUID, revision: int = Query(ge=1, le=2**63-2),
                          owner: str = Depends(record_owner), user: Member = Depends(current_user)):
        number, position = case_number(identifier), image_position(image_id)
        with connect() as database:
            editable_image(database, number, owner, position)
            annotations.remove(database, (number, position, str(annotation_id)), revision, user.display_name, timestamp())
            return read_case(database, number, owner)

    @api.get("/api/cases/{identifier}/image")
    def case_image(identifier: str, owner: str = Depends(record_owner)):
        with connect() as database:
            row = original(database, case_number(identifier), owner)
        return Response(row["original"], media_type=row["mime"])

    @api.post("/api/cases/{identifier}/analyze")
    def analyze(identifier: str, owner: str = Depends(record_owner)):
        return run_analysis(identifier, owner, None)

    @api.post("/api/cases/{identifier}/analyze/{key}")
    def analyze_with_model(identifier: str, key: str, owner: str = Depends(record_owner)):
        return run_analysis(identifier, owner, key)

    def run_analysis(identifier, owner, key):
        number = case_number(identifier)
        with connect() as database:
            case = read_case(database, number, owner)

        def originals():
            # Pixels and positions are immutable. Close each read transaction
            # before model execution so uploads and edits can proceed.
            for image in case["images"]:
                position = image_position(image["id"])
                with connect() as db:
                    pixels = original(db, number, owner, position)["original"]
                yield position, pixels

        results = analysis.analyze_images(case, originals(), key, enabled=enabled)
        with connect() as database:
            database.execute("BEGIN IMMEDIATE")
            current = read_case(database, number, owner)
            if current["status"] != "uploaded" or review_context(current) != review_context(case):
                raise HTTPException(409, "分析期间病例或影像已变化，请刷新后重新核对")
            analysis.save(database, number, owner, results)
            return read_case(database, number, owner)

    @api.put("/api/cases/{identifier}/report")
    def report_draft(identifier: str, draft: ReportDraft, owner: str = Depends(record_owner),
                     user: Member = Depends(current_user)):
        number = case_number(identifier)
        with connect() as database:
            database.execute("BEGIN IMMEDIATE")
            case = read_case(database, number, owner)
            store_report(database, number, case, draft, user.display_name)
            return read_case(database, number, owner)

    @api.post("/api/cases/{identifier}/review")
    def review(identifier: str, review: ReportConfirmation | Review, owner: str = Depends(record_owner),
               reviewer: Member = Depends(current_user)):
        number = case_number(identifier)
        with connect() as database:
            database.execute("BEGIN IMMEDIATE")
            case = read_case(database, number, owner)
            if case["status"] != "analyzed":
                raise HTTPException(409, "仅待复核病例可以提交复核")
            if review.annotation_revision != case["annotation_revision"]:
                raise HTTPException(409, "人工标注已变化，请重新打开报告并核对标注后签署")
            if (private or review.review_context is not None) and review.review_context != review_context(case):
                raise HTTPException(409, "病例或影像资料已有更新，请重新核对后签署")
            name = reviewer.display_name
            if isinstance(review, ReportConfirmation):
                findings, note, verdict = review.content(case["report"])
                empty = not (findings or note or verdict)
            else:
                if case["report"]["revision"]:
                    raise HTTPException(409, "已有结构化草稿，请核对最新报告后提交")
                note = review.note.strip()
                empty = not note
            if empty and not review.empty_review_confirmed:
                raise HTTPException(422, "复核内容为空，请再次确认留空提交")
            if isinstance(review, ReportConfirmation):
                store_report(database, number, case, review, name, confirmed_empty=empty)
            database.execute("""UPDATE cases SET status='reviewed', reviewer=?, review_note=?, reviewed_at=?,
                empty_review_confirmed=? WHERE number=? AND owner=?""", (name, note, timestamp(), empty, number, owner))
            signed = read_case(database, number, owner)
            database.execute("INSERT INTO signed_reports(case_number, evidence) VALUES (?, ?)",
                             (number, json.dumps(signed_evidence(signed), ensure_ascii=False, allow_nan=False)))
            return signed

    @api.get("/api/cases/{identifier}/report/download")
    def download_report(identifier: str, owner: str = Depends(record_owner)):
        number = case_number(identifier)
        with connect() as database:
            case = read_case(database, number, owner)
            if case["status"] != "reviewed":
                raise HTTPException(409, "请先签署复核报告")
            evidence = read_signed_evidence(database, number)
        return Response(content=report_html(evidence or case, historical=evidence is None), media_type="text/html",
                        headers={"Content-Disposition": f'attachment; filename="{identifier}-report.html"'})

    @api.get("/api/cases/{identifier}/images/{image_id}/layers/{layer}.{extension}")
    def export_layer(identifier: str, image_id: str, layer: str, extension: str, owner: str = Depends(record_owner)):
        if layer not in {"combined", "ai", "manual"} or extension not in {"png", "zip"}:
            raise HTTPException(404, "未找到此导出图层")
        number, position = case_number(identifier), image_position(image_id)
        with connect() as database:
            database.execute("BEGIN")
            source = original(database, number, owner, position)
            case = read_signed_evidence(database, number) or read_case(database, number, owner)
        image = next((im for im in case["images"] if im["id"] == image_id), None)
        if image is None:
            raise HTTPException(404, "本次签署资料中没有这张影像")
        marks = layer_export.regions(image, layer)
        if extension == "png":
            data = layer_export.overlay_png(source["original"], marks)
            mime = "image/png"
        else:
            data = layer_export.training_zip(case, image, source["original"], source["mime"], marks, layer)
            mime = "application/zip"
        disposition = "inline" if extension == "png" else "attachment"
        return Response(data, media_type=mime, headers={"Cache-Control": "private, no-store",
                        "Content-Disposition": f'{disposition}; filename="{identifier}-{image_id}-{layer}.{extension}"'})

    @api.get("/api/cases/{identifier}/images/{image_id}/annotations.png")
    def export_annotations(identifier: str, image_id: str, owner: str = Depends(record_owner)):
        number, position = case_number(identifier), image_position(image_id)
        with connect() as database:
            database.execute("BEGIN")
            pixels = original(database, number, owner, position)["original"]
            record = read_case(database, number, owner)
            selected = next(item for item in record["images"] if item["id"] == image_id)
            annotations = selected["annotations"]
        if not annotations:
            raise HTTPException(409, "此影像尚无已保存的人工标注")
        return Response(content=annotated_png(pixels, annotations), media_type="image/png", headers={
            "Cache-Control": "private, no-store",
            "Content-Disposition": f'attachment; filename="{identifier}-{image_id}-annotations.png"',
        })

    if not research_v3:
        @api.get("/static/example-reports-v3.json", include_in_schema=False)
        @api.get("/example-reports-v3.json", include_in_schema=False)
        def unpublished_reports():
            raise HTTPException(status_code=404, detail="此版本未发布")

    api.mount("/static", StaticFiles(directory=ROOT / "frontend/static"), name="assets")
    api.mount("/", StaticFiles(directory=ROOT / "frontend/static", html=True), name="workstation")
    return api


app = create_app()
