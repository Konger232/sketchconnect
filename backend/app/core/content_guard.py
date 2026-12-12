"""
Content safety for what sketchers save (December 1, 2026). One place for
every photo and every text a sketcher saves; the checks themselves are
moderation.py's.

Photos
  Capture's photo and crop are checked in the background as soon as they are
  stored (check_photo_later), so the sketcher crops and frames as usual. Done
  waits for that result (require_clean in the read-plan route): a blocked
  photo stops Done, and the AI never sees it.
  Progress and final uploads, bag photos, event covers and spot photos are
  checked when they are uploaded, before they are stored (check_photo_now).
  The AI calls that read photos call require_clean too, as a backstop.
  "hold" (a statue, a suggestive photo) is fine for the sketcher and the
  coach; the sketch then starts private (sketch_held, at the final). Photos
  other people see right away (bag, cover, spot) take only "ok".

Text
  One SQLAlchemy hook (before every flush) checks the watched columns
  (WATCHED) that are new or changed, whatever route saves them, each with
  the limits for who reads it: the sketcher's own notes, what others read,
  and comments (stricter, plus word rules). A blocked text is not saved.
  "hold" (a note in distress) is saved, and for_coach() keeps it from the AI.

If OpenAI can't be reached, the save stops with a "try again" message
(CheckUnavailable). Nothing the sketcher did is lost.
"""
import logging
import threading
from concurrent.futures import ThreadPoolExecutor, TimeoutError as FutureTimeout

from sqlalchemy import event, inspect
from sqlalchemy.orm import Session

from app.core import moderation, storage
from app.core.database import SessionLocal
from app.core.models import (AdmiredSketcher, ContentCheck, Event, EventComment, KitItem,
                             Profile, Sketch, SketchComment, SketchNote, Spot)

logger = logging.getLogger(__name__)

BLOCKED_PHOTO = "This photo can't be used. Try another one."
UNCHECKED_PHOTO = "Can't check this photo right now. Try again."
BLOCKED_TEXT = "This can't be saved. Try rewording it."
UNCHECKED_TEXT = "Can't check this right now. Try again."

WAIT_S = 20  # Done waits at most this long for a photo still being checked

# The text the hook checks: model -> {column: kind}. "note": the sketcher's
# own words (moderation's NOTE_LIMITS; a note in distress is held, not
# refused). "public": what others read (PUBLIC_LIMITS). "comment": said to
# another sketcher: PUBLIC_LIMITS and feedback_guard's word rules (insults
# that score low, remarks on how someone looks).
WATCHED = {
    Sketch: {"title": "public", "field_notes": "note", "reflection": "note"},
    SketchNote: {"transcript": "note"},
    AdmiredSketcher: {"name": "note"},           # only the sketcher sees the list
    KitItem: {"label": "public", "note": "public"},
    Profile: {"display_name": "public", "username": "public", "bio": "public"},
    SketchComment: {"body": "comment"},
    EventComment: {"body": "comment"},
    Event: {"title": "public", "description": "public", "theme": "public"},
    Spot: {"name": "public", "note": "public"},
}


class ContentRejected(Exception):
    """Answered as 422 with the message (main.py)."""
    status_code = 422

    def __init__(self, message: str):
        super().__init__(message)
        self.message = message


class PhotoRemoved(ContentRejected):
    """A Capture photo refused at Done or Close: the draft sketch built on it
    was removed (sketches/router.py, check_capture_photo)."""


class CheckUnavailable(ContentRejected):
    """The check could not run: answered as 503, "try again"."""
    status_code = 503


# ---- the log ----

def _record(kind: str, ref: str, sketcher_id, verdict=None, status=None) -> None:
    """One row per photo (updated in place), one per failed note. Scores
    only, never the image or the text. Best effort."""
    db = SessionLocal()
    db.info["skip_content_check"] = True
    try:
        status = status or verdict.status
        row = (db.query(ContentCheck).filter(ContentCheck.kind == "photo", ContentCheck.ref == ref).first()
               if kind == "photo" else None)
        if row is None:
            row = ContentCheck(kind=kind, ref=ref, sketcher_id=sketcher_id)
            db.add(row)
        row.status = status
        row.category = verdict.category if verdict else None
        row.scores = verdict.scores if verdict else None
        db.commit()
    except Exception:
        logger.exception("content check: could not log %s %s", kind, ref)
        db.rollback()
    finally:
        db.close()


# ---- photos ----

_pool = ThreadPoolExecutor(max_workers=4, thread_name_prefix="content-check")
# Blocked photo names, so media.py never serves one (no database trip per
# image). Filled from the log at startup (load_blocked) and as checks run.
_blocked: set[str] = set()


def is_blocked(name: str) -> bool:
    return name in _blocked


def load_blocked() -> None:
    db = SessionLocal()
    try:
        _blocked.update(r for (r,) in db.query(ContentCheck.ref).filter(
            ContentCheck.kind == "photo", ContentCheck.status == moderation.BLOCK))
    except Exception as exc:
        print(f"content check: could not load blocked photos ({type(exc).__name__})")
    finally:
        db.close()
_inflight: dict = {}
_lock = threading.Lock()


def _name(url: str) -> str:
    return storage.name_of(url)


def _check_and_record(name: str, img, sketcher_id) -> moderation.Verdict:
    try:
        verdict = moderation.check_photo(img)
    except moderation.Unavailable:
        _record("photo", name, sketcher_id, status="error")
        raise
    _record("photo", name, sketcher_id, verdict)
    if verdict.blocked:
        _blocked.add(name)
    if verdict.status != moderation.OK:
        print(f"content check: photo {name} {verdict.status} ({verdict.category})")
    return verdict


def check_photo_later(url: str | None, img, sketcher_id) -> None:
    """Start checking a stored photo now; Done and the AI calls wait for it."""
    if not url or img is None:
        return
    name, copy = _name(url), img.copy()
    with _lock:
        if name in _inflight:
            return
        future = _pool.submit(_check_and_record, name, copy, sketcher_id)
        _inflight[name] = future
    future.add_done_callback(lambda _f: _inflight.pop(name, None))


def check_photo_now(img, sketcher_id, allow_hold: bool = True) -> moderation.Verdict:
    """Check a photo before it is stored. Raises ContentRejected when it can't
    be used (blocked, or held where only "ok" will do). Store it, then
    remember() the verdict so the gate does not check it again."""
    try:
        verdict = moderation.check_photo(img)
    except moderation.Unavailable:
        raise CheckUnavailable(UNCHECKED_PHOTO)
    if verdict.blocked or (verdict.held and not allow_hold):
        _record("photo", f"refused:{sketcher_id}", sketcher_id, verdict)
        print(f"content check: photo refused, {verdict.status} ({verdict.category})")
        raise ContentRejected(BLOCKED_PHOTO)
    return verdict


def remember(url: str | None, verdict: moderation.Verdict, sketcher_id) -> None:
    if url:
        _record("photo", _name(url), sketcher_id, verdict)


def require_clean(db: Session, urls, sketcher_id) -> bool:
    """The gate. Every photo in `urls` is checked (waiting for a check still
    running, or checking now one that never was). Raises ContentRejected for
    a blocked photo, CheckUnavailable when a check can't run. Returns True
    when any photo is held."""
    held = False
    for url in dict.fromkeys(u for u in urls if u):
        name = _name(url)
        future = _inflight.get(name)
        if future is not None:
            try:
                future.result(timeout=WAIT_S)
            except (moderation.Unavailable, FutureTimeout):
                raise CheckUnavailable(UNCHECKED_PHOTO)
        row = (db.query(ContentCheck.status)
               .filter(ContentCheck.kind == "photo", ContentCheck.ref == name).first())
        status = row.status if row else None
        if status not in (moderation.OK, moderation.HOLD, moderation.BLOCK):
            img = storage.open_image(url)
            if img is None:
                continue  # no file: nothing for anyone to see
            try:
                status = _check_and_record(name, img, sketcher_id).status
            except moderation.Unavailable:
                raise CheckUnavailable(UNCHECKED_PHOTO)
        if status == moderation.BLOCK:
            _blocked.add(name)
            raise ContentRejected(BLOCKED_PHOTO)
        held = held or status == moderation.HOLD
    return held


def sketch_photos(db: Session, sketch: Sketch) -> list[str]:
    """Every photo of a sketch: the reference, its original, and the uploads."""
    from app.core.models import SketchUpload
    uploads = [u for (u,) in db.query(SketchUpload.url).filter(SketchUpload.sketch_id == sketch.id)]
    return [sketch.original_image_url, sketch.reference_image_url, sketch.final_sketch_url, *uploads]


def sketch_held(db: Session, sketch: Sketch) -> bool:
    """Any of the sketch's photos held (checked already; no new checks)."""
    names = [_name(u) for u in sketch_photos(db, sketch) if u]
    return bool(names) and db.query(ContentCheck.id).filter(
        ContentCheck.kind == "photo", ContentCheck.ref.in_(names),
        ContentCheck.status == moderation.HOLD).first() is not None


# ---- text ----

def for_coach(text: str | None) -> str | None:
    """The text, or None when it should not go to the AI (held or blocked,
    or the check can't run)."""
    if not text or not text.strip():
        return text
    try:
        return text if moderation.check_note(text).status == moderation.OK else None
    except moderation.Unavailable:
        return None


def _changed_text(session: Session) -> list[tuple[object, str, str]]:
    found = []
    for obj in list(session.new) + list(session.dirty):
        cols = WATCHED.get(type(obj))
        if not cols:
            continue
        state = inspect(obj)
        for col, kind in cols.items():
            value = getattr(obj, col, None)
            if not isinstance(value, str) or not value.strip():
                continue
            if obj in session.new or state.attrs[col].history.has_changes():
                found.append((obj, col, kind))
    return found


def _owner(obj):
    return getattr(obj, "sketcher_id", None) or getattr(obj, "author_id", None) or getattr(obj, "id", None)


@event.listens_for(Session, "before_flush")
def _check_text(session: Session, _context, _instances) -> None:
    if session.info.get("skip_content_check"):
        return
    changed = _changed_text(session)
    if not changed:
        return
    from app.core.feedback_guard import problem  # its word rules, for comments
    texts = [getattr(obj, col) for obj, col, _ in changed]
    kinds = ["public" if k == "comment" else k for _, _, k in changed]
    try:
        verdicts = moderation.check_texts(texts, kinds)  # one call for all of it
    except moderation.Unavailable:
        raise CheckUnavailable(UNCHECKED_TEXT)
    for (obj, col, kind), text, verdict in zip(changed, texts, verdicts):
        ref = f"{type(obj).__tablename__}.{col}"
        rule = problem(text) if kind == "comment" else None
        if rule in ("link", "instructions"):
            rule = None  # a link or a quote is fine in a comment
        if verdict.blocked or rule:
            if rule and not verdict.blocked:
                verdict = moderation.Verdict(moderation.BLOCK, f"rule:{rule}", verdict.scores)
            _record("note", ref, _owner(obj), verdict)
            print(f"content check: text refused ({verdict.category}) in {ref}")
            raise ContentRejected(BLOCKED_TEXT)
        if verdict.held:
            _record("note", ref, _owner(obj), verdict)
