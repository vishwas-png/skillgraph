"""evaluation.py — precision / recall / F1 for skill extraction against hand-labelled skills.
Pure functions (sets in, numbers out), used by scripts/eval_golden.py and unit-tested.
"""

from dataclasses import dataclass


@dataclass(frozen=True)
class Counts:
    tp: int  # extracted AND in the labels
    fp: int  # extracted but NOT in the labels (invented / wrong)
    fn: int  # in the labels but NOT extracted (missed)

    def __add__(self, other: "Counts") -> "Counts":
        return Counts(self.tp + other.tp, self.fp + other.fp, self.fn + other.fn)

    @property
    def precision(self) -> float:
        # Of what we extracted, how much was right? (0 extracted → define as 0, not divide-by-0)
        return self.tp / (self.tp + self.fp) if self.tp + self.fp else 0.0

    @property
    def recall(self) -> float:
        # Of what we should have found, how much did we find?
        return self.tp / (self.tp + self.fn) if self.tp + self.fn else 0.0

    @property
    def f1(self) -> float:
        p, r = self.precision, self.recall
        return 2 * p * r / (p + r) if p + r else 0.0


def compare(predicted: set[str], expected: set[str]) -> Counts:
    return Counts(
        tp=len(predicted & expected),
        fp=len(predicted - expected),
        fn=len(expected - predicted),
    )
