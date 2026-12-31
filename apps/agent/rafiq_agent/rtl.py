"""Arabic in a terminal. Most lay a line out left to right, so Arabic reads backwards: each
line Rafiq prints (repl.py, tui.py) is put in display order first, one line at a time after
wrapping, and Arabic paragraphs and the line being typed sit right.

How the letters are drawn depends on the terminal (terminal()):
- "joins": Windows Terminal and the classic console join the letters themselves, well, and
  draw the ready-made joined forms badly. They get plain letters.
- "cells": one glyph per cell, each letter on its own (VS Code and the other xterm.js ones,
  Alacritty, WezTerm…). They get the joined forms (بـ ـبـ ـب).
- "self": does right-to-left by itself (JetBrains IDEs, mintty, macOS Terminal, GNOME's):
  nothing is changed, or it would be reversed twice.

RAFIQ_BIDI=1 / 0 turns the reordering on or off anywhere, RAFIQ_SHAPE=1 / 0 the joined forms.
"""

from __future__ import annotations

import os
import re
import sys
import unicodedata
from functools import lru_cache
from typing import Any

ARABIC = re.compile(r"[؀-ۿݐ-ݿࢠ-ࣿﭐ-﷿ﹰ-﻿]")
STRONG = re.compile(r"[A-Za-z\u00c0-\u024f\u0620-\u064a\u066e-\u06d3\u06fa-\u06ff\u0750-\u077f\u08a0-\u08ff\ufb50-\ufdff\ufe70-\ufefc]")


# Terminals (TERM_PROGRAM) that draw each cell on its own; see the top of the file.
CELLS = {"vscode", "hyper", "tabby", "wezterm", "alacritty", "ghostty", "iterm.app"}


@lru_cache(maxsize=1)
def _console_window() -> tuple[str, str]:
    """Windows: the class of this console's window and of the one that owns it. A terminal
    leaves a hidden "pseudo console" window; Windows Terminal owns it. Unlike the environment,
    this isn't inherited from the terminal another one was opened from."""
    import ctypes

    try:
        user, window = ctypes.windll.user32, ctypes.windll.kernel32.GetConsoleWindow()
        names = []
        for handle in (window, user.GetAncestor(window, 3)):
            name = ctypes.create_unicode_buffer(100)
            user.GetClassNameW(handle, name, 100)
            names.append(name.value)
        return names[0], names[1]
    except (AttributeError, OSError):
        return "", ""


def terminal() -> str:
    """How this terminal treats Arabic: "joins", "cells" or "self"."""
    env = os.environ
    program = env.get("TERM_PROGRAM", "").lower()
    if env.get("TERMINAL_EMULATOR", "").startswith("JetBrains") or program == "mintty":
        return "self"
    if sys.platform == "win32":
        window, owner = _console_window()
        if window == "ConsoleWindowClass" or owner.startswith("CASCADIA"):
            return "joins"
        if not window and env.get("WT_SESSION") and not program:
            return "joins"
        return "cells"
    if program in CELLS or env.get("ALACRITTY_WINDOW_ID") or "kitty" in env.get("TERM", ""):
        return "cells"
    return "self"


def enabled() -> bool:
    flag = os.environ.get("RAFIQ_BIDI")
    return flag == "1" if flag in ("0", "1") else terminal() != "self"


# Left-to-right mark: zero width. At the start of a line that mixes a drawing and Arabic it
# keeps a terminal that does right-to-left from flipping the whole line (the drawing moved).
LRM = "‎"


def has_arabic(text: str) -> bool:
    return bool(ARABIC.search(text))


def is_rtl(text: str) -> bool:
    """The paragraph's direction: that of its first letter."""
    match = STRONG.search(text)
    return bool(match and ARABIC.match(match.group(0)))


def shaping() -> bool:
    flag = os.environ.get("RAFIQ_SHAPE")
    return flag == "1" if flag in ("0", "1") else terminal() == "cells"


# Lam with an alef after it is one glyph (لا). Reversed, the lam would meet the alef *before*
# it (the ال of الاختبارات) and the terminal would join those instead, so the pair is written
# as its ligature first: (isolated, final) forms for لا لأ لإ لآ.
LAM_ALEF = {"ا": ("ﻻ", "ﻼ"), "أ": ("ﻷ", "ﻸ"), "إ": ("ﻹ", "ﻺ"), "آ": ("ﻵ", "ﻶ")}


def _joined_forms() -> dict[str, dict[str, str]]:
    """Each letter's joined forms, from Unicode's own table: {"ب": {"initial": "ﺑ", …}}."""
    forms: dict[str, dict[str, str]] = {}
    for code in (*range(0xFB50, 0xFC00), *range(0xFE80, 0xFEF5)):
        kind, _, base = unicodedata.decomposition(chr(code)).partition(" ")
        if base and " " not in base:
            forms.setdefault(chr(int(base, 16)), {})[kind.strip("<>")] = chr(code)
    forms["ـ"] = dict.fromkeys(("isolated", "initial", "medial", "final"), "ـ")
    return forms


FORMS = _joined_forms()


def ligate(text: str) -> tuple[str, list[int]]:
    """The text with each lam-alef as one character (and every letter in its joined form, for
    a terminal that draws them one by one), and where each original index went."""
    shape = shaping()
    out: list[str] = []
    where: list[int] = []
    joins = False  # the letter before joins this one
    i, n = 0, len(text)
    while i < n:
        ch = text[i]
        if ch == "ل" and i + 1 < n and text[i + 1] in LAM_ALEF:
            out.append(LAM_ALEF[text[i + 1]][joins])
            where += [len(out) - 1, len(out) - 1]
            joins = False
            i += 2
            continue
        forms = FORMS.get(ch, {})
        on = "initial" in forms and i + 1 < n and "final" in FORMS.get(text[i + 1], {})
        if shape and forms:
            kind = ("medial" if on else "final") if joins else ("initial" if on else "isolated")
            out.append(forms.get(kind, ch))
        else:
            out.append(ch)
        where.append(len(out) - 1)
        joins = "initial" in forms
        i += 1
    return "".join(out), where


def visual(line: str, rtl: bool | None = None) -> str:
    """One display line in display order (unchanged when it has no Arabic). The marks
    (shadda, fatha…) are left out: once a line is reversed, a terminal puts them on the wrong
    letter."""
    if not has_arabic(line):
        return line
    from bidi.algorithm import get_display

    direction = "R" if (is_rtl(line) if rtl is None else rtl) else "L"
    line = HARAKAT.sub("", line)
    return get_display(ligate(line)[0], base_dir=direction)


def logical(line: str) -> str:
    """A displayed line as it was written, to copy it: back in reading order, plain letters."""
    if not has_arabic(line):
        return line
    from bidi.algorithm import get_display

    right = is_rtl(line[::-1])
    line = get_display(line.strip() if right else line, base_dir="R" if right else "L")
    return "".join(unicodedata.normalize("NFKC", ch) if "\ufb50" <= ch <= "\ufefc" else ch for ch in line)


LATIN_RUN = re.compile(r"[A-Za-z0-9À-ɏ]")
MIRROR = str.maketrans("()[]{}<>«»", ")(][}{><»«")


HARAKAT = re.compile(r"[ؐ-ًؚ-ٰٟۖ-ۭ]")


def visual_map(text: str, rtl: bool | None = None) -> tuple[str, list[int]]:
    """visual_map_plain without the marks (shadda, fatha…): a terminal can't place them once
    the line is reversed, so they're left out of the display and share their letter's column.
    The text itself keeps them."""
    if not has_arabic(text):
        return text, list(range(len(text) + 1))
    # Each source index → its place in the text without marks → in the ligated text.
    kept: list[str] = []
    to_kept: list[int] = []
    for ch in text:
        if HARAKAT.match(ch):
            to_kept.append(max(len(kept) - 1, 0))
        else:
            to_kept.append(len(kept))
            kept.append(ch)
    plain = "".join(kept)
    ligated, to_lig = ligate(plain)
    visual, at_lig = visual_map_plain(ligated, rtl)
    at = [at_lig[to_lig[k]] if k < len(to_lig) else at_lig[-1] for k in to_kept]
    at.append(at_lig[len(ligated)])
    return visual, at


def visual_map_plain(text: str, rtl: bool | None = None) -> tuple[str, list[int]]:
    """One line in display order with where each source position lands on screen.

    For the line being typed (repl.py): the cursor has to follow the text, so this keeps a
    map that get_display doesn't give. Right-to-left lines: the line is reversed, but each run
    of Latin letters and digits keeps its own order. Returns (visual, at) where at[i] is the
    display column of source index i, and at[len(text)] is where the cursor goes at the end."""
    n = len(text)
    if not has_arabic(text):
        return text, list(range(n + 1))
    rtl = is_rtl(text) if rtl is None else rtl
    # Units: a run of Latin (with the spaces inside it) stays together; everything else is a
    # unit of its own. A right-to-left line reverses the units; a left-to-right one reverses
    # each run of Arabic instead.
    units: list[list[int]] = []
    i = 0
    while i < n:
        if LATIN_RUN.match(text[i]):
            j = i + 1
            while j < n and (LATIN_RUN.match(text[j]) or (text[j] in " .-_/:" and j + 1 < n and LATIN_RUN.match(text[j + 1]))):
                j += 1
            units.append(list(range(i, j)))
            i = j
        else:
            units.append([i])
            i += 1
    if rtl:
        order = [idx for unit in reversed(units) for idx in unit]
    else:
        order, k = [], 0
        while k < len(units):
            if not LATIN_RUN.match(text[units[k][0]]) and ARABIC.match(text[units[k][0]]):
                m = k
                while m + 1 < len(units) and not LATIN_RUN.match(text[units[m + 1][0]]):
                    m += 1
                while m > k and not ARABIC.match(text[units[m][0]]):
                    m -= 1  # trailing spaces stay after the run
                order += [idx for unit in reversed(units[k : m + 1]) for idx in unit]
                k = m + 1
            else:
                order += units[k]
                k += 1
    at = [0] * (n + 1)
    chars = []
    for col, idx in enumerate(order):
        at[idx] = col
        ch = text[idx]
        chars.append(ch.translate(MIRROR) if rtl and not LATIN_RUN.match(text[idx]) else ch)
    # The cursor sits on the character it comes before. At the end of a right-to-left line
    # the next letter lands left of the last one, so that's where it goes (one column before
    # the line: the caller leaves room for it).
    # After Latin (an English word being typed) the cursor carries on to its right.
    if rtl and not LATIN_RUN.match(text[n - 1]):
        at[n] = min(at[:n]) - 1
    else:
        at[n] = at[n - 1] + 1
    return "".join(chars), at


_FENCE = re.compile(r"^\s*```\s*(\w*)")
_HEADING = re.compile(r"^\s*#{1,6}\s+")
_BULLET = re.compile(r"^(\s*)[-*+]\s+")
_NUMBER = re.compile(r"^(\s*)(\d+)[.)]\s+")
_INLINE = re.compile(r"\*\*(.+?)\*\*|__(.+?)__|`([^`]+)`")
_ROW = re.compile(r"^\s*\|.*\|\s*$")
_RULE = re.compile(r"^\s*\|[\s:|-]+\|\s*$")
MARK_STYLE = "#e98a32"


def _styled(text: str, style: str) -> Any:
    """Bold and `code` in a line, as a rich Text without the marks."""
    from rich.text import Text

    out, at = Text(style=style), 0
    for found in _INLINE.finditer(text):
        out.append(text[at: found.start()])
        code = found.group(3)
        out.append(code or found.group(1) or found.group(2), "#f0b173" if code else "bold")
        at = found.end()
    out.append(text[at:])
    return out


def _displayed(line: Any, rtl: bool) -> Any:
    """A rich Text in display order, each letter keeping its style."""
    from rich.text import Text

    if not line.spans:
        return Text(visual(line.plain, rtl), style=line.style)
    shown, at = visual_map(line.plain, rtl)
    styles = [""] * len(shown)
    for span in line.spans:
        for i in range(span.start, min(span.end, len(line.plain))):
            if 0 <= at[i] < len(styles):
                styles[at[i]] = str(span.style)
    out = Text(style=line.style)
    for ch, style in zip(shown, styles, strict=True):
        out.append(ch, style)
    return out


class Paragraphs:
    """A rich renderable for text with Arabic: a light Markdown (headings, bullets, bold,
    code, tables) wrapped to the terminal's width, then each line put in display order,
    Arabic paragraphs to the right."""

    def __init__(self, text: str, style: str = "", rtl: bool | None = None) -> None:
        self.text = text
        self.style = style
        # One direction for every paragraph (a reply: its list items sit with its text);
        # None: each paragraph's own.
        self.rtl = rtl

    def __rich_console__(self, console: Any, options: Any):
        from rich.text import Text

        width = max(10, options.max_width)
        lines = self.text.split("\n")
        i = 0
        while i < len(lines):
            raw = lines[i]
            i += 1
            fence = _FENCE.match(raw)
            if fence:
                code = []
                while i < len(lines) and not _FENCE.match(lines[i]):
                    code.append(lines[i])
                    i += 1
                i += 1
                yield self._code("\n".join(code), fence.group(1))
                continue
            if _ROW.match(raw):
                rows = [raw]
                while i < len(lines) and _ROW.match(lines[i]):
                    rows.append(lines[i])
                    i += 1
                yield self._table(rows)
                continue
            if not raw.strip():
                yield Text("")
                continue
            style, body, lead, mirrored = self.style, raw, "", ""
            if _HEADING.match(body):
                body, style = _HEADING.sub("", body), f"{style} bold {MARK_STYLE}".strip()
            elif bullet := (_BULLET.match(body) or _NUMBER.match(body)):
                indent, number = bullet.group(1), bullet.group(2) if bullet.re is _NUMBER else ""
                lead, mirrored = (f"{indent}{number}. ", f" .{number}{indent}") if number else (f"{indent}• ", f" •{indent}")
                body = body[bullet.end():]
            rtl = is_rtl(body) if self.rtl is None else self.rtl
            for n, part in enumerate(_styled(body, style).wrap(console, max(8, width - len(lead)))):
                part.rstrip()
                shown = _displayed(part, rtl)
                if lead:
                    # The bullet on its own side, and the next lines under the text.
                    edge = mirrored if rtl else lead
                    edge = Text(edge if n == 0 else " " * len(edge), style=MARK_STYLE)
                    shown = shown + edge if rtl else edge + shown
                shown.justify, shown.no_wrap, shown.overflow = "right" if rtl else "left", True, "crop"
                yield shown

    @staticmethod
    def _code(code: str, language: str) -> Any:
        from rich.padding import Padding
        from rich.syntax import Syntax

        # Code reads left to right, its Arabic (a comment, a string) in display order.
        shown = "\n".join(visual(line, False) for line in code.split("\n"))
        return Padding(Syntax(shown, language or "text", theme="monokai", word_wrap=True), (0, 0, 0, 0))

    def _table(self, rows: list[str]) -> Any:
        from rich.align import Align
        from rich.box import SIMPLE_HEAD
        from rich.table import Table

        cells = [[c.strip() for c in row.strip().strip("|").split("|")] for row in rows if not _RULE.match(row)]
        rtl = is_rtl(" ".join(cells[0])) if self.rtl is None else self.rtl
        count = max(len(row) for row in cells)
        table = Table(box=SIMPLE_HEAD, border_style="#4a4a46", header_style="bold", pad_edge=False)
        order = range(count - 1, -1, -1) if rtl else range(count)

        def cell(row: list[str], n: int) -> Any:
            return _displayed(_styled(row[n] if n < len(row) else "", ""), rtl)

        for n in order:
            table.add_column(cell(cells[0], n), justify="right" if rtl else "left", no_wrap=True, overflow="ellipsis")
        for row in cells[1:]:
            table.add_row(*(cell(row, n) for n in order))
        return Align.right(table) if rtl else table
