"""
SketchConnect middle server.

Current architecture (ai_sketch_mentor_design_doc.md): three scoped,
on-demand Gemini calls plus persona creation, profile CRUD, and plain
sketch CRUD, all returning structured JSON so the frontend can highlight
specific spots on the photo rather than parsing narrative text.

The Phase-0 OpenCV prototype this server used to also expose under /legacy
(deterministic perspective/value-study, no AI) has been fully superseded --
perspective lines by Gemini's real traced-line detection in
features/scene_analysis/, value-study by app/core/value_study.py -- and was
removed along with its endpoints (see parking-lot.md).
"""
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from config import ALLOWED_ORIGINS, ALLOWED_ORIGIN_REGEX, DEBUG, QUERY_LOG
from app.core.debug import DebugTrafficMiddleware
from app.core import media
# One folder per feature under app/features/ (router, service, schemas,
# prompts); shared code in app/core/.
from app.features.share import router as share
from app.features.notes import router as notes
from app.features.marks_analysis import router as marks_analysis
from app.features.persona import router as persona
from app.features.critique_agent import router as critique
from app.features.sketches import router as sketches
from app.features.profile import router as profile
from app.features.geocode import router as geocode
from app.features.kit import router as kit
from app.features.paints import router as paints
from app.features.events import router as events
from app.features.spots import router as spots
from app.features.sketchers import router as sketchers
from app.features.community import router as community

app = FastAPI(title="SketchConnect middle server")


# The bucket refused a file (app/core/storage.py): answer with the reason,
# through the CORS headers, so the app shows it instead of a generic error.
from fastapi.responses import JSONResponse  # noqa: E402
from app.core.storage import StorageError  # noqa: E402


@app.exception_handler(StorageError)
async def storage_refused(request, exc: StorageError):
    return JSONResponse(status_code=502, content={
        "detail": "The photo could not be stored. The storage bucket refused it; the server log says why."})


# Content safety (December 1, 2026): importing content_guard registers the
# text check on every save. A refused photo or text answers 422 with the
# reason; a check that could not run answers 503 ("try again").
from app.core.content_guard import ContentRejected, PhotoRemoved  # noqa: E402


@app.exception_handler(ContentRejected)
async def content_refused(request, exc: ContentRejected):
    return JSONResponse(status_code=exc.status_code, content={
        "detail": exc.message, "code": "content", "removed": isinstance(exc, PhotoRemoved)})


@app.on_event("startup")
def warm_up() -> None:
    """Best effort, in the background: fetch Supabase's signing keys and open
    database connections, all at once, so the first requests after a restart
    do not pay for the TLS handshakes (each is several round trips to the
    database region, about 0.6 s from Bangkok)."""
    import threading
    from sqlalchemy import text
    from app.core import storage
    threading.Thread(target=lambda: print(storage.describe()), daemon=True).start()
    from app.core.content_guard import load_blocked
    threading.Thread(target=load_blocked, daemon=True).start()
    from app.core.auth import warm_jwks
    from app.core.database import engine, read_engine

    def keys():
        try:
            warm_jwks()
        except Exception as exc:  # noqa: BLE001 - a warm-up must never stop the server
            print(f"warm-up: signing keys not fetched ({exc.__class__.__name__})")

    def connect(eng, held, done):
        try:
            c = eng.connect()
            c.execute(text("select 1"))
            held.append(c)
        except Exception as exc:  # noqa: BLE001
            from app.core.database import describe_db_error
            print(f"warm-up: database not reached ({describe_db_error(exc)})")
        finally:
            done.release()

    def connections():
        if engine is None:
            return
        # Reads (GET) are most requests: 4 for them, 2 for writes. Each is
        # held until all are open, so the pool keeps 6, not the same one 6 times.
        plan = [read_engine] * 4 + [engine] * 2
        held, done = [], threading.Semaphore(0)
        for eng in plan:
            threading.Thread(target=connect, args=(eng, held, done), daemon=True).start()
        for _ in plan:
            done.acquire(timeout=20)
        for c in held:
            c.close()  # back to the pool, still open

    threading.Thread(target=keys, daemon=True).start()
    threading.Thread(target=connections, daemon=True).start()
    # Every column the code needs is in the database? Named in the log, and
    # on /health (app/core/schema_check.py).
    from app.core import schema_check
    threading.Thread(target=schema_check.report, args=(engine,), daemon=True).start()
    # Then keep them alive (app/core/database.py).
    from app.core.database import keep_warm
    threading.Thread(target=keep_warm, daemon=True).start()

app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_origin_regex=ALLOWED_ORIGIN_REGEX,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Images: "/uploads/<file>" in API responses becomes a signed, expiring
# /media link for a signed-in sketcher, or a /teaser link for a visitor
# (app/core/media.py).
app.add_middleware(media.MediaLinkMiddleware)

# DEBUG=true in .env: print every browser request and every response in
# the terminal (app/core/debug.py). Added last, so it sits outermost.
if DEBUG:
    app.add_middleware(DebugTrafficMiddleware)

# QUERY_LOG=true in .env: one line per /api request with its database
# query count and time (app/core/querylog.py).
if QUERY_LOG:
    from app.core.querylog import QueryLogMiddleware
    app.add_middleware(QueryLogMiddleware)

# The uploads folder is not served as is: images go out through
# /media (signed-in sketchers) and /teaser (visitors) only.
UPLOAD_DIR = Path(__file__).resolve().parent / "uploads"
UPLOAD_DIR.mkdir(exist_ok=True)
app.include_router(media.router)
app.include_router(share.router)
app.include_router(notes.router)

app.include_router(marks_analysis.router)
app.include_router(persona.router)
app.include_router(critique.router)
app.include_router(sketches.router)
app.include_router(profile.router)
app.include_router(geocode.router)
app.include_router(kit.router)
app.include_router(paints.router)
app.include_router(events.router)
app.include_router(spots.router)
app.include_router(sketchers.router)
app.include_router(community.router)


@app.get("/health")
def health():
    """Up, and whether the database has every table and column the code
    needs (schema: ok, missing with the names, or unchecked)."""
    from app.core import schema_check
    m = schema_check.MISSING
    if m is None:
        return {"status": "ok", "schema": "unchecked"}
    if m:
        return {"status": "ok", "schema": "missing", "missing": m,
                "fix": "Run the new SQL at the end of backend/db/schema.sql in Supabase."}
    return {"status": "ok", "schema": "ok"}
