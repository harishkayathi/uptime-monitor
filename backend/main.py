from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, HttpUrl
from apscheduler.schedulers.background import BackgroundScheduler
import httpx
import sqlite3
import time
from datetime import datetime
from contextlib import asynccontextmanager
import threading

DB_PATH = "/app/data/uptime.db"
db_lock = threading.Lock()


def get_db():
    conn = sqlite3.connect(DB_PATH, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    return conn


def init_db():
    with get_db() as conn:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS urls (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                url TEXT UNIQUE NOT NULL,
                label TEXT,
                created_at TEXT DEFAULT (datetime('now'))
            )
        """)
        conn.execute("""
            CREATE TABLE IF NOT EXISTS checks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                url_id INTEGER NOT NULL,
                status TEXT NOT NULL,
                status_code INTEGER,
                response_time_ms REAL,
                checked_at TEXT DEFAULT (datetime('now')),
                FOREIGN KEY (url_id) REFERENCES urls(id)
            )
        """)
        conn.commit()


def ping_all_urls():
    with db_lock:
        conn = get_db()
        try:
            rows = conn.execute("SELECT id, url FROM urls").fetchall()
            for row in rows:
                url_id, url = row["id"], row["url"]
                try:
                    start = time.time()
                    resp = httpx.get(url, timeout=10, follow_redirects=True)
                    elapsed = (time.time() - start) * 1000
                    status = "up" if resp.status_code < 400 else "down"
                    status_code = resp.status_code
                except Exception:
                    elapsed = None
                    status = "down"
                    status_code = None

                conn.execute(
                    "INSERT INTO checks (url_id, status, status_code, response_time_ms) VALUES (?, ?, ?, ?)",
                    (url_id, status, status_code, elapsed),
                )
            conn.commit()
        finally:
            conn.close()


scheduler = BackgroundScheduler()


@asynccontextmanager
async def lifespan(app: FastAPI):
    import os
    os.makedirs("/app/data", exist_ok=True)
    init_db()
    ping_all_urls()
    scheduler.add_job(ping_all_urls, "interval", seconds=60, id="ping_job")
    scheduler.start()
    yield
    scheduler.shutdown()


app = FastAPI(title="Uptime Monitor API", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


class URLIn(BaseModel):
    url: HttpUrl
    label: str = ""


@app.get("/health")
def health():
    return {"status": "ok"}


@app.post("/urls", status_code=201)
def add_url(payload: URLIn):
    url_str = str(payload.url)
    with db_lock:
        conn = get_db()
        try:
            conn.execute(
                "INSERT INTO urls (url, label) VALUES (?, ?)",
                (url_str, payload.label or url_str),
            )
            conn.commit()
            row = conn.execute(
                "SELECT * FROM urls WHERE url = ?", (url_str,)
            ).fetchone()
            # Immediately ping the new URL
            try:
                start = time.time()
                resp = httpx.get(url_str, timeout=10, follow_redirects=True)
                elapsed = (time.time() - start) * 1000
                status = "up" if resp.status_code < 400 else "down"
                status_code = resp.status_code
            except Exception:
                elapsed = None
                status = "down"
                status_code = None

            conn.execute(
                "INSERT INTO checks (url_id, status, status_code, response_time_ms) VALUES (?, ?, ?, ?)",
                (row["id"], status, status_code, elapsed),
            )
            conn.commit()
            return {"id": row["id"], "url": row["url"], "label": row["label"]}
        except sqlite3.IntegrityError:
            raise HTTPException(status_code=409, detail="URL already registered")
        finally:
            conn.close()


@app.get("/urls")
def list_urls():
    conn = get_db()
    try:
        rows = conn.execute("SELECT * FROM urls ORDER BY id DESC").fetchall()
        result = []
        for row in rows:
            latest = conn.execute(
                """SELECT status, status_code, response_time_ms, checked_at
                   FROM checks WHERE url_id = ?
                   ORDER BY checked_at DESC LIMIT 1""",
                (row["id"],),
            ).fetchone()
            result.append({
                "id": row["id"],
                "url": row["url"],
                "label": row["label"],
                "created_at": row["created_at"],
                "latest_check": dict(latest) if latest else None,
            })
        return result
    finally:
        conn.close()


@app.get("/urls/{url_id}/history")
def url_history(url_id: int, limit: int = 20):
    conn = get_db()
    try:
        url_row = conn.execute("SELECT * FROM urls WHERE id = ?", (url_id,)).fetchone()
        if not url_row:
            raise HTTPException(status_code=404, detail="URL not found")
        checks = conn.execute(
            """SELECT status, status_code, response_time_ms, checked_at
               FROM checks WHERE url_id = ?
               ORDER BY checked_at DESC LIMIT ?""",
            (url_id, limit),
        ).fetchall()
        return {
            "url": dict(url_row),
            "checks": [dict(c) for c in checks],
        }
    finally:
        conn.close()


@app.delete("/urls/{url_id}", status_code=204)
def delete_url(url_id: int):
    with db_lock:
        conn = get_db()
        try:
            conn.execute("DELETE FROM checks WHERE url_id = ?", (url_id,))
            result = conn.execute("DELETE FROM urls WHERE id = ?", (url_id,))
            conn.commit()
            if result.rowcount == 0:
                raise HTTPException(status_code=404, detail="URL not found")
        finally:
            conn.close()


@app.post("/ping-now")
def ping_now():
    ping_all_urls()
    return {"message": "Ping triggered"}
