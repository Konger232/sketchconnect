"""
POST /api/marks-analysis: the marks analysis call, the plan read (design
doc, Section 11, items 20 and 25). Fires when the sketcher finishes the
strokes and the media card in New Sketch, and again when the strokes, the
selection or the media change. Edit Sketch reads it from the cache.

HTTP layer only: auth, caching, loading the photo. The marks and the scene
facts are read from the stored sketch, never sent from the browser. The
Gemini call itself is in service.py; the prompt is in prompts/marks_analysis.md.

Needs the scene analysis (photo only) for the sketch's current photo and
framing. New Sketch starts that call when the crop is confirmed and waits
for it before calling this one; without it this returns 409.

Cache: the cleaned result is stored inside the sketch's
cached_scene_analysis, under "marks_analysis". A new scene analysis (new
photo or framing) replaces that dict, which also clears this cache.
"""
from pathlib import Path

from datetime import datetime, timezone

import logging

from fastapi import APIRouter, BackgroundTasks, Depends, Form, HTTPException
from starlette.concurrency import run_in_threadpool
# The AI call and the photo load run in a worker thread (run_in_threadpool).
# Run on the event loop, they stopped the server for the whole call: the
# photo New Sketch shows while the AI reads it never arrived.
from fastapi.responses import HTMLResponse
from PIL import Image
import pillow_heif
from sqlalchemy.orm import Session

from config import COACHING_MAX_DIMENSION, DEBUG
from app.features.marks_analysis import debug_report, plan_read
from app.core.auth import get_current_sketcher_id
from app.core.database import SessionLocal, get_db
from app.core.gemini_service import GeminiQuotaExceededError
from app.core.models import Sketch
from app.core import storage
from app.features.marks_analysis import service
from app.features.marks_analysis.schemas import MarksAnalysisResponse
from app.features.scene_analysis import service as scene_service
from app.features.scene_analysis.router import cached_scene, scene_analysis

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


CACHE_KEY = "marks_analysis"
logger = logging.getLogger(__name__)


# ---- Read the plan in the background (design doc, item 56) ----
# Capture's Save answers at once; the scene analysis and the plan read run
# after the response, like the critique (critique_agent/router.py). Both
# routes below are called as they are, so their caches and checks hold.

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


async def _read_plan_in_background(sketch_id: str, sketcher_id: str) -> None:
    try:
        for _ in range(MAX_READS):
            _again.discard(sketch_id)
            status = await _read_once(sketch_id, sketcher_id)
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


async def _read_once(sketch_id: str, sketcher_id: str) -> str:
    """One read: "done", "failed", or "stale" when the saved plan read is
    not for the sketch as it is now (it changed while the read ran)."""
    db = SessionLocal()
    try:
        await scene_analysis(sketch_id=sketch_id, db=db, sketcher_id=sketcher_id)
        await marks_analysis(sketch_id=sketch_id, media=None, db=db, sketcher_id=sketcher_id)
        db.expire_all()
        sketch = db.query(Sketch).filter(Sketch.id == sketch_id).first()
        scene = cached_scene(sketch) if sketch is not None else None
        if scene is None or (scene.get(CACHE_KEY) or {}).get("fingerprint") != service.fingerprint(sketch, scene):
            return "stale"
        return "done"
    except Exception:  # a sketch deleted meanwhile lands here too
        logger.exception("Plan read failed for sketch %s", sketch_id)
        db.rollback()
        return "failed"
    finally:
        db.close()


@router.post("/sketches/{sketch_id}/read-plan")
async def read_plan(
    sketch_id: str,
    background_tasks: BackgroundTasks,
    # The media picks, comma-separated keys, as for /marks-analysis.
    media: str | None = Form(None),
    db: Session = Depends(get_db),
    sketcher_id: str = Depends(get_current_sketcher_id),
):
    """Start reading the plan (scene analysis, then the plan read). Returns
    right away; GET /api/sketches/{id} carries plan_status and, when done,
    the plan."""
    sketch = db.query(Sketch).filter(Sketch.id == sketch_id, Sketch.sketcher_id == sketcher_id).first()
    if sketch is None:
        raise HTTPException(404, "Sketch not found")
    if sketch.final_sketch_url:
        raise HTTPException(409, "The plan is locked once the final sketch is in.")
    if media is not None:
        _save_media(db, sketch, [m.strip() for m in media.split(",") if m.strip()])
    sketch.plan_status = "pending"
    db.commit()
    sid = str(sketch.id)
    if sid in _reading:
        _again.add(sid)
    else:
        _reading.add(sid)
        background_tasks.add_task(_read_plan_in_background, sid, sketcher_id)
    return {"plan_status": "pending"}



@router.post("/marks-analysis", response_model=MarksAnalysisResponse)
async def marks_analysis(
    sketch_id: str = Form(...),
    # The media card's picks, comma-separated keys (plan_read.MEDIA). Sent
    # by New Sketch; omitted elsewhere, which keeps the saved picks.
    media: str | None = Form(None),
    db: Session = Depends(get_db),
    sketcher_id: str = Depends(get_current_sketcher_id),
):
    sketch = db.query(Sketch).filter(Sketch.id == sketch_id, Sketch.sketcher_id == sketcher_id).first()
    if sketch is None:
        raise HTTPException(404, "Sketch not found")
    scene = cached_scene(sketch)
    if scene is None:
        raise HTTPException(409, "Run the scene analysis first")
    if media is not None:
        _save_media(db, sketch, [m.strip() for m in media.split(",") if m.strip()])

    # Cache hit: no plan image, no photo load.
    fingerprint = service.fingerprint(sketch, scene)
    cached = scene.get(CACHE_KEY) or {}
    if cached.get("fingerprint") == fingerprint and "cleaned" in cached:
        result = service.assemble(cached["cleaned"], sketch, scene, service.selected_mark_ids(sketch))
        result["debug_report"] = DEBUG and debug_report.report_path(sketch.id).exists()
        return result

    if not sketch.reference_image_url:
        raise HTTPException(400, "This sketch has no reference photo on file")
    try:
        photo = (await run_in_threadpool(storage.open_image, sketch.reference_image_url)).convert("RGB")
    except Exception:
        raise HTTPException(400, "Could not load this sketch's photo")
    photo = scene_service.resize_if_needed(photo)
    # The plan image is drawn on the photo already loaded, at coaching size
    # (as render_composite does), not loaded from disk a second time.
    plan = await run_in_threadpool(service.build_plan, sketch, scene_service.resize_if_needed(photo, COACHING_MAX_DIMENSION))

    try:
        cleaned, raw_text = await run_in_threadpool(service.analyze, photo, sketch, scene, plan)
    except GeminiQuotaExceededError as exc:
        raise HTTPException(status_code=429, detail=str(exc)) from exc

    # Assign a new dict. SQLAlchemy doesn't detect in-place edits to a JSON column.
    sketch.cached_scene_analysis = {**scene, CACHE_KEY: {"fingerprint": fingerprint, "cleaned": cleaned}}
    db.commit()

    result = service.assemble(cleaned, sketch, scene, plan.selected_ids)
    result["debug_raw_gemini_response"] = raw_text if DEBUG else None
    if DEBUG and raw_text is not None:
        # One HTML page per call: images, strokes in order, the prompt,
        # Gemini's answer and the guide it became (debug_report.py).
        try:
            prompt = service.build_prompt(plan, scene, sketch)
            # The photo as uploaded. Without a reframe there is no separate
            # original: the reference photo is it.
            original = None
            try:
                src = sketch.original_image_url or sketch.reference_image_url
                original = storage.open_image(src).convert("RGB")
                original.thumbnail((1200, 1200))
            except Exception:
                original = None  # missing file: the report says "(none)"
            path = debug_report.write_report(sketch, photo, plan, prompt, raw_text, cleaned, result,
                                             service.ANALYSIS_VERSION, original)
            print(f"[marks_analysis] report: {path}")
            result["debug_report"] = True
        except Exception as exc:  # a report must never break the guide
            print(f"[marks_analysis] report failed: {exc}")
    return result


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
