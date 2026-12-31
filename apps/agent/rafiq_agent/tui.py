"""Rafiq in a real terminal, on a screen of its own: rich draws the conversation, prompt_toolkit
the screen and the keys (terminal_view.py has the parts; repl.py is the engine and the plain
view).

- The conversation scrolls above (wheel, PageUp, dragging copies); the input stays at the
  bottom whatever happens, with the mode, model, folder and branch under it.
- The engine runs in a thread of its own and the screen in the main one, so typing never
  waits. A reply (or a `!` command) gets another thread, which can be left if it hangs.
- A message sent during a reply waits in a queue shown above the input and goes when its turn
  comes; ↑ brings it back to edit. Commands that only show or choose something open at once.
- The / menu lists the commands with what each does (Tab opens the first one, or the chosen
  one), @ completes file names, the arrows walk history.
- Questions and lists take the input's place and leave once answered: only what was chosen
  stays. /status, /cost, /help and the like open over the conversation (Esc leaves).
- During a reply: what it's doing, the seconds, the tokens so far and their speed.
- Arabic: see rtl.py. Every line is put in display order for the terminal it's in.
- On leaving, the conversation is printed to the terminal, so it stays in its history.
"""

from __future__ import annotations

import asyncio
import contextlib
import re
import shutil
import threading
import time
from collections.abc import Callable, Iterator
from pathlib import Path
from typing import Any

from rafiq_agent import terminal_pack
from rafiq_agent.acp import tool_title
from rafiq_agent.repl import COMMAND_HELP, ORANGE, Repl, copy_to_clipboard, custom_commands, kill_tree

RESULT_LINES = 3
# Seconds after Esc in which a terminal may still send the rest of an arrow key (it starts with
# the same byte); prompt_toolkit waits half a second, which feels stuck.
ESC_WAIT = 0.05
SPINNER = "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏"
QUEUE_SHOWN = 3
MENU_ROWS = 8
INPUT_ROWS = 8
LIST_ROWS = 12
# Lines of the conversation left in the terminal's own history after leaving.
KEPT_LINES = 1000
# Commands that only show or choose something. Tab runs them straight from the menu (the others
# start work or drop the chat, so Tab writes them and Enter runs them), and during a reply they
# open at once instead of waiting for it.
OPENS = frozenset({
    "model", "mode", "cost", "context", "permissions", "status", "memory", "tasks", "mcp",
    "skills", "folder", "doctor", "release-notes", "help",
})
# Tab runs these too, but not in the middle of a reply: they change the chat or redraw it all.
OPENS_IDLE = OPENS | {"lang", "resume"}
# The keys the welcome box shows in a window at least ROOMY columns wide: (key, its text).
ROOMY = 124
SHORTCUTS = (
    ("/", "key_commands"), ("@", "key_file"), ("!", "key_shell"),
    ("Shift+Tab", "key_mode"), ("Esc", "key_stop"), ("PageUp", "key_scroll"),
)
LEAVES = frozenset({"exit", "quit", "q"})
LOCAL_PROVIDERS = frozenset({"ollama", "lm_studio"})

_FENCE = re.compile(r"^\s{0,3}(```|~~~)")
_LIST = re.compile(r"^\s*([-*+]|\d+[.)])\s")


def settled(text: str) -> int:
    """How much of a reply being written is final: the index after its last finished block.
    A block is finished at a blank line outside a code fence, once the next line shows it
    isn't its continuation (an indented line, or another item of the same list)."""
    end = at = 0
    fenced = blank = in_list = False
    for line in text.splitlines(keepends=True):
        whole = line.endswith("\n")
        if not fenced and not line.strip():
            blank = blank or whole
            at += len(line)
            continue
        shows = whole or len(line) >= 6  # enough of the line to tell what it is
        if blank and not fenced and shows and line[0] not in " \t" and not (in_list and _LIST.match(line)):
            end, in_list = at, False
        blank = False
        if _FENCE.match(line):
            fenced = not fenced
        elif not fenced and _LIST.match(line):
            in_list = True
        at += len(line)
    return end


def tokens_in(text: str) -> float:
    """About how many tokens a text is, until the agent says: four English letters to one,
    two of any other script."""
    plain = sum(ch < "\x80" for ch in text)
    return plain / 4 + (len(text) - plain) / 2


def branch_of(folder: str) -> str:
    """The git branch checked out in a folder ("" outside a repository)."""
    with contextlib.suppress(OSError, IndexError):
        for at in (Path(folder), *Path(folder).parents):
            git = at / ".git"
            if git.is_file():  # a worktree: a file that says where its data is
                git = (at / git.read_text(encoding="utf-8").split(":", 1)[1].strip()).resolve()
            if (git / "HEAD").is_file():
                head = (git / "HEAD").read_text(encoding="utf-8").strip()
                return head.removeprefix("ref: refs/heads/") if head.startswith("ref:") else head[:7]
    return ""


class _Dropped(BaseException):
    """Ends the thread of a reply the user walked away from."""


class _Question:
    """A list to choose from or a line to write, in the input's place until answered."""

    def __init__(self, title: Any, options: list[tuple[str, str]] | None = None, default: str | None = None,
                 settle: float = 0.0, secret: bool = False) -> None:
        self.title, self.options, self.secret = title, options, secret
        self.index = next((i for i, (value, _) in enumerate(options or []) if value == default), 0)
        self.wanted = ""  # typed to narrow a long list
        self.ready = time.monotonic() + settle  # Enter doesn't count before this
        self.job = threading.current_thread()
        self.over = threading.Event()
        self.answer: str | None = None

    def shown(self) -> list[tuple[str, str]]:
        wanted = self.wanted.lower()
        return [o for o in self.options or [] if wanted in o[1].lower() or wanted in o[0].lower()]


class _Job(threading.Thread):
    """Work the screen stays alive for: a reply, a `!` command, /compact."""

    def __init__(self, work: Callable[[], None], stop: Callable[[], None] | None, label: str) -> None:
        super().__init__(daemon=True)
        self.work, self.stop, self.label = work, stop, label
        self.began = time.monotonic()
        self.over = threading.Event()  # finished, or left behind
        self.error: BaseException | None = None
        self.stopping = 0.0  # when stopping was asked for
        self.dropped = False
        self.finished = False
        self.doing = ""  # "thinking", "writing", "working"
        self.step = ""  # the tool running now
        self.tokens = 0.0  # written so far, counted here
        self.exact: int | None = None  # the same from the agent, once it says
        self.writing = 0.0  # seconds spent writing, for the speed
        self.last = 0.0

    def run(self) -> None:
        try:
            self.work()
        except _Dropped:
            pass
        except BaseException as exc:  # noqa: BLE001 - raised again in the engine's thread
            self.error = exc
        finally:
            self.finished = True
            self.over.set()

    def drop(self) -> None:
        self.dropped = True
        self.over.set()

    def wrote(self, text: str) -> None:
        now = time.monotonic()
        if self.last and now - self.last < 2:
            self.writing += now - self.last
        self.last = now
        self.tokens += tokens_in(text)


class _Paper:
    """What the view methods print on: the conversation, a view that is open, or a string."""

    def __init__(self, repl: RichRepl) -> None:
        self.repl = repl
        self.local = threading.local()

    def print(self, *objects: Any, **how: Any) -> None:
        self.draw(lambda console: console.print(*objects, **how))

    def draw(self, draw: Callable[[Any], None]) -> None:
        self.repl.in_job()
        into = getattr(self.local, "into", None)
        (into if into is not None else self.repl.transcript).add(draw)

    @contextlib.contextmanager
    def into(self, transcript: Any) -> Iterator[None]:
        before, self.local.into = getattr(self.local, "into", None), transcript
        try:
            yield
        finally:
            self.local.into = before


class _Trimmed:
    """A drawing without the empty lines rich puts around lists, tables and code (pieces of a
    reply already have one between them)."""

    def __init__(self, inner: Any) -> None:
        self.inner = inner

    def __rich_console__(self, console: Any, options: Any):
        from rich.segment import Segment

        lines = console.render_lines(self.inner, options, pad=False)

        def blank(line: Any) -> bool:
            return not any(part.text.strip() for part in line)

        while lines and blank(lines[-1]):
            lines.pop()
        while lines and blank(lines[0]):
            lines.pop(0)
        for i, line in enumerate(lines):
            yield from line
            if i < len(lines) - 1:
                yield Segment.line()


def _short_path(path: str, limit: int = 56) -> str:
    """A long folder path, cut in the middle so both ends stay readable."""
    if len(path) <= limit:
        return path
    keep = (limit - 1) // 2
    return path[:keep] + "…" + path[-keep:]


class RichRepl(Repl):
    def __init__(self, *args: Any, version: str = "", **kwargs: Any) -> None:
        super().__init__(*args, **kwargs)
        from rafiq_agent import rtl
        from rafiq_agent.terminal_view import Transcript

        self.bidi = rtl.enabled()
        self.version = version
        self.lock = threading.RLock()
        self.turn = threading.Condition(self.lock)
        # The reply (or command) running now, and the messages waiting for it to finish.
        self.job: _Job | None = None
        self.queue: list[str] = []
        self.idle = False  # the engine is waiting for a line
        self.label = ""  # something slow outside a reply (busy)
        self.questions: list[_Question] = []
        self.view: Any = None  # /status and the like, over the conversation
        self.view_title = ""
        self.toast = ("", 0.0)
        self._waiting_notice = ""
        self.transcript = Transcript(max(20, shutil.get_terminal_size().columns), self._changed)
        self.console = _Paper(self)
        self._buffer = ""  # the part of the reply that isn't settled yet
        self._drawn: Any = None  # what the transcript's tail was drawn from
        self._marked = False  # this reply's ● is already printed
        self._reply_rtl: bool | None = None
        self._last_interrupt = 0.0
        self._last = ""  # what was printed last: "tool", "text", "you" or ""
        self._boxed: Any = None
        self._leaving = False
        self._failure: BaseException | None = None
        self._branch = ("", 0.0)
        self.app = self._build()

    # The screen --------------------------------------------------------------------------

    def _build(self) -> Any:
        from prompt_toolkit.application import Application
        from prompt_toolkit.buffer import Buffer
        from prompt_toolkit.filters import Condition
        from prompt_toolkit.history import FileHistory
        from prompt_toolkit.layout import ConditionalContainer, HSplit, Layout, VSplit, Window
        from prompt_toolkit.layout.controls import FormattedTextControl
        from prompt_toolkit.layout.dimension import Dimension
        from prompt_toolkit.styles import Style as PStyle

        from rafiq_agent.cli import data_dir
        from rafiq_agent.terminal_view import InputControl, TranscriptControl, tune_input, tune_output

        history = data_dir() / "terminal_history"
        with contextlib.suppress(OSError):
            history.parent.mkdir(parents=True, exist_ok=True)
        self.input = Buffer(
            history=FileHistory(str(history)), completer=self._completer(),
            complete_while_typing=Condition(self._completing), multiline=True,
        )
        self.answer = Buffer(multiline=False)
        self.page = TranscriptControl(lambda: self.view or self.transcript, self._copy)
        repl = self

        class Area(FormattedTextControl):
            """The parts under the conversation: the wheel scrolls it from here too, and a
            selection that ends here is still copied."""

            def mouse_handler(self, mouse_event: Any) -> Any:
                return repl._wheel(mouse_event)

        listing = Condition(lambda: bool(self.questions) and self.questions[0].options is not None)
        writing = Condition(lambda: bool(self.questions) and self.questions[0].options is None)
        asking = listing | writing

        def bar(text: Callable[[], Any], **how: Any) -> Any:
            return Window(Area(text), dont_extend_height=True, **how)

        def rule() -> Any:
            return Window(height=1, char="─", style="class:rule")

        def line(control: Any) -> Any:
            # The mark is on the side the line starts from.
            def mark(right: bool) -> Any:
                return Window(
                    Area(lambda: [("class:prompt", " ‹" if right else "› ")] if control.right() is right else []),
                    width=2, dont_extend_width=True)

            write = Window(control, wrap_lines=False, height=Dimension(min=1, max=INPUT_ROWS), dont_extend_height=True)
            return VSplit([mark(False), write, mark(True)] if self.bidi else [mark(False), write])

        write = InputControl(
            self.input, bidi=self.bidi, wheel=self._wheel, right=lambda: self.lang == "ar",
            placeholder=lambda: self.v(self.text["placeholder_busy" if self.job else "placeholder"]),
        )
        answer = InputControl(self.answer, bidi=self.bidi, wheel=self._wheel, secret=lambda: bool(self.questions) and self.questions[0].secret)
        choose = Area(self._draw_list, focusable=True, show_cursor=False)
        root = HSplit([
            ConditionalContainer(bar(self._draw_view_title), Condition(lambda: self.view is not None)),
            Window(self.page, height=Dimension(min=1, preferred=1), style=""),
            ConditionalContainer(bar(self._draw_status), Condition(lambda: bool(self._draw_status()))),
            ConditionalContainer(bar(self._draw_menu), Condition(self._menu_open) & ~asking),
            ConditionalContainer(HSplit([Window(height=1), Window(choose, dont_extend_height=True)]), listing),
            ConditionalContainer(HSplit([Window(height=1), bar(self._draw_label), line(answer), bar(self._draw_answer_hint)]), writing),
            ConditionalContainer(HSplit([rule(), line(write), rule(), bar(self._draw_toolbar, height=1)]), ~asking),
        ])
        self._focus = {"line": write, "text": answer, "list": choose}
        app: Any = Application(
            layout=Layout(root, focused_element=write),
            key_bindings=self._keys(),
            full_screen=True,
            mouse_support=True,
            min_redraw_interval=0.02,
            terminal_size_polling_interval=0.25,
            style=PStyle.from_dict({
                "rule": "#4a4a46",
                "prompt": f"{ORANGE} bold",
                "mode": ORANGE,
                "dim": "#7a7a76",
                "faint": "#5c5c58",
                "busy": "#c9c9c2",
                "queued": "#d6d6d6",
                "placeholder": "#6b6b67",
                "name": "bold",
                "cmd": "#d6d6d6",
                "about": "#7a7a7a",
                "chosen": f"{ORANGE} bold",
                "chosen-about": "#bdbdb6",
                "title": "#f4f2ea bold",
                "ok": "#8fbf7f",
                "selected": "noreverse bg:#5a4326",
            }),
        )
        # Esc is also the first half of Alt+Enter: how long to wait for the other half.
        app.ttimeoutlen = app.timeoutlen = ESC_WAIT
        tune_output(app)
        tune_input(app.input)
        return app

    def _completer(self) -> Any:
        from prompt_toolkit.completion import Completer, Completion, PathCompleter
        from prompt_toolkit.document import Document

        repl = self
        paths = PathCompleter(expanduser=True, get_paths=lambda: [repl.folder])

        class Commands(Completer):
            """/ opens the command menu, one row per command with what it does; @ completes
            file names."""

            def get_completions(self, document, complete_event):  # noqa: ANN001, ANN201
                text = document.text_before_cursor
                if text.startswith("/") and " " not in text:
                    for name, about in repl._commands():
                        if name.startswith(text):
                            yield Completion(name, start_position=-len(text), display_meta=about)
                    return
                word = text.split(" ")[-1]
                if word.startswith("@"):
                    yield from paths.get_completions(Document(word[1:], len(word) - 1), complete_event)

        return Commands()

    def _completing(self) -> bool:
        text = self.input.document.text_before_cursor
        return (text.startswith("/") and " " not in text) or text.split(" ")[-1].startswith("@")

    def _keys(self) -> Any:
        from prompt_toolkit.filters import Condition, has_focus, vi_mode
        from prompt_toolkit.key_binding import KeyBindings
        from prompt_toolkit.keys import Keys

        keys = KeyBindings()
        typing = has_focus(self.input)
        answering = has_focus(self.answer)
        listing = Condition(lambda: bool(self.questions) and self.questions[0].options is not None)
        empty = Condition(lambda: not self.input.text)
        queued = Condition(lambda: bool(self.queue))
        command = Condition(lambda: self.input.text.startswith("/") and not re.search(r"\s", self.input.text))
        scrolled = Condition(lambda: (self.view or self.transcript).top is not None)

        def on(*names: str, **how: Any) -> Callable[[Callable[[Any], None]], None]:
            def bind(run: Callable[[Any], None]) -> None:
                for name in names:
                    keys.add(*name.split(" "), **how)(run)
            return bind

        page = lambda: max(1, (self.view or self.transcript).height - 2)  # noqa: E731
        on("pageup")(lambda _: self._scroll(-page()))
        on("pagedown")(lambda _: self._scroll(page()))
        on("s-up", "c-up")(lambda _: self._scroll(-1))
        on("s-down", "c-down")(lambda _: self._scroll(1))
        on("c-home")(lambda _: self._scroll(-10**9))
        on("c-end")(lambda _: self._scroll(10**9))
        on("end", filter=typing & empty & scrolled)(lambda _: self._scroll(10**9))

        on("escape enter", "c-j", filter=typing)(lambda e: self.input.insert_text("\n"))
        on("s-tab", filter=typing)(lambda _: self.cycle_mode())
        on("enter", filter=typing)(lambda _: self._submit())
        on("tab", filter=typing & command)(lambda _: self._open_command())

        @keys.add("up", filter=typing & empty & queued)
        def _edit_queued(_event: Any) -> None:
            with self.lock:
                text = self.queue.pop() if self.queue else ""
            self.input.text = text
            self.input.cursor_position = len(text)

        @keys.add("escape", filter=typing & ~vi_mode)
        def _escape(_event: Any) -> None:
            if self.input.complete_state:
                self.input.cancel_completion()
            elif self.view is not None:
                self._close_view()
            elif self.job is not None:
                self._stop()
            else:
                self._scroll(10**9)

        @keys.add("c-c")
        @keys.add("<sigint>")
        def _interrupt(_event: Any) -> None:
            if self.questions:
                self._reply_to(self.questions[0], None)
            elif self.job is not None:
                self._stop()
            elif self.input.text:
                self.input.reset()
            elif time.monotonic() - self._last_interrupt < 4:
                self._leave()
            else:
                # Once says how to leave; twice in a row leaves, like other terminal agents.
                self._last_interrupt = time.monotonic()
                self._say_briefly(self.text["again"], 4)

        @keys.add("c-d", filter=typing & empty)
        def _end(_event: Any) -> None:
            if self.job is None:
                self._leave()

        @keys.add("c-l")
        def _again(event: Any) -> None:
            event.app.renderer.clear()

        # A list: the arrows, a number, or a few letters of a long one.
        def move(by: int) -> None:
            question = self.questions[0]
            question.index = (question.index + by) % max(1, len(question.shown()))

        def choose(_event: Any) -> None:
            question = self.questions[0]
            shown = question.shown()
            if shown and time.monotonic() >= question.ready:
                self._reply_to(question, shown[min(question.index, len(shown) - 1)][0])

        on("up", filter=listing)(lambda _: move(-1))
        on("down", filter=listing)(lambda _: move(1))
        on("enter", filter=listing)(choose)
        on("escape", filter=listing | answering)(lambda _: self._reply_to(self.questions[0], None))
        on("enter", filter=answering)(lambda _: self._reply_to(self.questions[0], self.answer.text))

        @keys.add("backspace", filter=listing)
        def _shorter(_event: Any) -> None:
            self.questions[0].wanted = self.questions[0].wanted[:-1]

        @keys.add(Keys.Any, filter=listing)
        def _letter(event: Any) -> None:
            question = self.questions[0]
            if len(question.options or []) <= 9:
                if event.data.isdigit() and 1 <= int(event.data) <= len(question.options or []):
                    question.index = int(event.data) - 1
            elif event.data.isprintable():
                question.wanted += event.data
                question.index = 0

        return keys

    def _changed(self) -> None:
        app = getattr(self, "app", None)
        if app is not None:
            app.invalidate()

    def _scroll(self, by: int) -> None:
        (self.view or self.transcript).scroll(by)

    def _wheel(self, mouse_event: Any) -> Any:
        from prompt_toolkit.mouse_events import MouseEventType

        kind = mouse_event.event_type
        if kind == MouseEventType.MOUSE_UP:
            self.page.release()
        elif kind in (MouseEventType.SCROLL_UP, MouseEventType.SCROLL_DOWN):
            self._scroll(-3 if kind == MouseEventType.SCROLL_UP else 3)
        else:
            return NotImplemented
        return None

    def _copy(self, text: str) -> None:
        threading.Thread(target=lambda: copy_to_clipboard(text), daemon=True).start()
        self._say_briefly(self.text["copied_short"])

    def _say_briefly(self, text: str, seconds: float = 1.6) -> None:
        self.toast = (text, time.monotonic() + seconds)
        self._changed()

    def notice(self, text: str) -> None:
        self._waiting_notice = text  # its seconds start when it can be seen (not under a list)
        self._changed()

    # What's under the conversation -------------------------------------------------------

    def v(self, text: str, rtl_base: bool | None = None) -> str:
        """A line as the terminal should get it (rtl_base=False: a path, a command or tool
        output, which reads left to right even with Arabic in it)."""
        if not self.bidi:
            return text
        from rafiq_agent import rtl

        return "\n".join(rtl.visual(line, rtl_base) for line in text.split("\n"))

    def _columns(self) -> int:
        return self.app.output.get_size().columns

    def _draw_status(self) -> list[tuple[str, str]]:
        """Above the input: what's going on, the messages waiting, and what's further down.
        Nothing at all when there's nothing to say."""
        job, now = self.job, time.monotonic()
        out: list[tuple[str, str]] = []
        frame = SPINNER[int(now * 10) % len(SPINNER)]
        if job is not None:
            out += [("", "\n"), ("class:prompt", f"{frame} "), *self._draw_job(job, now)]
        elif self.label:
            out += [("", "\n"), ("class:prompt", f"{frame} "), ("class:busy", self.v(self.label))]
        with self.lock:
            waiting = self.queue[:QUEUE_SHOWN] if job is not None or self.label else []
            count = len(self.queue)
        width = self._columns()
        for i, line in enumerate(waiting):
            shown = " ".join(line.split())
            shown = shown if len(shown) <= width - 34 else shown[: max(8, width - 35)] + "…"
            out += [("class:dim", f"\n  └ {self.v(self.text['queued'])}  "), ("class:queued", self.v(shown))]
            if i == count - 1:
                out.append(("class:dim", f"  {self.v(self.text['queue_edit'])}"))
        if waiting and count > QUEUE_SHOWN:
            out.append(("class:dim", f"\n    +{count - QUEUE_SHOWN}  {self.v(self.text['queue_edit'])}"))
        below = (self.view or self.transcript).below
        if below:
            out += [("", "\n"), ("class:mode", "↓ "), ("class:dim", self.v(self.text["below"].format(count=below)))]
        return out

    def _draw_job(self, job: _Job, now: float) -> list[tuple[str, str]]:
        """`Rafiq is writing…  12s · ↓ 240 tokens · 31 tok/s · Esc to stop`."""
        if job.stopping:
            return [("class:dim", self.v(self.text["stopping"]))]
        waiting = any(q.job is job for q in self.questions)
        doing = self.text["waiting"] if waiting else job.label or self.text[job.doing or "thinking"]
        out = [("class:busy", self.v(doing))]
        if job.step and not waiting:
            room = max(10, self._columns() - 62)
            out.append(("class:dim", "  " + self.v(job.step if len(job.step) <= room else job.step[: room - 1] + "…", False)))
        seconds = int(now - job.began)
        facts = [f"{seconds}s" if seconds < 60 else f"{seconds // 60}m {seconds % 60:02}s"]
        written = job.exact if job.exact is not None else round(job.tokens)
        if written:
            facts.append(f"↓ {written:,} {self.v(self.text['tokens'])}")
            if job.writing > 1 and self._columns() >= 90:
                facts.append(self.v(self.text["speed"].format(tps=round(job.tokens / job.writing))))
        out.append(("class:dim", "  " + " · ".join([*facts, self.v(self.text["busy_hint"])])))
        return out

    def _draw_toolbar(self) -> list[tuple[str, str]]:
        if self._waiting_notice:
            self.toast, self._waiting_notice = (self._waiting_notice, time.monotonic() + 8), ""
        toast, until = self.toast
        if time.monotonic() < until:
            return [("class:ok", f"  {self.v(toast)}")]
        name = Path(self.folder).name or self.folder
        now = time.monotonic()
        if now > self._branch[1]:
            self._branch = (branch_of(self.folder), now + 3)
        parts = [
            [("class:mode", f"  ⏵⏵ {self.v(self.mode_label())}"), ("class:faint", f"  {self.text['mode_hint']}")],
            [("class:name", self.v(self.model["name"]))],
            [("class:dim", self.v(name, False) + (f" ({self._branch[0]})" if self._branch[0] else ""))],
        ]
        used, window = self.usage.get("context_tokens"), self.usage.get("context_window")
        if used and window:
            parts.append([("class:dim", f"{round(100 * used / window)}% / {window // 1000}k")])
        parts.append([("class:dim", self.v(self.text["mode_own"] if self.owned() else self.text["mode_app"]))])
        out: list[tuple[str, str]] = []
        room = self._columns() - 1
        for part in parts:
            size = sum(len(text) for _, text in part) + (5 if out else 0)
            if out and size > room:  # what fits, the most useful first
                break
            room -= size
            out += [*([("class:faint", "  ·  ")] if out else []), *part]
        return out

    def _menu_open(self) -> bool:
        state = self.input.complete_state
        return state is not None and bool(state.completions)

    def _draw_menu(self) -> list[tuple[str, str]]:
        state = self.input.complete_state
        if state is None or not state.completions:
            return []
        rows, at = state.completions, state.complete_index
        top = min(max(0, (at or 0) - MENU_ROWS + 1), max(0, len(rows) - MENU_ROWS))
        width = min(28, max(len(row.display_text) for row in rows) + 2)
        out: list[tuple[str, str]] = [("", "\n")]
        for i, row in enumerate(rows[top: top + MENU_ROWS], top):
            chosen = i == at
            out += [
                ("class:chosen" if chosen else "class:cmd", f"{'›' if chosen else ' '} {row.display_text:<{width}}"),
                ("class:chosen-about" if chosen else "class:about", self.v(row.display_meta_text)[: max(8, self._columns() - width - 4)]),
                ("", "\n"),
            ]
        if len(rows) > MENU_ROWS:
            out.append(("class:faint", f"  {(at or 0) + 1}/{len(rows)}"))
        return out if len(rows) > MENU_ROWS else out[:-1]

    def _draw_list(self) -> list[Any]:
        from prompt_toolkit.formatted_text import ANSI, to_formatted_text

        if not self.questions:
            return []
        question = self.questions[0]
        shown = question.shown()
        question.index = min(question.index, max(0, len(shown) - 1))
        long = len(question.options or []) > 9
        title = question.title
        out: list[Any] = [*to_formatted_text(ANSI(title.ansi)), ("", "\n")] if isinstance(title, _Ansi) else [("class:chosen", self.v(title))]
        if question.wanted:
            out += [("class:prompt", "  › "), ("class:title", self.v(question.wanted))]
        rows = max(4, min(LIST_ROWS, self.app.output.get_size().rows - 10))
        top = min(max(0, question.index - rows + 1), max(0, len(shown) - rows))
        for i, (_, label) in enumerate(shown[top: top + rows], top):
            number = "" if long else f"{i + 1}. "
            chosen = i == question.index
            out.append(("class:chosen" if chosen else "class:cmd", f"\n  {'›' if chosen else ' '} {number}{self.v(label)}"))
        hint = self.v(self.text["filter_hint" if long else "list_hint"])
        out.append(("class:faint", f"\n\n  {hint}" + (f"  ·  {question.index + 1}/{len(shown)}" if len(shown) > rows else "")))
        return out

    def _draw_label(self) -> list[tuple[str, str]]:
        return [("class:chosen", self.v(str(self.questions[0].title)))] if self.questions else []

    def _draw_answer_hint(self) -> list[tuple[str, str]]:
        return [("class:faint", "\n  " + self.v(self.text["answer_hint"]))]

    def _draw_view_title(self) -> list[tuple[str, str]]:
        return [
            ("class:mode", " ● "), ("class:title", self.v(self.view_title)),
            ("class:faint", "   " + self.v(self.text["view_hint"])), ("class:rule", "\n" + "─" * self._columns()),
        ]

    # Running -----------------------------------------------------------------------------

    def run(self) -> None:
        """The screen, with the engine (Repl.run) in a thread; then the conversation is left
        in the terminal."""
        from rafiq_agent.terminal_view import Line

        def engine() -> None:
            try:
                super(RichRepl, self).run()
            except BaseException as exc:  # noqa: BLE001 - raised again below
                self._failure = exc
            finally:
                self._leaving = True
                with contextlib.suppress(Exception):
                    self.app.loop.call_soon_threadsafe(self.app.exit)

        async def pulse() -> None:
            """Keeps the spinner, the seconds and the reply being written moving."""
            drawn: Any = None
            while True:
                await asyncio.sleep(0.05)
                now = time.monotonic()
                moving = (int(now * 10), len(self._buffer)) if self.job is not None or self.label else (now < self.toast[1])
                if moving != drawn:
                    drawn = moving
                    self.app.invalidate()

        def start() -> None:
            self.app.create_background_task(pulse())
            threading.Thread(target=engine, daemon=True).start()

        def prepare(_app: Any) -> None:
            # The welcome box says which model, whose account and which folder.
            boxed = (self.model.get("id"), self.model.get("name"), self.folder)
            if boxed != self._boxed:
                self._boxed = boxed
                self.transcript.redraw()
            self._draw_tail()

        self.app.before_render += prepare
        try:
            self.app.run(pre_run=start)
        finally:
            self._leaving = True
            lines: list[Line] = self.transcript.lines[-KEPT_LINES:]
            if lines:
                self.out.write("\n".join(line.ansi for line in lines) + "\x1b[0m\n")
                self.out.flush()
        if self._failure is not None:
            raise self._failure

    def in_job(self) -> bool:
        """True in the running reply's thread; one the user walked away from ends here."""
        thread = threading.current_thread()
        if isinstance(thread, _Job) and thread.dropped:
            raise _Dropped
        return isinstance(thread, _Job)

    def _work(self, work: Callable[[], None], stop: Callable[[], None] | None = None, label: str = "") -> None:
        """Runs `work` in a thread of its own, which can be stopped or left behind (`label`:
        what the line above the input says meanwhile, instead of "thinking")."""
        if self.in_job():
            work()
            return
        job = self.job = _Job(work, stop, label)
        self._buffer = ""
        job.start()
        try:
            job.over.wait()
        finally:
            for question in [q for q in self.questions if q.job is job]:
                self._reply_to(question, None)
            with self.lock:
                left, self._buffer = self._buffer, ""
                self.transcript.tail, self._drawn = [], None
            self.job = None
        if job.dropped:
            if left.strip():
                self._print_reply(left)
            self._marked, self._reply_rtl = False, None
            self.info(self.text["stopped"])
        elif job.error is not None:
            raise job.error
        self._changed()

    def _stop(self) -> None:
        """Esc or Ctrl+C during a reply: asks it to stop; once more, or when it can't be
        asked, leaves it."""
        job = self.job
        if job is None:
            return
        now = time.monotonic()
        if job.stop is None or (job.stopping and now - job.stopping > 0.5):
            job.drop()
        elif not job.stopping:
            job.stopping = now
            threading.Thread(target=job.stop, daemon=True).start()

    def _leave(self) -> None:
        """Out, whatever is running."""
        with self.lock:
            self._leaving = True
            self.queue.clear()
            job = self.job
            self.turn.notify_all()
        for question in list(self.questions):
            self._reply_to(question, None)
        if job is not None:
            if job.stop is not None and not job.stopping:
                threading.Thread(target=job.stop, daemon=True).start()
            job.drop()

    def _submit(self) -> None:
        """Enter: sends the line; during a reply it waits in the queue."""
        buffer = self.input
        text = buffer.text
        if text.endswith("\\"):  # a line ending in \ goes on to the next one
            buffer.text = text[:-1] + "\n"
            buffer.cursor_position = len(buffer.text)
            return
        line = text.strip()
        if not line:
            self._close_view()
            return
        name = line[1:].split(maxsplit=1)[0].lower() if line.startswith("/") and line[1:].strip() else ""
        buffer.append_to_history()
        buffer.reset()
        self._close_view()
        self.transcript.top = None
        if name in LEAVES and self.job is not None:
            self._leave()
        elif name in OPENS and " add" not in line and self.job is not None:
            # Not echoed: it would land in the middle of the reply.
            threading.Thread(target=self._aside, args=(line,), daemon=True).start()
        else:
            with self.lock:
                self.queue.append(line)
                self.turn.notify_all()

    def _aside(self, line: str) -> None:
        """A command that only shows or chooses something, during a reply."""
        try:
            self.command(line)
        except Exception as exc:  # noqa: BLE001 - the reply goes on
            self.error(str(exc))

    def _commands(self) -> list[tuple[str, str]]:
        """The / menu: (command, what it does), the user's own at the end."""
        rows = [(name, self.describe(about)) for name, about in COMMAND_HELP]
        return rows + [(f"/{name}", about or self.text["custom_cmd"].format(file=f"{name}.md")) for name, (about, _) in custom_commands(self.folder).items()]

    def _open_command(self) -> None:
        """Tab in the / menu: the chosen command, else the first one that matches. One that
        opens something runs; one that starts work is written, and Enter runs it."""
        buffer = self.input
        state = buffer.complete_state
        names = [name for name, _ in self._commands()]
        if state is not None and state.current_completion is not None:
            name = state.current_completion.text
        elif buffer.text in names:
            name = buffer.text
        else:
            name = next((n for n in names if n.startswith(buffer.text)), "")
        if not name:
            return
        buffer.cancel_completion()
        runs = name[1:] in OPENS_IDLE
        buffer.text = name if runs else name + " "
        buffer.cursor_position = len(buffer.text)
        if runs:
            self._submit()

    def read_line(self) -> str:
        with self.turn:
            self.idle = True
            try:
                while not self.queue and not self._leaving:
                    self.turn.wait()
                if self._leaving:
                    raise EOFError
                line = self.queue.pop(0)
            finally:
                self.idle = False
        self._echo(line)
        return line

    def _send_or_reconnect(self, line: str) -> None:
        def stop() -> None:
            deadline = time.monotonic() + 10
            while self.chat_id is None and time.monotonic() < deadline:
                time.sleep(0.05)
            if self.chat_id:
                with contextlib.suppress(Exception):
                    self.api.stop(self.chat_id)

        self._work(lambda: super(RichRepl, self)._send_or_reconnect(line), stop)

    def shell(self, command: str) -> None:
        def stop() -> None:
            process = self.process
            if process is not None:
                kill_tree(process)

        label = " ".join(command.split())
        self._work(lambda: super(RichRepl, self).shell(command), stop, label if len(label) <= 48 else label[:47] + "…")

    def cmd_compact(self, rest: str) -> None:
        self._work(lambda: super(RichRepl, self).cmd_compact(rest))

    def heard(self, event: dict[str, Any]) -> None:
        """Every event of the reply, for the line above the input."""
        job, kind = self.job, event.get("type")
        if job is None:
            return
        if kind in ("delta", "reasoning"):
            job.wrote(str(event.get("text") or event.get("delta") or ""))
            job.doing, job.step = "writing" if kind == "delta" else "thinking", ""
        elif kind == "tool_call":
            args = event.get("args") or {}
            job.tokens += tokens_in(str(args))
            job.doing, job.step = "working", tool_title(event.get("tool", ""), args)
        elif kind == "tool_result":
            job.doing, job.step = "thinking", ""
        elif kind == "usage" and event.get("completion_tokens"):
            job.exact = int(event["completion_tokens"])

    # Questions ---------------------------------------------------------------------------

    def _ask(self, question: _Question) -> str | None:
        """Shows a question where the input is, and waits for its answer (None: cancelled)."""
        self.in_job()
        if self._leaving:
            return None
        with self.lock:
            self.questions.append(question)
        self._on_screen(self._refocus)
        question.over.wait()
        self.in_job()
        return question.answer

    def _reply_to(self, question: _Question, answer: str | None) -> None:
        with self.lock:
            if question.over.is_set():
                return
            question.answer = answer
            if question in self.questions:
                self.questions.remove(question)
        question.over.set()
        self._on_screen(self._refocus)

    def _refocus(self) -> None:
        """The keys go to the question, or back to the input; what was typed is still there."""
        first = self.questions[0] if self.questions else None
        if first is not None and first.options is None:
            self.answer.reset()
        self.app.layout.focus(self._focus["line" if first is None else "text" if first.options is None else "list"])
        self.app.invalidate()

    def _on_screen(self, run: Callable[[], None]) -> None:
        """Runs something in the screen's thread."""
        loop = self.app.loop
        if loop is not None:
            with contextlib.suppress(RuntimeError):  # it just closed
                loop.call_soon_threadsafe(run)

    def pick(self, title: str, options: list[tuple[str, str]], default: str | None = None) -> str | None:
        """An arrow-key list. It's gone once answered: the caller says what was chosen."""
        return self._ask(_Question(title, options, default))

    def ask_text(self, label: str, secret: bool = False, default: str = "") -> str | None:
        answer = self._ask(_Question(label, secret=secret))
        return None if answer is None else answer.strip() or default

    def ask_permission(self, call: dict[str, Any]) -> str:
        from rich.console import Group
        from rich.panel import Panel
        from rich.syntax import Syntax
        from rich.text import Text

        from rafiq_agent.terminal_view import render

        size = self.app.output.get_size()
        parts: list[Any] = [Text(self.v(tool_title(call.get("tool", ""), call.get("args") or {}), False), style="bold")]
        if call.get("review"):
            parts.append(Text(self.v(self.text["review"].format(reason=call["review"])), style="dim"))
        preview = str(call.get("preview") or "").strip().splitlines()
        if preview:
            # The question has to fit on the screen with its answers under it.
            room = max(3, min(24, size.rows - 16))
            shown = [self.v(line, False) for line in preview[:room]]
            if len(preview) > room:
                shown.append(f"… +{len(preview) - room}")
            parts.append(Syntax("\n".join(shown), "diff", theme="ansi_dark", background_color="default"))
        panel = Panel(Group(*parts), title=self.v(self.text["ask_title"]), title_align="left", border_style=ORANGE, expand=False)
        title = "\n".join([*render(lambda c: c.print(panel), max(20, size.columns - 2)), self.v(self.text["allow_q"])])
        # An Enter meant for the message being typed when this came up isn't an answer.
        settle = 1.2 if self.input.text else 0.5
        chosen = self._ask(_Question(
            _Ansi(title),
            [("approved", self.text["opt_yes"]), ("always", self.text["opt_always"]), ("denied", self.text["opt_no"])],
            "approved", settle,
        ))
        return chosen or "denied"

    def answered(self, call: dict[str, Any], choice: str) -> None:
        # A step that was allowed shows itself right after, with its result.
        if choice == "approved":
            return
        title = self.v(tool_title(call.get("tool", ""), call.get("args") or {}), False)
        said = self.v(self.text["always_allowed" if choice == "always" else "denied"])
        if self._last:
            self.console.print()
        self.console.print(f"{title}  ·  {said}", style="dim", markup=False)
        self._last = "tool"

    # View --------------------------------------------------------------------------------

    def _print_text(self, text: str, style: str = "") -> None:
        if self.bidi:
            from rafiq_agent import rtl

            if rtl.has_arabic(text):
                self.console.print(rtl.Paragraphs(text, style))
                return
        self.console.print(text, style=style, markup=False)

    def say(self, line: str = "", end: str = "\n") -> None:
        self._print_text(line)

    def account(self) -> str:
        """Whose account the model runs on: its email or name; else a key ("API")."""
        if not self.model.get("id"):  # none added yet
            return "—"
        label = str(self.model.get("account_label") or "")
        if label:
            return label if "@" in label or " " in label or self.model.get("provider") != "github_copilot" else f"@{label}"
        return self.text["local"] if self.model.get("provider") in LOCAL_PROVIDERS else "API"

    def show_banner(self) -> None:
        self._last = ""
        self.console.draw(self._draw_banner)

    def _draw_banner(self, console: Any) -> None:
        """The welcome box. Drawn again whenever something in it changes: the model, the
        language, the window's width."""
        from rich.box import ROUNDED
        from rich.console import Group
        from rich.panel import Panel
        from rich.table import Table
        from rich.text import Text

        from rafiq_agent import rtl
        from rafiq_agent.terminal_logo import NAME, NAME_AR, PEEP, half_blocks

        arabic = self.lang == "ar"
        wide = console.width >= 92
        rows = [
            ("info_model", self.v(self.model["name"]), f"bold {ORANGE}"),
            ("info_account", self.v(self.account()), "#d6d6d6"),
            ("info_folder", self.v(_short_path(self.folder, max(20, min(56, console.width - (100 if console.width >= ROOMY else 62 if wide else 24)))), False), "#d6d6d6"),
        ]
        branch = branch_of(self.folder)
        if branch:
            rows.append(("info_branch", self.v(branch, False), "#d6d6d6"))
        facts = Table.grid(padding=(0, 3))
        facts.add_column(style="#7a7a76", no_wrap=True)
        facts.add_column(no_wrap=True, overflow="ellipsis")
        for label, value, style in rows:
            facts.add_row(self.v(self.text[label]), Text(value, style=style))
        site = Text("rafiqagent.com", style="#7fb2e5")
        if self.version:
            site.append(f"  ·  v{self.version}" + (f" ({terminal_pack.active})" if terminal_pack.active else ""), style="#7a7a76")
        info: list[Any] = [half_blocks(NAME_AR if arabic else NAME), Text(""), site, Text(""), facts]
        roomy = console.width >= ROOMY
        if not roomy:
            info += [Text(""), Text(self.v(self.text["tips"]), style="#5c5c58")]
        body: Any = Group(*info)
        if wide:
            grid = Table.grid(padding=(0, 4), expand=True)
            grid.add_column(width=len(PEEP[0]))
            grid.add_column(vertical="middle", ratio=1)
            cells = [half_blocks(PEEP), body]
            if roomy:  # the keys worth knowing, where the box would be empty
                keys = Table.grid(padding=(0, 3))
                keys.add_column(style=ORANGE, no_wrap=True)
                keys.add_column(style="#8a8a86", no_wrap=True)
                for key, what in SHORTCUTS:
                    keys.add_row(key, self.v(self.text[what]))
                grid.add_column(vertical="middle", width=32)
                cells.append(keys)
            grid.add_row(*cells)
            body = grid
        # As wide as the window, like the lines around the input.
        panel = Panel(body, box=ROUNDED, border_style="#6b4a26", padding=(1, 3), expand=True)
        if self.bidi or not arabic:
            console.print(panel)
            return
        # A terminal that lays out right-to-left itself (IntelliJ) would flip a whole banner
        # line that has Arabic in it, drawing and all: each line starts with a left-to-right mark.
        with console.capture() as captured:
            console.print(panel)
        console.file.write("".join(rtl.LRM + line for line in captured.get().splitlines(keepends=True)))

    def info(self, text: str) -> None:
        self._print_text(text, "#8a8a86")

    def error(self, text: str) -> None:
        self._print_text(text, "red")

    def heading(self, text: str) -> None:
        self._print_text(text, f"bold {ORANGE}")

    def rows(self, rows: list[tuple[str, str]]) -> None:
        from rich.table import Table

        table = Table.grid(padding=(0, 3))
        table.add_column(style="bold", no_wrap=True)
        table.add_column(style="#8a8a86")
        for name, note in rows:
            table.add_row(self.v(name), self.v(note))
        self.console.print(table)

    def clear(self) -> None:
        self.transcript.clear()

    def mode_changed(self) -> None:
        self.info(self.text["mode_now"].format(mode=self.mode_label()))

    def lang_changed(self) -> None:
        self.transcript.redraw()  # the welcome box, in the new language
        super().lang_changed()

    @contextlib.contextmanager
    def busy(self, text: str) -> Iterator[None]:
        self.label = text
        self._changed()
        try:
            yield
        finally:
            self.label = ""

    def screen(self, title: str, draw: Any) -> None:
        """A view over the conversation (status, cost, lists): drawn by the same methods,
        scrolled the same way, closed with Esc."""
        from rafiq_agent.terminal_view import Transcript

        view = Transcript(self.transcript.width, self._changed)
        with self.console.into(view):
            draw()
        view.top = 0
        self.view, self.view_title = view, title
        self._changed()

    def _close_view(self) -> None:
        self.view = None

    def reasoning(self, text: str) -> None:
        """The model's thinking for a step (/think): a dim block, its last lines."""
        from rich.table import Table
        from rich.text import Text

        from rafiq_agent import rtl

        lines = [ln for ln in text.strip().splitlines() if ln.strip()]
        if not lines:
            return
        shown = "\n".join(lines[-8:])
        if len(lines) > 8:
            shown = "…\n" + shown
        if self._last:
            self.console.print()
        grid = Table.grid()
        grid.add_column(width=2)
        grid.add_column(ratio=1)
        body = rtl.Paragraphs(shown, "dim italic") if self.bidi and rtl.has_arabic(shown) else Text(shown, style="dim italic")
        grid.add_row(Text("✻ ", style=ORANGE), body)
        self.console.print(Text(self.v(self.text["thought"]), style=f"dim {ORANGE}"))
        self.console.print(grid)
        self._last = "tool"

    def markdown(self, text: str) -> None:
        from rich.markdown import Markdown

        self.console.print(Markdown(text, hyperlinks=False))

    def cmd_vim(self, _rest: str) -> None:
        from prompt_toolkit.enums import EditingMode

        vi = self.app.editing_mode != EditingMode.VI
        self.app.editing_mode = EditingMode.VI if vi else EditingMode.EMACS
        self.app.timeoutlen = 0.6 if vi else ESC_WAIT  # time for `gg` and the like
        self.info(self.text["vim_on"] if vi else self.text["vim_off"])

    def _reply(self, text: str, marked: bool, right: bool) -> Any:
        """A piece of the reply after its ● mark (the first piece has it): Markdown, or (with
        Arabic, in a terminal without right-to-left) rtl.Paragraphs on the right with the mark
        on its right."""
        from rich.markdown import Markdown
        from rich.table import Table
        from rich.text import Text

        from rafiq_agent import rtl

        text = text.strip("\n")
        mark = " " if marked else "●"
        grid = Table.grid(expand=True)
        if self.bidi and right:
            grid.add_column(ratio=1)
            grid.add_column(width=2)
            grid.add_row(rtl.Paragraphs(text, rtl=True), Text(f" {mark}", style=ORANGE))
            return _Trimmed(grid)
        grid.add_column(width=2)
        grid.add_column(ratio=1)
        body = rtl.Paragraphs(text, rtl=False) if self.bidi and rtl.has_arabic(text) else Markdown(text, hyperlinks=False)
        grid.add_row(Text(f"{mark} ", style=ORANGE), body)
        return _Trimmed(grid)

    def _print_reply(self, text: str) -> None:
        """A finished piece of the reply."""
        from rafiq_agent import rtl

        if self._reply_rtl is None:
            self._reply_rtl = rtl.is_rtl(text)
        if self._last:
            self.console.print()
        self.console.print(self._reply(text, self._marked, self._reply_rtl))
        self._marked = True
        self._last = "text"

    def _draw_tail(self) -> None:
        """The paragraph still being written, at the end of the conversation (drawn again only
        when it grew)."""
        from rafiq_agent import rtl
        from rafiq_agent.terminal_view import Line, render

        with self.lock:
            text, marked = self._buffer, self._marked
            key = (text, marked, self.transcript.width)
            if key == self._drawn:
                return
            self._drawn = key
            if not text.strip():
                self.transcript.tail = []
                return
            right = self._reply_rtl if self._reply_rtl is not None else rtl.is_rtl(text)
            reply = self._reply(text, marked, right)
            lines = render(lambda console: console.print(reply), self.transcript.width)
            self.transcript.tail = [Line(""), *(Line(line) for line in lines)] if self._last else [Line(line) for line in lines]

    def text_delta(self, text: str) -> None:
        self.in_job()
        if not self._buffer and not text.strip():
            return
        with self.lock:
            self._buffer += text
            done = settled(self._buffer)
            if self._buffer[:done].strip():
                self._settle(self._buffer[:done], self._buffer[done:])

    def text_end(self) -> None:
        with self.lock:
            if self._buffer.strip():
                self._settle(self._buffer, "")
            self._buffer = ""
            self._marked, self._reply_rtl = False, None

    def _settle(self, done: str, rest: str) -> None:
        """Moves a finished piece from the tail to the conversation, in one step: a frame
        never shows it twice, or not at all."""
        with self.transcript.lock:
            self.transcript.tail = []
            self._buffer = rest
            self._print_reply(done)
            self._drawn = None
            self._draw_tail()

    def show_tool(self, name: str, args: dict[str, Any]) -> None:
        from rich.text import Text

        if self._last:
            self.console.print()
        line = Text(no_wrap=True, overflow="ellipsis")
        line.append("● ", style="#8fbf7f")
        tool, _, detail = tool_title(name, args).partition(": ")
        line.append(tool, style="bold")
        if detail:
            line.append(f"({self.v(detail, False)})", style="#8a8a86")
        self.console.print(line)
        self._last = "tool"

    def show_result(self, ok: bool, output: str) -> None:
        from rich.text import Text

        lines = [ln for ln in output.strip().splitlines() if ln.strip()] or [""]
        for i, text in enumerate(lines[:RESULT_LINES]):
            line = Text(no_wrap=True, overflow="ellipsis")
            line.append("  └  " if i == 0 else "     ", style="#6b6b67" if ok else "red")
            line.append(self.v(text.strip(), False), style="#8a8a86" if ok else "red")
            self.console.print(line)
        if len(lines) > RESULT_LINES:
            self.console.print(f"     … +{len(lines) - RESULT_LINES}", style="#6b6b67", markup=False)
        self._last = "tool"

    def show_speed(self) -> None:
        """What the reply took: `✓ 12s · ↑ 3,120 ↓ 420 tokens · 30 tok/s · $0.0021`."""
        from rich.text import Text

        job = self.job
        if job is None:
            return
        usage = self.usage if self.timed else {}
        seconds = time.monotonic() - job.began
        facts = [f"{seconds:.1f}s" if seconds < 10 else f"{seconds:.0f}s"]
        if usage.get("completion_tokens"):
            facts.append(f"↑ {usage.get('prompt_tokens') or 0:,} ↓ {usage['completion_tokens']:,} {self.v(self.text['tokens'])}")
        if usage.get("tokens_per_second"):
            facts.append(self.v(self.text["speed"].format(tps=f"{usage['tokens_per_second']:g}")))
        if usage.get("cost_usd"):
            facts.append(f"${usage['cost_usd']:.4f}")
        self.console.print()
        self.console.print(Text.assemble(("✓ ", "#8fbf7f"), (" · ".join(facts), "#6b6b67")))

    def show_message(self, role: str, text: str) -> None:
        if role == "user":
            self._echo(text.strip()[:600])
        else:
            self._print_reply(text.strip()[:1200])
            self._marked, self._reply_rtl = False, None

    def show_models(self) -> None:
        self.cmd_model("")

    def _echo(self, line: str) -> None:
        """What was typed, printed back; an Arabic line on the right, with the marker at its
        right."""
        self.console.print()
        self._last = "you"
        self.console.draw(lambda console: self._draw_echo(console, line))

    def _draw_echo(self, console: Any, line: str) -> None:
        from rich.align import Align
        from rich.text import Text

        from rafiq_agent import rtl

        for i, part in enumerate(line.split("\n")):
            right = self.bidi and rtl.is_rtl(part)
            # Wrapped before it's put in display order, or the rows would come out backwards.
            for j, row in enumerate(Text(part).wrap(console, max(10, console.width - 2)) or [Text("")]):
                mark = i == j == 0
                shown = Text(self.v(row.plain.rstrip(), right), style="bold #f4f2ea")
                edge = Text((" ‹" if right else "› ") if mark else "  ", style=f"bold {ORANGE}")
                console.print(Align.right(shown + edge) if right else edge + shown)


class _Ansi:
    """A question's title that is already drawn (a permission's box)."""

    def __init__(self, ansi: str) -> None:
        self.ansi = ansi
