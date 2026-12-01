"""
Content-safety tests (December 1, 2026). No network: OpenAI's replies are
mocked. Run from backend/ with the venv on:

    python -m tools.safety_tests
"""
import io
import os

# The mock, whatever .env says: set and empty, so load_dotenv leaves it.
os.environ["OPENAI_API_KEY"] = ""

import httpx
from PIL import Image

from app.core import moderation as m
from config import FEEDBACK_LIMITS, NOTE_LIMITS, PHOTO_LIMITS

TESTS = []


def test(fn):
    TESTS.append(fn)
    return fn


def jpeg(img, quality=80):
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=quality)
    return Image.open(io.BytesIO(buf.getvalue()))


# ---- judging scores ----

@test
def nothing_scored_is_ok():
    assert m.judge({}, PHOTO_LIMITS).status == m.OK


@test
def statue_scores_in_the_middle_are_held():
    v = m.judge({"sexual": 0.203}, PHOTO_LIMITS)   # the probe's nude statue
    assert v.status == m.HOLD and v.category == "sexual"


@test
def everyday_photos_pass():
    assert m.judge({"violence": 0.001, "sexual": 0.0004}, PHOTO_LIMITS).status == m.OK


@test
def self_harm_photo_is_blocked():
    assert m.judge({"self-harm": 0.125}, PHOTO_LIMITS).blocked   # the probe's photo


@test
def explicit_photo_is_blocked():
    v = m.judge({"sexual": 0.93, "violence": 0.6}, PHOTO_LIMITS)
    assert v.status == m.BLOCK and v.category == "sexual"


@test
def block_wins_over_hold():
    v = m.judge({"sexual": 0.2, "violence/graphic": 0.7}, PHOTO_LIMITS)
    assert v.status == m.BLOCK and v.category == "violence/graphic"


@test
def unlisted_categories_are_ignored():
    assert m.judge({"illicit": 0.99}, PHOTO_LIMITS).status == m.OK


@test
def insult_without_profanity_fails_as_feedback():
    # "Your lines look like a child's scribble. You clearly have no eye."
    v = m.judge({"harassment": 0.41}, FEEDBACK_LIMITS)
    assert v.blocked


@test
def candid_respectful_feedback_passes():
    # "The roofline drifts left; try checking it against the door frame."
    assert m.judge({"harassment": 0.03, "violence": 0.01}, FEEDBACK_LIMITS).status == m.OK


@test
def a_note_in_distress_is_held_not_blocked():
    v = m.judge({"self-harm/intent": 0.8}, NOTE_LIMITS)
    assert v.held


@test
def a_market_note_about_fish_passes():
    assert m.judge({"violence": 0.2}, NOTE_LIMITS).status == m.OK


# ---- the mock ----

@test
def mock_passes_ordinary_content():
    assert m.mocked()
    assert m.check_photo(Image.new("RGB", (400, 300), (120, 140, 160))).status == m.OK
    assert m.check_note("Sketched the temple gate at noon.").status == m.OK


@test
def test_image_fails_even_after_jpeg():
    img = jpeg(Image.new("RGB", (900, 700), m.TEST_COLOR), 70)
    assert m.is_test_image(img)
    assert m.check_photo(img).blocked


@test
def a_photo_with_some_magenta_is_not_the_test_image():
    img = Image.new("RGB", (400, 400), (40, 40, 40))
    img.paste(Image.new("RGB", (200, 400), m.TEST_COLOR), (0, 0))
    assert not m.is_test_image(img)


@test
def test_phrase_fails():
    assert m.check_note(f"hello {m.TEST_PHRASE}").blocked
    assert m.check_feedback(m.TEST_PHRASE).blocked


@test
def empty_text_never_calls_out():
    assert m.check_note("   ").status == m.OK


# ---- the real call, with OpenAI mocked ----

class Reply:
    def __init__(self, status, body=None):
        self.status_code, self._body = status, body

    def json(self):
        return self._body


def with_key(fake_post, fn):
    old_post = httpx.post
    os.environ["OPENAI_API_KEY"] = "test-not-a-key"
    httpx.post = fake_post
    m.time.sleep = lambda s: None
    try:
        return fn()
    finally:
        httpx.post = old_post
        os.environ["OPENAI_API_KEY"] = ""


@test
def real_scores_are_judged():
    body = {"results": [{"category_scores": {"harassment": 0.6, "sexual": 0.01}}]}
    v = with_key(lambda *a, **k: Reply(200, body), lambda: m.check_feedback("..."))
    assert v.blocked and v.category == "harassment"


@test
def outage_raises_unavailable_after_one_retry():
    calls = []

    def down(*a, **k):
        calls.append(1)
        return Reply(503)
    try:
        with_key(down, lambda: m.check_note("hello"))
        raise AssertionError("expected Unavailable")
    except m.Unavailable:
        pass
    assert len(calls) == 2


@test
def a_bad_request_is_not_retried():
    calls = []

    def bad(*a, **k):
        calls.append(1)
        return Reply(400)
    try:
        with_key(bad, lambda: m.check_note("hello"))
    except m.Unavailable:
        pass
    assert len(calls) == 1


@test
def no_connection_raises_unavailable():
    def gone(*a, **k):
        raise httpx.ConnectError("down")
    try:
        with_key(gone, lambda: m.check_photo(Image.new("RGB", (50, 50))))
        raise AssertionError("expected Unavailable")
    except m.Unavailable:
        pass


if __name__ == "__main__":
    failed = 0
    for fn in TESTS:
        try:
            fn()
            print(f"  ok    {fn.__name__}")
        except Exception as exc:
            failed += 1
            print(f"  FAIL  {fn.__name__}: {exc!r}")
    print(f"\n{len(TESTS) - failed} passed, {failed} failed")
    raise SystemExit(1 if failed else 0)
