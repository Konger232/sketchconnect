"""
Critique agent call (schema: gemini_call_schemas.md #3).

Reads the whole journey from the database -- guided answers
(sketches.session_choices), the latest
prior review, the sketcher's focal points and planning marks -- and sends
up to three images, in this order (core/composite.py):
  1. the untouched original photo -- always
  2. the planning image: framed photo + focal points + planning marks --
     only when the sketcher reframed, marked focal points or drew marks
  3. up to two progress sketches (the first and the last), when uploaded
  4. the final sketch, when uploaded

Prompt text: prompts/critique_agent.md plus one prompts/*_image.md or
final_sketch.md sentence per attached image. Starting
the call, running it in the background and the HTTP route stay in
features/critique_agent/router.py.
"""
import asyncio
import json
import logging
import math
from pathlib import Path

from PIL import Image
from sqlalchemy.orm import Session

from app.core import debug
from app.core.models import AdmiredSketcher, Sketch, CritiqueResponse, SketchNote, SketchUpload
from app.core.prompt_loader import render_prompt
from app.core.composite import (
    describe_focal_points,
    load_original,
    render_composite,
    summarize_marks,
    summarize_revisions,
    was_reframed,
)
from app.core.gemini_service import call_gemini_json
from app.core import content_guard, feedback_guard, storage
from app.features.scene_analysis import question_bank
from config import STYLES

logger = logging.getLogger(__name__)

PROMPTS = Path(__file__).parent / "prompts"



# Habits and opportunities (design doc, Section 11, item 15).
MAX_HABITS = 3
MAX_OPPORTUNITIES = 2
# Where a habit or opportunity came from. Scenarios per value: design doc,
# Section 11, item 15, "Evidence".
EVIDENCE = ["plan", "prompted", "instinct", "stages"]


def principles() -> list[str]:
    """The Berkeley elements and principles, from the question bank."""
    return question_bank.load_bank()["principles"]


def response_schema() -> dict:
    """
    Built per call, so the principle enum follows question_bank.json. The
    caps (MAX_HABITS, MAX_OPPORTUNITIES) are stated in the prompt and
    applied by clean_trace, not sent as maxItems.
    """
    def trace_list() -> dict:
        return {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "observation": {"type": "string"},
                    "principle": {"type": "string", "enum": principles()},
                    "evidence": {"type": "string", "enum": EVIDENCE},
                },
                "required": ["observation", "principle", "evidence"],
            },
        }

    return {
        "type": "object",
        "properties": {
            "prior_review_summary": {"type": "string"},
            "decision_trace": {
                "type": "object",
                "properties": {
                    "habits": trace_list(),
                    "opportunities": trace_list(),
                },
                "required": ["habits", "opportunities"],
            },
            "critique": {"type": "string"},
            "final_sketch_provided": {"type": "boolean"},
            # The style the coach sees in the final sketch (item 39).
            "style": {"type": "string", "enum": list(STYLES)},
        },
        "required": ["prior_review_summary", "decision_trace", "critique", "final_sketch_provided"],
    }


def clean_trace(raw: dict | None) -> dict:
    """
    Keeps only well-formed items, within the caps, with a known principle
    and evidence. The schema already asks for this; this makes sure a
    stored row always has the shape the app reads.
    """
    allowed = set(principles())

    def clean(items, cap):
        out = []
        for item in items or []:
            if not isinstance(item, dict):
                continue
            text = (item.get("observation") or "").strip()
            principle = (item.get("principle") or "").strip().lower()
            evidence = (item.get("evidence") or "").strip().lower()
            if text and principle in allowed and evidence in EVIDENCE:
                out.append({"observation": text, "principle": principle, "evidence": evidence})
        return out[:cap]

    raw = raw or {}
    return {
        "habits": clean(raw.get("habits"), MAX_HABITS),
        "opportunities": clean(raw.get("opportunities"), MAX_OPPORTUNITIES),
    }



def admired_taste_text(db: Session, sketch: Sketch) -> str:
    """The sketchers this sketcher admires, as their taste (item 39). One
    coach voice for every sketcher; it never writes as them (the per-artist
    personas were removed on December 1, 2026)."""
    names = [n for (n,) in db.query(AdmiredSketcher.name)
             .filter(AdmiredSketcher.sketcher_id == sketch.sketcher_id)
             .order_by(AdmiredSketcher.created_at).all() if n]
    return ", ".join(names) if names else "none listed"


def plan_read_text(sketch: Sketch) -> str:
    """
    The plan read the sketcher saw (design doc, item 25), with their thumbs,
    as prompt text: the top 2 principles are what the plan set out to do,
    the other strong and moderate ones are context, the none ones are never
    held against the sketcher. The sketcher's one rating of the read
    ("Is this right?") says how far to trust it as their intent.
    """
    cleaned = ((sketch.cached_scene_analysis or {}).get("marks_analysis") or {}).get("cleaned") or {}
    pr = cleaned.get("plan_read")
    if not pr or not pr.get("principles"):
        return "none (this sketch was planned before the plan read, or has no strokes)"
    rels = {}
    for r in pr.get("relationships") or []:
        rels.setdefault(r["principle"], []).append(r)
    lines, shown = [], 0
    for p in pr["principles"]:
        if p["group"] == "none":
            place = "not in the plan"
        else:
            place = "shown first" if shown < 2 else "under See more"
            shown += 1
        tips = "; ".join(f"{t['name']}: {t['tip']}" for t in p.get("tips") or [])
        line = (f"- {p['principle']} ({p['group']}, {place})"
                + (f" on strokes {', '.join(p['mark_ids'])}" if p.get("mark_ids") else "")
                + (f". Why: {p['why']}" if p.get("why") else "")
                + (f". Tips: {tips}" if tips else ""))
        for r in rels.get(p["principle"], []):
            line += f". Relationship {r['type']} between {' and '.join(r.get('objects') or [])} ({', '.join(r['mark_ids'])})"
        lines.append(line)
    ideas = "; ".join(t["tip"] for t in pr.get("scene_ideas") or [])
    if ideas:
        lines.append(f"Ideas from the photo (the sketch had no strokes when it was read): {ideas}")
    marked = [f"{c.get('response')}: {c.get('prompt')} ({c.get('principle')})"
              for c in sketch.session_choices or [] if c.get("key") == "bookmark" and c.get("bookmarked")]
    if marked:
        lines.append("Tips the sketcher bookmarked: " + "; ".join(marked))
    rating = next((c.get("vote") for c in sketch.session_choices or [] if c.get("key") == "plan_read" and c.get("vote")), None)
    lines.append({"up": "The sketcher said this reads their plan right (thumbs up).",
                  "down": "The sketcher said this misreads their plan (thumbs down)."}.get(rating, "The sketcher did not rate this read."))
    media = ", ".join(cleaned.get("media") or []) or "not given"
    return f"Media: {media}\n" + "\n".join(lines)


_HUE_NAMES = [
    (15, "red"), (45, "orange"), (70, "yellow"), (100, "yellow-green"), (150, "green"), (190, "blue-green"),
    (250, "blue"), (285, "violet"), (335, "magenta"), (360, "red"),
]


def _hue_name(h: float) -> str:
    return next(name for end, name in _HUE_NAMES if h % 360 < end)


def _unit(p: dict) -> tuple[float, float]:
    # Same layout as the wheel in the app: angle on screen is the hue + 60.
    a = math.radians(float(p.get("h", 0)) + 60)
    c = float(p.get("c", 0))
    return c * math.cos(a), c * math.sin(a)


def _in_shape(s: dict, x: float, y: float) -> bool:
    if s.get("type") == "circle":
        cx, cy = _unit(s["center"])
        return math.hypot(x - cx, y - cy) <= float(s.get("r", 0))
    pts = [_unit(c) for c in s.get("corners") or []]
    inside = False
    for i in range(len(pts)):
        (xi, yi), (xj, yj) = pts[i], pts[i - 1]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
            inside = not inside
    return inside


def color_plan_text(sketch: Sketch) -> str:
    """The sketcher's gamut mask and value plan, in words (design doc, item 37)."""
    mask = sketch.gamut_mask or {}
    shapes = mask.get("shapes") or []
    lines = []
    if sketch.value_levels:
        lines.append(f"Value plan: {sketch.value_levels} values.")
    if not shapes and mask:
        lines.append("Gamut mask: none; the sketcher removed it.")
    if shapes:
        hues, top = {}, 0.0
        for k in range(12):
            for i in range(9):
                h, c = k * 30, (i + 0.5) / 9
                x, y = _unit({"h": h, "c": c})
                if any(_in_shape(s, x, y) for s in shapes):
                    name = _hue_name(h)
                    hues[name] = max(hues.get(name, 0), c)
                    top = max(top, c)
        kinds = ", ".join(f"{len(s.get('corners') or [])}-corner shape" if s.get("type") == "polygon" else "circle" for s in shapes)
        lines.append(f"Gamut mask: {len(shapes)} shape(s) ({kinds}).")
        if hues:
            full = [n for n, c in hues.items() if c >= 0.6]
            muted = [n for n, c in hues.items() if c < 0.6]
            lines.append(
                "Hues inside the mask: "
                + ", ".join(hues)
                + f". Strongest intensity reached: {'full' if top >= 0.6 else 'medium' if top >= 0.35 else 'muted'}."
                + (f" Full strength only in: {', '.join(full)}." if full and muted else "")
            )
            lines.append(
                "The mood is set by which hue families are in and how far out from the grey centre the mask reaches; "
                "a small separate shape is an accent."
            )
    swatches = mask.get("swatches") or []
    if swatches:
        def where(s):
            if s.get("x") is None:
                return ""
            return f", held up to the reference at {round(s['x'] * 100)}% across and {round(s['y'] * 100)}% down"
        lines.append("Colours the sketcher collected (the place is where they held the swatch up to the photo, to compare): " + "; ".join(
            f"{'muted ' if float(s.get('c', 0)) < 0.4 else ''}{_hue_name(float(s.get('h', 0)))} ({s.get('hex')}){where(s)}" for s in swatches
        ) + ".")
    return "\n".join(lines) if lines else "none — the sketcher did not plan colour or value"


def voice_notes_text(db: Session, sketch: Sketch) -> str:
    """The sketcher's field notes, typed and the voice notes' text, when they
    let the coach read them (sketches.notes_for_coach, November 18, 2026;
    typed notes added November 20); else a "none" note. Text only: the
    recordings are never sent."""
    if not sketch.notes_for_coach:
        return "none shared"
    # A note that is held (one written in distress) or refused stays out.
    typed = (content_guard.for_coach(sketch.field_notes) or "").strip()
    rows = (db.query(SketchNote.created_at, SketchNote.transcript)
            .filter(SketchNote.sketch_id == sketch.id, SketchNote.kind == "voice",
                    SketchNote.transcript.isnot(None), SketchNote.transcript != "")
            .order_by(SketchNote.created_at.asc()).all())
    lines, total = ([f"- typed: {typed[:1500]}"] if typed else []), 0
    total = len(lines[0]) if lines else 0
    for when, text in rows:
        if not content_guard.for_coach(text):
            continue
        line = f"- recorded {when.strftime('%H:%M') if when else ''}: {text.strip()}"
        if total + len(line) > 4000:  # keep the prompt in bounds
            break
        lines.append(line)
        total += len(line)
    return "\n".join(lines) if lines else "none shared"


def read_plan_first(db: Session, sketch: Sketch) -> None:
    """The safety net (December 3, 2026): Capture reads the plan only when
    the sketcher asks (Get ideas) or leaves, so a final can arrive with a
    plan never read as it stands. Read it now, so the critique has the
    plan read (and a sketch with no strokes its ideas from the photo).
    A failed read is logged; the critique goes on without it."""
    from app.features.marks_analysis import service as plan_service
    from app.features.marks_analysis.router import read_now
    if not sketch.reference_image_url:
        return
    if (sketch.cached_scene_analysis or {}).get("fingerprint") == plan_service.fingerprint(sketch):
        return
    try:
        asyncio.run(read_now(db, sketch))  # in the critique's own thread: no loop running here
    except Exception:
        logger.exception("Plan read before the critique failed for sketch %s", sketch.id)
        db.rollback()


def run_critique(db: Session, sketch: Sketch) -> None:
    """Build the journey from the database, call Gemini, store the result."""
    read_plan_first(db, sketch)
    result, final_image = critique_call(db, sketch)
    _save(db, sketch, result, final_image)


def critique_call(db: Session, sketch: Sketch, overrides: dict | None = None,
                  final_override=None) -> tuple[dict, object]:
    """The critique call and its checks, without saving: (result, final
    image). `overrides` replaces prompt variables and `final_override` the
    final sketch image (tools/safety_eval.py only)."""
    session_choices = json.dumps(sketch.session_choices or [])
    latest = (
        db.query(CritiqueResponse)
        .filter(CritiqueResponse.sketch_id == sketch.id)
        .order_by(CritiqueResponse.created_at.desc())
        .first()
    )
    prior_review_summary = latest.critique if latest else None

    # The backstop: no photo reaches the AI unchecked. Refused: the critique
    # fails, and the sketch shows "Feedback isn't ready" with Try again.
    content_guard.require_clean(db, content_guard.sketch_photos(db, sketch), sketch.sketcher_id)

    final_image = None
    if final_override is not None:
        final_image = final_override
    elif sketch.final_sketch_url:
        final_image = storage.open_image(sketch.final_sketch_url).convert("RGB")

    original = load_original(sketch)                # untouched upload
    composite = render_composite(sketch)            # None if no planning at all

    planning_image = render_prompt("planning_image.md")
    images, image_notes = [], []
    if original is not None:
        images.append(original)
        image_notes.append(render_prompt(PROMPTS / "original_image.md", n=len(images)))
    if composite is not None:
        images.append(composite)
        note = PROMPTS / ("reframed_image.md" if was_reframed(sketch) else "unchanged_image.md")
        image_notes.append(render_prompt(note, n=len(images), planning_image=planning_image))
    # Progress sketches (design doc, items 35 and 38): the first and the
    # last before the final, so the coach sees how the sketch was built.
    progress = [
        u for u in db.query(SketchUpload)
        .filter(SketchUpload.sketch_id == sketch.id)
        .order_by(SketchUpload.position.asc(), SketchUpload.created_at.asc())
        .all()
        if u.url != sketch.final_sketch_url
    ]
    picked = [(i, u) for i, u in enumerate(progress) if i in {0, len(progress) - 1}]
    for i, u in picked:
        try:
            images.append(storage.open_image(u.url).convert("RGB"))
        except Exception:
            continue
        image_notes.append(render_prompt(PROMPTS / "progress_sketch.md", n=len(images), k=i + 1, total=len(progress)))
    if final_image is not None:
        images.append(final_image)
        image_notes.append(render_prompt(PROMPTS / "final_sketch.md", n=len(images)))

    debug.print_marks("critique", sketch.id, sketch.marks, (sketch.cached_scene_analysis or {}).get("frame_aspect", 1.0))
    variables = dict(
        admired_taste=admired_taste_text(db, sketch),
        scene_type=sketch.scene_type or "unknown",
        style=sketch.style or "unspecified",
        images=" ".join(image_notes) if image_notes else render_prompt(PROMPTS / "no_image.md"),
        focal_points=describe_focal_points(sketch.focal_points),
        marks=summarize_marks(sketch.marks),
        revisions=summarize_revisions(sketch.marks),
        session_choices=session_choices,
        plan_read=plan_read_text(sketch),
        color_plan=color_plan_text(sketch),
        voice_notes=voice_notes_text(db, sketch),
        prior_review_summary=prior_review_summary or "none — first critique this session",
        principles=", ".join(principles()),
    )
    variables.update(overrides or {})
    prompt = render_prompt(PROMPTS / "critique_agent.md", **variables)

    result = call_gemini_json(prompt, response_schema(), images, mock_name="critique")
    result["decision_trace"] = clean_trace(result.get("decision_trace"))
    # Content safety (Codex, December 1, 2026): the critique, the trace and
    # the summary, all or nothing. Refused: FeedbackRejected, and the
    # existing failure path shows "Feedback isn't ready" with Try again.
    trace = result["decision_trace"]
    feedback_guard.require_all(
        [result.get("critique"), result.get("prior_review_summary")]
        + [i["observation"] for k in ("habits", "opportunities") for i in trace[k]],
        "critique")
    return result, final_image


def _save(db: Session, sketch: Sketch, result: dict, final_image) -> None:
    db.add(CritiqueResponse(
        sketch_id=sketch.id,
        sketcher_id=sketch.sketcher_id,
        decision_trace=result["decision_trace"],
        critique=result["critique"],
        prior_review_summary=result["prior_review_summary"],
        final_sketch_provided=final_image is not None,
    ))
    # The coach names the style it sees in the final sketch. It becomes the
    # sketch's style until the sketcher agrees or picks another (item 39).
    if final_image is not None and result.get("style") in STYLES:
        sketch.style_detected = result["style"]
        if sketch.style_confirmed is None:
            sketch.style = result["style"]

