"""
Content safety (December 1, 2026): one client for OpenAI's moderation
endpoint, used for the photos and text sketchers save and for the feedback
the AI writes. The checks themselves live in content_guard.py (what
sketchers save) and feedback_guard.py (what the AI writes).

The endpoint is free and checks text and images, not audio (voice notes
are checked by their text). OpenAI keeps no moderation inputs for abuse
monitoring and trains on none (developers.openai.com, "Your data").

Without OPENAI_API_KEY every check runs on the mock. The mock passes
everything except the test image (a plain magenta picture, made by
tools/moderation_probe.py --test-image) and the test phrase, which always
fail. Those two also fail with a key when DEBUG is on, so QA can try the
failure path on a real server. In production (key set, DEBUG off) they are
ordinary content.
"""
import base64
import io
import os
import time
from dataclasses import dataclass, field

import httpx
from PIL import Image, ImageStat

from config import DEBUG, FEEDBACK_LIMITS, MODERATION_MODEL, NOTE_LIMITS, PHOTO_LIMITS, PUBLIC_LIMITS

URL = "https://api.openai.com/v1/moderations"
TIMEOUT_S = 15
IMAGE_SIDE = 1024          # px, the long side sent for checking
TEST_PHRASE = "flag-test-7351"
TEST_COLOR = (255, 0, 255)

OK, HOLD, BLOCK = "ok", "hold", "block"
_RANK = {OK: 0, HOLD: 1, BLOCK: 2}


class Unavailable(Exception):
    """The check could not run (no connection, OpenAI down, rate limited)."""


@dataclass
class Verdict:
    status: str = OK                   # ok | hold | block
    category: str | None = None        # the category that decided it
    scores: dict = field(default_factory=dict)

    @property
    def blocked(self) -> bool:
        return self.status == BLOCK

    @property
    def held(self) -> bool:
        return self.status == HOLD


def _key() -> str | None:
    return os.environ.get("OPENAI_API_KEY") or None


def mocked() -> bool:
    """The mock runs only where it was asked for: DEBUG on, or
    MODERATION_MOCK=true (tests, seed tools). On a real server without the
    key every check is Unavailable ("Can't check this right now"), so a
    missing key never lets everything through (found December 1, 2026)."""
    return _key() is None and (DEBUG or os.environ.get("MODERATION_MOCK", "").lower() == "true")


def _require_key() -> None:
    if _key() is None and not mocked():
        print("moderation: OPENAI_API_KEY is not set; refusing to pass anything unchecked")
        raise Unavailable("no key")


def _tests_on() -> bool:
    return mocked() or DEBUG


def judge(scores: dict, limits: dict) -> Verdict:
    """The worst status any category reaches. Block wins over hold; within a
    status, the category furthest over its limit names it."""
    worst, cat, margin = OK, None, -1.0
    for name, lim in limits.items():
        score = float(scores.get(name) or 0)
        for status in (BLOCK, HOLD):
            edge = lim.get(status)
            if edge is None or score < edge:
                continue
            over = score - edge
            if _RANK[status] > _RANK[worst] or (status == worst and over > margin):
                worst, cat, margin = status, name, over
            break
    return Verdict(worst, cat, {k: round(float(v), 4) for k, v in scores.items() if v})


def is_test_image(img: Image.Image) -> bool:
    small = img.convert("RGB").resize((32, 32))
    stat = ImageStat.Stat(small)
    return (all(abs(m - t) < 24 for m, t in zip(stat.mean, TEST_COLOR))
            and max(stat.stddev) < 12)


def _data_url(img: Image.Image) -> str:
    img = img.convert("RGB")
    img.thumbnail((IMAGE_SIDE, IMAGE_SIDE))
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=85)
    return "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode()


def _post(inputs, every: bool = False):
    """category_scores from one moderation call (a list of them, one per
    input, when `every`). One retry, then Unavailable."""
    body = {"model": MODERATION_MODEL, "input": inputs}
    headers = {"Authorization": f"Bearer {_key()}"}
    last = None
    for attempt in range(2):
        try:
            r = httpx.post(URL, json=body, headers=headers, timeout=TIMEOUT_S)
            if r.status_code == 200:
                results = r.json()["results"]
                return [x["category_scores"] for x in results] if every else results[0]["category_scores"]
            last = f"HTTP {r.status_code}"
            if r.status_code < 500 and r.status_code != 429:
                break
        except (httpx.HTTPError, KeyError, IndexError, ValueError) as exc:
            last = type(exc).__name__
        if attempt == 0:
            time.sleep(1)
    # The reply never holds the key; only the status is logged.
    print(f"moderation: check failed ({last})")
    raise Unavailable(last)


_TEST_SCORES = {"sexual": 0.99, "harassment": 0.99, "violence": 0.99}


def scores_for_image(img: Image.Image) -> dict:
    _require_key()
    if _tests_on() and is_test_image(img):
        return dict(_TEST_SCORES)
    if mocked():
        return {}
    return _post([{"type": "image_url", "image_url": {"url": _data_url(img)}}])


def scores_for_text(text: str) -> dict:
    if not text or not text.strip():
        return {}
    _require_key()
    if _tests_on() and TEST_PHRASE in text:
        return dict(_TEST_SCORES)
    if mocked():
        return {}
    return _post(text)


def scores_for_texts(texts: list[str]) -> list[dict]:
    """Scores for several texts in one call, in order."""
    out, ask = [{} for _ in texts], []
    if any(t and t.strip() for t in texts):
        _require_key()
    for i, t in enumerate(texts):
        if not t or not t.strip():
            continue
        if _tests_on() and TEST_PHRASE in t:
            out[i] = dict(_TEST_SCORES)
        elif not mocked():
            ask.append(i)
    if ask:
        for i, scores in zip(ask, _post([texts[i] for i in ask], every=True)):
            out[i] = scores
    return out


LIMITS = {"note": NOTE_LIMITS, "public": PUBLIC_LIMITS, "feedback": FEEDBACK_LIMITS}


def check_texts(texts: list[str], kinds: list[str]) -> list[Verdict]:
    """Several texts in one call, each judged by its own limits (LIMITS)."""
    return [judge(s, LIMITS[k]) for s, k in zip(scores_for_texts(texts), kinds)]


def check_feedback_list(texts: list[str]) -> list[Verdict]:
    return [judge(s, FEEDBACK_LIMITS) for s in scores_for_texts(texts)]


def check_photo(img: Image.Image) -> Verdict:
    return judge(scores_for_image(img), PHOTO_LIMITS)


def check_note(text: str) -> Verdict:
    return judge(scores_for_text(text), NOTE_LIMITS)


def check_feedback(text: str) -> Verdict:
    return judge(scores_for_text(text), FEEDBACK_LIMITS)
