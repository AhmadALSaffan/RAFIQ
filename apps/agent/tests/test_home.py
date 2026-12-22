"""The home screen's cards: the last words of a chat, and the documents written in it."""

from datetime import UTC, datetime, timedelta

import httpx
import pytest
from httpx import ASGITransport

from rafiq_agent.api.home import said
from rafiq_agent.config import AUTH_TOKEN
from rafiq_agent.core.workspace import workspace_root
from rafiq_agent.main import app
from rafiq_agent.storage.db import SessionLocal, init_db
from rafiq_agent.storage.models import Chat, ChatMessage

AUTH = {"authorization": f"Bearer {AUTH_TOKEN}"}


@pytest.fixture()
async def client():
    await init_db()
    async with httpx.AsyncClient(transport=ASGITransport(app=app), base_url="http://test", headers=AUTH) as c:
        yield c


async def add_chat(workspace: str, *messages: dict, **chat) -> str:
    async with SessionLocal() as session:
        row = Chat(title=chat.pop("title", "محادثة"), workspace_id=workspace, **chat)
        session.add(row)
        await session.flush()
        start = datetime.now(UTC)
        for i, message in enumerate(messages):
            session.add(ChatMessage(chat_id=row.id, created_at=start + timedelta(seconds=i), **message))
        await session.commit()
        return row.id


def wrote(tool: str, path: str, ok: bool = True, **args) -> dict:
    return {"kind": "tool", "id": path, "tool": tool, "ok": ok, "args": {"path": path, **args}}


def test_said_is_plain_words_on_one_line():
    assert said("## العنوان\n\n- **أول** شي\n- شوف [الرابط](https://x.y)\n```py\nprint(1)\n```\nخلصت") == "العنوان أول شي شوف الرابط خلصت"
    assert said("الناتج 3 * 4 و snake_case") == "الناتج 3 * 4 و snake_case"
    assert len(said("كلمة " * 200)) <= 240


async def test_a_chat_card_shows_its_last_reply(client):
    chat = await add_chat(
        "home-1",
        {"role": "user", "content": "سؤال"},
        {"role": "assistant", "content": "جواب قديم"},
        {"role": "assistant", "content": "**آخر** جواب"},
        {"role": "assistant", "content": ""},
        {"role": "user", "content": "سؤال تاني"},
    )
    await add_chat("home-1", {"role": "assistant", "content": "تصميم"}, mode="design")
    assert (await client.get("/home/chats?workspace_id=home-1")).json() == [{"id": chat, "said": "آخر جواب"}]


async def test_documents_are_listed_once_and_only_while_they_exist(client, tmp_path):
    loose = workspace_root() / "documents"
    loose.mkdir(parents=True, exist_ok=True)
    (loose / "عقد.docx").write_bytes(b"x" * 10)
    (loose / "note.md").write_text("n")
    (tmp_path / "report.xlsx").write_bytes(b"y")
    (tmp_path / "README.md").write_text("code")
    old = await add_chat(
        "home-2",
        {
            "role": "assistant",
            "content": "",
            "parts": [
                wrote("word_write", "عقد.docx", content="# عقد\n" + "س" * 5000),
                wrote("word_write", "عقد.docx", content="# عقد معدّل"),
                wrote("filesystem_write", "note.md", content="n"),
                wrote("word_write", "gone.docx"),
                wrote("excel_write", "../../secret.xlsx"),
            ],
        },
    )
    mine = await add_chat(
        "home-2",
        {"role": "assistant", "content": "", "parts": [wrote("excel_write", "report.xlsx"), wrote("filesystem_write", "README.md"), wrote("word_write", "bad.docx", ok=False)]},
        working_dir=str(tmp_path),
        title="ميزانية",
    )
    found = (await client.get("/home/documents?workspace_id=home-2")).json()
    assert [(d["name"], d["chat_id"]) for d in found] == [("report.xlsx", mine), ("note.md", old), ("عقد.docx", old)]
    assert found[0]["chat_title"] == "ميزانية"
    assert found[2]["args"]["content"] == "# عقد معدّل" and found[2]["size"] == 10


async def test_home_needs_the_token(client):
    client.headers.pop("authorization")
    assert (await client.get("/home/chats")).status_code == 401
    assert (await client.get("/home/documents")).status_code == 401
