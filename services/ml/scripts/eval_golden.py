"""eval_golden.py — runs extraction on each labelled golden document; prints precision/recall/F1.
Usage (from services/ml):  .venv/Scripts/python scripts/eval_golden.py
Uses LLM_PROVIDER/GROQ_* from the environment. Prints nothing made up: unlabelled docs are skipped.
"""

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))  # make `app` importable

from app.config import Settings  # noqa: E402
from app.evaluation import Counts, compare  # noqa: E402
from app.extraction import extract_skills  # noqa: E402
from app.llm.factory import build_llm  # noqa: E402
from app.normalize import default_normalizer  # noqa: E402

GOLDEN = Path(__file__).resolve().parent.parent / "golden"


def main() -> int:
    settings = Settings.from_env()
    llm, norm = build_llm(settings), default_normalizer()
    docs = json.loads((GOLDEN / "labels.json").read_text("utf-8"))["documents"]
    totals: dict[str, Counts] = {}
    evaluated = 0
    for doc in docs:
        path = GOLDEN / doc["file"]
        labels = doc.get("skills", []) + doc.get("nice_to_have", [])
        if not labels or not path.exists():
            print(f"skip {doc['id']}: {'no labels' if not labels else 'no text file'}")
            continue
        expected = {n for s in labels if (n := norm.normalize(s))}
        skills = extract_skills(
            llm,
            path.read_text("utf-8"),
            doc["kind"],
            norm,
            settings.llm_max_retries,
            settings.max_text_chars,
        )
        predicted = {s.name for s in skills}
        counts = compare(predicted, expected)
        totals[doc["kind"]] = totals.get(doc["kind"], Counts(0, 0, 0)) + counts
        evaluated += 1
        print(f"\n{doc['id']}: P={counts.precision:.2f} R={counts.recall:.2f}")
        print(f"  missed (FN): {sorted(expected - predicted)}")
        print(f"  extra  (FP): {sorted(predicted - expected)}")

    if not evaluated:
        print("\nNo labelled documents yet: fill in golden/labels.json (see golden/README.md).")
        return 1
    print(f"\n=== provider={llm.name} model={settings.groq_model or '-'} docs={evaluated} ===")
    for kind, c in sorted(totals.items()) + [("all", sum(totals.values(), Counts(0, 0, 0)))]:
        print(
            f"{kind:7} precision={c.precision:.3f} recall={c.recall:.3f} f1={c.f1:.3f} "
            f"(tp={c.tp} fp={c.fp} fn={c.fn})"
        )
    if llm.name == "fake":
        print("\nNOTE: FakeLLMClient is a keyword matcher. These numbers are NOT model results.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
