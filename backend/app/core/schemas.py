"""
Pydantic shapes shared by more than one feature. Feature-specific request
and response models live in each feature's own schemas.py. Keep these in
sync with gemini_call_schemas.md.
"""
from datetime import datetime
from typing import Optional, Literal

from pydantic import BaseModel, Field


Style = Literal["ink_and_wash", "realistic", "minimalist", "reportage"]


# Scene analysis focal region; also read by sketches (focal-point pairing).
class FocalRegion(BaseModel):
    label: str
    # Flat (x, y) pairs -- [x1, y1, x2, y2, ...] -- tracing the object's
    # actual visible outline, 0-1000 scale. Replaced the old rectangular
    # bounding_box after a real-world test (see parking-lot.md) showed
    # Gemini can trace a reasonable silhouette, not just a box -- the
    # design doc's Section 7 fallback criteria never had to trigger.
    contour_points: list[int] = Field(..., min_length=6)  # at least 3 points
    # The same outline in the marks' shape (design doc, item 17): "a1",
    # "a2", ... strongest first, and [[x, y], ...] in 0-1000 frame units.
    # Added by FastAPI from contour_points, which Gemini still returns as a
    # flat list (nested arrays broke its response schema). Results cached
    # before this change have neither; read them with region_points().
    id: Optional[str] = None
    points: Optional[list[list[float]]] = None
    # Why the eye lands here, one short sentence (scene analysis prompt).
    reason: Optional[str] = None


def region_points(region) -> list[list[float]]:
    """A focal area's outline as [[x, y], ...], from `points` or, for
    results cached before item 17, from the flat contour_points."""
    get = region.get if isinstance(region, dict) else lambda k: getattr(region, k, None)
    pts = get("points")
    if pts:
        return [list(p) for p in pts]
    flat = get("contour_points") or []
    return [[flat[k], flat[k + 1]] for k in range(0, len(flat) - 1, 2)]


# What started an item (design doc, item 20): "intended" when the sketcher
# started it with no guide question, "prompted" when a guide question did.
# Used for marks, principle intents and relationship answers. Old values
# load through normalize_source: own -> intended, adopted -> prompted.
Source = Literal["intended", "prompted"]
_OLD_SOURCE = {"own": "intended", "adopted": "prompted"}


def normalize_source(value: str | None) -> str | None:
    return _OLD_SOURCE.get(value, value) if value else value


class SessionChoice(BaseModel):
    """
    One saved guide answer, written by sketches, read by critique_agent.
    Only two kinds are written now: the plan read rating (key "plan_read")
    and a bookmarked tip (key "bookmark"). Answers saved earlier under other
    keys (mark_meaning, media, ...) are stored as plain dicts and still load.
    """
    prompt: str
    # The picked option's text, or the tip's name for a bookmark.
    response: str = Field(..., max_length=200)
    key: Optional[str] = None
    # When it was answered (UTC, ISO 8601), set by the server.
    answered_at: Optional[str] = None
    # key "plan_read": the sketcher's one rating of the whole read
    # ("Is this right?"). vote None clears it.
    vote: Optional[Literal["up", "down"]] = None
    # key "bookmark": prompt is the tip, response its name, principle the
    # principle it is under. bookmarked False clears it.
    bookmarked: Optional[bool] = None
    principle: Optional[str] = None
