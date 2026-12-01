"""
Shared validation for values that more than one feature receives.

The guided question bank used to live here as Python dicts. It moved to
features/marks_analysis/design_relationship.json (loaded and checked by
design_relationship.py), since only the plan read reads it.
"""
from config import STYLES


def validate_style(style: str) -> None:
    if style not in STYLES:
        raise ValueError(f"Unknown style: {style}")
