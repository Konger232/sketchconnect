"""The personal reflection is only ever its owner's (December 12, 2026).

Owner-only access to GET/PUT /api/sketches/{id}/reflection and to voice
reflections; never in a sketch, card or public response; never in the
shared voice notes; never sent to the coach; available only once the final
is in; checked like a note."""
from datetime import datetime

import pytest
from fastapi import FastAPI, HTTPException, Request
from fastapi.testclient import TestClient

from app.core import content_guard, storage
from app.core.auth import get_current_sketcher_id
from app.core.database import get_db
from app.core.models import Sketch, SketchNote
from app.features.critique_agent.service import voice_notes_text
from app.features.notes import router as notes
from app.features.sketches.router import _sketch_card, _sketch_to_dict
from tests.fake_db import FakeDB

OWNER, OTHER = "11111111-1111-1111-1111-111111111111", "22222222-2222-2222-2222-222222222222"
SECRET = "I almost gave up today, then the light changed."
FIELD = "Busy market, a vendor singing, light from the left."


def make_sketch(final=True, **kw):
    return Sketch(id="s1", sketcher_id=OWNER, title="Market", field_notes=FIELD, reflection=SECRET,
                  final_sketch_url="final.jpg" if final else None, location=None, visibility="members",
                  created_at=datetime(2026, 12, 1), **kw)


def make_note(kind, text, i):
    return SketchNote(id=f"n{i}", sketch_id="s1", sketcher_id=OWNER, kind=kind, file_name=f"f{i}.m4a",
                      content_type="audio/mp4", transcript=text, transcript_status="done",
                      transcript_edited=False, created_at=datetime(2026, 12, 1, 10, i))


@pytest.fixture
def world():
    return FakeDB(make_sketch(), make_note("voice", "Traffic noise, hot sun.", 1),
                  make_note("reflection", "This one made me proud.", 2))


@pytest.fixture
def client(world, monkeypatch):
    app = FastAPI()
    app.include_router(notes.router)

    def who(request: Request):
        me = request.headers.get("x-test-user")
        if not me:
            raise HTTPException(401, "Not signed in")
        return me

    app.dependency_overrides[get_db] = lambda: world
    app.dependency_overrides[get_current_sketcher_id] = who
    monkeypatch.setattr(storage, "save_bytes", lambda *a, **k: None)
    monkeypatch.setattr(notes, "_transcribe_in_background", lambda *a, **k: None)
    return TestClient(app)


as_owner, as_other = {"x-test-user": OWNER}, {"x-test-user": OTHER}


# ---- the endpoints: owner only ----

def test_owner_reads_reflection(client):
    r = client.get("/api/sketches/s1/reflection", headers=as_owner)
    assert r.status_code == 200 and r.json()["text"] == SECRET


def test_other_sketcher_cannot_read_reflection(client):
    r = client.get("/api/sketches/s1/reflection", headers=as_other)
    assert r.status_code == 404 and SECRET not in r.text


def test_visitor_cannot_read_reflection(client):
    r = client.get("/api/sketches/s1/reflection")
    assert r.status_code == 401 and SECRET not in r.text


def test_other_sketcher_cannot_write_reflection(client, world):
    r = client.put("/api/sketches/s1/reflection", json={"text": "hijacked"}, headers=as_other)
    assert r.status_code == 404
    assert world.rows[0].reflection == SECRET


def test_owner_writes_reflection(client, world):
    r = client.put("/api/sketches/s1/reflection", json={"text": "  New thought.  "}, headers=as_owner)
    assert r.status_code == 200 and world.rows[0].reflection == "New thought."


def test_no_reflection_before_the_final(client, world):
    world.rows[0].final_sketch_url = None
    assert client.put("/api/sketches/s1/reflection", json={"text": "x"}, headers=as_owner).status_code == 409
    files = {"file": ("r.m4a", b"audio", "audio/mp4")}
    assert client.post("/api/sketches/s1/notes", data={"kind": "reflection"}, files=files, headers=as_owner).status_code == 409


def test_owner_records_voice_reflection_after_final(client, world):
    files = {"file": ("r.m4a", b"audio", "audio/mp4")}
    r = client.post("/api/sketches/s1/notes", data={"kind": "reflection"}, files=files, headers=as_owner)
    assert r.status_code == 200 and r.json()["kind"] == "reflection"


def test_other_sketcher_cannot_list_or_play_voice_reflections(client):
    assert client.get("/api/sketches/s1/notes", headers=as_other).status_code == 404
    assert client.get("/api/notes/n2/file", headers=as_other).status_code == 404
    assert client.patch("/api/notes/n2", json={"transcript": "x"}, headers=as_other).status_code == 404
    assert client.delete("/api/notes/n2", headers=as_other).status_code == 404


# ---- never part of what others (or the coach) get ----

@pytest.mark.parametrize("viewer", [None, OTHER, ""])
def test_sketch_response_has_no_reflection(viewer):
    data = _sketch_to_dict(make_sketch(), viewer_id=viewer)
    assert "reflection" not in data and SECRET not in repr(data)
    assert data["field_notes"] == FIELD  # field notes follow the sketch


@pytest.mark.parametrize("viewer", [None, OTHER, OWNER])
def test_card_has_no_reflection(viewer):
    data = _sketch_card(make_sketch(), viewer)
    assert "reflection" not in data and SECRET not in repr(data)


def test_shared_voice_notes_leave_out_voice_reflections(world):
    shared = notes.shared_voice_notes(world, world.rows[0])
    assert [n["transcript"] for n in shared] == ["Traffic noise, hot sun."]


def test_coach_never_reads_the_reflection(world, monkeypatch):
    monkeypatch.setattr(content_guard, "for_coach", lambda t: t)
    text = voice_notes_text(world, world.rows[0])
    assert FIELD in text and "Traffic noise" in text  # field notes: always read now
    assert SECRET not in text and "made me proud" not in text


def test_reflection_is_content_checked():
    assert content_guard.WATCHED[Sketch]["reflection"] == "note"
    assert content_guard.WATCHED[SketchNote]["transcript"] == "note"
