"""
The plan read: one AI call for the scene and the sketcher's plan (design
doc, items 25 and 56). Since November 27, 2026 it replaces two calls, the
scene analysis (photo only) and the marks analysis (the plan), which ran
one after the other in the background. Both read the same photo, so one
call sends it once and waits once.

Returns, from one prompt (prompts/plan_read.md):
  - the scene: scene_summary, scene_type, suggested_title, focal_regions
  - the plan: one reading per stroke (traces, element, role, depth), and
    the plan read: every principle in a group (strong, moderate, none),
    with its strokes, elements, a why and tips, and relationships inside
    the principles they belong to.
With no strokes, only the scene is read.

Images sent, in order:
  1. the cropped reference photo. Every coordinate comes from this one.
  2. with strokes only: the planning image with each stroke's id at its
     start (core/composite.py).

After the call the backend works out which focal areas no stroke touches
(focal_list), joins the strokes into areas with the depths Gemini read
(core/mark_geometry.areas) and checks the plan read (plan_read.clean).
The HTTP route, the cache and the database writes are in router.py.
"""
import hashlib
import json
import re
from dataclasses import dataclass, field
from pathlib import Path

from PIL import Image

from config import (DEBUG, MAX_FOCAL_REGIONS, MAX_FOCAL_SUGGESTIONS, MAX_IMAGE_DIMENSION,
                    MAX_MARK_MEANING_QUESTIONS, PLAN_THINKING)
from app.core import composite, debug, feedback_guard, mark_geometry
from app.core import design_fundamentals as df
from app.core.gemini_service import call_gemini_json_with_raw
from app.core.prompt_loader import render_prompt
from app.core.schemas import FocalRegion
from app.features.marks_analysis import plan_read, question_bank
from app.features.sketches.focal_pairing import region_anchor, unmarked_region_indices
from app.features.sketches.schemas import SketcherFocalPointInput

PROMPTS = Path(__file__).parent / "prompts"

# Bump when the cleaned result changes shape. Part of the cache fingerprint.
ANALYSIS_VERSION = 23  # 23: tips as gentle questions, the why says what the strokes do, ideas from the photo with no strokes (December 3, 2026); 22: content safety: tips grounded in their strokes, photo text is scene, the figure rule, the feedback check (December 1, 2026); 21: no tips for principles in none (November 29, 2026); 20: no tip dropped for its hidden label, tips up to 18 words, plain relationship why (November 29, 2026); 19: the why is the sketcher's intention, ending "you could:", and tips finish it (November 29, 2026); 18: 2 or 3 focal areas, why 16 words, a medium in 2 tips at most (November 29, 2026); 17: one call for the scene and the plan (item 56), fit and stroke_order_note dropped, warmer tips; 16: the plan read replaces the question flow (item 25), depth per stroke, areas, media; 15: line strong on rhythm and variety, form matches shape on every principle; 14: contrast split by element (value, color, texture, space; size is scale), color > balance strong; 13: three subjects (MAX_MARK_MEANING_QUESTIONS); 12: stroke roles defined in the prompt, measurement and alignment dropped; 11: with nothing selected, the guide asks about the shapes drawn first; 10: depth (foreground, middle, background) on objects and scene objects; 9: strokes that continue each other join one shape (JOIN_GAP); 8: AI writes all wording, bank sets types only, readings without names; 7: no style, photo-only scene facts; 6: 6: word limits; 5: subject kind, plain readings; 4: three-step guide (objects, relationships, principle steps); 3: unseen reticle

ROLES = ["perspective_guide", "eye_level", "ground_line", "contour", "big_shape",
         "gesture", "unclear"]
SCENE_TYPES = ["architectural", "still_life_organic", "figure", "open_landscape", "mixed"]
# How far back a stroke's subject sits in the scene (October 10, 2026).
DEPTHS = ["foreground", "middle", "background"]
# An id written into text the sketcher reads (m3, s1). Ids are never shown.
_ID_IN_TEXT = re.compile(r"\b[ms]\d+\b", re.IGNORECASE)


# ---------- intents ----------

def intents_from_choices(choices: list[dict] | None) -> list[dict]:
    """
    The principles the sketcher works toward, from their saved answers:
    principle_intent picks (source "intended"), and on answers saved before
    October 3, 2026 a Yes to the old relationship question (source
    "prompted", answer_to "relationship").
    "Not sure yet" adds none. In answer order, one per principle and mark set.
    """
    out, seen = [], set()

    def add(principle, mark_ids, source, answer_to=None):
        k = (principle, tuple(sorted(mark_ids or [])))
        if principle and k not in seen:
            seen.add(k)
            item = {"principle": principle, "mark_ids": list(mark_ids or []), "source": source}
            if answer_to:
                item["answer_to"] = answer_to
            out.append(item)

    for c in choices or []:
        if c.get("key") == "principle_intent" and not c.get("undecided_principle"):
            for p in c.get("principles") or []:
                add(p, c.get("mark_ids"), "intended")
        # Answers saved before October 3, 2026: a Yes to the old yes/no
        # relationship question was an intent. The new relationship step
        # only names the connection; its principle step records the intent.
        rel = c.get("relationship") or {}
        if c.get("key") == "relationship" and c.get("response") == "Yes" and rel.get("principle"):
            add(rel["principle"], c.get("mark_ids"), "prompted", "relationship")
    return out


def chosen_principles(intents: list[dict]) -> list[str]:
    """Distinct principles across the plan, in the order first chosen."""
    return list(dict.fromkeys(i["principle"] for i in intents))


# ---------- inputs ----------

@dataclass
class MarksPlan:
    geo: dict
    marks: list[dict]                              # visible marks, stroke order
    image: Image.Image | None                      # Image 2, ids labelled
    selected_shapes: list[dict] = field(default_factory=list)  # [{id, mark_ids}] selected marks only
    # With nothing selected: the shapes of the strokes drawn first, in
    # stroke order, at most MAX_MARK_MEANING_QUESTIONS. What a sketcher
    # sets down first is what they set out to plan.
    first_shapes: list[dict] = field(default_factory=list)       # [{id, mark_ids}]
    aspect: float = 1.0

    @property
    def visible_ids(self) -> set[str]:
        return {f["id"] for f in self.geo["marks"]}

    @property
    def selected_ids(self) -> set[str]:
        return {f["id"] for f in self.geo["marks"] if f.get("selected")}

    def shape(self, shape_id: str) -> dict | None:
        return next((g for g in self.geo["groups"] if g["id"] == shape_id), None)


def selected_mark_ids(sketch) -> set[str]:
    """The selected visible marks' ids, without measuring or drawing
    anything: a cache hit only needs these (router.py)."""
    return {mark_geometry.mark_id(m, i) for i, m in enumerate(mark_geometry.visible_marks(sketch.marks))
            if m.get("selected")}


def build_plan(sketch, framed_image: Image.Image | None = None) -> MarksPlan:
    marks = composite.visible_marks(sketch.marks)
    aspect = frame_aspect(sketch, framed_image)
    debug.print_marks("marks_analysis", getattr(sketch, "id", None), sketch.marks, aspect)
    geo = mark_geometry.analyse(marks, aspect)
    image = None
    if marks:
        image = (
            composite.draw_plan(framed_image, sketch.focal_points or [], marks, label_ids=True)
            if framed_image is not None else composite.render_composite(sketch, label_ids=True)
        )
    selected = {f["id"] for f in geo["marks"] if f.get("selected")}
    shapes = []
    for g in geo["groups"]:
        ids = [i for i in g["mark_ids"] if i in selected]
        if ids:
            shapes.append({"id": g["id"], "mark_ids": ids})
    first = []
    if not shapes:
        shape_of = {m: g for g in geo["groups"] for m in g["mark_ids"]}
        for f in geo["marks"]:  # stroke order
            g = shape_of.get(f["id"])
            if g and all(x["id"] != g["id"] for x in first):
                first.append({"id": g["id"], "mark_ids": list(g["mark_ids"])})
            if len(first) >= MAX_MARK_MEANING_QUESTIONS:
                break
    return MarksPlan(geo=geo, marks=marks, image=image,
                     selected_shapes=shapes[:MAX_MARK_MEANING_QUESTIONS], first_shapes=first, aspect=aspect)


def media_of(sketch) -> list[str]:
    """The media card's picks (item 25), saved with the answers as one
    entry with key "media"."""
    for c in sketch.session_choices or []:
        if c.get("key") == "media":
            return plan_read.clean_media(c.get("media"))
    return []


def build_prompt(plan: MarksPlan, media: list[str]) -> str:
    if plan.marks:
        strokes = ("Strokes (marks), in the order drawn:\n" + mark_geometry.marks_table(plan.geo)
                   + "\n\nShapes and links:\n" + mark_geometry.groups_text(plan.geo))
    else:
        strokes = "No strokes: the sketcher has not drawn a plan. Read the scene only."
    return render_prompt(
        PROMPTS / "plan_read.md",
        fundamentals=df.render_text(),
        types=question_bank.render_types(),
        media=plan_read.media_text(media),
        strokes=strokes,
    )


def fingerprint(sketch) -> str:
    """
    Changes when anything the call reads changes: the photo and its crop,
    the strokes (selection included), or the media picks, which the tips
    follow. Prompted strokes ("Yes, add it") come after the plan read, so
    they are left out: adopting a focal area never starts a new read.
    """
    payload = {
        "version": ANALYSIS_VERSION,
        "reference": sketch.reference_image_url,
        "crop": sketch.crop_transform,
        "marks": [m for m in (sketch.marks or []) if m.get("source") != "prompted"],
        "media": media_of(sketch),
    }
    return hashlib.sha256(json.dumps(payload, sort_keys=True, default=str).encode()).hexdigest()[:16]


# ---------- the photo ----------

def resize_if_needed(pil_image: Image.Image, max_dim=MAX_IMAGE_DIMENSION) -> Image.Image:
    w, h = pil_image.size
    if max(w, h) <= max_dim:
        return pil_image
    scale = max_dim / max(w, h)
    return pil_image.resize((int(w * scale), int(h * scale)), Image.LANCZOS)


def frame_aspect(sketch, framed_image: Image.Image | None = None) -> float:
    """The framed photo's width / height: from framed_image, or from the
    saved reference photo's header (no full decode). 1.0 when unknown."""
    try:
        if framed_image is not None:
            w, h = framed_image.size
        else:
            from app.core import storage
            with storage.open_image(sketch.reference_image_url) as im:
                w, h = im.size
        return w / h if h else 1.0
    except Exception:
        return 1.0


# ---------- response schema ----------

def response_schema() -> dict:
    """Built per call: the enums follow the JSON files, which can change on disk."""
    ids = {"type": "array", "items": {"type": "string"}}
    element = {"type": "string", "enum": df.element_keys(from_marks=True)}
    tip = {"type": "object", "properties": {"name": {"type": "string"}, "tip": {"type": "string"}},
           "required": ["name", "tip"]}
    region = {"type": "object",
              "properties": {"label": {"type": "string"}, "reason": {"type": "string"},
                             "contour_points": {"type": "array", "items": {"type": "integer"}}},
              "required": ["label", "reason", "contour_points"]}
    return {
        "type": "object",
        "properties": {
            "scene_summary": {"type": "string"},
            "scene_type": {"type": "string", "enum": SCENE_TYPES},
            "suggested_title": {"type": "string"},
            "focal_regions": {"type": "array", "items": region},
            "marks": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "mark_id": {"type": "string"},
                        "traces": {"type": "string"},
                        "element": element,
                        "role": {"type": "string", "enum": ROLES},
                        "depth": {"type": "string", "enum": DEPTHS},
                    },
                    "required": ["mark_id", "traces", "element", "role", "depth"],
                },
            },
            "plan_read": {
                "type": "object",
                "properties": {
                    "principles": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "properties": {
                                "principle": {"type": "string", "enum": df.principle_keys()},
                                "group": {"type": "string", "enum": plan_read.GROUPS},
                                "mark_ids": ids,
                                "elements": {"type": "array", "items": {"type": "string", "enum": df.element_keys()}},
                                "why": {"type": "string"},
                                "tips": {"type": "array", "items": tip},
                            },
                            "required": ["principle", "group", "mark_ids", "elements", "why", "tips"],
                        },
                    },
                    "relationships": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "properties": {
                                "type": {"type": "string", "enum": question_bank.relationship_types()},
                                "principle": {"type": "string", "enum": df.principle_keys()},
                                "objects": {"type": "array", "items": {"type": "string"}},
                                "mark_ids": ids,
                                "why": {"type": "string"},
                                "tips": {"type": "array", "items": tip},
                            },
                            "required": ["type", "principle", "objects", "mark_ids", "why", "tips"],
                        },
                    },
                    # With no strokes: gentle questions about the photo itself
                    # (December 3, 2026). Empty with strokes.
                    "scene_ideas": {"type": "array", "items": tip},
                },
                "required": ["principles", "relationships", "scene_ideas"],
            },
        },
        "required": ["scene_summary", "scene_type", "suggested_title", "focal_regions", "marks", "plan_read"],
    }


# ---------- cleaning ----------

def _text(v) -> str:
    return v.strip() if isinstance(v, str) else ""


def _no_ids(text: str) -> bool:
    return bool(text) and not _ID_IN_TEXT.search(text)


def _safe(text) -> str:
    """Text the sketcher will read, or "" when it is empty or names an id."""
    t = _text(text)
    return t if _no_ids(t) else ""


def clean(raw: dict, plan: MarksPlan, media: list[str]) -> dict:
    """Gemini's answer, checked against the strokes, the matrix and the bank.
    The areas are built here, from the depths Gemini read for each stroke."""
    raw = raw if isinstance(raw, dict) else {}
    visible = plan.visible_ids
    elements = set(df.element_keys(from_marks=True))

    readings = []
    for m in raw.get("marks") or []:
        if isinstance(m, dict) and m.get("mark_id") in visible and m.get("element") in elements \
                and m.get("role") in ROLES \
                and m["mark_id"] not in {r["mark_id"] for r in readings}:
            readings.append({k: m[k] for k in ("mark_id", "traces", "element", "role")})
            readings[-1]["traces"] = _safe(readings[-1]["traces"]) or "a stroke"
            readings[-1]["depth"] = m.get("depth") if m.get("depth") in DEPTHS else None

    depth = {r["mark_id"]: r["depth"] for r in readings if r["depth"]}
    area_list, joins = mark_geometry.areas(plan.geo, plan.marks, plan.aspect, depth)
    stroke_order = [f["id"] for f in plan.geo["marks"]]
    return {
        "marks": readings,
        "plan_read": plan_read.clean(raw.get("plan_read"), visible, media, stroke_order, area_list),
        "areas": area_list,
        "area_joins": joins,
        "media": media,
    }


# ---------- prepared prompts ----------

def _adopted_regions(sketch) -> set:
    return {
        p.get("region_ref") for p in (sketch.focal_points or [])
        if p.get("source") in ("adopted", "prompted") and p.get("region_ref") is not None
    } | {
        m.get("adopted_region") for m in (sketch.marks or [])
        if m.get("adopted_region") is not None and not m.get("erased")
    }


def focal_list(sketch, cached_scene: dict | None) -> list[dict]:
    """
    "You might want to consider adding these to your sketch" (design doc,
    item 25): the focal areas from the scene analysis that none of the
    sketcher's own strokes marks, strongest first, at most
    MAX_FOCAL_SUGGESTIONS. One added from this list (a prompted stroke along
    its outline) stays listed, with adopted True, so it can be taken off.
    """
    scene = cached_scene or {}
    own = [m for m in (sketch.marks or []) if m.get("source") != "prompted"]
    adopted = _adopted_regions(sketch)
    return [
        {**sg, "adopted": sg["region_ref"] in adopted}
        for sg in build_focal_suggestions(
            scene.get("focal_regions") or [], sketch.focal_points, own, scene.get("frame_aspect", 1.0))
    ][:MAX_FOCAL_SUGGESTIONS]


def assemble(cleaned: dict, sketch, cached_scene: dict | None, selected_ids: set[str] | None = None) -> dict:
    """The response: the plan read, the stroke readings, and the focal areas
    to consider (item 25). No questions: the card is one scroll. Run on every
    request, cached or not, so the areas follow the sketch's current strokes."""
    scene = cached_scene or {}
    return {
        "guide_source": "marks_analysis",
        "debug": DEBUG,
        "scene_type": scene.get("scene_type"),
        "marks": cleaned.get("marks") or [],
        "plan_read": cleaned.get("plan_read") or {"principles": [], "relationships": []},
        "areas": cleaned.get("areas") or [],
        "media": cleaned.get("media") or [],
        "focal_suggestions": focal_list(sketch, scene),
        "prepared_prompts": [],
    }


# ---------- the scene ----------

def clean_regions(raw_regions) -> list[dict]:
    """At most MAX_FOCAL_REGIONS, malformed outlines dropped (FocalRegion
    needs 3 points)."""
    cleaned = []
    for r in (raw_regions or [])[:MAX_FOCAL_REGIONS]:
        pts = r.get("contour_points") if isinstance(r, dict) else None
        label = (r.get("label") or "").strip() if isinstance(r, dict) else ""
        if not label or not isinstance(pts, list) or len(pts) < 6:
            continue
        pts = [max(0, min(1000, int(p))) for p in pts if isinstance(p, (int, float))][:28]  # 14 points max
        if len(pts) % 2:
            pts = pts[:-1]
        if len(pts) < 6:
            continue
        cleaned.append({
            "id": f"a{len(cleaned) + 1}",
            "label": label,
            "reason": (r.get("reason") or "").strip() or None,
            "contour_points": pts,
            "points": [[pts[k], pts[k + 1]] for k in range(0, len(pts), 2)],
        })
    return cleaned


def build_focal_suggestions(
    regions: list[dict],
    focal_points: list[dict] | None,
    marks: list[dict] | None = None,
    aspect: float | None = 1.0,
) -> list[dict]:
    """
    The focal_regions the sketcher has not noticed, strongest first, capped
    at MAX_FOCAL_SUGGESTIONS. An area counts as noticed when a focal point
    sits on it or a mark runs through it, decided by geometry
    (focal_pairing.py).
    """
    models = [FocalRegion(**r) for r in regions]
    points = [
        SketcherFocalPointInput(x=round(p["x"]), y=round(p["y"]), source="own")
        for p in (focal_points or [])
        if p.get("x") is not None and p.get("y") is not None
    ]
    suggestions = []
    for i in unmarked_region_indices(points, models, marks, aspect):
        anchor = region_anchor(models[i])
        if anchor is None:
            continue
        suggestions.append({
            "region_ref": i,
            "label": models[i].label,
            "reason": models[i].reason,
            "x": anchor[0],
            "y": anchor[1],
        })
        if len(suggestions) >= MAX_FOCAL_SUGGESTIONS:
            break
    return suggestions


# ---------- the call ----------

def analyze(pil_image: Image.Image, sketch, plan: MarksPlan) -> tuple[dict, str]:
    """
    One call on the (already resized) photo and, with strokes, the plan
    image. Returns (the cache entry, raw Gemini text). The cache entry keeps
    the layout the two calls had, so every reader stays as it was: the scene
    at the top, the plan read under "marks_analysis". Raises
    GeminiQuotaExceededError unchanged for the router to turn into a 429.
    """
    media = media_of(sketch)
    raw, raw_text = call_gemini_json_with_raw(
        build_prompt(plan, media), response_schema(),
        [pil_image, plan.image if plan.marks else None], mock_name="plan_read", thinking=PLAN_THINKING,
    )
    raw = raw if isinstance(raw, dict) else {}
    cleaned = clean(raw if plan.marks else {}, plan, media)
    # No strokes: ideas from the photo, so a sketcher who hasn't outlined
    # anything still gets a nudge (December 3, 2026). With strokes, tips
    # build on the strokes only.
    cleaned["plan_read"]["scene_ideas"] = [] if plan.marks else plan_read.clean_ideas(
        (raw.get("plan_read") or {}).get("scene_ideas"), media)
    w, h = pil_image.size
    result = {
        "scene_summary": _text(raw.get("scene_summary")),
        "scene_type": raw.get("scene_type") if raw.get("scene_type") in SCENE_TYPES else "mixed",
        "suggested_title": _text(raw.get("suggested_title")) or None,
        "focal_regions": clean_regions(raw.get("focal_regions")),
        # Stored with the result, so later geometry checks measure in the
        # same square units.
        "frame_aspect": round(w / h, 4) if h else 1.0,
        "marks_analysis": {"cleaned": cleaned},
    }
    # Content safety (Codex, December 1, 2026): after the structural checks,
    # before the router caches it. What fails is dropped; the rest stays.
    feedback_guard.screen_plan(result)
    if DEBUG:
        print("\n--- Plan read ---")
        print(f"  {result['scene_type']}  |  title: {result['suggested_title']!r}")
        print(f"  summary: {result['scene_summary']}")
        for r in result["focal_regions"]:
            print(f"  focal_region {r['id']}: {r['label']!r}  reason={r['reason']!r}")
        for m in cleaned["marks"]:
            print(f"  {m['mark_id']}: {m['traces']} ({m['element']}, {m['role']}, {m['depth']})")
        print(f"  areas: {cleaned['areas']}")
        for pr in cleaned["plan_read"]["principles"]:
            print(f"  {pr['group']:8} {pr['principle']:10} {pr['mark_ids']} {[t['name'] + ': ' + t['tip'] for t in pr['tips']]}")
        for r in cleaned["plan_read"]["relationships"]:
            print(f"    {r['principle']} > {r['type']} {r['mark_ids']} {[t['tip'] for t in r['tips']]}")
        print("--- end plan read ---\n")
    return result, raw_text
