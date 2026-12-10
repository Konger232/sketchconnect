"""
The plan read (design doc, items 25 and 56): one AI call for the scene and
the sketcher's plan, run in the background.

POST /api/sketches/{id}/read-plan answers at once and reads after the
response, like the critique (critique_agent/router.py). Capture calls it on
Done, and when Tips opens on a plan not yet read. GET /api/sketches/{id}
carries plan_status and, when done, the plan. Until November 27, 2026 the
background ran two routes, POST /api/scene-analysis and then
POST /api/marks-analysis; both are gone.

HTTP layer only: auth, the cache, loading the photo, saving the scene facts
and the title on the sketch. The call itself is in service.py; the prompt
is in prompts/plan_read.md.

Cache: the result is stored in sketch.cached_scene_analysis, the scene at
the top and the plan read under "marks_analysis", with service.fingerprint
(photo, crop, strokes, media). A read with the same fingerprint costs no AI
call.
"""

from datetime import datetime, timezone

import logging

from fastapi import APIRouter, BackgroundTasks, Depends, Form, HTTPException
from starlette.concurrency import run_in_threadpool
# The AI call and the photo load run in a worker thread (run_in_threadpool),
# so the server keeps answering while the AI reads.
from fastapi.responses import HTMLResponse
import pillow_heif
from sqlalchemy.orm import Session

from config import COACHING_MAX_DIMENSION, DEBUG
from app.features.marks_analysis import debug_report, plan_read
from app.core.auth import get_current_sketcher_id
from app.core.database import SessionLocal, get_db
from app.core.models import Sketch
from app.core import content_guard, storage
from app.core import ai_limits
from app.features.marks_analysis import service

pillow_heif.register_heif_opener()

router = APIRouter(prefix="/api", tags=["marks-analysis"])


def _save_media(db: Session, sketch: Sketch, picks: list[str]) -> None:
    """The media card's picks (design doc, item 25), kept with the answers
    as one entry with key "media", so the critique and the next sketch's
    card can read them. Part of the cache fingerprint: the tips follow them."""
    picks = plan_read.clean_media(picks)
    if picks == service.media_of(sketch) and any(c.get("key") == "media" for c in sketch.session_choices or []):
        return
    entry = {"key": "media", "prompt": "What do you draw with?",
             "response": ", ".join(plan_read.MEDIA_NAMES[k] for k in picks) or "Not set",
             "media": picks, "answered_at": datetime.now(timezone.utc).isoformat()}
    # A new list, so SQLAlchemy sees the JSON column change.
    sketch.session_choices = [c for c in sketch.session_choices or [] if c.get("key") != "media"] + [entry]
    db.commit()

@router.put("/sketches/{sketch_id}/media")
async def save_media(
    sketch_id: str,
    media: str = Form(""),
    db: Session = Depends(get_db),
    sketcher_id: str = Depends(get_current_sketcher_id),
):
    """What the sketcher draws with, saved as they pick (Capture's More,
    November 27, 2026), not only with a plan read. Allowed at any stage,
    like the details: it describes the sketch. The next read follows it."""
    sketch = db.query(Sketch).filter(Sketch.id == sketch_id, Sketch.sketcher_id == sketcher_id).first()
    if sketch is None:
        raise HTTPException(404, "Sketch not found")
    _save_media(db, sketch, [m.strip() for m in media.split(",") if m.strip()])
    return {"media": service.media_of(sketch)}


logger = logging.getLogger(__name__)


async def read_now(db: Session, sketch: Sketch) -> bool:
    """Read the scene and the plan, unless the cache already matches.
    False when the sketch changed while the call ran: the result was for
    the old plan and was not saved."""
    fingerprint = service.fingerprint(sketch)
    if (sketch.cached_scene_analysis or {}).get("fingerprint") == fingerprint:
        return True
    if not sketch.reference_image_url:
        raise ValueError("This sketch has no reference photo on file")
    # The backstop: no photo reaches the AI unchecked.
    await run_in_threadpool(content_guard.require_clean, db, [sketch.reference_image_url], sketch.sketcher_id)
    photo = (await run_in_threadpool(storage.open_image, sketch.reference_image_url)).convert("RGB")
    photo = service.resize_if_needed(photo)
    # The plan image is drawn on the photo already loaded, at coaching size.
    plan = await run_in_threadpool(service.build_plan, sketch, service.resize_if_needed(photo, COACHING_MAX_DIMENSION))
    result, raw_text = await run_in_threadpool(service.analyze, photo, sketch, plan)
    ai_limits.count(db, sketch.sketcher_id, "ideas")  # a paid call, whatever happens next
    result["fingerprint"] = fingerprint

    # The sketcher may have changed the photo, crop, strokes or media while
    # the call ran. Then this read is for the old plan: the next Done reads
    # the new one.
    db.refresh(sketch)
    if service.fingerprint(sketch) != fingerprint:
        return False
    # Fill a missing title from the AI's suggestion, so the sketch isn't
    # "Untitled sketch" on the home feed. Never overwrites one.
    if result["suggested_title"] and not sketch.title:
        sketch.title = result["suggested_title"][:150]
    sketch.scene_type = result["scene_type"]
    # A new dict: SQLAlchemy doesn't see in-place edits to a JSON column.
    sketch.cached_scene_analysis = result
    db.commit()

    if DEBUG and raw_text is not None:
        # One HTML page per call: images, strokes in order, the prompt,
        # Gemini's answer and the card it became (debug_report.py).
        try:
            cleaned = result["marks_analysis"]["cleaned"]
            original = None
            try:
                src = sketch.original_image_url or sketch.reference_image_url
                original = storage.open_image(src).convert("RGB")
                original.thumbnail((1200, 1200))
            except Exception:
                original = None  # missing file: the report says "(none)"
            path = debug_report.write_report(
                sketch, photo, plan, service.build_prompt(plan, service.media_of(sketch)), raw_text, cleaned,
                service.assemble(cleaned, sketch, result, plan.selected_ids), service.ANALYSIS_VERSION, original)
            print(f"[plan_read] report: {path}")
        except Exception as exc:  # a report must never break the read
            print(f"[plan_read] report failed: {exc}")
    return True


# One read per sketch at a time (QA CAP-07, November 27, 2026). Opening
# Tips and then tapping Done asked twice, and both reads paid for the AI.
# A request while a read runs is noted in _again, and the read runs once
# more when it ends: free when nothing changed (the cache), and current
# when the sketcher changed the plan meanwhile. In memory: the server runs
# one instance (Cloud Run --max-instances 1).
_reading: set[str] = set()
_again: set[str] = set()


# A read whose plan changed while it ran (QA, November 27, 2026) reads
# again, at most this many times in all; then the read counts as failed
# and Tips offers Try again.
MAX_READS = 3


async def _read_plan_in_background(sketch_id: str) -> None:
    try:
        for _ in range(MAX_READS):
            _again.discard(sketch_id)
            status = await _read_once(sketch_id)
            if status != "stale" and sketch_id not in _again:
                break
        if status == "stale":
            status = "failed"
        # plan_status stays pending until the last read ends.
        db = SessionLocal()
        try:
            sketch = db.query(Sketch).filter(Sketch.id == sketch_id).first()
            if sketch is not None:  # None: deleted meanwhile
                sketch.plan_status = status
                db.commit()
        finally:
            db.close()
    finally:
        _reading.discard(sketch_id)
        _again.discard(sketch_id)


async def _read_once(sketch_id: str) -> str:
    """One read: "done", "failed", or "stale" when the sketch changed while
    it ran."""
    db = SessionLocal()
    try:
        sketch = db.query(Sketch).filter(Sketch.id == sketch_id).first()
        if sketch is None:  # deleted meanwhile
            return "failed"
        return "done" if await read_now(db, sketch) else "stale"
    except Exception:
        logger.exception("Plan read failed for sketch %s", sketch_id)
        db.rollback()
        return "failed"
    finally:
        db.close()


@router.post("/sketches/{sketch_id}/read-plan")
async def read_plan(
    sketch_id: str,
    background_tasks: BackgroundTasks,
    # The media picks, comma-separated keys (plan_read.MEDIA). Omitted, the
    # saved picks stand.
    media: str | None = Form(None),
    db: Session = Depends(get_db),
    sketcher_id: str = Depends(get_current_sketcher_id),
):
    """Start reading the scene and the plan. Returns right away."""
    sketch = db.query(Sketch).filter(Sketch.id == sketch_id, Sketch.sketcher_id == sketcher_id).first()
    if sketch is None:
        raise HTTPException(404, "Sketch not found")
    if sketch.final_sketch_url:
        raise HTTPException(409, "The plan is locked once the final sketch is in.")
    # Done: the photo's check, started when it was stored, must have passed
    # before the AI sees it (content_guard.py). Refused: Done says why.
    from app.features.sketches.router import check_capture_photo
    await run_in_threadpool(check_capture_photo, db, sketch, sketcher_id)
    if media is not None:
        _save_media(db, sketch, [m.strip() for m in media.split(",") if m.strip()])
    # Today's limit, only when this read will call the AI (not the cache).
    if (sketch.cached_scene_analysis or {}).get("fingerprint") != service.fingerprint(sketch):
        ai_limits.require(db, sketcher_id, "ideas")
    sketch.plan_status = "pending"
    db.commit()
    sid = str(sketch.id)
    if sid in _reading:
        _again.add(sid)
    else:
        _reading.add(sid)
        background_tasks.add_task(_read_plan_in_background, sid)
    return {"plan_status": "pending"}


@router.get("/sketches/{sketch_id}/marks-report", response_class=HTMLResponse)
async def marks_report(
    sketch_id: str,
    db: Session = Depends(get_db),
    sketcher_id: str = Depends(get_current_sketcher_id),
):
    """DEBUG=true only: the last marks analysis report for this sketch
    (debug_report.py), for the link under the guide question. The owner
    only. 404 when DEBUG is off or no call has written one yet."""
    if not DEBUG:
        raise HTTPException(404, "Not found")
    sketch = db.query(Sketch).filter(Sketch.id == sketch_id, Sketch.sketcher_id == sketcher_id).first()
    path = debug_report.report_path(sketch_id)
    if sketch is None or not path.exists():
        raise HTTPException(404, "No marks analysis report for this sketch yet")
    return HTMLResponse(path.read_text(encoding="utf-8"))
