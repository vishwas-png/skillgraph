"""test_normalize.py — normalize_skill(): aliases merge, look-alikes stay apart, typos are fixed
only above a high threshold, and unknown skills are kept (not guessed)."""

import pytest

from app.normalize import Normalizer, clean, compact, normalize_skill


@pytest.mark.parametrize(
    "raw, expected",
    [
        # the examples from CLAUDE.md
        ("JS", "javascript"),
        ("javascript", "javascript"),
        ("JavaScript ES6", "javascript"),
        ("Java", "java"),
        # spelling variants collapse via the compact key
        ("React.js", "react"),
        ("ReactJS", "react"),
        ("react js", "react"),
        ("Node.js", "node.js"),
        ("NodeJS", "node.js"),
        ("node", "node.js"),
        # common aliases
        ("Postgres", "postgresql"),
        ("k8s", "kubernetes"),
        ("Golang", "go"),
        ("sklearn", "scikit-learn"),
        ("Scikit Learn", "scikit-learn"),
        ("REST APIs", "rest api"),
        ("ML", "machine learning"),
        ("Tailwind", "tailwind css"),
        # symbols that matter are kept
        ("C++", "c++"),
        ("C#", "c#"),
        (".NET", ".net"),
        ("CI/CD", "ci/cd"),
        # versions, case, whitespace and punctuation
        ("python 3.11", "python"),
        ("Python3", "python"),
        ("HTML5", "html"),
        ("  Machine-Learning ", "machine learning"),
        ("Docker,", "docker"),
        ("(Kubernetes)", "kubernetes"),
        ("Ｐｙｔｈｏｎ", "python"),  # full-width Unicode → NFKC
    ],
)
def test_known_spellings_map_to_one_canonical_name(raw: str, expected: str) -> None:
    assert normalize_skill(raw) == expected


@pytest.mark.parametrize(
    "a, b",
    [
        ("Java", "JavaScript"),
        ("C", "C++"),
        ("C++", "C#"),
        ("React", "React Native"),
        ("Angular", "AngularJS"),
        ("SQL", "NoSQL"),
        ("TypeScript", "JavaScript"),
    ],
)
def test_look_alikes_stay_different(a: str, b: str) -> None:
    assert normalize_skill(a) != normalize_skill(b)


@pytest.mark.parametrize(
    "typo, expected",
    [("PostgresSQL", "postgresql"), ("Kubernets", "kubernetes"), ("Javascipt", "javascript")],
)
def test_fuzzy_match_fixes_close_typos(typo: str, expected: str) -> None:
    assert normalize_skill(typo) == expected


def test_short_names_are_never_fuzzy_matched() -> None:
    # "gin" is 1 edit from... nothing useful; short names are too ambiguous to guess.
    assert normalize_skill("gin") == "gin"
    assert normalize_skill("r") == "r"


def test_unknown_skill_is_kept_cleaned_not_guessed() -> None:
    assert normalize_skill("Some New Tool!!") == "some new tool"
    assert normalize_skill("LangGraph") == "langgraph"


@pytest.mark.parametrize("junk", ["", "   ", "---", "()", "..."])
def test_empty_after_cleaning_returns_none(junk: str) -> None:
    assert normalize_skill(junk) is None


def test_output_is_always_lowercase_and_short() -> None:
    # The Postgres CHECK requires name = lower(name) and length 1..100.
    out = normalize_skill("A" * 300)
    assert out is not None and out == out.lower() and len(out) <= 100


def test_do_not_merge_beats_a_high_similarity(tmp_path) -> None:
    # Build a normaliser where "scale" WOULD fuzzy-match "scala" (ratio 0.8) if the threshold
    # were low, and check the block-list wins even then.
    (tmp_path / "aliases.json").write_text('{"aliases": {"scala": "scala"}}', "utf-8")
    (tmp_path / "do_not_merge.json").write_text('{"pairs": [["scala", "scale"]]}', "utf-8")
    loose = Normalizer.from_files(tmp_path)
    loose = Normalizer(loose.alias_index, loose.canonical, loose.do_not_merge, fuzzy_threshold=0.5)
    assert loose.normalize("scale") == "scale"


def test_clean_and_compact_helpers() -> None:
    assert clean("  React.JS v18 ") == "react.js"
    assert compact("react.js") == compact("react js") == compact("react-js") == "reactjs"
