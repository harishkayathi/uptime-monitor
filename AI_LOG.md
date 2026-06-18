# AI Collaboration Log

## AI Tech Stack

| Tool | Model | Role |
|------|-------|------|
| Claude (claude.ai) | Claude Sonnet 4.6 | Primary — full-stack generation, debugging, architecture |

---

## The Prompts That Shipped It

### 1. Initial scaffold prompt

> "I need to build a full-stack uptime monitor as described in this PDF assignment. Give me the complete code: a FastAPI backend that pings registered URLs every 60 seconds and stores results in SQLite, a React frontend showing live up/down status with response times, and a docker-compose.yml to wire them together."

**What came back:** `backend/main.py` with FastAPI routes, APScheduler background job, SQLite schema; `frontend/src/App.js` with polling logic; `docker-compose.yml`.

---

### 2. Frontend design prompt

> "The frontend is functional but plain. Restyle it with a dark theme, animated status dots (pulsing green for up), a colour-coded response-time badge (green/yellow/red), a per-URL history bar showing the last 20 checks, and a top stats bar showing total / up / down counts."

**What came back:** Revised `App.js` with `URLCard`, `HistoryBar`, `StatusDot`, `ResponseTime`, and `TimeAgo` components; full `App.css` with CSS custom properties, card gradient accents, and keyframe animation.

---

### 3. Instant-ping-on-add prompt

> "When a new URL is registered via POST /urls, ping it immediately so the user sees a result right away instead of waiting up to 60 seconds."

**What came back:** Inline `httpx.get` call added inside the `add_url` endpoint after the INSERT, reusing the same try/except pattern as the scheduler job.

---

## The Course Corrections

### Problem: CORS blocked the frontend from hitting the backend

**What happened:** The React app (port 3000) was getting `No 'Access-Control-Allow-Origin'` errors when calling `localhost:8000`. Claude's first draft of `main.py` omitted the CORS middleware entirely.

**Fix prompt:**
> "The frontend gets CORS errors. Add FastAPI CORSMiddleware with allow_origins=['*'] so any local origin can reach the API."

Claude added:
```python
from fastapi.middleware.cors import CORSMiddleware
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])
```

---

### Problem: SQLite "database is locked" under concurrent writes

**What happened:** The APScheduler job and an incoming POST request occasionally collided on the SQLite file, raising `OperationalError: database is locked`.

**Fix prompt:**
> "The scheduler and API endpoints sometimes collide on SQLite writes. Add a threading.Lock around all write operations so only one writer runs at a time."

Claude introduced `db_lock = threading.Lock()` and wrapped every `INSERT`/`DELETE` block with `with db_lock:`.

---

### Problem: React app couldn't reach backend inside Docker

**What happened:** The React app was built with `REACT_APP_API_URL=http://backend:8000` (the Docker internal hostname), which only works server-side. The browser has no DNS for `backend`.

**Fix prompt:**
> "REACT_APP_API_URL can't be 'http://backend:8000' because the browser can't resolve that hostname. The frontend must call localhost:8000 from the browser. Fix the Dockerfile ENV and document that the backend must be exposed on host port 8000."

Claude updated the Dockerfile to `ENV REACT_APP_API_URL=http://localhost:8000` and confirmed `docker-compose.yml` maps `8000:8000`.
