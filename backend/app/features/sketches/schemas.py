"""
Sketch requests (plain CRUD on the sketches table, not a Gemini call),
including focal-point input for the focal-frame save.
"""
from datetime import datetime
from typing import Optional, Literal

from pydantic import BaseModel, Field

from app.core.schemas import Style

class LocationInput(BaseModel):
    lat: float
    lon: float
    # Human-readable label to store alongside the coordinates --
    # sent by the frontend's LocationSearchField whenever it already
    # has one on hand (a search result's own label, or the label
    # already showing from Gemini's EXIF reading), so update_sketch
    # never has to resolve one itself.
    label: Optional[str] = None


class SketchUpdateRequest(BaseModel):
    title: Optional[str] = None
    field_notes: Optional[str] = None
    location: Optional[LocationInput] = None
    # Both added for the capture wizard's Step 2 (title/style/location/
    # date-time in one form, per parking-lot.md) -- style was previously
    # only ever set inside scene_analysis.py's own endpoint; Step 2 needs
    # to persist it before navigating to Step 3, so SketchFlowPage's
    # existing "does this sketch already have a style?" resume check
    # skips straight past its now-dead style-picker step.
    style: Optional[Style] = None
    captured_at: Optional[datetime] = None
    # Who sees the shared sketch (app/core/visibility.py), and whether the
    # final was Glazed by the sketcher.
    visibility: Optional[Literal["members", "followers", "private"]] = None
    glazed: Optional[bool] = None
    # Share the field notes (typed, and the voice notes' text) with whoever
    # can see the sketch. Off by default (November 20, 2026).
    notes_shared: Optional[bool] = None
    feedback_shared: Optional[bool] = None
    # The sketcher's answer to the coach's style (item 39): True agreed,
    # False picked another (sent with `style`).
    style_confirmed: Optional[bool] = None
    # Link the sketch to an event (item 49), or null to unlink it. Only a
    # field present in the request changes it (model_fields_set).
    event_id: Optional[str] = None


# --- Focal-point marking (prototype-stage — not yet wired to an endpoint;
# see claude/parking-lot.md, "Focal-area marking: sketcher-marks-first +
# Gemini-suggests interaction"). These shapes exist so features/sketches/focal_pairing.py
# has something concrete to type against ahead of the real capture-flow build. ---

PairingMethod = Literal["region_ref", "contains", "nearest", "unmatched"]


class SketcherFocalPointInput(BaseModel):
    """
    One point as it comes off the marking/crop/refine UI — either the
    sketcher's own free placement, or a Gemini `focal_regions` suggestion
    they adopted. 0-1000 scale, same convention as `FocalRegion.contour_points`.
    """
    x: int
    y: int
    source: Literal["own", "adopted"]
    # Only meaningful when source == "adopted". This is a *positional*
    # index into that sketch's cached `focal_regions` list, not a stored
    # id — FocalRegion has no id field today. Stable for one sketch's
    # lifetime since `cached_scene_analysis` is written once and never
    # reordered (see models.py's Sketch.cached_scene_analysis comment),
    # but a real id should replace this if focal_regions ever becomes
    # independently editable.
    region_ref: Optional[int] = None


class PairedFocalPoint(SketcherFocalPointInput):
    """SketcherFocalPointInput plus what focal_pairing.py resolved it to."""
    paired_label: Optional[str] = None
    paired_region_ref: Optional[int] = None
    pairing_method: PairingMethod
    # Distance (0-1000 scale) from the point to the paired region's
    # boundary. 0 for "region_ref"/"contains" (already inside or already
    # known); set for "nearest"; None for "unmatched".
    pairing_distance: Optional[float] = None


class AdoptMarkRequest(BaseModel):
    """
    A "Yes, add it" to "There is the ... here" (design doc, items 13 and
    17): the missed focal area becomes a mark along its traced outline,
    with source "prompted". The colour, width and size come from the
    browser, since they are CSS tokens (--mark-color, --mark-size-*).
    """
    # Index into the sketch's cached focal_regions, as sent in
    # SceneAnalysisResponse.focal_suggestions[].region_ref.
    region_ref: int
    color: str = "#fde68a"
    width: float = Field(6.5, gt=0, le=50)
    size_mm: Optional[float] = Field(None, gt=0, le=10)


class MarkSelectionRequest(BaseModel):
    """
    The ids of the marks the sketcher has selected (the Select tool on
    Edit's Plan photo). Every other mark is unselected. Unknown and erased
    ids are ignored.
    """
    selected_ids: list[str] = Field(default_factory=list, max_length=200)
