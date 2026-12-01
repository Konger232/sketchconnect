"""
Admired sketchers (design doc, items 36 and 39): a list of names on the
sketcher page, visible only to the sketcher. The one coach reads them as
the sketcher's taste, the direction they are reaching for; it never writes
as them (critique_agent/service.py, admired_taste_text). Nothing is
generated from a name: the per-artist personas were removed on December 1,
2026, to keep the sketchers' trust.

GET    /api/admired        the list, oldest first
POST   /api/admired        add a name (at most MAX_ADMIRED)
PATCH  /api/admired/{id}   change the link or location (a new name means
                           remove and add)
DELETE /api/admired/{id}   remove one
"""
import uuid
from urllib.parse import urlparse

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.core.auth import get_current_sketcher_id
from app.core.database import get_db
from app.core.models import AdmiredSketcher
from app.features.admired.schemas import AdmiredAddRequest, AdmiredUpdateRequest

router = APIRouter(prefix="/api", tags=["admired"])

MAX_ADMIRED = 5


def admired_to_dict(a: AdmiredSketcher) -> dict:
    return {"id": a.id, "name": a.name, "link": a.link, "location": a.location}


def _clean_link(url: str | None) -> str | None:
    url = (url or "").strip()
    if not url:
        return None
    if not url.startswith(("http://", "https://")):
        url = "https://" + url
    if len(url) > 200 or " " in url or "." not in urlparse(url).netloc:
        raise HTTPException(422, "That link doesn't look like a web address.")
    return url


def admired_list(db: Session, sketcher_id: str) -> list[AdmiredSketcher]:
    return (
        db.query(AdmiredSketcher)
        .filter(AdmiredSketcher.sketcher_id == sketcher_id)
        .order_by(AdmiredSketcher.created_at, AdmiredSketcher.id)
        .all()
    )


def _own(db: Session, admired_id: str, sketcher_id: str) -> AdmiredSketcher:
    try:
        uuid.UUID(admired_id)
    except ValueError:
        raise HTTPException(404, "Not on your list")
    a = db.query(AdmiredSketcher).filter(
        AdmiredSketcher.id == admired_id, AdmiredSketcher.sketcher_id == sketcher_id
    ).first()
    if a is None:
        raise HTTPException(404, "Not on your list")
    return a


@router.get("/admired")
async def list_admired(
    db: Session = Depends(get_db),
    sketcher_id: str = Depends(get_current_sketcher_id),
):
    return [admired_to_dict(a) for a in admired_list(db, sketcher_id)]


@router.post("/admired")
async def add_admired(
    body: AdmiredAddRequest,
    db: Session = Depends(get_db),
    sketcher_id: str = Depends(get_current_sketcher_id),
):
    name = " ".join(body.name.split())
    link = _clean_link(body.link)
    current = admired_list(db, sketcher_id)
    if any(a.name.lower() == name.lower() for a in current):
        raise HTTPException(409, f"{name} is already on your list.")
    if len(current) >= MAX_ADMIRED:
        raise HTTPException(422, f"Your list holds at most {MAX_ADMIRED} sketchers.")
    a = AdmiredSketcher(sketcher_id=sketcher_id, name=name, link=link,
                        location=(body.location or "").strip()[:80] or None)
    db.add(a)
    db.commit()  # the name's content check runs here (content_guard.py)
    db.refresh(a)
    return admired_to_dict(a)


@router.patch("/admired/{admired_id}")
async def update_admired(
    admired_id: str,
    body: AdmiredUpdateRequest,
    db: Session = Depends(get_db),
    sketcher_id: str = Depends(get_current_sketcher_id),
):
    a = _own(db, admired_id, sketcher_id)
    if body.link is not None:
        a.link = _clean_link(body.link)
    if body.location is not None:
        a.location = body.location.strip()[:80] or None
    db.commit()
    return admired_to_dict(a)


@router.delete("/admired/{admired_id}")
async def remove_admired(
    admired_id: str,
    db: Session = Depends(get_db),
    sketcher_id: str = Depends(get_current_sketcher_id),
):
    db.delete(_own(db, admired_id, sketcher_id))
    db.commit()
    return {"deleted": True}
