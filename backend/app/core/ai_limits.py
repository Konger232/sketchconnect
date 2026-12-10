"""
Daily limits on the paid AI calls, per sketcher (December 10, 2026).

Each call to Gemini costs money, and nothing else stops one account from
asking again and again. Each kind has its own limit, set to how often it
is really used:

    ideas     Get ideas in Tips (the plan read)      10 a day
    feedback  the critique on a final sketch          3 a day
    kit       What's in my bag (reading a bag photo)  1 a day

Only calls that reached Gemini and came back count; a failed call or a
read served from the cache costs nothing. Days run on Bangkok time. The
accounts in UNLIMITED (the designer's, for testing) have no limit.
Counts live in the ai_usage table (models.AiUsage).
"""
from datetime import datetime, timedelta, timezone

from fastapi import HTTPException
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.core.database import SessionLocal
from app.core.models import AiUsage, Profile

LIMITS = {"ideas": 10, "feedback": 3, "kit": 1}
UNLIMITED = {"kongiverse"}

MESSAGES = {
    "ideas": "That's all the ideas for today. More tomorrow.",
    "feedback": "That's all the feedback for today. Try again tomorrow.",
    "kit": "Your bag can be read once a day. Try again tomorrow, or tap the photo to add gear yourself.",
}

BANGKOK = timezone(timedelta(hours=7))


def _today():
    return datetime.now(BANGKOK).date()


def _unlimited(db: Session, sketcher_id: str) -> bool:
    profile = db.get(Profile, sketcher_id)
    return bool(profile and profile.username in UNLIMITED)


def used(db: Session, sketcher_id: str, kind: str) -> int:
    row = db.get(AiUsage, (str(sketcher_id), kind, _today()))
    return row.count if row else 0


def allowed(db: Session, sketcher_id: str, kind: str) -> bool:
    if _unlimited(db, sketcher_id):
        return True
    return used(db, sketcher_id, kind) < LIMITS[kind]


def require(db: Session, sketcher_id: str, kind: str) -> None:
    """Refuse the request (429, with a calm message) when today's limit is
    used up."""
    if not allowed(db, sketcher_id, kind):
        raise HTTPException(429, MESSAGES[kind])


def count(db: Session, sketcher_id: str, kind: str) -> None:
    """Add one call to today's count. Uses its own session, so the caller's
    work is never committed or rolled back here, and never breaks the caller."""
    own = SessionLocal()
    try:
        stmt = insert(AiUsage).values(sketcher_id=str(sketcher_id), kind=kind, day=_today(), count=1)
        stmt = stmt.on_conflict_do_update(
            index_elements=["sketcher_id", "kind", "day"], set_={"count": AiUsage.count + 1})
        own.execute(stmt)
        own.commit()
    except Exception as exc:
        own.rollback()
        print(f"[ai_limits] could not count a {kind} call: {exc}")
    finally:
        own.close()
