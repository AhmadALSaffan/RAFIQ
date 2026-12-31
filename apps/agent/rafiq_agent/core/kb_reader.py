"""Reading a file for an agent's knowledge base: its text, page by page, ready to be cut.

Markdown and plain text are read as they are, so their lines are the file's own. A PDF gives
one part per page, and its passages say which page they're on. A Word file gives its text with
its headings (as Markdown ones, so the cutter keeps their path) and its tables, a row a line;
it has no pages of its own, and none are claimed.

Arabic in a PDF is stored as glyphs at places on the page, often in the order they're seen,
not read; readers that follow the stored order return words back to front and numbers on the
wrong side of a sentence. Here a line with Arabic is put together from where each letter
stands: right to left, with numbers and Latin words turned back the other way.
"""

from __future__ import annotations

import contextlib
import re
import threading
import unicodedata
import zipfile
from dataclasses import dataclass
from pathlib import Path
from xml.etree import ElementTree

MARKDOWN = {".md", ".markdown"}
PLAIN = {".txt"}
DOCUMENTS = {".pdf", ".docx"}
EXTENSIONS = MARKDOWN | PLAIN | DOCUMENTS
MAX_TEXT_BYTES = 5 * 1024 * 1024
# A PDF or a Word file is mostly pictures and fonts; its text is far smaller.
MAX_DOCUMENT_BYTES = 60 * 1024 * 1024
MAX_XML_BYTES = 80 * 1024 * 1024
MAX_PDF_PAGES = 1000

# PDFium keeps its state in one place: two threads in it at once crash the program.
PDFIUM = threading.Lock()


@dataclass
class Part:
    """A file's text, or one page of it."""

    text: str
    page: int | None = None
    markdown: bool = False


def max_bytes(suffix: str) -> int:
    return MAX_DOCUMENT_BYTES if suffix in DOCUMENTS else MAX_TEXT_BYTES


def read(path: Path, page: int | None = None) -> list[Part]:
    """The file's parts (`page`: only that page of a PDF). A file that can't be read, like a
    PDF that needs a password, has none."""
    suffix = path.suffix.lower()
    if suffix == ".pdf":
        return _pdf(path, page)
    if suffix == ".docx":
        text = _docx(path)
        return [Part(text, markdown=True)] if text.strip() else []
    return [Part(read_text(path), markdown=suffix in MARKDOWN)]


def read_text(path: Path) -> str:
    raw = path.read_bytes()
    for encoding in ("utf-8-sig", "utf-16") if raw[:2] in (b"\xff\xfe", b"\xfe\xff") else ("utf-8-sig",):
        with contextlib.suppress(UnicodeDecodeError):
            return raw.decode(encoding)
    return raw.decode("utf-8", errors="replace")


# ── PDF ────────────────────────────────────────────────────────────────────────────────

_ARABIC = re.compile(r"[\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff\ufb50-\ufdff\ufe70-\ufeff]")
# Letters and digits read left to right, with what may stand inside them (a space, a dot…).
_LTR = re.compile(r"[A-Za-z0-9\u00c0-\u024f\u0660-\u0669\u06f0-\u06f9](?:[\w .,:/@&+%#'\-]*[A-Za-z0-9\u00c0-\u024f\u0660-\u0669\u06f0-\u06f9])?", re.ASCII)
_NUMBER = re.compile(r"[0-9\u0660-\u0669\u06f0-\u06f9][0-9\u0660-\u0669\u06f0-\u06f9.,:/\-]*")
_PERCENT = re.compile(r"([%\u066a]) ?([0-9\u0660-\u0669\u06f0-\u06f9][0-9\u0660-\u0669\u06f0-\u06f9.,]*)(?![%\u066a])")
_ALEFS = "\u0622\u0623\u0625\u0627"
_LATIN = re.compile(r"[A-Za-z\u00c0-\u024f]")


@dataclass
class _Char:
    text: str
    left: float
    right: float
    bottom: float = 0.0
    top: float = 0.0


def _pdf(path: Path, only: int | None) -> list[Part]:
    import pypdfium2 as pdfium

    with PDFIUM:
        try:
            pdf = pdfium.PdfDocument(str(path))
        except pdfium.PdfiumError:  # damaged, or locked with a password
            return []
        count = min(len(pdf), MAX_PDF_PAGES)
    out: list[Part] = []
    try:
        for index in [only - 1] if only else range(count):
            if not 0 <= index < count:
                continue
            # The lock is let go between pages, so a long file doesn't hold up the others.
            with PDFIUM, contextlib.suppress(pdfium.PdfiumError):
                text = _page_text(pdf, index)
                if text:
                    out.append(Part(text, page=index + 1))
    finally:
        with PDFIUM:
            pdf.close()
    return out


def _page_text(pdf, index: int) -> str:
    page = pdf[index]
    try:
        text_page = page.get_textpage()
        try:
            text = text_page.get_text_range()
            if _ARABIC.search(text):
                text = "\n".join(_line(chars) for chars in _lines(text_page))
        finally:
            text_page.close()
    finally:
        page.close()
    # A word cut at the end of a line ends in one of these.
    text = re.sub(r"[\ufffe\x02]\s*", "", text.replace("\r\n", "\n").replace("\r", "\n"))
    return re.sub(r"[ \t]+\n", "\n", text).replace("\x00", "").strip()


def _lines(text_page) -> list[list[_Char]]:
    """The page's letters with their places, a list for each line."""
    import ctypes

    import pypdfium2.raw as raw

    lines: list[list[_Char]] = [[]]
    box = raw.FS_RECTF()
    for i in range(raw.FPDFText_CountChars(text_page)):
        code = raw.FPDFText_GetUnicode(text_page, i)
        if code in (10, 13):
            if lines[-1]:
                lines.append([])
            continue
        if not code or code > 0x10FFFF or 0xD800 <= code < 0xE000 or raw.FPDFText_IsGenerated(text_page, i) == 1:
            continue
        # The loose box is the room the letter was given, not its ink: letters of a word touch.
        if not raw.FPDFText_GetLooseCharBox(text_page, i, ctypes.byref(box)):
            continue
        lines[-1].append(_Char(chr(code), box.left, box.right, box.bottom, box.top))
    out: list[list[_Char]] = []
    for line in lines:
        if out and line and _same_line(out[-1], line):
            out[-1] += line
        elif line:
            out.append(line)
    return out


def _same_line(a: list[_Char], b: list[_Char]) -> bool:
    """A vowel mark over a letter can cut a line in two; the halves stand side by side."""
    height = max(c.top - c.bottom for c in a)
    level = min(max(c.top for c in a), max(c.top for c in b)) - max(min(c.bottom for c in a), min(c.bottom for c in b))
    if level < height * 0.6:
        return False
    apart = max(min(c.left for c in a), min(c.left for c in b)) - min(max(c.right for c in a), max(c.right for c in b))
    return apart < height  # further apart, they're two columns or two cells


def _line(chars: list[_Char]) -> str:
    """One line's text in reading order, from where its letters stand."""
    if not any(_ARABIC.match(c.text) for c in chars):
        out, last = [], None
        for c in chars:
            if last is not None and c.left - last > (c.right - c.left) * 0.6 and out[-1] != " " and c.text != " ":
                out.append(" ")
            out.append(c.text)
            last = c.right
        return "".join(out).strip()
    # Some files keep a space with no width, standing where it isn't; the gap says it better.
    chars = [c for c in chars if not (c.text.isspace() and c.right - c.left < 0.01)]
    marks = [c for c in chars if unicodedata.combining(c.text)]
    letters = sorted((c for c in chars if not unicodedata.combining(c.text)), key=lambda c: -(c.left + c.right))
    # لا is one shape for two letters in the same place: the lam is read first.
    for i in range(len(letters) - 1):
        a, b = letters[i], letters[i + 1]
        if b.text == "ل" and a.text in _ALEFS and min(a.right, b.right) - max(a.left, b.left) > (b.right - b.left) * 0.6:
            letters[i], letters[i + 1] = b, a
    widths = sorted(c.right - c.left for c in letters if c.right > c.left)
    usual = widths[len(widths) // 2] if widths else 1.0
    out: list[str] = []
    for i, c in enumerate(letters):
        if i and letters[i - 1].left - c.right > usual * 0.3 and out[-1] != " ":
            out.append(" ")
        text = unicodedata.normalize("NFKC", c.text) if _ARABIC.match(c.text) else c.text
        for mark in [m for m in marks if c.left <= (m.left + m.right) / 2 <= c.right and c.text.strip()]:
            text += unicodedata.normalize("NFKC", mark.text)
            marks.remove(mark)
        if c.text.isspace() and out and out[-1] == " ":
            continue
        out.append(" " if c.text.isspace() else text)
    line = _PERCENT.sub(r"\2\1", _LTR.sub(_turn, "".join(out)))
    return re.sub(r" +([،؛؟.,:!)\]])", r"\1", _pair_brackets(line)).strip()


def _turn(match: re.Match[str]) -> str:
    """Latin words turn back as one phrase; numbers alone turn back one by one."""
    text = match.group(0)
    if _LATIN.search(text):
        return text[::-1]
    return _NUMBER.sub(lambda m: m.group(0)[::-1], text)


def _pair_brackets(line: str) -> str:
    """Brackets are drawn mirrored in Arabic, and readers disagree on which one they saw; the
    first of a pair opens and the second closes."""
    for opening, closing in ("()", "[]"):
        if line.count(opening) + line.count(closing) < 2:
            continue
        open_now, out = False, []
        for ch in line:
            if ch in (opening, closing):
                ch, open_now = (closing, False) if open_now else (opening, True)
            out.append(ch)
        line = "".join(out)
    return line


# ── Word ───────────────────────────────────────────────────────────────────────────────

_W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"


def _docx(path: Path) -> str:
    """The document's text as Markdown: headings, paragraphs, and tables a row a line."""
    try:
        with zipfile.ZipFile(path) as archive:
            info = archive.getinfo("word/document.xml")
            if info.file_size > MAX_XML_BYTES:
                return ""
            body = _xml(archive.read(info)).find(f"{_W}body")
            levels = _heading_levels(archive)
    except (zipfile.BadZipFile, KeyError, ElementTree.ParseError, ValueError):
        return ""
    return "\n\n".join(_blocks(body, levels)) if body is not None else ""


def _xml(data: bytes) -> ElementTree.Element:
    # Word never writes a DOCTYPE; one here could only be there to blow the parser up.
    if b"<!DOCTYPE" in data[:4096] or b"<!ENTITY" in data[:4096]:
        raise ValueError("a DOCTYPE in a Word file")
    return ElementTree.fromstring(data)  # noqa: S314 - no DOCTYPE, so no entities


def _heading_levels(archive: zipfile.ZipFile) -> dict[str, int]:
    """Style id → heading level. The ids are translated with Word itself («Titre1»), so the
    level is read from the style's outline level or its built-in name."""
    levels: dict[str, int] = {}
    with contextlib.suppress(KeyError, ElementTree.ParseError, ValueError):
        for style in _xml(archive.read("word/styles.xml")).iter(f"{_W}style"):
            name = style.find(f"{_W}name")
            called = (name.get(f"{_W}val") or "").lower() if name is not None else ""
            outline = style.find(f"{_W}pPr/{_W}outlineLvl")
            if match := re.fullmatch(r"heading (\d)", called):
                levels[style.get(f"{_W}styleId") or ""] = int(match.group(1))
            elif called == "title":
                levels[style.get(f"{_W}styleId") or ""] = 1
            elif outline is not None and (outline.get(f"{_W}val") or "9").isdigit() and int(outline.get(f"{_W}val") or 9) < 6:
                levels[style.get(f"{_W}styleId") or ""] = int(outline.get(f"{_W}val") or 0) + 1
    return levels


def _blocks(parent: ElementTree.Element, levels: dict[str, int]) -> list[str]:
    out: list[str] = []
    for node in parent:
        if node.tag == f"{_W}p":
            text = _paragraph(node)
            if not text:
                continue
            style = node.find(f"{_W}pPr/{_W}pStyle")
            level = levels.get(style.get(f"{_W}val") or "") if style is not None else None
            out.append(f"{'#' * min(level, 6)} {' '.join(text.split())}" if level else text)
        elif node.tag == f"{_W}tbl":
            rows = []
            for row in node.iter(f"{_W}tr"):
                cells = [" ".join(t for p in cell.iter(f"{_W}p") if (t := " ".join(_paragraph(p).split()))) for cell in row.findall(f"{_W}tc")]
                if any(cells):
                    rows.append(" | ".join(cells))
            if rows:
                out.append("\n".join(rows))
        elif node.tag == f"{_W}sdt":  # a content control, such as a table of contents
            content = node.find(f"{_W}sdtContent")
            if content is not None:
                out += _blocks(content, levels)
    return out


def _paragraph(node: ElementTree.Element) -> str:
    out: list[str] = []
    for run in node.iter():
        if run.tag == f"{_W}t":
            out.append(run.text or "")
        elif run.tag == f"{_W}tab":
            out.append(" ")
        elif run.tag in (f"{_W}br", f"{_W}cr"):
            out.append("\n")
    return "".join(out).strip()
