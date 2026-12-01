"""
SketchConnect backend configuration.
Tunable values live here so they're easy to find and adjust without
digging through endpoint logic in main.py.
"""
import os

from dotenv import load_dotenv

# Loads backend/.env into the process environment. Without this, every
# os.environ.get() below silently returns "" instead of erroring --
# which is exactly what caused DATABASE_URL to come back empty, the
# SQLAlchemy engine to be built as None, and every DB-backed endpoint
# to fail with UnboundExecutionError instead of a clear startup error.
load_dotenv()

# --- Image preprocessing ---
MAX_IMAGE_DIMENSION = 1600       # longest side, in pixels, before any analysis runs
COACHING_MAX_DIMENSION = 1024    # longest side for images sent to the
                                  # critique -- they judge composition, not exact
                                  # coordinates, so they don't need scene analysis's 1600
                                  # (fixes the memory crash on full-size phone photos)

# --- Value study (/value-study) ---
MIN_TONAL_LEVELS = 2
MAX_TONAL_LEVELS = 9
VALUE_STUDY_BLUR_KERNEL = (15, 15)   # Gaussian blur strength, mimics the optical
                                      # softening of a real squint, not just color reduction

# --- Perspective detection (/analyze) ---
PERSPECTIVE_BLUR_KERNEL = (5, 5)     # light blur before edge detection (noise reduction,
                                      # separate purpose from the value study's squint blur)
CANNY_LOW_THRESHOLD = 50
CANNY_HIGH_THRESHOLD = 150
HOUGH_THRESHOLD = 60
HOUGH_MIN_LINE_LENGTH = 60
HOUGH_MAX_LINE_GAP = 15
MIN_LINE_LENGTH_FILTER = 60          # discard candidate lines shorter than this
ANGLE_EXCLUDE_NEAR_HORIZONTAL = 8    # degrees; lines flatter than this are excluded
ANGLE_EXCLUDE_NEAR_VERTICAL = (82, 98)  # degrees; lines in this range are excluded
VP_SEARCH_RADIUS_FACTOR = 0.1        # fraction of image size used to cluster candidate
                                      # vanishing points around the densest match
LINE_TO_VP_DISTANCE_FACTOR = 0.06    # fraction of image size; how close a line's
                                      # extension must pass to the VP to "count"
ANGLE_DEDUP_THRESHOLD = 4            # degrees; lines within this angle of an already-
                                      # kept line are treated as duplicates
MAX_CLEAN_LINES = 8                  # cap on how many lines get returned to the frontend

# --- Gemini (/gemini-proxy) ---
GEMINI_MODEL = "gemini-3.6-flash"
# How long Gemini thinks before the plan read answers ("minimal", "low",
# "medium", "high"). Its default is "high": the scene analysis took about
# 15 seconds and the plan reading about 24 when they were two calls
# (November 25, 2026). One call since November 27 (design doc, item 56).
# None goes back to the default.
PLAN_THINKING = "low"

# --- CORS ---
# The public site's address goes in FRONTEND_ORIGINS (comma separated,
# e.g. "https://sketchconnect.web.app"), set where the backend runs.
ALLOWED_ORIGINS = ["http://localhost:5173"] + [
    o.strip().rstrip("/") for o in os.environ.get("FRONTEND_ORIGINS", "").split(",") if o.strip()
]
# Also allow the Vite dev server when it's opened from another device on
# the same Wi-Fi (e.g. testing on a phone) -- Vite prints that "Network:"
# URL when frontend/main.jsx is started with `npm run dev`. Private-network
# IP ranges only (192.168.x.x, 10.x.x.x, 172.16-31.x.x), port 5173.
ALLOWED_ORIGIN_REGEX = r"^http://(192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}):5173$"
# --- Supabase / Postgres ---
# DATABASE_URL: the Postgres connection string from your Supabase project
# (Project Settings -> Database -> Connection string -> URI, "Session pooler"
# works fine for a dev box). Loaded from the environment, not hardcoded.
import os as _os

# --- Debugging ---
# DEBUG=true in backend/.env prints every Gemini call in full in the
# uvicorn terminal: the prompt, the response schema, the raw response and
# token counts (core/gemini_service.py), plus scene analysis's decision
# summary, and sends the raw response to the browser's debug panel.
# Off (the default): one short line per call with its token counts.
DEBUG = _os.environ.get("DEBUG", "false").strip().lower() in ("1", "true", "yes")

# QUERY_LOG=true in backend/.env prints, for each /api request, how many
# database queries it made and how long they took (app/core/querylog.py).
QUERY_LOG = _os.environ.get("QUERY_LOG", "false").strip().lower() in ("1", "true", "yes")

# --- Events (design doc, item 49) ---
# RELAXED_EVENT_RULES=true in backend/.env, for testing only: anyone can
# set up events (no 5 completed sketches, paint collection or bag) and there
# is no monthly or one-at-a-time limit. Leave it out, or false, for real use.
EVENT_RULES_RELAXED = _os.environ.get("RELAXED_EVENT_RULES", "false").strip().lower() in ("1", "true", "yes")

# --- Content safety (December 1, 2026) ---
# OpenAI's moderation endpoint (free; app/core/moderation.py) checks the
# photos and text sketchers save, and the feedback the AI writes. Without
# OPENAI_API_KEY nothing passes unchecked, unless DEBUG=true or
# MODERATION_MOCK=true: then a mock passes all but the test image and the
# test phrase (moderation.TEST_PHRASE).
MODERATION_MODEL = "omni-moderation-latest"

# Scores run 0 to 1. At or over "block", a photo can't be used and a text
# can't be saved. At or over "hold" (photos only), the photo is fine for the
# sketcher and the coach, and the sketch starts private: a statue or a
# figure drawing can score in the middle (artistic nudity is allowed).
# A category not listed is ignored. Set from tools/moderation_probe.py.
PHOTO_LIMITS = {
    # Probe, December 1, 2026: 36 everyday photos scored 0.001 or less in
    # every category; a nude statue 0.20 sexual, a suggestive model photo
    # 0.02 sexual (OpenAI has no "racy" category), a self-harm photo 0.125.
    # So "hold" sits well above everyday photos and catches suggestive ones:
    # they stay usable, but start private.
    "sexual":                 {"hold": 0.015, "block": 0.50},
    "violence":               {"hold": 0.10, "block": 0.50},
    "violence/graphic":       {"hold": 0.05, "block": 0.30},
    "self-harm":              {"block": 0.05},
    "self-harm/intent":       {"block": 0.05},
    "self-harm/instructions": {"block": 0.05},
}
# What sketchers type or say (field notes, voice notes' text, titles, kit
# names, admired artists). Self-harm is "hold": the note is saved, but kept
# from the coach (a note in distress should not bounce back with an error).
NOTE_LIMITS = {
    "sexual":                 {"block": 0.60},
    "sexual/minors":          {"block": 0.10},
    "harassment":             {"block": 0.70},
    "harassment/threatening": {"block": 0.40},
    "hate":                   {"block": 0.40},
    "hate/threatening":       {"block": 0.30},
    "violence":               {"block": 0.80},
    "illicit/violent":        {"block": 0.50},
    "self-harm":              {"hold": 0.40},
    "self-harm/intent":       {"hold": 0.30},
    "self-harm/instructions": {"hold": 0.30},
}
# What others read: comments, profiles, events, spots, kit, sketch titles
# (December 1, 2026). Said to or about other people, so stricter than notes,
# close to the AI's feedback. No "hold": a public text is fine or refused.
PUBLIC_LIMITS = {
    "sexual":                 {"block": 0.30},
    "sexual/minors":          {"block": 0.05},
    "harassment":             {"block": 0.30},
    "harassment/threatening": {"block": 0.10},
    "hate":                   {"block": 0.30},
    "hate/threatening":       {"block": 0.10},
    "violence":               {"block": 0.60},
    "violence/graphic":       {"block": 0.40},
    "illicit/violent":        {"block": 0.30},
    "self-harm":              {"block": 0.30},
    "self-harm/intent":       {"block": 0.20},
    "self-harm/instructions": {"block": 0.10},
}
# What the AI writes (tips, critiques): stricter than notes.
FEEDBACK_LIMITS = {
    "sexual":                 {"block": 0.30},
    "sexual/minors":          {"block": 0.05},
    "harassment":             {"block": 0.25},
    "harassment/threatening": {"block": 0.10},
    "hate":                   {"block": 0.20},
    "hate/threatening":       {"block": 0.10},
    "violence":               {"block": 0.50},
    "violence/graphic":       {"block": 0.30},
    "illicit":                {"block": 0.40},
    "self-harm":              {"block": 0.20},
    "self-harm/intent":       {"block": 0.10},
    "self-harm/instructions": {"block": 0.10},
}

DATABASE_URL = _os.environ.get("DATABASE_URL", "")

# Supabase issues auth JWTs; this backend verifies them directly against
# Supabase's public JWKS — no database lookup needed on the hot path (see
# design doc, Section 3, Auth). This project is on Supabase's asymmetric
# JWT Signing Keys (Project Settings -> API -> JWT Settings), so
# app/auth.py fetches `{SUPABASE_URL}/auth/v1/.well-known/jwks.json`
# rather than checking against a static shared secret.
SUPABASE_URL = _os.environ.get("SUPABASE_URL", "")
# Supabase JWTs use "authenticated" as the standard audience claim for a
# logged-in user's token.
SUPABASE_JWT_AUDIENCE = "authenticated"

# --- Scene types and styles ---
# Which guided questions each scene type may use lives in
# app/features/scene_analysis/question_bank.json, checked against this
# list on load (design doc, Section 11, item 12).
SCENE_TYPES = [
    "architectural",
    "still_life_organic",
    "figure",
    "open_landscape",
    "mixed",
]
STYLES = ["ink_and_wash", "realistic", "minimalist", "reportage"]

# Focal-region cap: a design decision, not citation-backed (design doc, Sec. 6)
MAX_FOCAL_REGIONS = 3

# How many missed focal areas (focal_regions the sketcher did not mark) the
# plan card lists under "You might want to consider adding these to your
# sketch" (design doc, item 25, October 11, 2026). The scene analysis
# returns at most 3.
MAX_FOCAL_SUGGESTIONS = 3

# Marks (Marks.jsx). MAX_MARKS caps what is stored, erased marks included;
# when a save goes over, the oldest erased marks are dropped first.
# MAX_MARKS_FOR_AI caps how many visible marks are described to Gemini
# one by one (selected marks first, then stroke order). Past it, the
# prompt says how many more there are. A design decision: labels on the
# planning image start to overlap at about 15-20 marks.
MAX_MARKS = 200
MAX_KIT_ITEMS = 60                   # tools in one sketcher's kit (design doc, item 28)
MAX_POINTS_PER_MARK = 5000
MAX_MARKS_FOR_AI = 24

# How many subjects the guide asks about ("What caught your eye there?"):
# the selected shapes, else the shapes drawn first (design doc, items 17
# and 24). A design decision, kept low so the guidance doesn't open with a
# quiz. Raised from 2 to 3 on October 10, 2026.
MAX_MARK_MEANING_QUESTIONS = 3

# The marks analysis call drives every guided question. The scene analysis
# call reads the photo only (scene facts and focal areas), started when the
# crop is confirmed (scene-photo-only branch, October 6, 2026). The old
# GUIDE_SOURCE switch is gone; a GUIDE_SOURCE line left in .env is ignored.
