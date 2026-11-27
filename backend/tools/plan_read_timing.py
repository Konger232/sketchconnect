"""
Plan read timing (dev only, not part of the app). Design doc, item 56:
"compare 3 sketches before and after for time and tip quality".

Runs the app's own AI calls on saved sketches, as the background read does,
and records seconds, tokens and what came back. It runs the code checked
out: on main before the merge, the two calls; after it, the one call.
For "before", run it from the commit before the merge (git checkout main). Reads the database only:
no cache, title or plan_status is written.

From backend/ (uses your .env, same as the app):
  python -m tools.plan_read_timing <id> <id> <id> --label before
  python -m tools.plan_read_timing <id> <id> <id> --label after

Writes to debug_out/latency_review/:
  plan_read_<label>.json   per sketch: seconds and tokens per call, the result
  plan_read_report.html    every label side by side: time, tokens, the tips
"""
import argparse
import html
import json
import time
import uuid
from pathlib import Path

import pillow_heif

from config import COACHING_MAX_DIMENSION
from app.core import gemini_service, storage
from app.core.database import SessionLocal
from app.core.models import Sketch
from app.features.marks_analysis import service

pillow_heif.register_heif_opener()
OUT = Path(__file__).resolve().parents[1] / "debug_out" / "latency_review"
USAGE_KEYS = ("prompt_token_count", "cached_content_token_count", "candidates_token_count",
              "thoughts_token_count", "total_token_count")

# Every call goes through call_gemini_json_with_raw, which reports the
# tokens to _print_token_usage. Keep a copy of each report.
_usage: list[dict] = []
_print_usage = gemini_service._print_token_usage


def _record_usage(response, name="call"):
    u = getattr(response, "usage_metadata", None)
    _usage.append({"call": name, **{k: getattr(u, k, None) for k in USAGE_KEYS}})
    _print_usage(response, name)


gemini_service._print_token_usage = _record_usage


def timed(calls: list, name: str, fn, *args):
    start = time.perf_counter()
    result = fn(*args)
    calls.append({"call": name, "seconds": round(time.perf_counter() - start, 1)})
    return result


def read(sketch) -> dict:
    """One call for the scene and the plan (design doc, item 56), as
    marks_analysis/router.py read_now makes it."""
    photo = service.resize_if_needed(storage.open_image(sketch.reference_image_url).convert("RGB"))
    plan = service.build_plan(sketch, service.resize_if_needed(photo, COACHING_MAX_DIMENSION))
    calls = []
    scene, _ = timed(calls, "plan_read", service.analyze, photo, sketch, plan)
    cleaned = scene["marks_analysis"]["cleaned"]
    return {"calls": calls, "scene": scene, "plan_read": cleaned.get("plan_read"), "marks": cleaned.get("marks")}


def run(ids: list[str], label: str, runs: int) -> None:
    db = SessionLocal()
    out = {}
    try:
        for sid in ids:
            try:
                uuid.UUID(sid)
            except ValueError:
                print(f"{sid}: not a sketch id (check it against the sketch page's address), skipped")
                continue
            sketch = db.query(Sketch).filter(Sketch.id == sid).first()
            if sketch is None:
                print(f"{sid}: not found, skipped")
                continue
            for r in range(runs):
                _usage.clear()
                start = time.perf_counter()
                result = read(sketch)
                result["seconds"] = round(time.perf_counter() - start, 1)
                for c, u in zip(result["calls"], _usage):
                    c.update({k: v for k, v in u.items() if k != "call"})
                result["title"] = sketch.title
                result["strokes"] = len([m for m in sketch.marks or [] if not m.get("erased")])
                out.setdefault(sid, []).append(result)
                print(f"{sid} run {r + 1}: {result['seconds']} s  "
                      + "  ".join(f"{c['call']} {c['seconds']} s" for c in result["calls"]))
    finally:
        db.rollback()  # read only
        db.close()
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / f"plan_read_{label}.json").write_text(json.dumps(out, indent=2, default=str))
    report()


# ---------- the report ----------

def _e(v) -> str:
    return html.escape(str(v if v is not None else ""))


def _plan_html(r: dict) -> str:
    s = r.get("scene") or {}
    rows = [f"<p><b>{_e(s.get('suggested_title'))}</b> ({_e(s.get('scene_type'))})<br>{_e(s.get('scene_summary'))}</p>",
            "<p>Focal areas: " + _e(", ".join(f.get("label", "") for f in s.get("focal_regions") or [])) + "</p>"]
    pr = r.get("plan_read") or {}
    for p in pr.get("principles") or []:
        tips = "".join(f"<li><b>{_e(t['name'])}</b>: {_e(t['tip'])}</li>" for t in p.get("tips") or [])
        rows.append(f"<p class='{p['group']}'><b>{_e(p['principle'])}</b> {_e(p['group'])} "
                    f"{_e(' '.join(p.get('mark_ids') or []))}<br>{_e(p.get('why'))}</p><ul>{tips}</ul>")
    for rel in pr.get("relationships") or []:
        tips = "".join(f"<li>{_e(t['tip'])}</li>" for t in rel.get("tips") or [])
        rows.append(f"<p>&nbsp;&nbsp;{_e(rel['principle'])} &gt; {_e(rel['type'])}: {_e(', '.join(rel.get('objects') or []))}"
                    f"<br>&nbsp;&nbsp;{_e(rel.get('why'))}</p><ul>{tips}</ul>")
    return "".join(rows)


def _cost_html(r: dict) -> str:
    lines = [f"<b>{r['seconds']} s</b> in all"]
    for c in r["calls"]:
        lines.append(f"{_e(c['call'])}: {c['seconds']} s, prompt {_e(c.get('prompt_token_count'))} "
                     f"(cached {_e(c.get('cached_content_token_count'))}), output {_e(c.get('candidates_token_count'))}, "
                     f"thinking {_e(c.get('thoughts_token_count'))}")
    return "<br>".join(lines)


def report() -> None:
    labels = {p.stem.removeprefix("plan_read_"): json.loads(p.read_text())
              for p in sorted(OUT.glob("plan_read_*.json"))}
    ids = list(dict.fromkeys(i for data in labels.values() for i in data))
    head = "".join(f"<th>{_e(label)}</th>" for label in labels)
    body = []
    for sid in ids:
        first = next(data[sid][0] for data in labels.values() if sid in data)
        body.append(f"<tr><th colspan='{len(labels)}'>{_e(first.get('title'))} <small>{_e(sid)}, "
                    f"{first.get('strokes')} strokes</small></th></tr><tr>"
                    + "".join(f"<td>{''.join(_cost_html(r) + '<hr>' for r in data.get(sid, []))}</td>"
                              for data in labels.values()) + "</tr><tr>"
                    + "".join(f"<td>{_plan_html(data[sid][-1]) if sid in data else ''}</td>"
                              for data in labels.values()) + "</tr>")
    (OUT / "plan_read_report.html").write_text(
        "<!doctype html><meta charset='utf-8'><title>Plan read timing</title><style>"
        "body{font:14px system-ui;margin:24px}table{border-collapse:collapse}td,th{border:1px solid #ccc;"
        "padding:8px;vertical-align:top;text-align:left;width:50%}.none{color:#888}ul{margin:0 0 8px}</style>"
        f"<h1>Plan read: before and after</h1><table><tr>{head}</tr>{''.join(body)}</table>")
    print(f"Report: {OUT / 'plan_read_report.html'}")


def main():
    ap = argparse.ArgumentParser(description="Plan read timing (design doc, item 56).")
    ap.add_argument("sketch_ids", nargs="+")
    ap.add_argument("--label", default="before", help="before, after, or any name")
    ap.add_argument("--runs", type=int, default=1, help="runs per sketch; a second run shows cache hits")
    args = ap.parse_args()
    run(args.sketch_ids, args.label, args.runs)


if __name__ == "__main__":
    main()
