"""Brief Desk order index: one flat, indexed row per order, so lists, counts, search and reports stay fast at
millions of orders. The full project documents stay where they are (desk_projects); this is a projection of them,
rebuilt from those documents at any time.

On Postgres it is a real table (desk_orders, plus desk_events for the activity feed) with b-tree indexes and, when the
pg_trgm extension is available, a trigram index for substring search. Elsewhere (local files, Firestore) it is SQLite:
a file next to the local store, or in memory, filled from the documents at start-up. Both run the same SQL.
"""
from __future__ import annotations

import json
import sqlite3
import threading
from pathlib import Path
from typing import Any, Iterable, Optional

COLS = ["id", "client_id", "client_name", "kam_id", "kam_name", "title", "product", "creative_type", "tier", "status",
        "stage", "due_date", "created_at", "updated_at", "submitted_at", "approved_at", "delivered_at", "total",
        "n_scripting", "n_review", "n_changes", "n_approved", "n_production", "n_delivered", "revisions",
        "handoff", "search", "deleted"]
INTS = {"total", "n_scripting", "n_review", "n_changes", "n_approved", "n_production", "n_delivered", "revisions", "deleted"}

# One stage per order, in workflow order. Used for the stat strip, filters and the "move" bulk action.
STAGES = ["draft", "needs_info", "scripting", "review", "changes", "ready", "production", "delivered"]

DDL = [
    """CREATE TABLE IF NOT EXISTS desk_orders (
        id text PRIMARY KEY, client_id text, client_name text, kam_id text, kam_name text, title text, product text,
        creative_type text, tier text, status text, stage text, due_date text, created_at text, updated_at text,
        submitted_at text, approved_at text, delivered_at text, total integer, n_scripting integer, n_review integer,
        n_changes integer, n_approved integer, n_production integer, n_delivered integer, revisions integer,
        handoff text, search text, deleted integer)""",
    "CREATE INDEX IF NOT EXISTS desk_orders_stage ON desk_orders (deleted, stage, updated_at)",
    "CREATE INDEX IF NOT EXISTS desk_orders_updated ON desk_orders (deleted, updated_at)",
    "CREATE INDEX IF NOT EXISTS desk_orders_client ON desk_orders (client_id, updated_at)",
    "CREATE INDEX IF NOT EXISTS desk_orders_kam ON desk_orders (kam_id, updated_at)",
    "CREATE INDEX IF NOT EXISTS desk_orders_due ON desk_orders (deleted, due_date)",
    "CREATE INDEX IF NOT EXISTS desk_orders_created ON desk_orders (created_at)",
    """CREATE TABLE IF NOT EXISTS desk_events (
        seq {serial}, at text, project_id text, client_id text, title text, who text, role text, text text,
        client_visible integer)""",
    "CREATE INDEX IF NOT EXISTS desk_events_at ON desk_events (at)",
    "CREATE INDEX IF NOT EXISTS desk_events_project ON desk_events (project_id, at)",
]


def stage_of(p: dict) -> str:
    st = p.get("status")
    if st in ("draft", "needs_info"):
        return st
    slots = p.get("slots", [])
    if not slots:
        return "scripting"
    has = lambda k: any(s["status"] == k for s in slots)
    if has("changes_requested"):
        return "changes"
    if has("client_review"):
        return "review"
    if has("scripting"):
        return "scripting"
    prod = [(s.get("production") or {}).get("status") for s in slots]
    if all(x == "delivered" for x in prod):
        return "delivered"
    if any(x and x not in ("ready", "delivered") for x in prod):
        return "production"
    return "ready"


def row_of(p: dict, client_name: str = "", kam_name: str = "") -> dict:
    slots = p.get("slots", [])
    count = lambda k: sum(1 for s in slots if s["status"] == k)
    prod = [(s.get("production") or {}) for s in slots if s.get("production")]
    approved = sorted(s.get("approved_at", "") for s in slots if s.get("approved_at"))
    delivered = [x for x in prod if x.get("status") == "delivered"]
    dates = sorted(h.get("at", "") for x in delivered for h in x.get("history", []) if h.get("status") == "delivered")
    revisions = sum(1 for c in p.get("comments", []) if c.get("kind") == "changes")
    handoffs = [(s.get("handoff") or {}).get("status", "") for s in slots if s["status"] == "approved"]
    product = str((p.get("brief") or {}).get("product_name") or "")
    r = {
        "id": p["id"], "client_id": p.get("client_id", ""), "client_name": client_name, "kam_id": p.get("kam_id", ""),
        "kam_name": kam_name, "title": p.get("title", ""), "product": product, "creative_type": p.get("creative_type", ""),
        "tier": p.get("tier", ""), "status": p.get("status", ""), "stage": stage_of(p), "due_date": p.get("due_date", "") or "",
        "created_at": p.get("created_at", ""), "updated_at": p.get("updated_at", ""), "submitted_at": p.get("submitted_at", "") or "",
        "approved_at": approved[0] if approved else "", "delivered_at": dates[-1] if dates and len(delivered) == len(slots) else "",
        "total": len(slots), "n_scripting": count("scripting"), "n_review": count("client_review"),
        "n_changes": count("changes_requested"), "n_approved": count("approved"),
        "n_production": sum(1 for x in prod if x.get("status") not in ("delivered",)), "n_delivered": len(delivered),
        "revisions": revisions,
        "handoff": "failed" if "failed" in handoffs else "pending" if "pending" in handoffs else "sent" if handoffs and all(h == "sent" for h in handoffs) else "",
        "deleted": 1 if p.get("deleted") else 0,
    }
    r["search"] = " ".join([r["title"], product, client_name, kam_name, p["id"]]).lower()
    return r


class OrderIndex:
    """Same SQL on SQLite and Postgres. `?` placeholders are rewritten for Postgres."""

    def __init__(self, store):
        self.pg = getattr(store, "pool", None)
        self.lock = threading.RLock()
        if self.pg is None:
            root = getattr(store, "root", None)
            path = str(Path(root) / "desk" / "index.sqlite") if root else ":memory:"
            if root:
                (Path(root) / "desk").mkdir(parents=True, exist_ok=True)
            self.db = sqlite3.connect(path, check_same_thread=False)
            self.db.row_factory = sqlite3.Row
        for stmt in DDL:
            self._exec(stmt.replace("{serial}", "bigserial PRIMARY KEY" if self.pg else "INTEGER PRIMARY KEY AUTOINCREMENT"))
        if self.pg:
            try:  # substring search on a million rows; skipped quietly where the extension can't be created
                self._exec("CREATE EXTENSION IF NOT EXISTS pg_trgm")
                self._exec("CREATE INDEX IF NOT EXISTS desk_orders_search ON desk_orders USING gin (search gin_trgm_ops)")
            except Exception:  # noqa: BLE001
                pass

    # ---------------------------------------------------------------- plumbing
    def _sql(self, q: str) -> str:
        return q.replace("?", "%s") if self.pg else q

    def _exec(self, q: str, args: Iterable[Any] = ()) -> None:
        if self.pg:
            with self.pg.connection() as c:
                c.execute(self._sql(q), tuple(args))
        else:
            with self.lock:
                self.db.execute(q, tuple(args))
                self.db.commit()

    def _all(self, q: str, args: Iterable[Any] = ()) -> list[dict]:
        if self.pg:
            with self.pg.connection() as c:
                cur = c.execute(self._sql(q), tuple(args))
                names = [d.name for d in cur.description]
                return [dict(zip(names, r)) for r in cur.fetchall()]
        with self.lock:
            return [dict(r) for r in self.db.execute(q, tuple(args)).fetchall()]

    # ---------------------------------------------------------------- writes
    def upsert(self, row: dict) -> None:
        cols = ", ".join(COLS)
        marks = ", ".join("?" for _ in COLS)
        sets = ", ".join(f"{c} = excluded.{c}" for c in COLS if c != "id")
        self._exec(f"INSERT INTO desk_orders ({cols}) VALUES ({marks}) ON CONFLICT (id) DO UPDATE SET {sets}",
                   [row.get(c, 0 if c in INTS else "") for c in COLS])

    def rename_client(self, client_id: str, name: str) -> None:
        self._exec("UPDATE desk_orders SET client_name = ?, search = ? || ' ' || title || ' ' || product || ' ' || kam_name || ' ' || id "
                    "WHERE client_id = ?", [name, name.lower(), client_id])

    def add_event(self, p: dict, e: dict) -> None:
        self._exec("INSERT INTO desk_events (at, project_id, client_id, title, who, role, text, client_visible) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                   [e.get("at", ""), p["id"], p.get("client_id", ""), p.get("title", ""), e.get("who", ""), e.get("role", ""),
                    e.get("text", ""), 1 if e.get("client") else 0])

    def count(self) -> int:
        return int(self._all("SELECT COUNT(*) AS n FROM desk_orders")[0]["n"])

    # ---------------------------------------------------------------- reads
    def _where(self, f: dict, skip_stage: bool = False) -> tuple[str, list]:
        w, a = ["deleted = 0"], []
        if f.get("client_id"):
            w.append("client_id = ?"); a.append(f["client_id"])
        if f.get("kam_id"):
            w.append("kam_id = ?"); a.append(f["kam_id"])
        if f.get("type"):
            w.append("creative_type = ?"); a.append(f["type"])
        if f.get("q"):
            w.append("search LIKE ?"); a.append("%" + f["q"].lower().replace("%", "").replace("_", "") + "%")
        if f.get("stages") and not skip_stage:
            w.append("stage IN (" + ", ".join("?" for _ in f["stages"]) + ")"); a.extend(f["stages"])
        if f.get("visible_to_client"):
            w.append("status <> 'draft'")
        due, today, week_end = f.get("due"), f.get("today", ""), f.get("week_end", "")
        if due == "overdue":
            w.append("due_date <> '' AND due_date < ? AND stage <> 'delivered'"); a.append(today)
        elif due == "week":
            w.append("due_date >= ? AND due_date <= ? AND stage <> 'delivered'"); a.extend([today, week_end])
        elif due == "none":
            w.append("due_date = ''")
        if f.get("handoff"):
            w.append("handoff = ?"); a.append(f["handoff"])
        return " AND ".join(w), a

    SORTS = {"updated": "updated_at", "created": "created_at", "due": "due_date", "title": "title",
             "client": "client_name", "stage": "stage", "kam": "kam_name"}

    def query(self, f: dict, page: int = 1, size: int = 50, sort: str = "updated", desc: bool = True) -> dict:
        where, args = self._where(f)
        col = self.SORTS.get(sort, "updated_at")
        order = f"{col} {'DESC' if desc else 'ASC'}, id DESC"
        if col == "due_date":  # orders without a date go last either way
            order = f"(due_date = '') ASC, due_date {'DESC' if desc else 'ASC'}, id DESC"
        size = max(1, min(200, size))
        page = max(1, page)
        rows = self._all(f"SELECT * FROM desk_orders WHERE {where} ORDER BY {order} LIMIT ? OFFSET ?", [*args, size, (page - 1) * size])
        total = int(self._all(f"SELECT COUNT(*) AS n FROM desk_orders WHERE {where}", args)[0]["n"])
        w2, a2 = self._where(f, skip_stage=True)
        counts = {r["stage"]: int(r["n"]) for r in self._all(f"SELECT stage, COUNT(*) AS n FROM desk_orders WHERE {w2} GROUP BY stage", a2)}
        return {"items": rows, "total": total, "page": page, "size": size, "counts": counts}

    def ids(self, f: dict, limit: int = 100_000) -> list[str]:
        where, args = self._where(f)
        return [r["id"] for r in self._all(f"SELECT id FROM desk_orders WHERE {where} ORDER BY updated_at DESC LIMIT ?", [*args, limit])]

    def rows(self, f: dict, limit: int = 100_000) -> list[dict]:
        where, args = self._where(f)
        return self._all(f"SELECT * FROM desk_orders WHERE {where} ORDER BY updated_at DESC LIMIT ?", [*args, limit])

    def events(self, f: dict, before: str = "", limit: int = 50) -> list[dict]:
        w, a = [], []
        if f.get("project_id"):
            w.append("project_id = ?"); a.append(f["project_id"])
        if f.get("client_id"):
            w.append("client_id = ?"); a.append(f["client_id"])
        if f.get("client_only"):
            w.append("client_visible = 1")
        if f.get("q"):
            w.append("LOWER(title || ' ' || who || ' ' || text) LIKE ?"); a.append("%" + f["q"].lower() + "%")
        if before:
            w.append("at < ?"); a.append(before)
        q = "SELECT at, project_id, title, who, role, text FROM desk_events"
        if w:
            q += " WHERE " + " AND ".join(w)
        return self._all(q + " ORDER BY at DESC LIMIT ?", [*a, max(1, min(200, limit))])

    def client_counts(self) -> dict:
        """Orders per client, open ones and ones waiting on the client, in one grouped query."""
        rows = self._all("SELECT client_id, COUNT(*) AS n, "
                         "SUM(CASE WHEN stage NOT IN ('delivered','draft') THEN 1 ELSE 0 END) AS open, "
                         "SUM(CASE WHEN stage = 'review' THEN 1 ELSE 0 END) AS review, MAX(updated_at) AS last "
                         "FROM desk_orders WHERE deleted = 0 GROUP BY client_id")
        return {r["client_id"]: {"orders": int(r["n"]), "open": int(r["open"] or 0), "review": int(r["review"] or 0), "last": r["last"] or ""} for r in rows}

    def report(self, since: str) -> dict:
        """Real numbers only: what was requested, approved and delivered, and how long it took."""
        day = lambda col: self._all(f"SELECT SUBSTR({col}, 1, 10) AS d, COUNT(*) AS n FROM desk_orders "
                                    f"WHERE deleted = 0 AND {col} >= ? GROUP BY SUBSTR({col}, 1, 10)", [since])
        per = {"requested": day("created_at"), "approved": day("approved_at"), "delivered": day("delivered_at")}
        timing = self._all("SELECT submitted_at, approved_at, revisions FROM desk_orders WHERE deleted = 0 AND approved_at >= ? AND submitted_at <> ''", [since])
        group = lambda col: self._all(
            f"SELECT {col} AS k, COUNT(*) AS n, SUM(CASE WHEN approved_at <> '' THEN 1 ELSE 0 END) AS approved, "
            f"SUM(CASE WHEN stage = 'delivered' THEN 1 ELSE 0 END) AS delivered, SUM(revisions) AS revisions "
            f"FROM desk_orders WHERE deleted = 0 AND created_at >= ? GROUP BY {col} ORDER BY n DESC LIMIT 12", [since])
        stages = {r["stage"]: int(r["n"]) for r in self._all("SELECT stage, COUNT(*) AS n FROM desk_orders WHERE deleted = 0 GROUP BY stage")}
        return {"per_day": per, "timing": timing, "by_client": group("client_name"), "by_type": group("creative_type"),
                "by_kam": group("kam_name"), "stages": stages}


def get_index(store) -> OrderIndex:
    """One index per store (tests swap stores), filled from the documents the first time it is used."""
    idx = getattr(store, "_desk_index", None)
    if idx is None:
        idx = OrderIndex(store)
        store._desk_index = idx
        if idx.count() == 0:
            rebuild(store, idx)
    return idx


def rebuild(store, idx: Optional[OrderIndex] = None) -> int:
    idx = idx or get_index(store)
    clients = {c["id"]: c.get("name", "") for c in store.list_docs("clients")}
    users = {u["id"]: u.get("name", "") for u in store.list_docs("users")}
    n = 0
    for p in store.list_docs("projects"):
        idx.upsert(row_of(p, clients.get(p.get("client_id", ""), ""), users.get(p.get("kam_id", ""), "")))
        n += 1
        if not idx.events({"project_id": p["id"]}, limit=1):
            for e in p.get("activity", []):
                idx.add_event(p, e)
    return n


def dumps(x: Any) -> str:
    return json.dumps(x)
