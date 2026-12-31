"""Rafiq drawn in a real terminal (tui.py): the input that stays at the bottom, the queue of
messages, Tab in the / menu, lists that leave once answered, scrolling and copying. A pretend
agent answers and the keys come through prompt_toolkit's pipe."""

import io
import sys
import threading
import time

import pytest
from prompt_toolkit.application import create_app_session
from prompt_toolkit.data_structures import Size
from prompt_toolkit.input import create_pipe_input
from prompt_toolkit.output.vt100 import Vt100_Output

from rafiq_agent import terminal_view, tui

MODELS = [
    {"id": "m1", "name": "Claude Sonnet", "model_id": "claude-sonnet"},
    {"id": "m2", "name": "Qwen 3", "model_id": "qwen3:8b"},
]


class Api:
    """Replies wait for `go`, so a test types while one is running."""

    lang = "en"

    def __init__(self, permission=False):
        self.sent: list[tuple[str, str]] = []
        self.answer = ""
        self.permission = permission
        self.go, self.stopped, self.started, self.answered = (threading.Event() for _ in range(4))

    def models(self):
        return MODELS

    def create_chat(self, _folder, _model):
        return "chat"

    def send(self, _chat, text, model, ask_every_step=False):
        self.sent.append((text, model))
        self.started.set()
        if self.permission:
            yield {"type": "permission", "id": "r1", "call": {"tool": "filesystem_write", "args": {"path": "a.txt"}, "preview": "+hello"}}
            self.answered.wait(5)
        yield {"type": "delta", "text": "First part.\n\nSecond "}
        while not self.go.wait(0.01):
            if self.stopped.is_set():
                yield {"type": "stopped"}
                return
        yield {"type": "delta", "text": "part."}
        yield {"type": "done"}

    def resolve(self, _chat, _request, resolution):
        self.answer = resolution
        self.answered.set()

    def stop(self, _chat):
        self.stopped.set()


@pytest.fixture
def terminal(tmp_path, monkeypatch):
    """start(api) runs the chat in a thread; keys go in through .send, .out is what it wrote."""
    monkeypatch.setenv("RAFIQ_DATA_DIR", str(tmp_path))
    monkeypatch.setenv("RAFIQ_BIDI", "0")
    monkeypatch.setattr(tui.RichRepl, "show_banner", lambda self: None)
    out = io.StringIO()
    out.fileno = lambda: 1  # type: ignore[method-assign]
    running: list[threading.Thread] = []
    with create_pipe_input() as keys:
        def start(api):
            ready = threading.Event()

            def run():
                screen = Vt100_Output(out, lambda: Size(rows=30, columns=90), enable_cpr=False)
                with create_app_session(input=keys, output=screen):
                    keys.repl = tui.RichRepl(api, str(tmp_path), out, input, "en", None, True)
                    ready.set()
                    keys.repl.run()

            thread = threading.Thread(target=run, daemon=True)
            running.append(thread)
            thread.start()
            assert ready.wait(10)
            keys.out, keys.thread = out, thread
            return keys

        yield start
        keys.send_text("\x03")
        for thread in running:
            if thread.is_alive():
                keys.repl._leaving = True
                keys.send_text("\x15/exit\r")
            thread.join(5)


def said(t):
    """What the conversation shows."""
    return "\n".join(line.text for line in [*t.repl.transcript.lines, *t.repl.transcript.tail])


def until(check, seconds=8.0):
    end = time.monotonic() + seconds
    while not check():
        assert time.monotonic() < end, "it never happened"
        time.sleep(0.02)


def test_messages_typed_during_a_reply_wait_their_turn(terminal):
    api = Api()
    t = terminal(api)
    t.send_text("one\r")
    assert api.started.wait(5)
    t.send_text("two\r")
    t.send_text("three\r")
    until(lambda: t.repl.queue == ["two", "three"])
    t.send_text("\x1b[A")  # up: the last one comes back to edit
    until(lambda: t.repl.queue == ["two"] and t.repl.input.text == "three")
    assert [s[0] for s in api.sent] == ["one"]
    api.go.set()
    until(lambda: [s[0] for s in api.sent] == ["one", "two"] and t.repl.job is None)
    # What was being typed when the reply ended is still there.
    until(lambda: t.repl.input.text == "three")
    assert t.repl.last_reply == "First part.\n\nSecond part."


def test_escape_stops_the_reply_and_keeps_what_was_typed(terminal):
    api = Api()
    t = terminal(api)
    t.send_text("one\r")
    assert api.started.wait(5)
    t.send_text("half")
    until(lambda: t.repl.input.text == "half")
    t.send_text("\x1b")
    until(lambda: t.repl.job is None)
    assert api.stopped.is_set()
    until(lambda: "Stopped the reply." in said(t) and t.repl.input.text == "half")


def test_tab_opens_the_first_command_and_the_list_leaves(terminal):
    t = terminal(Api())
    t.send_text("/")
    t.send_text("\t")
    until(lambda: t.repl.questions and t.repl.questions[0].title == "Choose the model")
    t.send_text("\x1b[B\r")
    until(lambda: "Model: Qwen 3" in said(t))
    assert not t.repl.questions and "Choose the model" not in said(t)  # only the result stays


def test_tab_writes_a_command_that_starts_work(terminal):
    t = terminal(Api())
    t.send_text("/comm\t")
    until(lambda: t.repl.input.text == "/commit ")


def test_a_command_that_only_chooses_opens_during_a_reply(terminal):
    api = Api()
    t = terminal(api)
    t.send_text("one\r")
    assert api.started.wait(5)
    t.send_text("/model qwen\r")
    until(lambda: t.repl.model["id"] == "m2")
    assert t.repl.job is not None and not t.repl.queue
    api.go.set()
    until(lambda: t.repl.job is None)
    assert t.repl.last_reply.endswith("part.")


def test_enter_meant_for_a_message_does_not_allow_a_step(terminal):
    api = Api(permission=True)
    t = terminal(api)
    t.send_text("one\r")
    until(lambda: t.repl.questions)
    t.send_text("\r")
    time.sleep(0.2)
    assert api.answer == ""
    time.sleep(0.5)
    t.send_text("\r")
    until(lambda: api.answer == "approved")
    api.go.set()


def test_exit_during_a_reply_leaves(terminal):
    api = Api()
    t = terminal(api)
    t.send_text("one\r")
    assert api.started.wait(5)
    t.send_text("/exit\r")
    t.thread.join(5)
    assert not t.thread.is_alive() and "Bye." in t.out.getvalue()


def test_the_conversation_scrolls_while_the_input_stays(terminal):
    t = terminal(Api())
    view = t.repl.transcript
    for i in range(100):
        t.repl.info(f"line {i}")
    until(lambda: view.height > 10 and view.below == 0)
    t.send_text("typed\x1b[5~")  # PageUp
    until(lambda: view.below > 0)
    top = view.top
    t.repl.info("something new")  # what comes meanwhile doesn't move what is being read
    assert view.top == top and t.repl.input.text == "typed"
    t.send_text("\x1b[<65;5;5M" * 40)  # the wheel, down to the end
    until(lambda: view.top is None)
    t.send_text("\x1b[<64;5;5M")
    until(lambda: 0 < view.below < 9)


def test_dragging_copies(terminal, monkeypatch):
    copied = []
    monkeypatch.setattr(tui, "copy_to_clipboard", copied.append)
    t = terminal(Api())
    t.repl.info("first line")
    t.repl.info("")
    t.repl.info("second line")
    until(lambda: "second line" in t.out.getvalue())
    t.send_text("\x1b[<0;7;1M\x1b[<32;5;2M\x1b[<32;6;3M\x1b[<0;6;3m")
    until(lambda: copied)
    assert copied == ["line\n\nsecond"] and t.repl.transcript.mark is None


def test_a_view_opens_over_the_conversation_and_escape_closes_it(terminal):
    t = terminal(Api())
    t.send_text("/help\r")
    until(lambda: t.repl.view is not None)
    assert any("/compact" in line.text for line in t.repl.view.lines) and "/compact" not in said(t)
    t.send_text("\x1b")
    until(lambda: t.repl.view is None)


def test_the_reply_is_counted_as_it_comes(terminal):
    api = Api()
    t = terminal(api)
    t.send_text("one\r")
    until(lambda: t.repl.job is not None and t.repl.job.tokens)
    line = "".join(text for _, text in t.repl._draw_status())
    assert "Rafiq is writing" in line and "0s" in line and "tokens" in line and "Esc to stop" in line
    api.go.set()
    until(lambda: "✓ " in said(t))
    assert not t.repl._draw_status()


@pytest.mark.parametrize(("model", "account"), [
    ({"provider": "chatgpt", "account_label": "sara@example.com"}, "sara@example.com"),
    ({"provider": "github_copilot", "account_label": "octo"}, "@octo"),
    ({"provider": "openai"}, "API"),
    ({"provider": "ollama"}, "Local"),
])
def test_the_box_says_whose_account_it_is(terminal, model, account):
    t = terminal(Api())
    t.repl.model = {**MODELS[0], **model}
    lines = terminal_view.render(t.repl._draw_banner, 100)
    plain = [terminal_view.Line(line).text for line in lines]
    assert any(account in line for line in plain) and any("rafiqagent.com" in line for line in plain)
    assert {len(line) for line in plain} == {100}  # as wide as the window


def test_a_long_arabic_line_wraps_in_reading_order(monkeypatch):
    monkeypatch.setenv("RAFIQ_BIDI", "1")
    monkeypatch.setenv("RAFIQ_SHAPE", "0")
    from prompt_toolkit.buffer import Buffer

    buffer = Buffer()
    control = terminal_view.InputControl(buffer, bidi=True)
    text = "راجع ملف parser.py وبعدها اكتب ملخص قصير"
    buffer.text = text
    rows = control.rows(20)
    assert "".join(text[row.start: row.end] for row in rows) == text and len(rows) > 1
    shown = "".join(part for _, part in rows[0].parts)
    assert shown.endswith("عجار") and "parser" in "".join(part for row in rows for _, part in row.parts)
    for at in range(len(text) + 1):  # the cursor always has a place to be
        buffer.cursor_position = at
        content = control.create_content(20, 5)
        line = "".join(part for _, part in content.get_line(content.cursor_position.y))
        assert 0 <= content.cursor_position.x < len(line)


@pytest.mark.skipif(sys.platform != "win32", reason="the Windows console's keys")
def test_a_character_that_is_not_on_the_keyboard_layout_is_typed():
    """`?` with an Arabic layout: Windows sends Alt, its number, and the character as Alt goes up."""
    from ctypes import wintypes
    from types import SimpleNamespace

    from prompt_toolkit.win32_types import INPUT_RECORD

    source = SimpleNamespace(console_input_reader=SimpleNamespace(_vt100_parser=None))
    terminal_view.tune_input(source)
    events = [(1, 0x12, "\0"), (1, 0x66, "\0"), (0, 0x66, "\0"), (0, 0x12, "?"), (1, 0x41, "a"), (0, 0x41, "a"),
              (0, 0x12, "\ud83d"), (0, 0x12, "\ude00")]
    records = (INPUT_RECORD * len(events))()
    for record, (down, key, char) in zip(records, events, strict=True):
        record.EventType = 1
        event = record.Event.KeyEvent
        event.KeyDown, event.VirtualKeyCode, event.uChar.UnicodeChar = down, key, char
    keys = source.console_input_reader._get_keys(wintypes.DWORD(len(events)), records)
    assert list(keys) == ["?", "a", "😀"]


@pytest.mark.parametrize(("text", "final"), [
    ("One paragraph, still", ""),
    ("Done.\n\nNext o", "Done.\n\n"),
    ("Done.\n\nN", ""),  # not enough of the next line to tell what it is
    ("- a\n\n- b\n\n- c", ""),  # one list
    ("- a\n\n- b\n\nAfter it", "- a\n\n- b\n\n"),
    ("1. a\n\n   more of a\n", ""),
    ("```py\na = 1\n\nb = 2\n", ""),  # a blank line inside code
    ("```py\na = 1\n\nb = 2\n```\n\nThat's it", "```py\na = 1\n\nb = 2\n```\n\n"),
])
def test_only_finished_blocks_are_printed(text, final):
    assert text[: tui.settled(text)] == final


@pytest.mark.parametrize("free", [True, False])
def test_neighbouring_arabic_letters_are_kept_apart(monkeypatch, free):
    """A browser-drawn terminal reverses letters it finds in one piece of text."""
    monkeypatch.setattr(terminal_view, "_mark_is_free", lambda: free)
    out = Vt100_Output(io.StringIO(), lambda: Size(rows=5, columns=20), enable_cpr=False)
    terminal_view._keep_apart(out)
    for ch in "aﺐﺗﺭ b":
        out.write(ch)
    written = "".join(out._buffer)
    if free:
        assert written == "aﺐ\u200eﺗ\u200eﺭ\u200e b"
        return
    # Two shades in turn, then the terminal's own colour again.
    one, two = "\x1b[38;2;230;230;231m", "\x1b[38;2;230;230;230m"
    assert written == f"a{one}ﺐ{two}ﺗ{one}ﺭ\x1b[39m b"
    # A letter drawn again on its own gets the shade it had.
    out._buffer.clear()
    out.cursor_backward(4)
    out.write("ﺗ")
    assert "".join(out._buffer).endswith(f"{two}ﺗ")


def test_a_notice_waits_until_it_can_be_seen(terminal):
    t = terminal(Api())
    until(lambda: t.repl.app.is_running)
    answers = []
    threading.Thread(target=lambda: answers.append(t.repl.pick("Which?", [("a", "A"), ("b", "B")])), daemon=True).start()
    until(lambda: t.repl.questions and "Which?" in t.out.getvalue())
    t.repl.notice("An update is ready")
    time.sleep(0.3)
    assert "An update is ready" not in t.out.getvalue()
    t.send_text("\r")
    until(lambda: "An update is ready" in t.out.getvalue())
    assert answers == ["a"]
