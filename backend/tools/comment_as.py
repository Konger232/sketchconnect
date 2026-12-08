"""
Post a comment on a sketch as one of the seed sketchers, through the real
API, so it passes the same checks as a comment typed in the app: who can
see the sketch, the word rules and the moderation check (December 8, 2026).

Run from backend/ with the venv on and the local server running:

  python tools/comment_as.py <sketch_id>
  python tools/comment_as.py <sketch_id> --as priya.nair --text "Lovely glow."
  python tools/comment_as.py <sketch_id> --api https://<your Cloud Run URL>

Signs in as <username>@seed.sketchconnect.test with SEED_PASSWORD, using
SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY from backend/.env (the same
values seed_test_data.py uses). Prints no key, password or token.
"""
import argparse
import sys
from pathlib import Path

import httpx

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import config  # noqa: E402  loads backend/.env
import os  # noqa: E402

SEED_DOMAIN = "seed.sketchconnect.test"
DEFAULT_TEXT = ("The glow at the end of the street pulls me right in. "
                "How did you keep the sky so soft against the dark wires?")


def sign_in(username: str) -> str:
    password = os.environ.get("SEED_PASSWORD", "")
    key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "")
    if not (config.SUPABASE_URL and key and password):
        sys.exit("SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and SEED_PASSWORD must be in backend/.env.")
    resp = httpx.post(f"{config.SUPABASE_URL}/auth/v1/token", params={"grant_type": "password"},
                      headers={"apikey": key}, json={"email": f"{username}@{SEED_DOMAIN}", "password": password},
                      timeout=15)
    if resp.status_code != 200:
        sys.exit(f"Could not sign in as {username} (HTTP {resp.status_code}). "
                 "Has seed_test_data.py created the seed sketchers?")
    return resp.json()["access_token"]


def main():
    ap = argparse.ArgumentParser(description="Comment on a sketch as a seed sketcher.")
    ap.add_argument("sketch_id")
    ap.add_argument("--as", dest="username", default="priya.nair", help="seed username (default priya.nair)")
    ap.add_argument("--text", default=DEFAULT_TEXT)
    ap.add_argument("--api", default="http://localhost:8000", help="the API to post to (default the local server)")
    args = ap.parse_args()

    token = sign_in(args.username)
    resp = httpx.post(f"{args.api.rstrip('/')}/api/sketches/{args.sketch_id}/comments",
                      headers={"Authorization": f"Bearer {token}"}, json={"body": args.text}, timeout=60)
    if resp.status_code == 200:
        print(f"Posted as {args.username}: {resp.json().get('body')}")
        return
    detail = resp.json().get("detail") if resp.headers.get("content-type", "").startswith("application/json") else resp.text
    print(f"Not posted (HTTP {resp.status_code}): {detail}")
    if resp.status_code == 404:
        print("A 404 means the sketch has no final yet, or this sketcher can't see it "
              "(set to followers only or private).")
    sys.exit(1)


if __name__ == "__main__":
    main()
