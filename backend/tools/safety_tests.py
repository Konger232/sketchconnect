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



# ---- what sketchers save (content_guard.py) ----

from sqlalchemy.exc import UnboundExecutionError
from sqlalchemy.orm import Session

from app.core import content_guard as g
from app.core.models import ContentCheck, Sketch, SketchNote

g._record = lambda *a, **k: None  # no database here


def flush_passes(*objs) -> bool:
    """True when the text check let the save through (the flush then fails
    only for want of a database)."""
    session = Session()
    for o in objs:
        session.add(o)
    try:
        session.flush()
    except UnboundExecutionError:
        return True
    finally:
        session.close()
    raise AssertionError("flush passed with no database?")


def refused(fn, cls=None):
    try:
        fn()
    except g.ContentRejected as exc:
        return cls is None or type(exc) is cls
    return False


@test
def field_notes_save_as_usual():
    assert flush_passes(Sketch(sketcher_id="00000000-0000-0000-0000-000000000001",
                               title="Wat Pho gate", field_notes="Hot, noisy, lovely light."))


@test
def a_refused_field_note_is_not_saved():
    sketch = Sketch(sketcher_id="00000000-0000-0000-0000-000000000001",
                    field_notes=f"notes {m.TEST_PHRASE}")
    assert refused(lambda: flush_passes(sketch))


@test
def an_edited_voice_note_text_is_checked():
    note = SketchNote(sketch_id="00000000-0000-0000-0000-000000000002", sketcher_id="00000000-0000-0000-0000-000000000001",
                      kind="voice", file_name="n.webm", content_type="audio/webm", transcript=m.TEST_PHRASE)
    assert refused(lambda: flush_passes(note))


@test
def a_check_that_cannot_run_says_try_again():
    old = m.check_note
    m.check_note = lambda t: (_ for _ in ()).throw(m.Unavailable("down"))
    try:
        sketch = Sketch(sketcher_id="00000000-0000-0000-0000-000000000001", title="Market")
        assert refused(lambda: flush_passes(sketch), g.CheckUnavailable)
    finally:
        m.check_note = old


@test
def unwatched_tables_are_not_checked():
    # The log itself, for one: no call, no refusal.
    assert flush_passes(ContentCheck(kind="note", ref=m.TEST_PHRASE, status="ok"))


@test
def a_held_note_saves_but_stays_from_the_coach():
    old = m.check_note
    m.check_note = lambda t: m.Verdict(m.HOLD, "self-harm/intent")
    try:
        assert flush_passes(Sketch(sketcher_id="00000000-0000-0000-0000-000000000001", field_notes="..."))
        assert g.for_coach("...") is None
    finally:
        m.check_note = old


@test
def an_ordinary_note_goes_to_the_coach():
    assert g.for_coach("Started with the roofline.") == "Started with the roofline."


@test
def upload_check_refuses_the_test_image():
    assert refused(lambda: g.check_photo_now(Image.new("RGB", (300, 300), m.TEST_COLOR), "u"))


@test
def a_held_photo_is_fine_for_a_sketch_but_not_a_cover():
    old = m.check_photo
    m.check_photo = lambda img: m.Verdict(m.HOLD, "sexual")
    try:
        img = Image.new("RGB", (50, 50))
        assert g.check_photo_now(img, "u").held
        assert refused(lambda: g.check_photo_now(img, "u", allow_hold=False))
    finally:
        m.check_photo = old


class FakeDB:
    """require_clean's one query: the photo's logged status."""
    def __init__(self, statuses):
        self.statuses = statuses

    def query(self, *a):
        return self

    def filter(self, *conds):
        self.name = conds[-1].right.value
        return self

    def first(self):
        status = self.statuses.get(self.name)
        return type("Row", (), {"status": status})() if status else None


@test
def done_passes_a_checked_photo_and_reports_a_hold():
    db = FakeDB({"a.jpg": "ok", "b.jpg": "hold"})
    assert g.require_clean(db, ["/uploads/a.jpg"], "u") is False
    assert g.require_clean(db, ["/uploads/a.jpg", "/uploads/b.jpg", None], "u") is True


@test
def done_refuses_a_blocked_photo():
    assert refused(lambda: g.require_clean(FakeDB({"a.jpg": "block"}), ["/uploads/a.jpg"], "u"))


@test
def done_waits_for_a_check_still_running():
    import threading
    gate = threading.Event()
    old = m.check_photo
    m.check_photo = lambda img: (gate.wait(5), m.Verdict(m.BLOCK, "sexual"))[1]
    statuses = {}
    g._record = lambda kind, ref, sid, verdict=None, status=None: statuses.__setitem__(ref, status or verdict.status)
    try:
        g.check_photo_later("/uploads/slow.jpg", Image.new("RGB", (40, 40)), "u")
        threading.Timer(0.3, gate.set).start()
        assert refused(lambda: g.require_clean(FakeDB(statuses), ["/uploads/slow.jpg"], "u"))
    finally:
        m.check_photo = old
        g._record = lambda *a, **k: None


@test
def done_checks_a_photo_never_checked():
    old_open, old_check = g.storage.open_image, m.check_photo
    g.storage.open_image = lambda url: Image.new("RGB", (40, 40))
    m.check_photo = lambda img: m.Verdict(m.BLOCK, "violence")
    try:
        assert refused(lambda: g.require_clean(FakeDB({}), ["/uploads/old.jpg"], "u"))
    finally:
        g.storage.open_image, m.check_photo = old_open, old_check


@test
def done_says_try_again_when_the_check_cannot_run():
    old_open, old_check = g.storage.open_image, m.check_photo
    g.storage.open_image = lambda url: Image.new("RGB", (40, 40))
    m.check_photo = lambda img: (_ for _ in ()).throw(m.Unavailable("down"))
    try:
        assert refused(lambda: g.require_clean(FakeDB({}), ["/uploads/x.jpg"], "u"), g.CheckUnavailable)
    finally:
        g.storage.open_image, m.check_photo = old_open, old_check


@test
def the_app_answers_422_with_the_reason():
    from fastapi.testclient import TestClient
    import main

    @main.app.get("/__refuse_test")
    def _refuse():
        raise g.ContentRejected(g.BLOCKED_PHOTO)

    @main.app.get("/__unchecked_test")
    def _unchecked():
        raise g.CheckUnavailable(g.UNCHECKED_PHOTO)
    client = TestClient(main.app)
    r = client.get("/__refuse_test")
    assert r.status_code == 422 and r.json()["detail"] == g.BLOCKED_PHOTO
    r = client.get("/__unchecked_test")
    assert r.status_code == 503 and r.json()["detail"] == g.UNCHECKED_PHOTO

    @main.app.get("/__removed_test")
    def _removed():
        raise g.PhotoRemoved(g.BLOCKED_PHOTO)
    r = client.get("/__removed_test")
    assert r.status_code == 422 and r.json()["removed"] is True
    assert client.get("/__refuse_test").json()["removed"] is False


@test
def a_blocked_photo_is_never_served():
    from app.core import media
    import time
    g._blocked.add("refused.jpg")
    e = int(time.time()) + 600
    try:
        media.media("refused.jpg", e, media._sig("refused.jpg", e))
        raise AssertionError("served")
    except media.HTTPException as exc:
        assert exc.status_code == 404
    finally:
        g._blocked.discard("refused.jpg")


@test
def a_photo_blocked_at_done_is_remembered():
    try:
        g.require_clean(FakeDB({"bad.jpg": "block"}), ["/uploads/bad.jpg"], "u")
    except g.ContentRejected:
        pass
    assert g.is_blocked("bad.jpg")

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
