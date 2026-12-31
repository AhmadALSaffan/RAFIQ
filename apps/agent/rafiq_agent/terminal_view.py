"""The parts of Rafiq's terminal screen (tui.py puts them together): the conversation that
scrolls above the input, the input itself, and what goes to the terminal.

- Transcript keeps how each thing is drawn, not only its text, so a resized window draws it
  all again at the new width. It scrolls on its own: the input under it never moves.
- InputControl is prompt_toolkit's input with its own wrapping, so a long Arabic line wraps in
  reading order, each row in display order with the cursor on the right letter.
"""

from __future__ import annotations

import contextlib
import io
import sys
import threading
from collections.abc import Callable, Iterator
from typing import Any

from prompt_toolkit.data_structures import Point
from prompt_toolkit.formatted_text import ANSI, to_formatted_text
from prompt_toolkit.layout.controls import BufferControl, UIContent, UIControl
from prompt_toolkit.mouse_events import MouseEventType
from prompt_toolkit.utils import get_cwidth
from rich.console import Console
from rich.theme import Theme

from rafiq_agent import rtl

ORANGE = "#e98a32"
Draw = Callable[[Console], None]
Fragments = list[tuple[str, str]]

# Synchronized output: the terminal shows what's between the two in one go. Terminals that
# don't know it ignore it.
SYNC_ON, SYNC_OFF = "\x1b[?2026h", "\x1b[?2026l"
# Buttons, dragging, and positions as numbers. (Not "any movement", prompt_toolkit's choice:
# the screen would be drawn again for every move of the mouse.)
MOUSE_ON, MOUSE_OFF = "\x1b[?1000h\x1b[?1002h\x1b[?1006h", "\x1b[?1006l\x1b[?1002l\x1b[?1000l"

THEME = Theme({
    "markdown.h1": "bold #f4f2ea",
    "markdown.h1.border": "#4a4a46",
    "markdown.h2": f"bold {ORANGE}",
    "markdown.h3": f"bold {ORANGE}",
    "markdown.h4": "bold #f4f2ea",
    "markdown.code": "#f0b173",
    "markdown.item.bullet": ORANGE,
    "markdown.item.number": ORANGE,
    "markdown.block_quote": "#a8a8a2",
    "markdown.link": "#7fb2e5",
    "markdown.link_url": "#7fb2e5 underline",
    "markdown.hr": "#4a4a46",
    "markdown.table.border": "#4a4a46",
    "markdown.table.header": "bold #f4f2ea",
})


def render(draw: Draw, width: int) -> list[str]:
    """What `draw` prints on a console of that width, as terminal lines."""
    out = io.StringIO()
    console = Console(
        file=out, width=width, force_terminal=True, color_system="truecolor", legacy_windows=False,
        highlight=False, theme=THEME, _environ={},
    )
    draw(console)
    text = out.getvalue()
    return text.removesuffix("\n").split("\n") if text else []


class Line:
    """One line of the screen; only read into pieces when it's shown."""

    __slots__ = ("_parts", "ansi")

    def __init__(self, ansi: str) -> None:
        self.ansi = ansi
        self._parts: Fragments | None = None

    @property
    def parts(self) -> Fragments:
        if self._parts is None:
            parts: Fragments = []
            for style, text, *_ in to_formatted_text(ANSI(self.ansi)):
                if parts and parts[-1][0] == style:
                    parts[-1] = (style, parts[-1][1] + text)
                else:
                    parts.append((style, text))
            self._parts = parts
        return self._parts

    @property
    def text(self) -> str:
        return "".join(text for _, text in self.parts)


class Transcript:
    """What's been said and done, drawn at the window's width, with its own scrolling."""

    def __init__(self, width: int = 80, changed: Callable[[], None] = lambda: None) -> None:
        self.width, self.changed = width, changed
        self.height = 1  # rows it had when it was last shown
        self.lock = threading.RLock()
        self.drawn: list[tuple[Draw, list[Line]]] = []
        self.lines: list[Line] = []
        self.tail: list[Line] = []  # the end that is still being written
        self.top: int | None = None  # the first line shown; None: the end, whatever comes
        self.mark: tuple[tuple[int, int], tuple[int, int]] | None = None  # selected from, to

    def add(self, draw: Draw) -> None:
        with self.lock:
            lines = [Line(text) for text in render(draw, self.width)]
            self.drawn.append((draw, lines))
            self.lines += lines
        self.changed()

    def clear(self) -> None:
        with self.lock:
            self.drawn, self.lines, self.tail, self.top, self.mark = [], [], [], None, None
        self.changed()

    def redraw(self, width: int | None = None) -> None:
        """Draws it all again: the window's width changed, or the language did."""
        with self.lock:
            place = self.top / max(1, len(self.lines)) if self.top is not None else None
            self.width = width or self.width
            self.drawn = [(draw, [Line(text) for text in render(draw, self.width)]) for draw, _ in self.drawn]
            self.lines = [line for _, lines in self.drawn for line in lines]
            self.mark = None
            if place is not None:
                self.top = int(place * len(self.lines))
        self.changed()

    # Scrolling ---------------------------------------------------------------------------

    @property
    def last_top(self) -> int:
        return max(0, len(self.lines) + len(self.tail) - self.height)

    @property
    def below(self) -> int:
        """How many lines are under the ones shown."""
        return 0 if self.top is None else max(0, self.last_top - self.top)

    def scroll(self, by: int) -> None:
        with self.lock:
            top = (self.last_top if self.top is None else self.top) + by
            self.top = None if top >= self.last_top else max(0, top)

    def shown(self, width: int, height: int) -> tuple[int, list[Line]]:
        """The lines for a window of this size, and the index of the first."""
        with self.lock:
            if width != self.width:
                self.redraw(width)
            self.height = max(1, height)
            top = self.last_top if self.top is None else min(self.top, self.last_top)
            return top, [*self.lines, *self.tail][top: top + height] if self.tail else self.lines[top: top + height]

    # Selecting ---------------------------------------------------------------------------

    def picked(self, index: int) -> tuple[int, int] | None:
        """The letters selected in a line: from, to."""
        if self.mark is None:
            return None
        (first, start), (last, end) = sorted(self.mark)
        if not first <= index <= last or (first, start) == (last, end):
            return None
        return start if index == first else 0, end + 1 if index == last else 10_000

    def selection(self) -> str:
        """The selected text as it was written (a displayed Arabic line is backwards)."""
        with self.lock:
            out = []
            for i, line in enumerate([*self.lines, *self.tail]):
                span = self.picked(i)
                if span is None:
                    continue
                text = line.text[span[0]: span[1]]
                out.append((rtl.logical(text) if rtl.enabled() else text).rstrip())
        while out and not out[-1]:
            out.pop()
        return "\n".join(out)


def highlighted(parts: Fragments, start: int, end: int) -> Fragments:
    """The line with the letters from `start` to `end` marked as selected."""
    out: Fragments = []
    at = 0
    for style, text in parts:
        a, b = (min(max(edge - at, 0), len(text)) for edge in (start, end))
        out += [(style, text[:a]), (f"{style} class:selected", text[a:b]), (style, text[b:])]
        at += len(text)
    return [part for part in out if part[1]]


class TranscriptControl(UIControl):
    """Shows a Transcript. The wheel scrolls it; dragging selects, and letting go copies."""

    def __init__(self, current: Callable[[], Transcript], copy: Callable[[str], None]) -> None:
        self.current, self.copy = current, copy
        self.first = 0

    def is_focusable(self) -> bool:
        return False

    def create_content(self, width: int, height: int) -> UIContent:
        view = self.current()
        self.first, lines = view.shown(max(20, width), height)
        rows: list[Fragments] = []
        for i, line in enumerate(lines):
            span = view.picked(self.first + i)
            rows.append((highlighted(line.parts, *span) if span else line.parts) or [("", " ")])
        return UIContent(get_line=lambda i: rows[i] if i < len(rows) else [], line_count=max(1, len(rows)), show_cursor=False)

    def mouse_handler(self, mouse_event: Any) -> Any:
        view, kind = self.current(), mouse_event.event_type
        where = (self.first + mouse_event.position.y, mouse_event.position.x)
        if kind == MouseEventType.SCROLL_UP:
            view.scroll(-3)
        elif kind == MouseEventType.SCROLL_DOWN:
            view.scroll(3)
        elif kind == MouseEventType.MOUSE_DOWN:
            view.mark = (where, where)
        elif kind == MouseEventType.MOUSE_MOVE and view.mark is not None:
            # Dragging to an edge goes on past it.
            if mouse_event.position.y == 0:
                view.scroll(-1)
            elif mouse_event.position.y >= view.height - 1:
                view.scroll(1)
            view.mark = (view.mark[0], where)
        elif kind == MouseEventType.MOUSE_UP:
            self.release()
        else:
            return NotImplemented
        return None

    def release(self) -> None:
        """The button was let go: what's selected is copied; a click clears the selection."""
        view = self.current()
        text = view.selection() if view.mark is not None else ""
        if text.strip():
            self.copy(text)
        view.mark = None


class Row:
    """One row of the input as it's shown: the text from `start`, and each letter's place in
    the row (prompt_toolkit counts letters, not cells)."""

    __slots__ = ("columns", "end", "parts", "start")

    def __init__(self, text: str, start: int, width: int, right: bool, bidi: bool) -> None:
        self.start, self.end = start, start + len(text)
        clean = "".join(ch if ch >= " " else " " for ch in text)
        shown, at = rtl.visual_map(clean, right) if bidi else (clean, list(range(len(clean) + 1)))
        # A right-to-left row sits at the right, with a free column on its left for the cursor;
        # the others have it after their text.
        pad = max(1, width - get_cwidth(shown)) if right and bidi else 0
        self.columns = [pad + col for col in at]
        self.parts: Fragments = [("", " " * pad + shown + ("" if pad else " "))]


class InputControl(BufferControl):
    """The line being typed, wrapped between words, Arabic on the right."""

    def __init__(self, *args: Any, bidi: bool = False, secret: Callable[[], bool] = lambda: False,
                 placeholder: Callable[[], str] = lambda: "", right: Callable[[], bool] = lambda: False, wheel: Callable[[Any], Any] = lambda _: NotImplemented, **kwargs: Any) -> None:
        super().__init__(*args, **kwargs)
        self.bidi, self.secret, self.placeholder, self.wheel = bidi, secret, placeholder, wheel
        self.right_when_empty = right
        self._last: tuple[Any, list[Row]] = (None, [])

    def right(self) -> bool:
        """The line sits on the right: it's in Arabic, or it's empty and the screen is."""
        if not self.bidi:
            return False
        text = self.buffer.text
        return rtl.is_rtl(text.split("\n", 1)[0]) if text.strip() else self.right_when_empty()

    def rows(self, width: int) -> list[Row]:
        text = self.buffer.text
        if self.secret():
            text = "•" * len(text)
        if self._last[0] == (text, width):
            return self._last[1]
        rows: list[Row] = []
        start = 0
        room = max(4, width - 1)  # the cursor needs a column after the text
        for line in text.split("\n"):
            right = self.bidi and rtl.is_rtl(line)
            at = 0
            while True:
                end, cells, gap = at, 0, 0
                while end < len(line):
                    cells += get_cwidth(line[end])
                    if cells > room:
                        break
                    end += 1
                    if line[end - 1] == " ":
                        gap = end
                if end < len(line) and gap > at:
                    end = gap
                end = max(end, at + 1) if end < len(line) else end
                rows.append(Row(line[at:end], start + at, width, right, self.bidi))
                at = end
                if at >= len(line):
                    break
            start += len(line) + 1
        self._last = ((text, width), rows)
        return rows

    def create_content(self, width: int, height: int, preview_search: bool = False) -> UIContent:
        rows = self.rows(width)
        cursor = self.buffer.cursor_position
        y = max((i for i, row in enumerate(rows) if row.start <= cursor), default=0)
        row = rows[y]
        x = row.columns[min(cursor - row.start, len(row.columns) - 1)]
        if not self.buffer.text:
            hint = self.placeholder()
            pad = max(0, width - 2 - get_cwidth(hint)) if self.right() else 0
            x = pad + len(hint) + 1 if pad else 0
            rows_shown: list[Fragments] = [[("", " " * pad), ("class:placeholder", f"{hint}  ")]]
        else:
            rows_shown = [r.parts for r in rows]
        return UIContent(
            get_line=lambda i: rows_shown[i], line_count=len(rows_shown),
            cursor_position=Point(x=max(0, x), y=y), show_cursor=True,
        )

    def preferred_height(self, width: int, max_available_height: int, wrap_lines: bool, get_line_prefix: Any) -> int:
        return len(self.rows(width))

    def preferred_width(self, max_available_width: int) -> int | None:
        return None

    def mouse_handler(self, mouse_event: Any) -> Any:
        if mouse_event.event_type != MouseEventType.MOUSE_DOWN:
            return self.wheel(mouse_event)
        rows = self._last[1]
        if self.buffer.text and mouse_event.position.y < len(rows):
            row = rows[mouse_event.position.y]
            self.buffer.cursor_position = row.start + min(
                range(len(row.columns)), key=lambda i: abs(row.columns[i] - mouse_event.position.x))
        return None


# The terminal itself -------------------------------------------------------------------------


def tune_output(app: Any) -> None:
    """Draws each frame in one go, turns the mouse on without its every move, and keeps the
    Arabic letters of a "cells" terminal apart."""
    out, renderer = app.output, app.renderer
    if rtl.enabled() and rtl.shaping():
        _keep_apart(out)

    def mouse_on() -> None:
        out.write_raw(MOUSE_ON)
        if sys.platform == "win32":
            _console_mouse()

    out.enable_mouse_support = mouse_on
    out.disable_mouse_support = lambda: out.write_raw(MOUSE_OFF)

    drawing = renderer.render

    def draw(*args: Any, **kwargs: Any) -> None:
        flush = out.flush
        out.flush = lambda: None
        try:
            out.write_raw(SYNC_ON)
            drawing(*args, **kwargs)
            out.write_raw(SYNC_OFF)
        finally:
            out.flush = flush
        out.flush()

    renderer.render = draw


def _keep_apart(out: Any) -> None:
    """A browser-drawn terminal (xterm.js without a GPU) puts neighbouring letters that look
    the same in one piece of text, and the browser then reverses them again. A left-to-right
    mark after each letter keeps their order; where the console would give the mark a column of
    its own, their colours differ instead, by the least there is."""
    write = out.write
    if _mark_is_free():
        out.write = lambda data: write("".join(ch + rtl.LRM if rtl.has_arabic(ch) else ch for ch in data) if rtl.has_arabic(data) else data)
        return
    set_attributes, reset_attributes = out.set_attributes, out.reset_attributes
    write_raw, forward, backward = out.write_raw, out.cursor_forward, out.cursor_backward
    color, shaded, column = "", False, 0

    def coloured(attrs: Any, depth: Any) -> None:
        nonlocal color, shaded
        color, shaded = attrs.color or "", False
        set_attributes(attrs, depth)

    def plain() -> None:
        nonlocal color, shaded
        color, shaded = "", False
        reset_attributes()

    # The shade goes by the column (even or odd), so a letter drawn again on its own still
    # differs from the ones beside it: hence the count of columns.
    def moved(data: str) -> None:
        nonlocal column
        column = 0 if "\r" in data else column + (get_cwidth(data) if data.isprintable() else 0)

    def raw(data: str) -> None:
        moved(data)
        write_raw(data)

    def right(amount: int) -> None:
        nonlocal column
        column += amount
        forward(amount)

    def left(amount: int) -> None:
        nonlocal column
        column -= amount
        backward(amount)

    def text(data: str) -> None:
        nonlocal shaded
        if rtl.has_arabic(data) and (not color or len(color) == 6):
            shaded = True
            red, green, blue = bytes.fromhex(color or "e6e6e6")
            write_raw(f"\x1b[38;2;{red};{green};{blue ^ (column % 2)}m")
        elif shaded:
            shaded = False
            red, green, blue = bytes.fromhex(color or "000000")
            write_raw(f"\x1b[38;2;{red};{green};{blue}m" if color else "\x1b[39m")
        moved(data)
        write(data)

    out.set_attributes, out.reset_attributes = coloured, plain
    out.write, out.write_raw, out.cursor_forward, out.cursor_backward = text, raw, right, left


def _mark_is_free() -> bool:
    """Whether a left-to-right mark takes no column here. Elsewhere than Windows it doesn't;
    Windows' own console gives it one, a terminal's newer copy of it may not: tried once, on
    the empty line the screen is about to cover."""
    if sys.platform != "win32":
        return True
    import ctypes
    from ctypes import wintypes

    from prompt_toolkit.win32_types import CONSOLE_SCREEN_BUFFER_INFO

    try:
        kernel = ctypes.windll.kernel32
        handle, info, done = wintypes.HANDLE(kernel.GetStdHandle(-11)), CONSOLE_SCREEN_BUFFER_INFO(), wintypes.DWORD()
        test = f"\r-{rtl.LRM}"
        if not kernel.WriteConsoleW(handle, test, len(test), ctypes.byref(done), None):
            return False
        kernel.GetConsoleScreenBufferInfo(handle, ctypes.byref(info))
        kernel.WriteConsoleW(handle, "\r  \r", 4, ctypes.byref(done), None)
        return info.dwCursorPosition.X == 1
    except (AttributeError, OSError):
        return False


def _console_mouse() -> None:
    """Windows passes the mouse on only when the console's input asks for it (and "quick
    edit", the classic console's own selecting, is off). prompt_toolkit puts it back."""
    import ctypes

    with contextlib.suppress(AttributeError, OSError):
        kernel = ctypes.windll.kernel32
        handle, mode = ctypes.c_void_p(kernel.GetStdHandle(-10)), ctypes.c_uint32()
        if kernel.GetConsoleMode(handle, ctypes.byref(mode)):
            kernel.SetConsoleMode(handle, (mode.value | 0x0010 | 0x0080) & ~0x0040)


def tune_input(source: Any) -> None:
    """Windows: a character that isn't on the current keyboard layout (? with the Arabic one,
    or an emoji) comes as Alt with its number, and the character itself when Alt is let go.
    prompt_toolkit only reads keys going down, so those never arrived."""
    reader = getattr(source, "console_input_reader", None)
    if sys.platform != "win32" or not hasattr(reader, "_vt100_parser"):
        return
    from prompt_toolkit.win32_types import KEY_EVENT_RECORD, EventTypes

    half = [""]

    def keys(read: Any, records: Any) -> Iterator[str]:
        for i in range(read.value):
            record = records[i]
            if record.EventType not in EventTypes:
                continue
            event = getattr(record.Event, EventTypes[record.EventType])
            if not isinstance(event, KEY_EVENT_RECORD):
                continue
            char = event.uChar.UnicodeChar
            if char == "\x00" or not (event.KeyDown or event.VirtualKeyCode == 0x12):
                continue
            if "\ud800" <= char <= "\udbff":  # an emoji comes in two halves
                half[0] = char
                continue
            if half[0] and "\udc00" <= char <= "\udfff":
                char = (half[0] + char).encode("utf-16", "surrogatepass").decode("utf-16")
            half[0] = ""
            yield char

    reader._get_keys = keys
