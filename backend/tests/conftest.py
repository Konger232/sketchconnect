"""Test setup. The app's config calls load_dotenv() at import; it is stubbed
out here so tests never read backend/.env (no credentials, no real
database). The database is a FakeDB (tests/fake_db.py)."""
import os
import sys

import dotenv

dotenv.load_dotenv = lambda *a, **k: False
os.environ.setdefault("DATABASE_URL", "")
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
