"""test_evaluation.py — precision/recall/F1 maths on small hand-checkable examples."""

import pytest

from app.evaluation import Counts, compare


def test_compare_counts_tp_fp_fn() -> None:
    c = compare({"python", "docker", "excel"}, {"python", "docker", "kubernetes", "sql"})
    assert c == Counts(tp=2, fp=1, fn=2)
    assert c.precision == pytest.approx(2 / 3)
    assert c.recall == pytest.approx(2 / 4)
    assert c.f1 == pytest.approx(2 * (2 / 3) * 0.5 / (2 / 3 + 0.5))


def test_micro_average_adds_counts_before_dividing() -> None:
    total = compare({"a"}, {"a"}) + compare({"b", "x"}, {"b", "c", "d"})
    assert total == Counts(tp=2, fp=1, fn=2)


def test_empty_cases_do_not_divide_by_zero() -> None:
    c = compare(set(), set())
    assert (c.precision, c.recall, c.f1) == (0.0, 0.0, 0.0)
