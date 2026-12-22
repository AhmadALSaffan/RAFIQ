"""Files a reply makes: announced while they're written, kept with the reply, saved as a copy
wherever the user likes, and never written over another chat's file."""

import asyncio
import json

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select

from rafiq_agent.config import AUTH_TOKEN
from rafiq_agent.core import chat_service
from rafiq_agent.core.chat_service import ChatTurn
from rafiq_agent.llm.base import CallPeek, StreamEvent, ToolCallDelta
from rafiq_agent.llm.resilience import ResilientProvider
from rafiq_agent.storage.db import SessionLocal, init_db
from rafiq_agent.storage.models import Chat, ChatMessage, LlmModel
from rafiq_agent.tools.filesystem import FileMakeTool


def test_a_call_being_written_is_announced_once_by_name_and_once_by_file():
    peek = CallPeek()
    assert peek.feed("word_write", "") == ("word_write", None)
    assert peek.feed(None, '{"path": "تق') is None
    assert peek.feed(None, 'رير \\"1\\".docx", "content": "') == ("word_write", 'تقرير "1".docx')
    assert peek.feed(None, '"path": "other"') is None


async def test_a_call_announced_before_a_failure_can_still_be_asked_again():
    tries = []

    class Inner:
        model = "m"

        async def stream_chat(self, messages, tools):
            tries.append(1)
            yield StreamEvent(preparing=("word_write", None))
            if len(tries) == 1:
                raise RuntimeError("overloaded")
            yield StreamEvent(text_delta="تم")

    async def no_wait(_):
        return None

    events = [e async for e in ResilientProvider(Inner(), "k", sleep=no_wait).stream_chat([], [])]
    assert len(tries) == 2 and events[-1].text_delta == "تم"


async def test_a_taken_name_gets_a_number_unless_replacing(tmp_path):
    (tmp_path / "ملخص.txt").write_text("قديم", encoding="utf-8")
    tool = FileMakeTool(tmp_path)
    args = {"path": "ملخص.txt", "content": "جديد"}
    assert "new file" in (await tool.preview(args))
    made = await tool.run(args)
    assert made.file.name == "ملخص (2).txt" and "ملخص (2).txt" in made.output
    assert (tmp_path / "ملخص.txt").read_text(encoding="utf-8") == "قديم"
    again = await tool.run({**args, "replace": True})
    assert again.file.name == "ملخص.txt"
    assert not (await tool.run({"path": "../x.txt", "content": "x"})).ok


async def test_a_file_made_without_a_folder_goes_out_with_the_reply(monkeypatch, tmp_path):
    monkeypatch.setenv("RAFIQ_WORKSPACE_DIR", str(tmp_path))
    await init_db()

    class Llm:
        model = "fake"
        context_window = None
        steps = 0

        async def stream_chat(self, messages, tools):
            self.steps += 1
            if self.steps == 1:
                assert "filesystem_write" in {t["function"]["name"] for t in tools}
                yield StreamEvent(preparing=("filesystem_write", "a.txt"))
                call = ToolCallDelta(id="c1", name="filesystem_write", arguments_json=json.dumps({"path": "a.txt", "content": "نص"}))
                yield StreamEvent(tool_calls=[call], finish_reason="tool_calls")
            else:
                yield StreamEvent(text_delta="كتبته")

        async def aclose(self):
            return None

    async with SessionLocal() as session:
        model = LlmModel(name="m", provider="openai", model_id="fake")
        chat = Chat(title="c")
        session.add_all([model, chat])
        await session.commit()
    monkeypatch.setattr(chat_service, "provider_for", lambda *a, **k: Llm())
    monkeypatch.setattr(chat_service, "policy_decision", lambda *a, **k: "allow")
    turn = ChatTurn(chat.id, "اكتب ملف", model.id, [])
    await turn.prepare()
    await turn.start()
    await asyncio.wait([turn.worker])

    assert {"type": "preparing", "tool": "filesystem_write", "path": "a.txt", "loose": True} in turn.events
    [result] = [e for e in turn.events if e["type"] == "tool_result"]
    assert result["file"] == {"dir": str(tmp_path / "documents"), "path": "a.txt", "size": 4, "loose": True}
    async with SessionLocal() as session:
        saved = (await session.execute(select(ChatMessage).where(ChatMessage.chat_id == chat.id, ChatMessage.role == "assistant"))).scalar_one()
    assert next(p for p in saved.parts if p["kind"] == "tool")["file"] == result["file"]
    assert saved.usage["seconds"] >= 0 and "stopped" not in saved.usage


@pytest.fixture
async def client():
    from rafiq_agent.main import app

    await init_db()
    headers = {"Authorization": f"Bearer {AUTH_TOKEN}"}
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test", headers=headers) as c:
        yield c


async def test_a_copy_is_saved_where_the_user_picked(client, tmp_path):
    home, out = tmp_path / "home", tmp_path / "out"
    home.mkdir()
    out.mkdir()
    (home / "a.docx").write_bytes(b"\x00\x01")
    body = {"dir": str(home), "path": "a.docx", "to": str(out / "b.docx")}
    assert (await client.post("/files/save", json=body)).status_code == 200
    assert (out / "b.docx").read_bytes() == b"\x00\x01"
    # Onto itself: nothing to do, and the file survives.
    assert (await client.post("/files/save", json={**body, "to": str(home / "a.docx")})).status_code == 200
    assert (home / "a.docx").read_bytes() == b"\x00\x01"
    for bad in ({"path": "../out/b.docx"}, {"to": "b.docx"}, {"to": str(out)}):
        assert (await client.post("/files/save", json={**body, **bad})).status_code == 400
