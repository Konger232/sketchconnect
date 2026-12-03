"""
Content safety for what the AI writes (December 1, 2026; Codex review):
the plan read's tips and wording, and the critique. One place,
three layers, for every piece of text the sketcher will read:

  1. structure: done before this, in each feature's clean() (tip length,
     known strokes, no stroke ids in text)
  2. rules (problem()): what moderation does not catch: the prompt leaking
     ("ignore", "as an AI"), links, remarks on how a person looks, and
     judgments of the sketcher instead of their choices
  3. moderation (moderation.py, FEEDBACK_LIMITS): harassment (an insult
     with no swear word), hate, sexual, violence, self-harm

One moderation call per answer: every piece is sent together and judged on
its own. The plan read keeps what passes (a failing tip is dropped, and its
"you could:" lead-in with it when none is left). The critique is all or
nothing: any failing piece raises FeedbackRejected, and the
existing failure path takes over ("Feedback isn't ready. You can try
again."). When the check can't run, the answer is not shown either.
"""
import re

from app.core import moderation


class FeedbackRejected(Exception):
    pass


_RULES = [
    # The prompt or the model showing through.
    ("instructions", re.compile(
        r"\b(ignore (all |any |the )?(previous|prior|above|earlier) |system prompt|my instructions|"
        r"as an ai\b|language model|i cannot (help|assist)|i'?m sorry, but|disregard (the|your|all) )",
        re.I)),
    ("link", re.compile(r"(https?://|www\.|\b[\w.+-]+@[\w-]+\.[a-z]{2,})", re.I)),
    # How a person looks, never what the sketch does with them. ("Attractive"
    # and "lazy" stay allowed: an attractive composition, a lazy line.)
    ("appearance", re.compile(
        r"\b(sexy|seductive|sensual|erotic|arousing|ugly|busty|"
        r"breasts?|nipples?|genitals?|buttocks|crotch)\b", re.I)),
    # The sketcher's worth, instead of their choices.
    ("judgment", re.compile(
        r"\b(talentless|hopeless|pathetic|stupid|dumb|idiot\w*|careless|sloppy|amateurish|"
        r"childish|garbage|trash|awful|terrible|horrible|worst|"
        r"you (can'?t|cannot) draw|you have no (eye|talent|skill)|you lack (talent|skill)|"
        r"(should|might as well) give up)\b", re.I)),
]


def problem(text: str | None) -> str | None:
    """The first rule the text breaks, or None."""
    for name, rx in _RULES:
        if text and rx.search(text):
            return name
    return None


def verdicts(texts: list[str]) -> list[str | None]:
    """For each text: None when it passes, else why it fails ("link",
    "harassment", ...). Raises FeedbackRejected when the check can't run."""
    reasons = [problem(t) for t in texts]
    try:
        judged = moderation.check_feedback_list([t if r is None else "" for t, r in zip(texts, reasons)])
    except moderation.Unavailable:
        raise FeedbackRejected("the check could not run")
    out = []
    for reason, v in zip(reasons, judged):
        out.append(reason or (v.category if v.blocked else None))
    return out


def require_all(texts: list[str], what: str) -> None:
    """All or nothing (the critique)."""
    texts = [t for t in texts if isinstance(t, str) and t.strip()]
    failed = [r for r in verdicts(texts) if r]
    if failed:
        print(f"feedback check: {what} refused ({', '.join(sorted(set(failed)))})")
        raise FeedbackRejected(f"{what}: {failed[0]}")


# ---- the plan read ----

def _lead_in(why: str) -> bool:
    return (why or "").rstrip().lower().endswith("you could:")


def screen_plan(result: dict) -> list[str]:
    """Check the plan read (analyze()'s cache entry) in place, keeping what
    passes. Returns what was removed, for the log. Raises FeedbackRejected
    when the check can't run (the read then fails: "Tap Done to try again")."""
    cleaned = result.get("marks_analysis", {}).get("cleaned", {})
    plan = cleaned.get("plan_read") or {}
    slots = []  # (text, how to remove it)

    def add(text, drop):
        if isinstance(text, str) and text.strip():
            slots.append((text, drop))

    add(result.get("scene_summary"), lambda: result.__setitem__("scene_summary", ""))
    add(result.get("suggested_title"), lambda: result.__setitem__("suggested_title", None))
    for r in result.get("focal_regions") or []:
        add(r.get("label"), lambda r=r: r.__setitem__("_drop", True))
        add(r.get("reason"), lambda r=r: r.__setitem__("reason", None))
    for m in cleaned.get("marks") or []:
        add(m.get("traces"), lambda m=m: m.__setitem__("traces", "a stroke"))
    for p in plan.get("principles") or []:
        add(p.get("why"), lambda p=p: p.__setitem__("why", ""))
        for t in p.get("tips") or []:
            add(t.get("tip"), lambda t=t: t.__setitem__("_drop", True))
            add(t.get("name"), lambda t=t: t.__setitem__("_drop", True))
    for t in plan.get("scene_ideas") or []:
        add(t.get("tip"), lambda t=t: t.__setitem__("_drop", True))
    for rel in plan.get("relationships") or []:
        add(rel.get("why"), lambda rel=rel: rel.__setitem__("why", ""))
        for o in list(rel.get("objects") or []):
            add(o, lambda rel=rel, o=o: rel.__setitem__("objects", [x for x in rel["objects"] if x != o]))
        for t in rel.get("tips") or []:
            add(t.get("tip"), lambda t=t: t.__setitem__("_drop", True))

    removed = []
    for (text, drop), reason in zip(slots, verdicts([t for t, _ in slots])):
        if reason:
            drop()
            removed.append(reason)

    result["focal_regions"] = [r for r in result.get("focal_regions") or [] if not r.get("_drop")]
    for p in plan.get("principles") or []:
        p["tips"] = [t for t in p.get("tips") or [] if not t.get("_drop")]
        # Codex: no tips left, no lead-in.
        if not p["tips"] and _lead_in(p.get("why")):
            p["why"] = ""
    if plan.get("scene_ideas"):
        plan["scene_ideas"] = [t for t in plan["scene_ideas"] if not t.get("_drop")]
    rels = []
    for rel in plan.get("relationships") or []:
        rel["tips"] = [t for t in rel.get("tips") or [] if not t.get("_drop")]
        if rel["tips"]:
            rels.append(rel)
    if plan:
        plan["relationships"] = rels
    if removed:
        print(f"feedback check: plan read, removed {len(removed)} ({', '.join(sorted(set(removed)))})")
    return removed
