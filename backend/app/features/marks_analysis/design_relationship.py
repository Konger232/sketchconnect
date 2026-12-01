"""
The relationship types the plan read may name, loaded from
design_relationship.json and checked against app/core/design_fundamentals.json.
Each type is pinned to one element > principle cell of the matrix. The AI
writes all wording; the bank only says which types exist and what each
looks for. A typo raises ValueError at startup.
"""
import json
from pathlib import Path

from app.core import design_fundamentals as df

BANK_PATH = Path(__file__).parent / "design_relationship.json"

_cache: tuple[float, dict] | None = None


def _check(types) -> None:
    if not isinstance(types, dict) or not types:
        raise ValueError("marks_analysis/design_relationship.json: needs at least one entry in 'types'")
    elements, principles = set(df.element_keys()), set(df.principle_keys())
    problems = []
    for name, t in types.items():
        e, p = t.get("element"), t.get("principle")
        if e not in elements:
            problems.append(f"{name}: element {e!r} is not in design_fundamentals.json")
        if p not in principles:
            problems.append(f"{name}: principle {p!r} is not in design_fundamentals.json")
        if e in elements and p in principles and df.cell(e, p) is None:
            problems.append(f"{name}: {e} > {p} is not a matrix cell")
        for field in ("looks_for", "example"):
            if not str(t.get(field) or "").strip():
                problems.append(f"{name}: missing {field}")
    if problems:
        raise ValueError("marks_analysis/design_relationship.json is invalid:\n  " + "\n  ".join(problems))


def relationship_types_info() -> dict:
    """{type: {element, principle, looks_for, example}}"""
    global _cache
    mtime = max(BANK_PATH.stat().st_mtime, df.PATH.stat().st_mtime)
    if _cache and _cache[0] == mtime:
        return _cache[1]
    types = json.loads(BANK_PATH.read_text(encoding="utf-8"))["types"]
    _check(types)
    _cache = (mtime, types)
    return types


def relationship_types() -> list[str]:
    return list(relationship_types_info())


def render_types() -> str:
    """The relationship types as prompt text for the plan read."""
    lines = ["Relationship types (type: element > principle. What to look for. Example scene.):"]
    for name, t in relationship_types_info().items():
        lines.append(f'- {name}: {t["element"]} > {t["principle"]}. {t["looks_for"].rstrip(".")}. Example: {t["example"]}.')
    return "\n".join(lines)
