"""What a chat reply leaves behind when it doesn't end the ordinary way: stopped, cut off,
empty, out of steps, or its chat deleted while it was being written."""

import asyncio
import json

import pytest
from sqlalchemy import select, text

from rafiq_agent.core import chat_service
from rafiq_agent.core.chat_service import ChatTurn, active_ids, save_assistant
from rafiq_agent.llm.base import StreamEvent
from rafiq_agent.llm.errors import classify, error_event
from rafiq_agent.llm.resilience import ResilientProvider
from rafiq_agent.storage.db import SessionLocal, engine, init_db
from rafiq_agent.storage.models import Chat, ChatMessage, LlmModel


class Llm:
    model = "fake"
    context_window = None

    def __init__(self, script):
        self.script = script

    async def stream_chat(self, messages, tools):
        for item in self.script:
            if isinstance(item, BaseException):
                raise item
            if item == "wait":
                await asyncio.sleep(30)
            else:
                yield item

    async def aclose(self):
        return None


async def turn_with(monkeypatch, script, message="مرحبا"):
    await init_db()
    async with SessionLocal() as session:
        model = LlmModel(name="m", provider="openai", model_id="fake")
        chat = Chat(title="c", settings={"tools": False})
        session.add_all([model, chat])
        await session.commit()
    monkeypatch.setattr(chat_service, "provider_for", lambda *a, **k: Llm(script))
    turn = ChatTurn(chat.id, message, model.id, [])
    await turn.prepare()
    await turn.start()
    return turn


async def replies(chat_id):
    async with SessionLocal() as session:
        rows = await session.execute(select(ChatMessage).where(ChatMessage.chat_id == chat_id, ChatMessage.role == "assistant"))
        return list(rows.scalars())


def kinds(turn):
    return [e["type"] for e in turn.events]


async def test_a_stopped_reply_keeps_its_words_and_its_thinking(monkeypatch):
    turn = await turn_with(monkeypatch, [StreamEvent(reasoning_delta="فكرة"), StreamEvent(text_delta="نص"), "wait"])
    while "delta" not in kinds(turn):
        await asyncio.sleep(0.01)
    assert turn.chat_id in active_ids()
    turn.stop()
    await asyncio.wait([turn.worker])
    [saved] = await replies(turn.chat_id)
    assert (saved.content, saved.reasoning) == ("نص", "فكرة")
    assert kinds(turn)[-1] == "done"


async def test_a_reply_cut_off_says_so_plainly_and_goes_out_with_its_real_id(monkeypatch):
    class MidStreamFallbackError(Exception):
        pass

    turn = await turn_with(monkeypatch, [StreamEvent(text_delta="نص"), MidStreamFallbackError("litellm.MidStreamFallbackError: boom")])
    await asyncio.wait([turn.worker])
    [saved] = await replies(turn.chat_id)
    error, done = turn.events[-2:]
    assert error["type"] == "error" and error["kind"] == "cut_off"
    assert "litellm" not in error["message"] and "litellm" in error["detail"]
    assert done["type"] == "done" and done["message"]["id"] == saved.id


async def test_an_empty_reply_is_not_saved(monkeypatch):
    turn = await turn_with(monkeypatch, [])
    await asyncio.wait([turn.worker])
    assert await replies(turn.chat_id) == []
    assert kinds(turn)[-2:] == ["error", "stopped"]


async def test_running_out_of_steps_is_said(monkeypatch):

    from rafiq_agent.core.loop import LoopResult

    async def loop(*_, **__):
        return LoopResult("max_iterations", "", "")

    monkeypatch.setattr(chat_service, "run_agent_loop", loop)
    turn = await turn_with(monkeypatch, [])
    await asyncio.wait([turn.worker])
    [saved] = await replies(turn.chat_id)
    assert saved.parts[-1]["kind"] == "notice" and saved.parts[-1]["action"] == "continue"


async def test_a_reply_to_a_deleted_chat_leaves_nothing_behind():
    await init_db()
    assert await save_assistant("gone", "نص", "", [], "m") is None
    assert await replies("gone") == []


async def test_reopening_a_chat_replays_words_in_large_pieces():
    turn = ChatTurn("c", "x", "m", [])
    for i in range(500):
        turn._emit({"type": "delta", "text": f"w{i} "})
    turn._emit({"type": "tool_call", "id": "1"})
    turn._emit({"type": "delta", "text": "after"})
    turn.ended = True
    sent = [json.loads(line[6:]) async for line in turn.subscribe()]
    assert [e["type"] for e in sent] == ["delta", "tool_call", "delta"]
    assert sent[0]["text"] == "".join(f"w{i} " for i in range(500))


async def test_a_retry_is_announced():
    class Down(Exception):
        status_code = 500

    class Inner:
        model = "x"
        tries = 0

        async def stream_chat(self, messages, tools):
            self.tries += 1
            if self.tries < 3:
                raise Down("down")
            yield StreamEvent(text_delta="ok")

    async def no_sleep(_):
        return None

    provider = ResilientProvider(Inner(), "k", sleep=no_sleep)
    told = []
    provider.on_retry = told.append
    assert [e.text_delta async for e in provider.stream_chat([], [])] == ["ok"]
    assert told == [2, 3]


async def test_reading_a_chat_uses_an_index():
    await init_db()
    async with engine.connect() as conn:
        plan = (await conn.execute(text("EXPLAIN QUERY PLAN SELECT * FROM chat_messages WHERE chat_id='x' ORDER BY created_at"))).all()
        mode = (await conn.execute(text("PRAGMA journal_mode"))).scalar()
    assert "ix_chat_messages_chat" in str(plan) and "TEMP B-TREE" not in str(plan)
    assert mode == "wal"


@pytest.mark.parametrize(("status", "text_", "kind"), [(500, "oops", "server_error"), (None, "Overloaded", "server_error"), (None, "peer closed connection", "cut_off")])
def test_the_providers_own_failures_have_a_kind(status, text_, kind):
    exc = Exception(text_)
    exc.status_code = status
    assert classify(exc) == kind


def test_an_unknown_error_keeps_the_raw_words_behind_details():
    event = error_event(ValueError("weird thing"), "openai/x")
    assert "weird" not in event["message"] and event["detail"] == "weird thing"
    assert error_event(ValueError("الرصيد خلص"), "openai/x")["message"] == "الرصيد خلص"
