"""normalize.py — turns any spelling of a skill into ONE canonical name.
Order: clean → exact canonical → alias map → careful fuzzy match → keep as a new skill.
Cheap, deterministic, explainable steps first; fuzzy matching only for typos, with a block-list.
"""

import json
import re
import unicodedata
from dataclasses import dataclass
from difflib import SequenceMatcher
from functools import lru_cache
from pathlib import Path

DATA_DIR = Path(__file__).resolve().parent.parent / "data"

# Stripped from both ends. NOT '+' or '#' (c++, c#) and NOT a leading '.' (.net).
_EDGE_CHARS = " \t\r\n,;:!?()[]{}\"'`*•|-–—_/\\"
_TRAILING_VERSION = re.compile(r"\s+v?\d+(\.\d+)*\+?$")  # "python 3.11" → "python"
_SPACES = re.compile(r"\s+")
_COMPACT = re.compile(r"[\s.\-_]")
MAX_LEN = 100


def clean(raw: str) -> str:
    """Lowercase, Unicode-normalise, collapse spaces, trim punctuation, drop a trailing version."""
    s = unicodedata.normalize("NFKC", raw).lower()
    s = _SPACES.sub(" ", s).strip(_EDGE_CHARS).rstrip(".")
    s = _TRAILING_VERSION.sub("", s).strip(_EDGE_CHARS)
    return s[:MAX_LEN]


def compact(s: str) -> str:
    """'React.js' / 'react js' / 'react-js' → 'reactjs': one key for spelling variants."""
    return _COMPACT.sub("", s)


@dataclass(frozen=True)
class Normalizer:
    alias_index: dict[str, str]  # compact surface form → canonical
    canonical: frozenset[str]
    do_not_merge: frozenset[frozenset[str]]
    # High on purpose: a missed merge creates a duplicate skill (annoying);
    # a wrong merge gives credit for a skill the person doesn't have (wrong score).
    fuzzy_threshold: float = 0.9
    fuzzy_min_len: int = 5  # short names ("go", "c", "r") are too ambiguous to fuzzy-match

    @classmethod
    def from_files(cls, data_dir: Path = DATA_DIR) -> "Normalizer":
        aliases: dict[str, str] = json.loads((data_dir / "aliases.json").read_text("utf-8"))[
            "aliases"
        ]
        pairs = json.loads((data_dir / "do_not_merge.json").read_text("utf-8"))["pairs"]
        canonical = frozenset(aliases.values())
        index: dict[str, str] = {compact(clean(c)): c for c in canonical}
        index.update({compact(clean(k)): v for k, v in aliases.items()})
        return cls(index, canonical, frozenset(frozenset(p) for p in pairs))

    def normalize(self, raw: str) -> str | None:
        """Canonical name for `raw`, or None if nothing is left after cleaning."""
        cleaned = clean(raw)
        if not cleaned:
            return None
        # 1. already canonical
        if cleaned in self.canonical:
            return cleaned
        # 2. known alias (in compact form, so punctuation/spacing variants all match)
        key = compact(cleaned)
        if key in self.alias_index:
            return self.alias_index[key]
        # 3. fuzzy match for typos ("postgressql", "kubernets"), never across a blocked pair
        if len(key) >= self.fuzzy_min_len:
            best, best_ratio = None, 0.0
            for name in sorted(self.canonical):  # sorted → deterministic tie-breaks
                ratio = SequenceMatcher(None, key, compact(name)).ratio()
                if ratio > best_ratio:
                    best, best_ratio = name, ratio
            if (
                best is not None
                and best_ratio >= self.fuzzy_threshold
                and frozenset({cleaned, best}) not in self.do_not_merge
            ):
                return best
        # 4. unknown skill: keep it (cleaned) rather than guess
        return cleaned


@lru_cache(maxsize=1)
def default_normalizer() -> Normalizer:
    return Normalizer.from_files()


def normalize_skill(raw: str) -> str | None:
    return default_normalizer().normalize(raw)
