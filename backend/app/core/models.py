"""
SQLAlchemy models for the tables described in ai_sketch_mentor_design_doc.md.

`sketchers` is not modeled here: Supabase Auth already owns that identity
in its own auth.users table. Every table below keys off `sketcher_id`, a
UUID that matches auth.uid() from the verified JWT (see app/auth.py) — no
local users table to keep in sync.
"""
import uuid
from datetime import datetime

from sqlalchemy import Column, String, Text, DateTime, Date, ForeignKey, Boolean, JSON, Integer
from sqlalchemy.dialects.postgresql import UUID
from geoalchemy2 import Geography

from app.core.database import Base


def gen_uuid():
    return str(uuid.uuid4())


class Sketch(Base):
    """
    Created immediately at photo upload (design doc, Section 5, step 1),
    not later at final save. `location`/`captured_at` are populated from
    EXIF when available and stay nullable otherwise.
    """
    __tablename__ = "sketches"

    id = Column(UUID(as_uuid=False), primary_key=True, default=gen_uuid)
    sketcher_id = Column(UUID(as_uuid=False), nullable=False, index=True)

    title = Column(String, nullable=True)
    # Field notes: the place, the surroundings, what the sketcher saw. They
    # follow the sketch: whoever can see it reads them, and the coach reads
    # them (December 12, 2026; the share and coach switches are gone).
    field_notes = Column(Text, nullable=True)
    # Personal reflection (December 12, 2026): what the sketcher wants to
    # remember, written once the final is uploaded. Only its owner ever
    # reads it: never in a sketch, card or public response, never in search
    # or hashtags, never sent to the coach. Read and saved only through
    # GET/PUT /api/sketches/{id}/reflection (features/notes/router.py).
    reflection = Column(Text, nullable=True)

    style = Column(String, nullable=True)  # ink_and_wash | realistic | minimalist | reportage
    scene_type = Column(String, nullable=True)
    # Full scene-analysis response (scene_summary, focal_regions,
    # perspective, prepared_prompts, debug_raw_gemini_response, plan_fingerprint),
    # cached verbatim the first time Gemini computes it for this sketch.
    # The photo and crop_transform can never change after creation
    # (sketches.py has no route that edits either), so the only thing
    # that can make a cached analysis stale is a different `style` --
    # scene_analysis.py's endpoint reuses this instead of re-calling
    # Gemini whenever the requested style still matches `style` above.
    # Null until the first successful analysis.
    cached_scene_analysis = Column(JSON, nullable=True)

    reference_image_url = Column(String, nullable=True)
    final_sketch_url = Column(String, nullable=True)
    final_at = Column(DateTime, nullable=True)  # when the final was uploaded (its upload's time)
    final_sketch_provided = Column(Boolean, default=False)
    # Critique call progress: None (never run) | 'pending' | 'done' | 'failed'.
    # Set by features/critique_agent/router.py, polled by EditSketch.jsx.
    critique_status = Column(String, nullable=True)
    # The plan read in the background after Save in Capture (design doc,
    # item 56): None | 'pending' | 'done' | 'failed'. Set by
    # POST /api/sketches/{id}/read-plan (marks_analysis/router.py).
    plan_status = Column(String, nullable=True)

    # geography(Point, 4326) — see design doc, Section 3 "Location capture"
    location = Column(Geography(geometry_type="POINT", srid=4326), nullable=True)
    # Human-readable "City, Country" for `location` above -- set once,
    # either from Gemini's own reading of the EXIF coordinates (scene_
    # analysis.py, when the sketch doesn't have a location yet) or from
    # whichever search result the sketcher picked in the location field
    # (sketches.py's update_sketch). Cleared alongside `location` whenever
    # that's explicitly cleared. Deliberately stored rather than resolved
    # live on every read -- see LocationSearchField.jsx.
    location_label = Column(String, nullable=True)
    captured_at = Column(DateTime, nullable=True)  # from EXIF, not upload time

    # Untouched upload, kept alongside reference_image_url once the
    # sketcher crops/pans/zooms it (CapturePage.jsx's CropFrame) -- not
    # read anywhere yet, but keeps the door open for a future re-crop
    # feature instead of forcing a re-upload from the phone.
    original_image_url = Column(String, nullable=True)
    # { aspect_ratio, offset_x, offset_y, zoom } from cropMath.js, exactly
    # as the sketcher set it -- kept as explicit, queryable data (not just
    # implicit in the baked pixels) since what someone chose to zoom into
    # or crop out is itself a signal of what caught their attention. Null
    # when the sketcher didn't touch the crop (reference_image_url is then
    # just the original, unmodified).
    crop_transform = Column(JSON, nullable=True)

    # One entry per confirmed focal point once the sketcher has been
    # through FocalFrameEditor.jsx (mark, then frame-refine) in the sketch
    # flow: [{x, y, source, region_ref, paired_label, paired_region_ref,
    # pairing_method, pairing_distance}, ...], schemas.PairedFocalPoint's
    # own shape, x/y normalized against whatever frame reference_image_url
    # currently shows (so this stays valid even if a later pass re-crops
    # and reprojects every point into the new frame -- see
    # features/sketches/router.py's focal_frame endpoint). Null until that flow has
    # been completed at least once for this sketch.
    focal_points = Column(JSON, nullable=True)
    # The sketcher's planning marks (Marks.jsx): freehand lines
    # drawn over the framed photo, [{color, width, points: [[x, y], ...]}]
    # in the same 0-1000 frame space as focal_points. Kept as data rather
    # than baked into reference_image_url so scene analysis sees a clean
    # photo; coaching calls can render them onto a composite when needed.
    marks = Column(JSON, nullable=True)
    # Guided-question answers, one {prompt, response} per pick, appended
    # by POST /api/sketches/{id}/session-choices. Read by the critique call.
    session_choices = Column(JSON, nullable=True)
    # Closest paints, as pigment codes (design doc, item 28): `scene` from
    # the reference photo, `sketch` from the final sketch. The sketcher can
    # correct the sketch's list by hand on the sketch page.
    palettes = Column(JSON, nullable=True)
    # The Value and Color tabs (design doc, item 37): how many values the
    # value study uses, and the gamut mask ({"corners": [{h, c, paint_id}]}).
    value_levels = Column(Integer, nullable=True)
    gamut_mask = Column(JSON, nullable=True)
    # Who sees the shared sketch: members | followers | private
    # (app/core/visibility.py). And whether the sketcher Glazed the final.
    visibility = Column(String, nullable=False, default="members", server_default="members")
    glazed = Column(Boolean, nullable=False, default=False, server_default="false")
    # No longer read (December 12, 2026): the coach always reads the field
    # notes, and they always follow the sketch. Kept so old rows load.
    # The sketcher lets the critique read the text of their voice notes
    # (November 18, 2026). Off unless they turn it on.
    notes_for_coach = Column(Boolean, nullable=False, default=False, server_default="false")
    # Others see the field notes (typed, and the voice notes' text, never the
    # recordings) only when this is on. Off by default (November 20, 2026).
    notes_shared = Column(Boolean, nullable=False, default=False, server_default="false")
    # Others see the AI's feedback on the final unless the sketcher keeps it
    # private. On by default (December 3, 2026).
    feedback_shared = Column(Boolean, nullable=False, default=True, server_default="true")
    # Inside the sketcher's home area: the location is hidden from everyone
    # else (app/core/home_area.py, November 25, 2026).
    location_hidden = Column(Boolean, nullable=False, default=False, server_default="false")
    # The event this sketch was made at (design doc, item 49): set by Capture on
    # the event page or by Link to an event in Update, never by a hashtag.
    # Null when it belongs to no event.
    event_id = Column(UUID(as_uuid=False), nullable=True, index=True)
    # The style the coach saw in the final sketch, and the sketcher's answer:
    # None not answered, True agreed, False changed it (then `style` holds
    # their pick). Design doc, item 39.
    style_detected = Column(String, nullable=True)
    style_confirmed = Column(Boolean, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)


class AdmiredSketcher(Base):
    """A name on the sketcher's admired list (design doc, items 36 and 39):
    the coach reads the list as their taste and never writes as them. Was
    the `personas` table until December 1, 2026."""
    __tablename__ = "admired_sketchers"

    id = Column(UUID(as_uuid=False), primary_key=True, default=gen_uuid)
    sketcher_id = Column(UUID(as_uuid=False), nullable=False, index=True)
    name = Column(String, nullable=False)
    link = Column(String, nullable=True)        # their page
    location = Column(String, nullable=True)    # where they sketch
    created_at = Column(DateTime, default=datetime.utcnow)

class CritiqueResponse(Base):
    """
    One row per Critique Agent call (design doc: "Each call's response is
    stored as its own row"). `decision_trace` stays voice-free JSON so
    longitudinal tracking doesn't drift with tone tuning.
    """
    __tablename__ = "critique_responses"

    id = Column(UUID(as_uuid=False), primary_key=True, default=gen_uuid)
    sketch_id = Column(UUID(as_uuid=False), ForeignKey("sketches.id"), nullable=False, index=True)
    sketcher_id = Column(UUID(as_uuid=False), nullable=False, index=True)

    decision_trace = Column(JSON, nullable=False, default=dict)
    critique = Column(Text, nullable=False)
    prior_review_summary = Column(Text, nullable=True)
    final_sketch_provided = Column(Boolean, default=False)

    created_at = Column(DateTime, default=datetime.utcnow)


class Profile(Base):
    """
    Lightweight app-level profile row, keyed to Supabase's auth.users.id.
    `location` is the sketcher's own general location (e.g. "Portland, OR"),
    not tied to any one sketch -- distinct from Sketch.location, which is a
    specific sketch's GPS point. No auto-create trigger on auth.users yet,
    so app/features/profile/router.py upserts a bare row on first GET rather than
    assuming one already exists.
    """
    __tablename__ = "profiles"

    id = Column(UUID(as_uuid=False), primary_key=True)  # == auth.uid()
    display_name = Column(String, nullable=True)
    avatar_url = Column(String, nullable=True)
    location = Column(String, nullable=True)
    # The sketcher page (design doc, item 36): its address (/@username), a
    # short self-introduction, links to their social pages, up to 6 pinned
    # sketches, and the photo of their kit (item 28).
    username = Column(String, nullable=True, unique=True)
    bio = Column(Text, nullable=True)
    links = Column(JSON, nullable=True)
    featured_sketch_ids = Column(JSON, nullable=True)
    kit_photo_url = Column(String, nullable=True)  # the first bag photo, before kit_photos
    # What's in my bag: up to 3 photos, "/uploads/<file>" (design doc, item 44).
    kit_photos = Column(JSON, nullable=True)
    # Before the paint library (item 46): the palette's paint ids. Now
    # palette_items; kept until every row has moved.
    favorite_paints = Column(JSON, nullable=True)
    # My palette's pans, laid out like the tin (profile/router.py, clean_palette_layout).
    palette_layout = Column(JSON, nullable=True)
    # The home area (app/core/home_area.py): private, seen only by the
    # sketcher. Sketches inside it show no location to anyone else.
    home_location = Column(Geography(geometry_type="POINT", srid=4326), nullable=True)
    home_radius_m = Column(Integer, nullable=True)
    # Events the sketcher marked Interested show on their page to others
    # only when this is on (design doc, item 49).
    show_attending_events = Column(Boolean, nullable=False, default=False)
    created_at = Column(DateTime, default=datetime.utcnow)


class KitItem(Base):
    """
    One tool in a sketcher's bag (design doc, items 28 and 44): a category
    from a fixed list, a name, an optional short tip and link, and its pin
    on a bag photo. Paints are not here: they are My palette
    (profiles.favorite_paints). `source` is `own` for one the sketcher added,
    `ai` for one the kit reading call found.
    """
    __tablename__ = "kit_items"

    id = Column(UUID(as_uuid=False), primary_key=True, default=gen_uuid)
    sketcher_id = Column(UUID(as_uuid=False), nullable=False, index=True)

    # pen | ink | brush | paper | sketchbook | palette | clips | easel | bag | other
    category = Column(String, nullable=False)
    label = Column(String, nullable=False)
    note = Column(String, nullable=True)   # a short tip: "extra fine nib"
    link = Column(String, nullable=True)   # where to buy it, from the sketcher
    # Where the tool sits on a bag photo: {photo: 0-2, x, y} with x and y
    # from 0 to 1 from the top left; none for a tool not on a photo.
    spot = Column(JSON, nullable=True)
    source = Column(String, nullable=False, default="own")

    created_at = Column(DateTime, default=datetime.utcnow)


class KitWish(Base):
    """A tool a sketcher starred in someone else's bag: their wish list
    (item 44). Only they see it; it goes when the tool does."""
    __tablename__ = "kit_wishlist"

    sketcher_id = Column(UUID(as_uuid=False), primary_key=True)
    kit_item_id = Column(UUID(as_uuid=False), primary_key=True)
    created_at = Column(DateTime, default=datetime.utcnow)


class Paint(Base):
    """
    One paint in the community library (design doc, item 46): our starter
    list (checked, no brand) and the paints sketchers add, unique by brand
    and name. A paint added by a sketcher is checked once 3 other sketchers
    carry it (features/paints/router.py).
    """
    __tablename__ = "paints"

    id = Column(String, primary_key=True)            # 'pb29', or 'c-xxxxxxxx'
    brand = Column(String, nullable=True)
    name = Column(String, nullable=False)
    pigment_codes = Column(JSON, nullable=False, default=list)
    hex = Column(String, nullable=False)
    lean = Column(String, nullable=True)
    # transparent | semi_transparent | semi_opaque | opaque, as on the tube
    opacity = Column(String, nullable=True)
    added_by = Column(UUID(as_uuid=False), nullable=True)
    checked = Column(Boolean, nullable=False, default=False)
    created_at = Column(DateTime, default=datetime.utcnow)


class PaletteItem(Base):
    """A paint a sketcher carries: My palette, in order (item 46)."""
    __tablename__ = "palette_items"

    sketcher_id = Column(UUID(as_uuid=False), primary_key=True)
    paint_id = Column(String, primary_key=True)
    position = Column(Integer, nullable=False, default=0)
    created_at = Column(DateTime, default=datetime.utcnow)


class PaintFlag(Base):
    """"Report a mistake" on a library paint (item 46). Chan reviews these."""
    __tablename__ = "paint_flags"

    paint_id = Column(String, primary_key=True)
    sketcher_id = Column(UUID(as_uuid=False), primary_key=True)
    note = Column(Text, nullable=True)
    resolved = Column(Boolean, nullable=False, default=False)
    created_at = Column(DateTime, default=datetime.utcnow)


class Follow(Base):
    """One sketcher following another (design doc, item 33)."""
    __tablename__ = "sketcher_follows"

    follower_id = Column(UUID(as_uuid=False), primary_key=True)
    followed_id = Column(UUID(as_uuid=False), primary_key=True, index=True)
    created_at = Column(DateTime, default=datetime.utcnow)


class SketchLike(Base):
    """One like on a shared sketch (design doc, item 33)."""
    __tablename__ = "sketch_likes"

    sketch_id = Column(UUID(as_uuid=False), ForeignKey("sketches.id", ondelete="CASCADE"), primary_key=True)
    sketcher_id = Column(UUID(as_uuid=False), primary_key=True)
    created_at = Column(DateTime, default=datetime.utcnow)


class SketchComment(Base):
    """A comment on a shared sketch (design doc, item 32)."""
    __tablename__ = "sketch_comments"

    id = Column(UUID(as_uuid=False), primary_key=True, default=gen_uuid)
    sketch_id = Column(UUID(as_uuid=False), ForeignKey("sketches.id", ondelete="CASCADE"), nullable=False, index=True)
    author_id = Column(UUID(as_uuid=False), nullable=False)
    body = Column(Text, nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow)


class SketchUpload(Base):
    """One sketch upload: a progress sketch or the final (design doc,
    items 35 and 38). The final is the upload whose url equals
    sketches.final_sketch_url. `position` is the sketcher's order."""
    __tablename__ = "sketch_uploads"

    id = Column(UUID(as_uuid=False), primary_key=True, default=gen_uuid)
    sketch_id = Column(UUID(as_uuid=False), ForeignKey("sketches.id", ondelete="CASCADE"), nullable=False, index=True)
    sketcher_id = Column(UUID(as_uuid=False), nullable=False)
    url = Column(String, nullable=False)
    position = Column(Integer, nullable=False, default=0)
    created_at = Column(DateTime, default=datetime.utcnow)




class SketchNote(Base):
    """The sketcher's own notes on a sketch, recorded on location (November
    18, 2026): a voice note (kind 'voice', with a text version the AI
    writes) or a short clip of the scene (kind 'clip', up to 30 seconds).
    Kind 'reflection' (December 12, 2026): a voice reflection, part of the
    sketch's personal reflection. Only its owner ever sees it or its text."""
    __tablename__ = "sketch_notes"

    id = Column(UUID(as_uuid=False), primary_key=True, default=gen_uuid)
    sketch_id = Column(UUID(as_uuid=False), ForeignKey("sketches.id", ondelete="CASCADE"), nullable=False, index=True)
    sketcher_id = Column(UUID(as_uuid=False), nullable=False)
    kind = Column(String, nullable=False)               # voice | clip | reflection
    file_name = Column(String, nullable=False)          # in storage (core/storage.py)
    content_type = Column(String, nullable=False)
    duration_s = Column(Integer, nullable=True)
    size_bytes = Column(Integer, nullable=True)
    transcript = Column(Text, nullable=True)
    transcript_status = Column(String, nullable=True)   # pending | done | failed (voice only)
    # The sketcher changed the AI's text (shown as "edited").
    transcript_edited = Column(Boolean, nullable=False, default=False, server_default="false")
    created_at = Column(DateTime, default=datetime.utcnow)

# ---- events and scouted spots (design doc, items 49 and 50) ----

class Event(Base):
    """A casual meet-up or an organised event, always at a real place."""
    __tablename__ = "events"

    id = Column(UUID(as_uuid=False), primary_key=True, default=gen_uuid)
    organizer_id = Column(UUID(as_uuid=False), nullable=False, index=True)
    type = Column(String, nullable=False)            # meetup | organised (who sets it up, how far it reaches)
    format = Column(String, nullable=False, default="crawl")  # crawl | workshop | symposium | festival
    title = Column(String, nullable=False)
    description = Column(Text, nullable=True)
    theme = Column(String, nullable=True)
    hashtag = Column(String, nullable=False)         # without the #
    starts_at = Column(DateTime(timezone=True), nullable=False)
    ends_at = Column(DateTime(timezone=True), nullable=False)
    time_zone = Column(String, nullable=False, default="UTC")
    place_name = Column(String, nullable=False)
    location = Column(Geography(geometry_type="POINT", srid=4326), nullable=False)
    spot_id = Column(UUID(as_uuid=False), nullable=True)
    org_name = Column(String, nullable=True)
    org_url = Column(String, nullable=True)
    cover_image_url = Column(String, nullable=True)
    website_url = Column(String, nullable=True)
    ticket_url = Column(String, nullable=True)
    hidden = Column(Boolean, nullable=False, default=False)
    created_at = Column(DateTime(timezone=True), default=datetime.utcnow)


class EventInstructor(Base):
    """A featured instructor: a sketcher who confirms, or a plain name."""
    __tablename__ = "event_instructors"

    id = Column(UUID(as_uuid=False), primary_key=True, default=gen_uuid)
    event_id = Column(UUID(as_uuid=False), nullable=False, index=True)
    sketcher_id = Column(UUID(as_uuid=False), nullable=True)
    name = Column(String, nullable=True)
    status = Column(String, nullable=False, default="invited")  # invited | confirmed | declined
    position = Column(Integer, nullable=False, default=0)
    created_at = Column(DateTime(timezone=True), default=datetime.utcnow)


class EventInterest(Base):
    __tablename__ = "event_interest"

    event_id = Column(UUID(as_uuid=False), primary_key=True)
    sketcher_id = Column(UUID(as_uuid=False), primary_key=True)
    created_at = Column(DateTime(timezone=True), default=datetime.utcnow)


class EventReport(Base):
    __tablename__ = "event_reports"

    event_id = Column(UUID(as_uuid=False), primary_key=True)
    sketcher_id = Column(UUID(as_uuid=False), primary_key=True)
    reason = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), default=datetime.utcnow)


class EventComment(Base):
    """A question or comment on an event (the Comments component)."""
    __tablename__ = "event_comments"

    id = Column(UUID(as_uuid=False), primary_key=True, default=gen_uuid)
    event_id = Column(UUID(as_uuid=False), nullable=False, index=True)
    author_id = Column(UUID(as_uuid=False), nullable=False)
    body = Column(Text, nullable=False)
    created_at = Column(DateTime(timezone=True), default=datetime.utcnow)


class EventHiddenSketch(Base):
    __tablename__ = "event_hidden_sketches"

    event_id = Column(UUID(as_uuid=False), primary_key=True)
    sketch_id = Column(UUID(as_uuid=False), primary_key=True)


class SketchTag(Base):
    """A hashtag in a sketch's title or field notes, lower case, no #."""
    __tablename__ = "sketch_tags"

    sketch_id = Column(UUID(as_uuid=False), primary_key=True)
    tag = Column(String, primary_key=True)


class Spot(Base):
    """A scouted place: a name, a note and its photos (item 50)."""
    __tablename__ = "spots"

    id = Column(UUID(as_uuid=False), primary_key=True, default=gen_uuid)
    sketcher_id = Column(UUID(as_uuid=False), nullable=False, index=True)
    name = Column(String, nullable=False)
    note = Column(Text, nullable=True)
    place_name = Column(String, nullable=True)
    location = Column(Geography(geometry_type="POINT", srid=4326), nullable=True)
    visibility = Column(String, nullable=False, default="private")  # private | followers
    created_at = Column(DateTime(timezone=True), default=datetime.utcnow)


class SpotPhoto(Base):
    __tablename__ = "spot_photos"

    id = Column(UUID(as_uuid=False), primary_key=True, default=gen_uuid)
    spot_id = Column(UUID(as_uuid=False), nullable=False, index=True)
    image_url = Column(String, nullable=False)
    taken_at = Column(DateTime(timezone=True), nullable=True)
    position = Column(Integer, nullable=False, default=0)
    created_at = Column(DateTime(timezone=True), default=datetime.utcnow)


# ---- content safety (December 1, 2026) ----

class ContentCheck(Base):
    """One moderation result (app/core/moderation.py). Photos get a row when
    they are saved (kind 'photo', ref = the stored file name), so Done and
    the critique can wait for it or refuse a blocked photo. Notes and the
    AI's feedback get a row only when they fail, as a log for tuning the
    limits. No image or text is ever kept here, only scores."""
    __tablename__ = "content_checks"

    id = Column(UUID(as_uuid=False), primary_key=True, default=gen_uuid)
    kind = Column(String, nullable=False)              # photo | note | feedback
    ref = Column(String, nullable=False)               # file name, or table.column:id
    sketcher_id = Column(UUID(as_uuid=False), nullable=True)
    status = Column(String, nullable=False)            # pending | ok | hold | block | error
    category = Column(String, nullable=True)           # the category that decided it
    scores = Column(JSON, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)


# ---- daily limits on AI calls (December 10, 2026) ----

class AiUsage(Base):
    """How many paid AI calls one sketcher made of one kind on one day
    (Bangkok time). app/core/ai_limits.py reads and counts it."""
    __tablename__ = "ai_usage"

    sketcher_id = Column(UUID(as_uuid=False), primary_key=True)
    kind = Column(String, primary_key=True)            # ideas | feedback | kit
    day = Column(Date, primary_key=True)
    count = Column(Integer, nullable=False, default=0)
