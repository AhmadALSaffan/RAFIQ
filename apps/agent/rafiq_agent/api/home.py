"""What the home screen shows of past work that no list of its own holds: the last words of
the recent chats, and the documents the model wrote in them.

Both read only the newest chats, by their index, so the screen opens at the same speed
however long the history is.
"""

import asyncio
import re
from datetime import datetime
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel
from sqlalchemy import String, cast, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from rafiq_agent.api.deps import require_token
from rafiq_agent.core.workspace import workspace_root
from rafiq_agent.storage.db import get_session
from rafiq_agent.storage.models import Chat, ChatMessage

router = APIRouter(prefix="/home", tags=["home"], dependencies=[Depends(require_token)])

SAID_CHARS = 240
# Chats looked through for documents, and the documents offered.
CHATS_READ = 80
DOCUMENTS = 12

WRITERS = {"word_write", "excel_write", "slides_write", "filesystem_write"}
DOCUMENT_SUFFIXES = {".docx", ".xlsx", ".pptx", ".pdf", ".csv"}
# In a folder of the user's these are the project's own files; without one, a document asked for.
LOOSE_SUFFIXES = DOCUMENT_SUFFIXES | {".md", ".txt"}

_FENCE = re.compile(r"```.*?(```|$)", re.DOTALL)
_LINK = re.compile(r"!?\[([^\]]*)\]\([^)]*\)")
_START = re.compile(r"^\s*(#{1,6}\s+|[-*+]\s+|\d+[.)]\s+|>\s?|\|)", re.MULTILINE)
_MARKS = re.compile(r"\*\*|__|`|\|")
_SPACES = re.compile(r"\s+")


def said(text: str) -> str:
    """The start of a reply as plain words, on one line."""
    plain = _FENCE.sub(" ", text)
    plain = _MARKS.sub("", _START.sub("", _LINK.sub(r"\1", plain)))
    plain = _SPACES.sub(" ", plain).strip()
    return plain if len(plain) <= SAID_CHARS else plain[: SAID_CHARS - 1].rstrip() + "…"


class ChatSaid(BaseModel):
    id: str
    said: str


class MadeDocument(BaseModel):
    # The path itself, so a list keeps a document's place when it's written again.
    id: str
    dir: str
    path: str
    name: str
    size: int
    chat_id: str
    chat_title: str
    made_at: datetime
    # How it was written, cut to its beginning: what its first page is drawn from.
    tool: str
    args: dict[str, Any]


def _recent(workspace_id: str | None, limit: int):  # noqa: ANN202 - a select
    return (
        select(Chat.id)
        .where(func.coalesce(Chat.mode, "chat").not_in(("design", "motion")))
        .where(Chat.workspace_id == workspace_id if workspace_id else True)
        .where(Chat.archived_at.is_(None))
        .order_by(Chat.updated_at.desc())
        .limit(limit)
    )


@router.get("/chats", response_model=list[ChatSaid])
async def recent_chats(
    workspace_id: str | None = Query(None),
    limit: int = Query(12, ge=1, le=40),
    session: AsyncSession = Depends(get_session),
) -> list[ChatSaid]:
    """The last reply in each of the newest chats, for its card."""
    last = (
        select(ChatMessage.chat_id, func.max(ChatMessage.created_at).label("at"))
        .where(ChatMessage.chat_id.in_(_recent(workspace_id, limit)))
        .where(ChatMessage.role == "assistant")
        .where(ChatMessage.content != "")
        .group_by(ChatMessage.chat_id)
        .subquery()
    )
    rows = await session.execute(
        select(ChatMessage.chat_id, func.substr(ChatMessage.content, 1, 1200))
        .join(last, (last.c.chat_id == ChatMessage.chat_id) & (last.c.at == ChatMessage.created_at))
        .where(ChatMessage.role == "assistant")
    )
    return [ChatSaid(id=chat_id, said=said(text)) for chat_id, text in rows.all()]


def _start_of(value: Any, depth: int = 0) -> Any:
    """The beginning of what a tool was given: enough for a first page, never the whole file."""
    if isinstance(value, str):
        return value[:900]
    if isinstance(value, list):
        return [_start_of(v, depth + 1) for v in value[:12]] if depth < 5 else []
    if isinstance(value, dict):
        return {k: _start_of(v, depth + 1) for k, v in list(value.items())[:12]} if depth < 5 else {}
    return value


def _documents(rows: list[tuple[list[dict[str, Any]] | None, datetime, str, str, str | None]]) -> list[MadeDocument]:
    """Newest first, each file once, and only those still on the disk."""
    out: list[MadeDocument] = []
    seen: set[str] = set()
    loose_home = workspace_root() / "documents"
    for parts, made_at, chat_id, title, working_dir in rows:
        for part in reversed(parts or []):
            if part.get("kind") != "tool" or part.get("tool") not in WRITERS or not part.get("ok"):
                continue
            args = part.get("args") or {}
            file = part.get("file") or {}
            path = file.get("path") or args.get("path")
            if not isinstance(path, str) or not path.strip():
                continue
            home = Path(file.get("dir") or working_dir or loose_home)
            allowed = DOCUMENT_SUFFIXES if working_dir else LOOSE_SUFFIXES
            try:
                root = home.resolve()
                target = (root / Path(path).expanduser()).resolve()
                if target.suffix.lower() not in allowed or str(target) in seen or not target.is_relative_to(root) or not target.is_file():
                    continue
                size = target.stat().st_size
            except (OSError, ValueError, RuntimeError):
                continue
            seen.add(str(target))
            out.append(
                MadeDocument(
                    id=str(target),
                    dir=str(root),
                    path=target.relative_to(root).as_posix(),
                    name=target.name,
                    size=size,
                    chat_id=chat_id,
                    chat_title=title,
                    made_at=made_at,
                    tool=part["tool"],
                    args=_start_of(args),
                )
            )
            if len(out) >= DOCUMENTS:
                return out
    return out


@router.get("/documents", response_model=list[MadeDocument])
async def recent_documents(
    workspace_id: str | None = Query(None), session: AsyncSession = Depends(get_session)
) -> list[MadeDocument]:
    """The documents the model wrote in the newest chats."""
    rows = await session.execute(
        select(ChatMessage.parts, ChatMessage.created_at, Chat.id, Chat.title, Chat.working_dir)
        .join(Chat, Chat.id == ChatMessage.chat_id)
        .where(ChatMessage.chat_id.in_(_recent(workspace_id, CHATS_READ)))
        .where(ChatMessage.role == "assistant")
        .where(cast(ChatMessage.parts, String).like('%\\_write"%', escape="\\"))
        .order_by(ChatMessage.created_at.desc())
        .limit(60)
    )
    return await asyncio.to_thread(_documents, [tuple(r) for r in rows.all()])
