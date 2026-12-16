"""The demo data that `pnpm db:seed` loads must be what the app itself would have produced."""

import json

from scripts.score_demo_data import DEMO, SCORES, score_demo


def test_saved_scores_are_up_to_date():
    demo = json.loads(DEMO.read_text(encoding="utf-8"))
    saved = json.loads(SCORES.read_text(encoding="utf-8"))
    assert saved == score_demo(demo), "Run: python scripts/score_demo_data.py"
    # None was dropped by the checks for invented claims.
    assert len(saved["suggestions"]) == len(demo["suggestions"]["drafts"])
