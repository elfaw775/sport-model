"""Workspace-scoped horse identity. Callers own the visit's transaction."""

from uuid import uuid4

from fastapi import HTTPException


def prepare(db):
    db.execute("""CREATE TABLE IF NOT EXISTS horses (
        id TEXT PRIMARY KEY, owner TEXT NOT NULL, name TEXT NOT NULL, created_at TEXT NOT NULL)""")
    db.execute("CREATE INDEX IF NOT EXISTS horses_owner ON horses(owner, created_at)")
    if "horse_id" not in {row["name"] for row in db.execute("PRAGMA table_info(cases)")}:
        db.execute("ALTER TABLE cases ADD COLUMN horse_id TEXT REFERENCES horses(id)")
    db.execute("CREATE INDEX IF NOT EXISTS cases_horse ON cases(horse_id, number)")


def code(horse_id):
    return "H-" + horse_id.replace("-", "")[:6].upper() if horse_id else None


def scope(owners, field="owner"):
    if owners is None:
        # Private teams retain the history of members who have left.
        return f"{field} IN (SELECT username FROM team_members)", ()
    return f"{field} IN (" + ",".join("?" for _ in owners) + ")", tuple(owners)


def create(db, owner, name, now):
    horse_id = str(uuid4())
    db.execute("INSERT INTO horses(id, owner, name, created_at) VALUES (?,?,?,?)",
               (horse_id, owner, name.strip(), now))
    return horse_id


def require(db, owners, horse_id):
    visible, args = scope(owners)
    if not db.execute(f"SELECT 1 FROM horses WHERE id=? AND {visible}", (horse_id, *args)).fetchone():
        raise HTTPException(404, "未找到此马匹档案")
    return horse_id


def resolve(db, owners, owner, name, now, horse_id, previous_number):
    if horse_id is not None:
        if previous_number is not None:
            raise HTTPException(422, "请只指定马匹档案或复查来源之一")
        return require(db, owners, horse_id)
    if previous_number is None:
        return create(db, owner, name, now)
    visible, args = scope(owners)
    previous = db.execute(f"SELECT horse_id, horse_name FROM cases WHERE number=? AND {visible}",
                          (previous_number, *args)).fetchone()
    if not previous:
        raise HTTPException(404, "未找到复查来源病例")
    if previous["horse_id"]:
        return require(db, owners, previous["horse_id"])
    # Only an explicit follow-up links an old, unassigned visit. Never match by name.
    horse_id = create(db, owner, previous["horse_name"], now)
    db.execute("UPDATE cases SET horse_id=?, visit_revision=visit_revision+1 WHERE number=?",
               (horse_id, previous_number))
    return horse_id


def prune(db, horse_id):
    if horse_id:
        db.execute("DELETE FROM horses WHERE id=? AND NOT EXISTS (SELECT 1 FROM cases WHERE horse_id=?)",
                   (horse_id, horse_id))


def summaries(db, owners, query):
    visible, args = scope(owners, "c.owner")
    permitted, horse_args = scope(owners, "h.owner")
    rows = db.execute(f"""SELECT h.id, h.name, h.created_at, c.number, c.slot_id, c.created_at AS visit_at,
        c.status, r.verdict FROM horses h JOIN cases c ON c.horse_id=h.id
        LEFT JOIN case_reports r ON r.case_number=c.number
        WHERE {visible} AND {permitted} ORDER BY c.created_at DESC, c.number DESC""", args + horse_args)
    result = {}
    term = query.strip().casefold()
    for row in rows:
        key = row["id"]
        if key not in result:
            short = code(key)
            if term not in row["name"].casefold() and term not in short.casefold():
                continue
            result[key] = dict(id=key, name=row["name"], code=short, created_at=row["created_at"],
                               visit_count=0, last_visit_at=row["visit_at"], last_case_id=f"EV-{row['number']:06d}",
                               last_slot_id=row["slot_id"])
        entry = result[key]
        entry["visit_count"] += 1
        if row["status"] == "reviewed":
            entry.setdefault("last_verdict", row["verdict"])
    for entry in result.values():
        entry.setdefault("last_verdict", None)
    return list(result.values())


def history(db, owners, horse_id, number):
    if not horse_id:
        return []
    visible, args = scope(owners, "c.owner")
    rows = db.execute(f"""SELECT c.number, c.created_at, c.status, c.slot_id, c.horse_name, c.archived_at,
        c.reviewed_at, CASE WHEN c.status='reviewed' THEN r.verdict END AS verdict, i.projection AS primary_projection
        FROM cases c LEFT JOIN case_reports r ON r.case_number=c.number
        LEFT JOIN case_images i ON i.case_number=c.number AND i.position=0
        WHERE c.horse_id=? AND c.number<>? AND {visible} ORDER BY c.created_at DESC, c.number DESC""",
                      (horse_id, number, *args))
    result = []
    for row in rows:
        item = dict(row)
        identifier = f"EV-{item.pop('number'):06d}"
        url = f"/api/cases/{identifier}/images/primary" if item["primary_projection"] else None
        result.append(dict(item, id=identifier, primary_image_url=url))
    return result
