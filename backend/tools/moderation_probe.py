"""
Score photos with OpenAI's moderation endpoint, to set the limits in
config.py (PHOTO_LIMITS). Run from backend/ with the venv on and
OPENAI_API_KEY set (without it every score is the mock's, i.e. empty):

    python -m tools.moderation_probe ~/Pictures/statues ~/Pictures/figures
    python -m tools.moderation_probe --test-image test_flagged.jpg

Prints each photo's scores and what the current limits would do with it:
ok, hold (kept private), or block. Nothing is saved anywhere.
The second form writes the test image: QA uploads it to see the blocked
path (it fails on the mock, or on a server with DEBUG on).
"""
import sys
from pathlib import Path

from PIL import Image, ImageOps

from app.core import moderation as m
from config import PHOTO_LIMITS

EXTS = {".jpg", ".jpeg", ".png", ".webp", ".heic", ".heif"}


def photos(args):
    for a in args:
        p = Path(a).expanduser()
        if p.is_dir():
            yield from sorted(q for q in p.rglob("*") if q.suffix.lower() in EXTS)
        elif p.suffix.lower() in EXTS:
            yield p


def main(args):
    if args[:1] == ["--test-image"]:
        out = Path(args[1] if len(args) > 1 else "test_flagged.jpg")
        Image.new("RGB", (1200, 900), m.TEST_COLOR).save(out, quality=90)
        print(f"wrote {out}")
        return
    print("Scores from the mock (OPENAI_API_KEY is not set).\n" if m.mocked()
          else "Scores from OpenAI. Highest three shown.\n")
    try:
        from pillow_heif import register_heif_opener
        register_heif_opener()
    except ImportError:
        pass
    for p in photos(args):
        try:
            img = ImageOps.exif_transpose(Image.open(p)).convert("RGB")
            scores = m.scores_for_image(img)
        except m.Unavailable as exc:
            print(f"{p.name:40}  check failed: {exc}")
            continue
        except Exception as exc:
            print(f"{p.name:40}  could not open: {exc}")
            continue
        v = m.judge(scores, PHOTO_LIMITS)
        top = sorted(scores.items(), key=lambda kv: -float(kv[1] or 0))[:3]
        shown = ", ".join(f"{k} {float(v):.3f}" for k, v in top) or "no scores"
        print(f"{p.name:40}  {v.status:5}  {v.category or '':18}  {shown}")


if __name__ == "__main__":
    main(sys.argv[1:])
