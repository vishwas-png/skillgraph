"""fake.py — FakeLLMClient: deterministic stand-in for a real LLM.
Two modes: `scripted` (tests queue exact raw outputs, e.g. invalid JSON then valid JSON) or
keyword mode (finds known skills in the document text, so local dev gives sensible results).
"""

import json
import re
from typing import Any

from app.llm.base import Message

# Surface forms the fake can "see", in the spelling a real resume might use. Deliberately includes
# aliases (JS, k8s, Postgres) so normalisation gets exercised in local dev.
_VOCAB = [
    "Python",
    "Java",
    "JavaScript",
    "JS",
    "TypeScript",
    "Go",
    "Golang",
    "Rust",
    "C++",
    "C#",
    "Ruby",
    "PHP",
    "Kotlin",
    "Swift",
    "Scala",
    "SQL",
    "React",
    "ReactJS",
    "React Native",
    "Next.js",
    "Vue",
    "Angular",
    "Node.js",
    "Express",
    "FastAPI",
    "Django",
    "Flask",
    "Spring Boot",
    "GraphQL",
    "REST",
    "PostgreSQL",
    "Postgres",
    "MySQL",
    "MongoDB",
    "Redis",
    "Neo4j",
    "Elasticsearch",
    "Kafka",
    "RabbitMQ",
    "Docker",
    "Kubernetes",
    "k8s",
    "Terraform",
    "AWS",
    "GCP",
    "Azure",
    "Linux",
    "Git",
    "CI/CD",
    "GitHub Actions",
    "Jenkins",
    "Machine Learning",
    "Deep Learning",
    "NLP",
    "PyTorch",
    "TensorFlow",
    "Keras",
    "scikit-learn",
    "Pandas",
    "NumPy",
    "Spark",
    "Airflow",
    "LLM",
    "RAG",
    "HTML",
    "CSS",
    "Tailwind",
    "Selenium",
    "Cypress",
    "Jest",
    "pytest",
    "Figma",
    "Android",
    "iOS",
    "Flutter",
]
# Longest first, so "React Native" is consumed before "React".
_VOCAB.sort(key=len, reverse=True)
_NICE_TO_HAVE = re.compile(r"nice[- ]to[- ]have|bonus|preferred|plus\b|good to have", re.I)
_DOC = re.compile(r"<document>\n?(.*?)\n?</document>", re.S)


def _find(term: str, text: str) -> int:
    """Index of `term` as a whole token (so "Java" doesn't match inside "JavaScript"), or -1."""
    pattern = r"(?<![\w+#.])" + re.escape(term) + r"(?![\w+#])"
    m = re.search(pattern, text, flags=re.I)
    return m.start() if m else -1


class FakeLLMClient:
    name = "fake"

    def __init__(self, scripted: list[str] | None = None) -> None:
        self._scripted = list(scripted) if scripted else []
        self.calls: list[list[Message]] = []  # tests inspect what was sent

    def complete_json(
        self, messages: list[Message], schema: dict[str, Any], schema_name: str
    ) -> str:
        self.calls.append([dict(m) for m in messages])  # type: ignore[misc]
        if self._scripted:
            return self._scripted.pop(0)
        user = next(m["content"] for m in messages if m["role"] == "user")
        if schema_name == "advice":
            from app.advice import fake_advice  # local import: advice.py imports the LLM types

            return fake_advice(user)
        match = _DOC.search(user)
        text = match.group(1) if match else user
        is_job = "kind: job" in user
        nice_at = m.start() if (m := _NICE_TO_HAVE.search(text)) else len(text) + 1

        skills, taken = [], [False] * len(text)
        for term in _VOCAB:
            pos = _find(term, text)
            if pos < 0 or taken[pos]:
                continue
            for i in range(pos, pos + len(term)):
                taken[i] = True
            skill: dict[str, Any] = {"name": text[pos : pos + len(term)]}
            if is_job:
                skill["required"] = pos < nice_at
            skills.append(skill)
        skills.sort(key=lambda s: text.lower().find(s["name"].lower()))
        return json.dumps({"skills": skills})

    def complete_text(self, messages: list[Message]) -> str:
        self.calls.append([dict(m) for m in messages])  # type: ignore[misc]
        if self._scripted:
            return self._scripted.pop(0)
        user = messages[-1]["content"]
        score = re.search(r"Score: (\d+)%", user)
        missing = re.search(r"Missing skills: (.*)", user)
        pct = score.group(1) if score else "?"
        gaps = missing.group(1).strip() if missing else "none"
        return (
            f"You match about {pct}% of this job's weighted skills. "
            f"The biggest gaps are: {gaps}. (Deterministic text from FakeLLMClient.)"
        )
