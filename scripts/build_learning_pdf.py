"""build_learning_pdf.py — turns LEARNING.md into docs/LEARNING.pdf (cover, contents, bookmarks, page numbers).
Markdown -> HTML with the `markdown` package, then headless Chrome prints the HTML to PDF.
Chrome is used because it renders tables, code and Unicode properly with zero extra PDF libraries.

Run from anywhere:  python scripts/build_learning_pdf.py
Needs: pip install -r scripts/requirements-docs.txt, and Google Chrome or Microsoft Edge installed.
"""

from __future__ import annotations

import html
import os
import re
import shutil
import subprocess
import sys
import tempfile
from datetime import datetime
from pathlib import Path

import markdown

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "LEARNING.md"
OUTPUT = ROOT / "docs" / "LEARNING.pdf"

# Usual install locations on Windows, macOS and Linux. Set CHROME_PATH to override.
BROWSER_CANDIDATES = [
    os.environ.get("CHROME_PATH", ""),
    r"C:\Program Files\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "google-chrome",
    "chromium",
    "chromium-browser",
]

CSS = """
@page {
  size: A4;
  margin: 18mm 16mm 20mm 16mm;
  @bottom-center { content: "SkillGraph — code guide · page " counter(page) " of " counter(pages);
                   font: 8pt 'Segoe UI', Arial, sans-serif; color: #888; }
}
@page :first { @bottom-center { content: none; } }

body { font: 10pt/1.5 'Segoe UI', 'Helvetica Neue', Arial, sans-serif; color: #1f2328; }

/* Cover + contents */
.cover { height: 250mm; display: flex; flex-direction: column; justify-content: center; }
.cover h1 { font-size: 30pt; border: none; margin: 0 0 6pt; page-break-before: avoid; }
.cover .sub { font-size: 13pt; color: #555; margin-bottom: 24pt; }
.cover .meta { font-size: 9pt; color: #777; }
.toc { page-break-after: always; }
.toc h2 { border: none; }
.toc ol { list-style: none; padding-left: 0; }
.toc li { margin: 3pt 0; }
.toc > ol > li { font-weight: 600; margin-top: 8pt; }
.toc li li { font-weight: 400; padding-left: 14pt; font-size: 9.5pt; }
.toc a { color: #1f2328; text-decoration: none; }

/* Headings: every stage (h1) starts on a new page */
h1 { font-size: 20pt; color: #0b3d91; border-bottom: 2px solid #0b3d91; padding-bottom: 4pt;
     page-break-before: always; margin-top: 0; }
h2 { font-size: 14pt; color: #0b3d91; margin-top: 18pt; }
h3 { font-size: 12pt; color: #24292f; border-bottom: 1px solid #d0d7de; padding-bottom: 2pt; margin-top: 16pt; }
h4 { font-size: 10.5pt; background: #eef3fb; border-left: 4px solid #0b3d91; padding: 4pt 8pt;
     margin: 16pt 0 6pt; }
h1, h2, h3, h4 { page-break-after: avoid; break-after: avoid; }

/* Tables */
table { border-collapse: collapse; width: 100%; margin: 8pt 0; font-size: 8.5pt; }
th, td { border: 1px solid #d0d7de; padding: 4pt 6pt; vertical-align: top; text-align: left; }
th { background: #f0f3f6; }
tr { page-break-inside: avoid; break-inside: avoid; }
td, th { overflow-wrap: anywhere; }

/* Code */
code { font-family: 'Cascadia Mono', Consolas, 'Courier New', monospace; font-size: 8.5pt;
       background: #f3f4f6; padding: 0 3pt; border-radius: 3px; }
pre { background: #f6f8fa; border: 1px solid #d0d7de; border-radius: 4px; padding: 6pt 8pt;
      white-space: pre-wrap; overflow-wrap: anywhere; page-break-inside: avoid; }
pre code { background: none; padding: 0; }

/* Collapsed answers in the .md become an always-visible answer box in print */
details { background: #f4fbf4; border: 1px solid #b7dfb9; border-radius: 4px; padding: 4pt 10pt;
          margin: 6pt 0; page-break-inside: avoid; }
summary { font-weight: 600; color: #1a7f37; list-style: none; }
summary::-webkit-details-marker { display: none; }

blockquote { border-left: 3px solid #d0d7de; margin: 8pt 0; padding: 2pt 10pt; color: #555; }
ul, ol { padding-left: 18pt; }
li { margin: 1pt 0; }
.box { font-family: 'Segoe UI Symbol', 'Segoe UI', sans-serif; }
a { color: #0b5cad; }
"""


def find_browser() -> str:
    for candidate in BROWSER_CANDIDATES:
        if not candidate:
            continue
        if Path(candidate).is_file():
            return candidate
        found = shutil.which(candidate)
        if found:
            return found
    sys.exit("No Chrome/Edge found. Install one or set CHROME_PATH to its executable.")


LIST_ITEM = re.compile(r"^\s*(?:[-*]|\d+\.) ")


def preprocess(md_text: str) -> str:
    """Adapt GitHub-style markdown to Python-Markdown's stricter rules. Code fences are copied untouched.

    Python-Markdown needs a blank line before a list, a table, or a <details> block that follows text,
    and it would glue a "**Why this way:**" line onto the list item above it. GitHub is more forgiving.
    """
    out: list[str] = []
    in_fence = False
    prev = ""
    for line in md_text.splitlines():
        if line.lstrip().startswith("```"):
            if not in_fence and prev.strip():
                out.append("")
            in_fence = not in_fence
            out.append(line)
            prev = line
            continue
        if in_fence:
            out.append(line)
            prev = line
            continue

        # Print can't click to expand: open every <details>, and let markdown render inside it.
        line = line.replace("<details>", '<details open markdown="1">')
        # "- [ ] task" checklists -> a printable box.
        line = re.sub(r"^(\s*)- \[ \] ", r'\1- <span class="box">☐</span> ', line)
        line = re.sub(r"^(\s*)- \[[xX]\] ", r'\1- <span class="box">☑</span> ', line)

        starts_block = (
            (LIST_ITEM.match(line) and not LIST_ITEM.match(prev))
            or (line.lstrip().startswith("|") and not prev.lstrip().startswith("|"))
            or line.startswith("**")  # "**Label:** text" lines are separate paragraphs
            or line.startswith("<details")
        )
        if starts_block and prev.strip():
            out.append("")
        out.append(line)
        prev = line
    return "\n".join(out) + "\n"


def git_commit() -> str:
    try:
        out = subprocess.run(["git", "rev-parse", "--short", "HEAD"], cwd=ROOT,
                             capture_output=True, text=True, timeout=10)
        return out.stdout.strip() or "uncommitted"
    except (OSError, subprocess.TimeoutExpired):
        return "unknown"


def build_html(md_text: str) -> str:
    md = markdown.Markdown(
        extensions=["tables", "fenced_code", "toc", "sane_lists", "md_in_html"],
        extension_configs={"toc": {"toc_depth": "1-2"}},
    )
    body = md.convert(preprocess(md_text))
    # The first <h1> of LEARNING.md is the document title, already on the cover page.
    body = re.sub(r"<h1[^>]*>.*?</h1>", "", body, count=1, flags=re.S)
    toc_items = [t for t in md.toc_tokens if t["level"] == 1][1:]  # skip the title heading

    def toc_list(items: list[dict]) -> str:
        if not items:
            return ""
        lis = "".join(
            f'<li><a href="#{t["id"]}">{t["name"]}</a>{toc_list(t.get("children", []))}</li>'
            for t in items
        )
        return f"<ol>{lis}</ol>"

    # The intro sections (how to study, progress log, ML habit) are h2s under the title heading.
    intro = [t for t in md.toc_tokens if t["level"] == 1][:1]
    intro_children = intro[0].get("children", []) if intro else []
    generated = datetime.now().strftime("%d %b %Y, %H:%M")
    return f"""<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>SkillGraph — Code Guide</title>
<style>{CSS}</style></head><body>
<section class="cover">
  <h1>SkillGraph — Code Guide</h1>
  <div class="sub">LEARNING.md: concepts, decisions, code map, bugs and interview prep, stage by stage</div>
  <div class="meta">Generated {html.escape(generated)} · commit {html.escape(git_commit())}<br>
  Source of truth: LEARNING.md in the repo root. This PDF is rebuilt at the end of every stage.</div>
</section>
<nav class="toc"><h2>Contents</h2>{toc_list(intro_children)}{toc_list(toc_items)}</nav>
{body}
</body></html>"""


def main() -> None:
    html_text = build_html(SOURCE.read_text(encoding="utf-8"))
    browser = find_browser()
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        page = Path(tmp) / "learning.html"
        page.write_text(html_text, encoding="utf-8")
        # Own profile dir: headless Chrome won't collide with a Chrome window you have open.
        cmd = [
            browser, "--headless=new", "--disable-gpu", "--no-pdf-header-footer",
            "--generate-pdf-document-outline",  # PDF bookmarks from the headings
            f"--user-data-dir={Path(tmp) / 'profile'}",
            f"--print-to-pdf={OUTPUT}", page.as_uri(),
        ]
        result = subprocess.run(cmd, capture_output=True, text=True, timeout=180)
        if result.returncode != 0 or not OUTPUT.exists():
            sys.exit(f"PDF build failed:\n{result.stderr}")
    print(f"wrote {OUTPUT.relative_to(ROOT)} ({OUTPUT.stat().st_size // 1024} KB)")


if __name__ == "__main__":
    main()
