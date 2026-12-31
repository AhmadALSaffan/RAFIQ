"""Running one chat turn.

The route's job is HTTP; this module's job is the turn itself: load the conversation,
decide what context the model gets, run the agent loop, and turn its callbacks into the
SSE events the desktop app renders. Keeping it here means the streaming logic can be read
(and changed) without wading through routing, and the same turn could be driven by
something other than HTTP later.
"""

import asyncio
import contextlib
import json
import re
import time
import uuid
from collections.abc import AsyncIterator
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from rafiq_agent.auth.resolve import helper_llm, llm_for
from rafiq_agent.core import notes as notes_mod
from rafiq_agent.core import reviewer, sandbox
from rafiq_agent.core.agent_runtime import (
    allow_always,
    build_registry,
    load_settings,
    permission_key,
    policy_decision,
    working_dir_system_note,
)
from rafiq_agent.core.attachments import AttachmentError, build_user_content, load_attachments, meta
from rafiq_agent.core.context import UNKNOWN_WINDOW, squeeze
from rafiq_agent.core.context import tokens as context_tokens
from rafiq_agent.core.designs import (
    DESIGN_SYSTEM_PROMPT,
    current_documents,
    extract_previews,
    keep_newest_versions,
    mention_documents,
    merge_files,
    save_preview,
    skills_note,
    strip_preview,
    without_html,
)
from rafiq_agent.core.fit import LEAN_GROUPS, LOCAL_SKIP, fit_tools, trimmed_note
from rafiq_agent.core.local import is_local
from rafiq_agent.core.loop import LoopCallbacks, run_agent_loop
from rafiq_agent.core.memory import memory_note
from rafiq_agent.core.project_notes import project_instructions
from rafiq_agent.core.prompts import (
    BROWSER_NOTE,
    CHAT_SYSTEM_PROMPT,
    DEFAULT_TITLE,
    ECONOMY_NOTE,
    FOLDER_NOTE,
    ISSUES_NOTE,
    LANGUAGE_NOTES,
    LENGTH_MAX_TOKENS,
    LENGTH_NOTES,
    MAX_STORED_OUTPUT,
    MCP_NOTE,
    MEMORY_NOTE,
    RAFIQ_WEB_TOOLS_NOTE,
    STUDIO_NOTE,
    SUMMARY_PROMPT,
    TASKS_NOTE,
    WEB_NOTE,
)
from rafiq_agent.core.vision import describe_attachments
from rafiq_agent.core.workspace import workspace_root
from rafiq_agent.i18n import all_translations, tr
from rafiq_agent.llm import usage
from rafiq_agent.llm.base import LlmProvider
from rafiq_agent.llm.discovery import supports_vision
from rafiq_agent.llm.errors import error_event
from rafiq_agent.llm.presets import native_tools
from rafiq_agent.schemas.chats import (
    AUTO_SUMMARIZE_AFTER,
    AUTO_SUMMARIZE_KEEP,
    AUTO_SUMMARIZE_TOKENS,
    ChatMessageOut,
    ReplySettings,
)
from rafiq_agent.storage.db import SessionLocal
from rafiq_agent.storage.models import Chat, ChatMessage, Design, LlmModel, Task
from rafiq_agent.tools.base import ToolRegistry
from rafiq_agent.tools.memory import MemorySaveTool
from rafiq_agent.tools.tasks import CreateTasksTool, WaitForTasksTool

# Steps per reply. Waiting on tasks is one step however long it takes, and a whole batch of
# tasks is created in one call.
MAX_TURN_ITERATIONS = 25
# Building a scene is many small steps (read, patch, check, look, fix).
MOTION_TURN_ITERATIONS = 45
TASK_TOOLS = frozenset({"create_tasks", "create_task"})  # create_task: transcripts from before batching

# Approvals waiting on the user, keyed by request id (and grouped per chat so stopping a
# reply can release them all).
_pending: dict[str, asyncio.Future[str]] = {}
_pending_by_chat: dict[str, set[str]] = {}

# Replies being written right now, one per chat. They run on their own — leaving the chat
# page doesn't stop them — and whoever opens the chat again reattaches to the live one.
_turns: dict[str, "ChatTurn"] = {}


def active_turn(chat_id: str) -> "ChatTurn | None":
    return _turns.get(chat_id)


def active_ids() -> list[str]:
    return list(_turns)


def turns_running() -> bool:
    """Is any chat writing a reply right now? (Restoring a backup waits for none.)"""
    return bool(_turns)


def stop_turn(chat_id: str) -> bool:
    """Stops the reply being written in this chat. Returns whether there was one."""
    turn = _turns.get(chat_id)
    if turn is None:
        return False
    turn.stop()
    return True


async def stop_all_turns() -> None:
    """App shutdown: stop every reply and let each save what it has."""
    turns = list(_turns.values())
    for turn in turns:
        turn.stop()
    workers = [t.worker for t in turns if t.worker is not None]
    if workers:
        await asyncio.wait(workers, timeout=5)


class ChatError(Exception):
    """Something the user should see as a message, not a stack trace."""

    def __init__(self, message: str, status: int = 400) -> None:
        super().__init__(message)
        self.status = status


def now() -> datetime:
    return datetime.now(UTC)


# How much text one replayed event holds before the next one starts.
REPLAY_CHUNK = 2000


def _joins(before: dict[str, Any], after: dict[str, Any]) -> bool:
    """Two pieces of the same run of text (or of thinking)."""
    return before["type"] == after["type"] and after["type"] in ("delta", "reasoning")


def sse(payload: dict[str, Any]) -> str:
    return f"data: {json.dumps(payload, ensure_ascii=False, default=str)}\n\n"


def clip(text: str) -> str:
    return text if len(text) <= MAX_STORED_OUTPUT else text[:MAX_STORED_OUTPUT] + tr("\n… (مقطوع)")


def settings_of(chat: Chat) -> ReplySettings:
    return ReplySettings.model_validate(chat.settings or {})


def resolve_permission(request_id: str, resolution: str) -> bool:
    """Answers a pending approval. Returns whether anything was actually waiting."""
    future = _pending.pop(request_id, None)
    if future and not future.done():
        future.set_result(resolution)
        return True
    return False


# ── Summarising ───────────────────────────────────────────────────────────────────────


def approx_tokens(text: str) -> int:
    """Rough ~4-chars-per-token estimate. Labelled as approximate everywhere it's shown."""
    return max(1, len(text) // 4)


# A summary's output room. A reasoning model thinks before it writes, and at the old 700
# tokens it thought the whole budget away and the summary came back empty. The prompt
# keeps the summary itself short; this is room to get there.
SUMMARY_ROOM = 8_000
# One message in a transcript keeps at most this many characters from each end.
SUMMARY_MESSAGE_CHARS = 2_000


def _transcript_lines(messages: list[ChatMessage]) -> list[str]:
    lines = []
    for m in messages:
        who = "المستخدم" if m.role == "user" else "المساعد"
        # A design reply's HTML is the page, not the conversation: a mention is enough.
        body = squeeze(without_html(m.content or ""), SUMMARY_MESSAGE_CHARS)
        for a in m.attachments or []:
            body += f"\n[مرفق: {a.get('name', '')}]"
        lines.append(f"{who}: {body}".strip())
    return lines


def transcript_of(messages: list[ChatMessage]) -> str:
    return "\n\n".join(_transcript_lines(messages))


def unsummarized(chat: Chat, messages: list[ChatMessage]) -> list[ChatMessage]:
    """The messages after the chat's summary — the ones it doesn't cover yet."""
    if not chat.summary_until:
        return list(messages)
    cut = next((i for i, m in enumerate(messages) if m.id == chat.summary_until), -1)
    return list(messages[cut + 1 :])


async def _fold_into(llm: LlmProvider, summary: str, lines: list[str]) -> str:
    """Folds the transcript into the running summary, a window-sized piece at a time, so a
    model with a small window can summarise a chat far longer than it can read at once."""
    window = getattr(llm, "context_window", None) or UNKNOWN_WINDOW
    room = min(SUMMARY_ROOM, int(window * 0.4))
    fixed = context_tokens(SUMMARY_PROMPT) + room + 200
    pending = list(lines)
    while pending:
        budget = max(400, window - fixed - context_tokens(summary))
        piece: list[str] = []
        used = 0
        while pending:
            line = pending[0]
            size = context_tokens(line)
            if piece and used + size > budget:
                break
            if not piece and size > budget:
                # One message bigger than the whole piece: its head and tail will do.
                line = squeeze(line, max(200, budget))
                size = context_tokens(line)
            piece.append(line)
            used += size
            pending.pop(0)
        body = "\n\n".join(piece)
        if summary:
            body = f"ملخص سابق للمحادثة:\n{summary}\n\nوبعدها صار:\n{body}"
        summary = await llm.complete(
            [{"role": "system", "content": SUMMARY_PROMPT}, {"role": "user", "content": body}],
            max_tokens=room,
        )
        if not summary:
            return ""
    return summary


async def summarize(chat: Chat, messages: list[ChatMessage], llm: LlmProvider, keep: int) -> dict[str, Any]:
    """Folds the messages the summary doesn't cover yet, except the last `keep`, into
    chat.summary. Returns a report."""
    fresh = unsummarized(chat, messages)
    older = fresh[: max(0, len(fresh) - keep)] if keep else fresh
    if not older:
        raise ChatError(tr("المحادثة قصيرة، ما في شي يستاهل التلخيص."))

    lines = _transcript_lines(older)
    # Folding a chat is a chore, not a conversation: it runs on the helper model when the
    # user picked one, so a long history isn't summarised at the expensive model's price.
    # If that one comes back with nothing, the chat's own model gets a go.
    helper = await helper_llm(None)
    summary, failure = "", None
    for candidate in [m for m in (helper, llm) if m is not None]:
        try:
            summary = await _fold_into(candidate, chat.summary or "", lines)
        except Exception as exc:  # noqa: BLE001 - try the next model; reported if all fail
            failure = exc
            continue
        if summary:
            break
    if not summary:
        if failure is not None:
            raise failure
        raise ChatError(tr("النموذج رجّع ملخص فاضي."), status=502)

    before = approx_tokens("\n\n".join(lines)) + (approx_tokens(chat.summary) if chat.summary else 0)
    chat.summary = summary
    chat.summary_until = older[-1].id
    return {
        "summary": summary,
        "folded_messages": len(older),
        "approx_tokens_before": before,
        "approx_tokens_after": approx_tokens(summary),
    }


def work_max_tokens(model: LlmModel) -> int | None:
    """Output room for a turn whose work is in its tool calls (a motion chat writes scenes as
    JSON patches): the model's own output limit, not the reply-length cap — a reasoning
    model at 1,500 tokens thinks, starts the patch, and is cut off before the call is whole."""
    import litellm

    from rafiq_agent.llm.base import litellm_model_string

    if is_local(model.provider):
        # litellm would ask the local server over HTTP on every message; its window
        # (core/local.py) already bounds the reply.
        return None
    try:
        info = litellm.get_model_info(model=litellm_model_string(model.provider, model.model_id))
        limit = info.get("max_output_tokens") or info.get("max_tokens")
    except Exception:  # noqa: BLE001 - unknown to litellm: the provider's own default applies
        return None
    # More than the window has left is never asked for: each request is trimmed to fit
    # (core/context.py), so a big model can write a big design in one go.
    return min(int(limit), 64_000) if limit else None


def _tools_done(parts: list[dict[str, Any]] | None) -> str:
    """A motion turn's tool steps in a few lines: which tool, on what, and how it went."""
    steps = [p for p in parts or [] if p.get("kind") == "tool"]
    if not steps:
        return ""
    lines = []
    for p in steps[-30:]:
        args = json.dumps(p.get("args") or {}, ensure_ascii=False)
        if len(args) > 160:
            args = args[:160] + "…"
        out = str(p.get("output") or "").strip().replace("\n", " ")
        lines.append(f"- {p.get('tool')} {args} → {'ok' if p.get('ok', True) else 'failed'}: {out[:200]}")
    return "(what I did last turn)\n" + "\n".join(lines)


def provider_for(model: LlmModel, reply: ReplySettings, fallback: LlmModel | None = None, *, work: bool = False) -> LlmProvider:
    provider = llm_for(
        model,
        temperature=reply.temperature,
        max_tokens=work_max_tokens(model) if work else LENGTH_MAX_TOKENS.get(reply.length),
        # Ollama gets no "off": a thinking-only model (Qwen 3) told not to think writes its
        # thinking into the answer instead, twice as long. Its thinking is just not shown.
        reasoning_effort=reply.reasoning_effort if model.provider == "ollama" else ("none" if not reply.reasoning else reply.reasoning_effort),
        fallback=fallback,
    )
    _hide_reasoning(provider, not reply.reasoning)
    return provider


def _hide_reasoning(provider: Any, hide: bool) -> None:
    """Sets it on the provider that streams, through the retry wrapper and its fallback."""
    if provider is None:
        return
    provider.hide_reasoning = hide
    fields = getattr(provider, "__dict__", {})
    for inner in (fields.get("inner"), fields.get("fallback")):
        _hide_reasoning(inner, hide)


async def fallback_of(session: Any, model: LlmModel) -> LlmModel | None:
    return await session.get(LlmModel, model.fallback_model_id) if model.fallback_model_id else None


KNOWLEDGE_NOTE = (
    "The user has a knowledge folder of their own documents. For a question those documents might answer, call "
    "knowledge_search before answering, answer only from the passages it returns, and cite each fact by its number, "
    "like [1]. If the passages don't contain the answer, say so instead of answering from memory."
)
KB_REDO = (
    "(from Rafiq) You answered from the agent's knowledge base without citing it. Write the answer again and put "
    "the ID of the passage each fact came from after it, like [kb-0123456789]. If the passages don't answer the "
    "question, say the knowledge base doesn't have enough evidence instead."
)
KB_UNKNOWN = (
    "(from Rafiq) These citation IDs weren't returned by knowledge_base_search in this reply: {0}. Write the answer "
    "again citing only IDs the search returned, exactly as given."
)
KNOWLEDGE_REDO = (
    "(from Rafiq) You used passages from the user's documents but didn't say where the facts came from. Write the "
    "answer again and cite each fact by its passage number, like [1]."
)


# ── Persisting a reply ────────────────────────────────────────────────────────────────


async def save_assistant(
    chat_id: str,
    content: str,
    reasoning: str,
    parts: list[dict[str, Any]],
    model_id: str,
    spent: dict[str, Any] | None = None,
) -> ChatMessageOut | None:
    """Stores the reply and, for a design chat, keeps the design's preview and spec in step.
    None when the chat was deleted while its reply was being written."""
    async with SessionLocal() as session:
        chat = await session.get(Chat, chat_id)
        if chat is None:
            return None
        message = ChatMessage(
            chat_id=chat_id,
            role="assistant",
            content=content,
            reasoning=reasoning or None,
            parts=parts or None,
            model_id=model_id,
            usage=spent,
        )
        session.add(message)
        chat.updated_at = now()
        if chat.mode == "design":
            await _sync_design(session, chat_id, content)
        await session.commit()
        await session.refresh(message)
        return ChatMessageOut.model_validate(message)


async def _sync_design(session: Any, chat_id: str, content: str) -> None:
    from sqlalchemy import select

    row = await session.execute(select(Design).where(Design.chat_id == chat_id))
    design = row.scalar_one_or_none()
    if not design:
        return
    fresh = extract_previews(content, design.title)
    if fresh:
        files = merge_files(design.files, fresh)
        # Each document keeps its own file on disk, named after it.
        for item in files:
            if any(item["name"] == f["name"] for f in fresh):
                path = save_preview(design.working_dir, item["name"], item["html"])
                if path:
                    item["path"] = path
        design.files = files
        design.preview_html = fresh[-1]["html"]
        design.status = "ready"
        last = next((f for f in files if f["name"] == fresh[-1]["name"]), None)
        if last and last.get("path"):
            design.saved_path = last["path"]
    spec = strip_preview(content)
    if spec:
        design.spec = spec
    design.updated_at = now()


# ── One turn ──────────────────────────────────────────────────────────────────────────


class ChatTurn:
    """One user message and the reply it produces.

    Built in stages so each is readable on its own: `prepare()` touches the database,
    `_build_context()` decides what the model sees, `start()` runs the loop in the
    background, and `subscribe()` streams its events as SSE lines — from the beginning, so a
    page that reopens the chat mid-reply catches up. Closing a stream never stops the reply;
    only `stop()` does.
    """

    def __init__(
        self, chat_id: str, content: str, model_id: str, attachment_ids: list[str], no_route: bool = False, ask_every_step: bool = False
    ) -> None:
        self.no_route = no_route
        # Asked for this reply (the terminal's ask mode): steps the settings let run ask too.
        # A step the user denied stays denied.
        self.ask_every_step = ask_every_step
        # The model the user picked, when the smart route sent this message to the cheap one.
        self.routed: dict[str, Any] | None = None
        self.knowledge_found = False
        # The agent's knowledge base (core/agent_knowledge.py): the agent is the one the user
        # picked, even when the smart route answers with another model.
        self.agent_id = model_id
        self.kb_passages: dict[str, dict[str, Any]] = {}
        self.kb_asked_to_cite = False
        self.chat_id = chat_id
        self.content = content.strip()
        self.model_id = model_id
        self.attachment_ids = attachment_ids

        self.parts: list[dict[str, Any]] = []
        self.reasoning = ""
        self.events: list[dict[str, Any]] = []
        self.listeners: set[asyncio.Queue[dict[str, Any] | None]] = set()
        self.ended = False
        self.saved = False
        self.began = time.monotonic()
        self.worker: asyncio.Task | None = None
        # Asked to stop. Kept as a flag as well as a cancel, because the stop can land in
        # the moment between claiming the chat and the worker existing.
        self.stopped = False
        self.created_task_ids: list[str] = []
        self.native_tools: frozenset[str] = frozenset()

    async def prepare(self) -> None:
        """Claims the chat for this reply, then validates and stores the user's message."""
        if self.chat_id in _turns:
            raise ChatError(tr("في رد لسا عم ينكتب بهالمحادثة — استنى يخلص أو وقّفه."), status=409)
        _turns[self.chat_id] = self
        try:
            await self._prepare()
        except BaseException:
            if _turns.get(self.chat_id) is self:
                del _turns[self.chat_id]
            raise

    async def _prepare(self) -> None:
        if not self.content and not self.attachment_ids:
            raise ChatError(tr("الرسالة فاضية"))

        try:
            self.new_attachments = await load_attachments(self.attachment_ids)
        except AttachmentError as exc:
            raise ChatError(str(exc)) from exc

        async with SessionLocal() as session:
            from sqlalchemy import select
            from sqlalchemy.orm import selectinload

            result = await session.execute(
                select(Chat).where(Chat.id == self.chat_id).options(selectinload(Chat.messages))
            )
            chat = result.scalar_one_or_none()
            if not chat:
                raise ChatError("chat not found", status=404)
            model = await session.get(LlmModel, self.model_id)
            if not model:
                raise ChatError("model not found", status=404)

            self.reply = settings_of(chat)
            picked = model
            self.agent_id = picked.id
            model = await self._route(session, chat, picked)
            # The model's whole output room, in every chat: a reply-length cap of 1,500 tokens
            # cut a reasoning model off mid-file (a multi-page design) and the turn came back
            # empty. How long the *answer* should be is said in the instructions instead.
            # A routed question that the cheap model can't answer falls to the one the user picked.
            backup = picked if model is not picked else await fallback_of(session, model)
            self.llm = provider_for(model, self.reply, backup, work=True)
            # A model on this computer reads its prompt slowly and has a small window: it
            # starts from the lean tools (core/fit.py).
            self.local = is_local(model.provider)
            self.provider = model.provider
            self.base_url = model.base_url

            # Only what the summary doesn't cover yet: the summary stands in for the rest.
            past = unsummarized(chat, chat.messages)
            # A design chat's documents travel once, as they are now, with the newest message.
            self.design_files: list[dict[str, Any]] = []
            # an app board: its answers are checked, and it gets no file tools (core/designs.py)
            self.design_board = False
            if chat.mode == "design":
                row = (await session.execute(select(Design).where(Design.chat_id == chat.id))).scalar_one_or_none()
                if row is not None:
                    from rafiq_agent.core.designs import is_board

                    self.design_board = is_board(row.brief)
                    self.design_files = [f for f in row.files or [] if f.get("html")] or (
                        [{"name": row.title, "html": row.preview_html}] if row.preview_html else []
                    )
            # A long stretch is folded sooner on a model that reads less at once — measured
            # on what would actually be sent.
            window = getattr(self.llm, "context_window", None)
            limit = min(AUTO_SUMMARIZE_TOKENS, int(window * 0.4)) if isinstance(window, int) else AUTO_SUMMARIZE_TOKENS
            sent = self._replies(past, chat.mode == "design")
            heavy = sum(context_tokens(text) for text in sent) > limit
            # Whether this turn owes the chat a fold. The fold itself is a model call, so
            # it happens in the worker (`_fold`) — here it would hold up the reply before
            # the page even has a stream to watch.
            self.fold = bool(self.reply.auto_summarize and past and (len(past) > AUTO_SUMMARIZE_AFTER or heavy))

            if not past and chat.title in all_translations(DEFAULT_TITLE):
                first_line = self.content.splitlines()[0] if self.content else self.new_attachments[0].name
                chat.title = first_line[:60]
            chat.model_id = picked.id
            chat.updated_at = now()
            # Writing in an archived chat means it's in use again: back to the list.
            chat.archived_at = None

            user_message = ChatMessage(
                chat_id=chat.id,
                role="user",
                content=self.content,
                attachments=[meta(a) for a in self.new_attachments] or None,
            )
            session.add(user_message)
            await session.commit()
            await session.refresh(user_message)

            self.past = past
            self.summary = chat.summary
            self.user_out = ChatMessageOut.model_validate(user_message)
            self.title = chat.title
            self.working_dir = chat.working_dir
            self.workspace_id = chat.workspace_id
            self.supports_tools = model.supports_tools
            # Tools this model already has of its own — Rafiq won't offer a second one.
            self.native_tools = native_tools(model.provider, model.model_id)
            self.design_mode = chat.mode == "design"
            self.motion_mode = chat.mode == "motion"
            # A strong model directs a motion video its own way; a weaker one gets the guides.
            from rafiq_agent.motion.tiers import guided

            self.motion_guided = guided(model.provider, model.model_id)

    async def _route(self, session: Any, chat: Chat, picked: LlmModel) -> LlmModel:
        """The smart route: the cheap model when this is a simple question and it's switched
        on; otherwise the model the user picked. Says so in the reply either way it goes."""
        from rafiq_agent.core.agent_runtime import load_settings
        from rafiq_agent.llm.router import is_simple, used_tools

        settings = await load_settings()
        if self.no_route or not settings.smart_route or not settings.cheap_model_id or settings.cheap_model_id == picked.id:
            return picked
        replies = [m for m in chat.messages if m.role == "assistant"]
        simple = is_simple(
            self.content,
            attachments=len(self.attachment_ids),
            used_tools_last=bool(replies) and used_tools(replies[-1]),
            has_folder=bool(chat.working_dir),
            mode=chat.mode,
        )
        cheap = await session.get(LlmModel, settings.cheap_model_id) if simple else None
        if cheap is None or cheap.verify_ok is False:
            return picked
        self.model_id = cheap.id
        self.routed = {"kind": "routed", "from_id": picked.id, "from_name": picked.name, "to_id": cheap.id, "to_name": cheap.name}
        self.parts.append(self.routed)
        return cheap

    def _source_check(self, text: str) -> str | None:
        """A reply built on the knowledge folder has to say where each fact came from, and a
        citation has to point at a passage this reply actually retrieved."""
        if self.knowledge_found and not re.search(r"\[\d+\]", text):
            return KNOWLEDGE_REDO
        if self.kb_passages:
            from rafiq_agent.core.agent_knowledge import CITATION

            cited = set(CITATION.findall(text))
            unknown = sorted(cited - set(self.kb_passages))
            if unknown:
                return KB_UNKNOWN.format(", ".join(unknown))
            if not cited and not self.kb_asked_to_cite:
                # Once: a reply that says the passages don't answer it may rightly cite nothing.
                self.kb_asked_to_cite = True
                return KB_REDO
        return None

    async def _on_kb_found(self, found: Any) -> None:
        """Keeps the passages this reply may cite, and says where their text went."""
        for passage in found.passages:
            self.kb_passages[passage.id] = passage.meta()
        part = next((p for p in self.parts if p.get("kind") == "citations"), None)
        if part is None:
            part = {"kind": "citations", "agent_id": self.agent_id, "items": []}
            self.parts.append(part)
        part["items"] = list(self.kb_passages.values())
        # The excerpts go to the chat model to write the answer; on a local one they stay here.
        part["sent_to"] = None if getattr(self, "local", False) else getattr(self, "provider", None)
        # The question itself went to the embedding provider to search by meaning.
        part["embedded_with"] = found.embedder if found.embedder and not found.embedder_local else None
        # The smarter order read the best passages with another model, maybe elsewhere.
        part["ranked_by"] = found.reranker_provider
        self._emit({"type": "citations", "part": part})

    async def _fold(self) -> None:
        """Fold the older turns into the chat's summary, if this turn owes one. A failed
        fold must never cost the message: the turn just carries the history it already had."""
        if not self.fold:
            return
        from sqlalchemy import select
        from sqlalchemy.orm import selectinload

        async with SessionLocal() as session:
            result = await session.execute(
                select(Chat).where(Chat.id == self.chat_id).options(selectinload(Chat.messages))
            )
            chat = result.scalar_one_or_none()
            if chat is None:
                return
            # Everything except the message this turn is answering.
            older = [m for m in chat.messages if m.id != self.user_out.id]
            with contextlib.suppress(Exception):
                await summarize(chat, older, self.llm, AUTO_SUMMARIZE_KEEP)
                await session.commit()
                self.summary = chat.summary
                self.past = unsummarized(chat, older)

    async def _history(self) -> list[dict[str, Any]]:
        vision = supports_vision(self.llm.model)
        ids = [a["id"] for m in self.past for a in (m.attachments or [])]
        try:
            by_id = {a.id: a for a in await load_attachments(ids)}
        except AttachmentError:
            by_id = {}

        described = await describe_attachments(list(by_id.values())) if vision is False else {}
        replies = self._replies(self.past, getattr(self, "design_mode", False))
        notes_root = notes_mod.notes_root(self.settings.notes_dir)
        history: list[dict[str, Any]] = []
        for m, reply in zip(self.past, replies, strict=True):
            if m.role == "user":
                files = [by_id[a["id"]] for a in (m.attachments or []) if a["id"] in by_id]
                text = notes_mod.with_mentions(m.content, notes_root)
                history.append({"role": "user", "content": build_user_content(text, files, vision, described)})
            elif getattr(self, "motion_mode", False) and (done := _tools_done(m.parts)):
                # The scene itself is in the project note; this is what the model already
                # looked up and changed, so a «continue» picks up instead of starting over.
                history.append({"role": "assistant", "content": f"{m.content}\n\n{done}".strip()})
            elif reply:
                history.append({"role": "assistant", "content": reply})
        return history

    def _replies(self, messages: list[ChatMessage], design: bool) -> list[str]:
        """Each message's text as the model gets it. In a design chat, no reply carries its
        HTML: the current documents go with the newest message instead (or, before the
        design has any, each document's newest copy stays where it was written)."""
        replies = [m.content or "" for m in messages]
        if not design:
            return replies
        if getattr(self, "design_files", None):
            return [mention_documents(r, "design") if m.role == "assistant" else r for m, r in zip(messages, replies, strict=True)]
        return keep_newest_versions(replies, "design")

    def _system_prompt(self) -> str:
        if getattr(self, "motion_mode", False):
            from rafiq_agent.core.motion import system_prompt

            system = system_prompt(getattr(self, "motion_guided", True))
        else:
            system = DESIGN_SYSTEM_PROMPT if self.design_mode else CHAT_SYSTEM_PROMPT
            if self.design_mode:
                # the guide, the process and a finished page: a first design at the bar
                from rafiq_agent.core.designs import design_guide_note

                system += f"\n\n{design_guide_note()}"
        for note in (LENGTH_NOTES.get(self.reply.length, ""), LANGUAGE_NOTES.get(self.reply.language, "")):
            if note:
                system += f" {note}"
        if self.summary:
            system += (
                f"\n\nملخص اللي صار قبل بهالمحادثة (الرسائل القديمة انطوت لتوفير التوكنز):\n{self.summary}"
            )
        return system

    def _groups(self) -> frozenset[str]:
        """Which tool families this turn is allowed to describe to the model. Every family
        left out is a schema nobody pays for (see docs/TOKENS.md)."""
        if self.reply.economy or not self.reply.tools:
            return frozenset()
        groups = {"files", "web", "issues", "skills", "desktop"}
        if self.reply.browser:
            groups.add("browser")
        if self.reply.mcp:
            groups.add("mcp")
        if getattr(self, "local", False):
            groups &= LEAN_GROUPS
        return frozenset(groups)

    async def _tools(self, system: str) -> tuple[ToolRegistry, str]:
        """The tools this turn gets, plus the notes that explain them to the model."""
        if self.working_dir and (notes := project_instructions(self.working_dir)):
            system += f"\n\n{notes}"
        if getattr(self, "motion_mode", False):
            return await self._motion_tools(system)
        if getattr(self, "design_board", False):
            return await self._board_tools(system)
        if self.reply.economy:
            return ToolRegistry(), f"{system}\n\n{ECONOMY_NOTE}"
        if self.supports_tools is False or not self.reply.tools:
            return ToolRegistry(), system

        # Skills are read through ordinary tool calls, so every provider can use them.
        folder = Path(self.working_dir) if self.working_dir else None
        # Tools the model brings itself — minus any the user explicitly asked Rafiq to
        # provide anyway, plus any they switched off for this chat.
        skip = set(self.native_tools)
        if self.reply.web_search is True:
            skip.discard("web_search")
        elif self.reply.web_search is False:
            skip.add("web_search")
        registry = await build_registry(
            folder, self.settings, frozenset(skip), self._groups(), source={"chat_id": self.chat_id}
        )

        # Each note is only worth sending when the tools it describes are actually there.
        names = registry.names()
        notes = []
        # A design session lives on its skills, and a user who turned the saver off asked
        # for the same thing: describe them all, not just their names.
        full_skills = self.design_mode or (not self.reply.saver and not getattr(self, "local", False))
        if any(n.startswith("skill_") for n in names) and (skills := skills_note(full_skills)):
            notes.append(skills)
        if folder is not None and "shell_run" in names:
            notes.append(f"{FOLDER_NOTE}\n{working_dir_system_note(folder)}")
        from rafiq_agent.tools.task_admin import admin_tools

        lean = getattr(self, "local", False)
        if lean:
            # The essentials only, and no task tools: see core/fit.py.
            registry.drop(LOCAL_SKIP)
        else:
            registry.register(
                CreateTasksTool(
                    await self._task_model(), self.working_dir, {"chat_id": self.chat_id}, self._on_task_created
                )
            )
            registry.register(WaitForTasksTool(lambda: list(self.created_task_ids)))
            for tool in admin_tools(await self._task_model(), self.working_dir):
                registry.register(tool)
            notes.append(TASKS_NOTE)
        if self.design_mode:
            from rafiq_agent.tools.design import DesignReviewTool, DesignSlopCheckTool

            registry.register(DesignReviewTool(self.chat_id))
            registry.register(DesignSlopCheckTool(self.chat_id))
        elif not lean:
            # Any other chat can start a design or a reel; they run in their own sessions.
            # (Not on a local model: two more schemas it reads on every message.)
            from rafiq_agent.tools.studio import DesignStartTool, MotionStartTool

            registry.register(DesignStartTool(self.model_id, self.workspace_id, self._on_studio_created))
            registry.register(MotionStartTool(self.model_id, self.workspace_id, self._on_studio_created))
            notes.append(STUDIO_NOTE)
        if any(n.startswith("issue_") for n in names):
            notes.append(ISSUES_NOTE)
        if any(n.startswith("browser_") for n in names):
            notes.append(BROWSER_NOTE)
        if any(n.startswith("mcp__") for n in names):
            notes.append(MCP_NOTE)
        if "web_fetch" in names or "web_search" in names or "web_fetch" in self.native_tools:
            notes.append(WEB_NOTE)
        # Only mention Rafiq's web tools to a model that was actually given them.
        if "web_fetch" in names:
            notes.append(RAFIQ_WEB_TOOLS_NOTE)
        if "knowledge_search" in names:
            notes.append(KNOWLEDGE_NOTE)
        from rafiq_agent.core import agent_knowledge

        if agent_knowledge.has_sources(self.agent_id):
            from rafiq_agent.tools.agent_knowledge import NOTE as KB_NOTE
            from rafiq_agent.tools.agent_knowledge import KnowledgeBaseSearchTool

            registry.register(KnowledgeBaseSearchTool(self.agent_id, self._on_kb_found))
            notes.append(KB_NOTE)
        if self.settings.memory_enabled:
            registry.register(MemorySaveTool(self.chat_id))
            notes.append(MEMORY_NOTE)
        system = system + "".join(f"\n\n{n}" for n in notes)
        # Whatever the model, the tools have to fit its window (core/fit.py).
        window = getattr(self.llm, "context_window", None)
        if isinstance(window, int) and (dropped := fit_tools(registry, system + self.content, window)):
            part = {"kind": "notice", "text": trimmed_note(dropped, window)}
            self.parts.append(part)
            self._emit({"type": "notice", "part": part})
        return registry, system

    async def _board_tools(self, system: str) -> tuple[ToolRegistry, str]:
        """An app board is drawn from the documents in the answer, so its chat can read skills,
        search the web and review its design — but not write files, run commands or reach
        anything else: there's no way around the board."""
        from rafiq_agent.tools.design import DesignReviewTool, DesignSlopCheckTool

        groups = frozenset(self._groups() | {"skills"})
        registry = await build_registry(None, self.settings, frozenset(self.native_tools), groups & {"skills", "web"})
        registry.register(DesignReviewTool(self.chat_id))
        registry.register(DesignSlopCheckTool(self.chat_id))
        notes = []
        if any(n.startswith("skill_") for n in registry.names()) and (skills := skills_note(True)):
            notes.append(skills)
        if "web_fetch" in registry.names() or "web_search" in registry.names():
            notes.append(WEB_NOTE)
        return registry, system + "".join(f"\n\n{n}" for n in notes)

    async def _motion_tools(self, system: str) -> tuple[ToolRegistry, str]:
        """A motion chat always gets its project's tools and the skill that explains them —
        without them the model can't touch the scene, whatever the chat's tool switches say."""
        from rafiq_agent.core import motion as motion_service
        from rafiq_agent.storage.models import MotionProject
        from rafiq_agent.tools.motion import motion_tools

        groups = frozenset(self._groups() | {"skills"})
        registry = await build_registry(None, self.settings, frozenset(self.native_tools), groups & {"skills", "web"})
        async with SessionLocal() as session:
            from sqlalchemy import select

            project = (
                await session.execute(select(MotionProject).where(MotionProject.chat_id == self.chat_id))
            ).scalar_one_or_none()
            if project is None:
                return registry, system
            kit = await motion_service.kit_for(session, project)
            note = motion_service.project_note(project, kit)
            project_id = project.id

        async def changed(number: int) -> None:
            self._emit({"type": "motion_changed", "project_id": project_id, "version": number})

        guided = getattr(self, "motion_guided", True)
        for tool in motion_tools(project_id, changed, getattr(self.llm, "model", None), guided=guided):
            registry.register(tool)
        # The motion skill comes with the prompt, so a turn starts working instead of reading
        # files — and a «continue» doesn't read them all again.
        notes = [motion_service.skill_note(guided), note]
        if "web_fetch" in registry.names() or "web_search" in registry.names():
            notes.append(WEB_NOTE)
        return registry, system + "".join(f"\n\n{n}" for n in notes)

    async def _task_model(self) -> str:
        """Who carries out the tasks this chat creates: the model set for tasks in Settings
        (if it still exists and works), otherwise the chat's own."""
        chosen = self.settings.task_model_id
        if chosen and chosen != self.model_id:
            async with SessionLocal() as session:
                model = await session.get(LlmModel, chosen)
            if model is not None and model.verify_ok is not False:
                return model.id
        return self.model_id

    async def _standing_notes(self) -> str:
        """What the user asked Rafiq to remember, and the workspace's own instructions."""
        notes = []
        if self.settings.memory_enabled and (memories := await memory_note()):
            notes.append(memories)
        if getattr(self, "workspace_id", None):
            from rafiq_agent.api.workspaces import workspace_note

            if note := await workspace_note(self.workspace_id):
                notes.append(note)
        if self.design_mode:
            # The identity the user built for this design comes first; without one, the
            # workspace's brand kit (the same identity as its videos), if it has one.
            from sqlalchemy import select as _select

            from rafiq_agent.core.designs import BOARD_NOTE, is_board
            from rafiq_agent.core.identity import identity_note
            from rafiq_agent.core.identity import normalize as normalize_identity
            from rafiq_agent.storage.models import Design

            async with SessionLocal() as session:
                row = (await session.execute(_select(Design).where(Design.chat_id == self.chat_id))).scalar_one_or_none()
                built = row.identity if row else None
            # an app's screens are designed as a board (every screen in a phone frame)
            if row is not None and is_board(row.brief):
                notes.append(BOARD_NOTE)
            # a site's composition, picked for it when it was made (core/art_direction.py)
            from rafiq_agent.core.art_direction import DIRECTIONS, direction_note, variants_note

            brief = row.brief if row is not None and isinstance(row.brief, dict) else {}
            if brief.get("art") in DIRECTIONS:
                notes.append(direction_note(brief["art"]))
            # variants asked for and not chosen between yet (api/designs.py ask_variants)
            if pending := [k for k in brief.get("variants") or [] if k in DIRECTIONS]:
                notes.append(variants_note(pending))
            if built:
                notes.append(identity_note(normalize_identity(built)))
                return "".join(f"\n\n{n}" for n in notes)
            from rafiq_agent.motion.brand import design_note, normalize

            kit = None
            if getattr(self, "workspace_id", None):
                from rafiq_agent.storage.models import Workspace

                async with SessionLocal() as session:
                    ws = await session.get(Workspace, self.workspace_id)
                    kit = ws.brand_kit if ws else None
            kit = kit or self.settings.brand_kit
            if kit:
                notes.append(design_note(normalize(kit)))
        return "".join(f"\n\n{n}" for n in notes)

    async def _build_context(self) -> tuple[list[dict[str, Any]], ToolRegistry]:
        history = await self._history()
        system = self._system_prompt() + await self._standing_notes()
        registry, system = await self._tools(system)
        vision = supports_vision(self.llm.model)
        described = await describe_attachments(self.new_attachments) if vision is False else {}
        text = notes_mod.with_mentions(self.content, notes_mod.notes_root(self.settings.notes_dir))
        content = build_user_content(text, self.new_attachments, vision, described)
        # The reply's language, said outright with the message (core/language.py).
        from rafiq_agent.core.language import reply_language, with_instruction
        from rafiq_agent.i18n import current_locale

        language = reply_language(self.content, current_locale(), self.reply.language)
        content = with_instruction(content, language)
        # The design as it stands rides with the newest message: last in the request, so
        # everything before it stays the same from one turn to the next (and cached).
        if getattr(self, "design_mode", False) and (design := current_documents(getattr(self, "design_files", []))):
            content = f"{design}\n\n{content}" if isinstance(content, str) else [{"type": "text", "text": design}, *content]
        messages = [
            {"role": "system", "content": system},
            *history,
            {"role": "user", "content": content},
        ]
        return messages, registry

    # ── Loop callbacks: each one updates the stored parts and emits an event ──────────

    def _find_part(self, part_id: str) -> dict[str, Any] | None:
        return next((p for p in self.parts if p.get("id") == part_id), None)

    def _emit(self, item: dict[str, Any]) -> None:
        """Records an event and hands it to every page watching this reply. Words are kept
        in larger pieces, so opening the chat again replays a page, not every token of it."""
        last = self.events[-1] if self.events else None
        if last is not None and _joins(last, item) and len(last["text"]) < REPLAY_CHUNK:
            self.events[-1] = {"type": item["type"], "text": last["text"] + item["text"]}
        else:
            self.events.append(item)
        for listener in self.listeners:
            listener.put_nowait(item)

    async def _on_task_created(self, task: Task) -> None:
        self.created_task_ids.append(task.id)
        self.parts.append({"kind": "task", "task_id": task.id, "title": task.title})
        self._emit({"type": "task_created", "task": {"id": task.id, "title": task.title, "status": task.status}})

    async def _on_studio_created(self, kind: str, item_id: str, chat_id: str, title: str) -> None:
        """A design or motion project started from this chat: a card for it."""
        part = {"kind": "studio", "studio": kind, "id": item_id, "chat_id": chat_id, "title": title}
        self.parts.append(part)
        self._emit({"type": "studio_created", "item": {k: v for k, v in part.items() if k != "kind"}})

    async def _on_text_delta(self, text: str) -> None:
        # A motion chat never shows code: the video is built with the engine (core/motion.py).
        if (code := getattr(self, "code_filter", None)) is not None:
            text = code.feed(text)
            if not text:
                return
        self._show_text(text)

    async def _on_turn_text(self, _text: str) -> None:
        if (code := getattr(self, "code_filter", None)) is not None and (rest := code.end_step()):
            self._show_text(rest)

    def _board_check(self, text: str) -> str | None:
        from rafiq_agent.core.designs import board_reply_check

        return board_reply_check(text, bool(getattr(self, "design_files", [])))

    async def _on_redo(self, _text: str) -> None:
        """The step's answer was refused (core/loop.py `check_reply`): what it showed goes."""
        shown = getattr(self, "step_shown", "")
        self.step_shown = ""
        if not shown or not self.parts or self.parts[-1]["kind"] != "text":
            return
        last = self.parts[-1]
        if last["text"].endswith(shown):
            last["text"] = last["text"][: len(last["text"]) - len(shown)]
            if not last["text"]:
                self.parts.pop()
            self._emit({"type": "retract", "text": shown})

    def _show_text(self, text: str) -> None:
        self.step_shown = getattr(self, "step_shown", "") + text
        if self.parts and self.parts[-1]["kind"] == "text":
            self.parts[-1]["text"] += text
        else:
            self.parts.append({"kind": "text", "text": text})
        self._emit({"type": "delta", "text": text})

    async def _on_reasoning_delta(self, text: str) -> None:
        self.reasoning += text
        self._emit({"type": "reasoning", "text": text})

    async def _on_tool_call(self, call_id: str, name: str, _category: str, args: dict[str, Any]) -> None:
        self.step_shown = ""
        if name in TASK_TOOLS:
            return  # shown as task cards instead of a raw tool step
        self.parts.append({"kind": "tool", "id": call_id, "tool": name, "args": args})
        self._emit({"type": "tool_call", "id": call_id, "tool": name, "args": args})

    async def _on_tool_result(self, call_id: str, name: str, ok: bool, output: str) -> None:
        if name == "knowledge_search" and ok and output.startswith("["):
            self.knowledge_found = True
        if name in TASK_TOOLS and ok:
            return
        part = self._find_part(call_id)
        if part is None:  # denied before running — no tool_call part exists yet
            part = {"kind": "tool", "id": call_id, "tool": name, "args": {}}
            self.parts.append(part)
            self._emit({"type": "tool_call", "id": call_id, "tool": name, "args": {}})
        part.update(ok=ok, output=clip(output))
        made = {"file": part["file"]} if "file" in part else {}
        self._emit({"type": "tool_result", "id": call_id, "ok": ok, "output": clip(output), **made})

    async def _on_preparing(self, name: str, path: str | None) -> None:
        if name not in TASK_TOOLS:
            self._emit({"type": "preparing", "tool": name, **({"path": path} if path else {}), **({} if self.working_dir else {"loose": True})})

    async def _on_file(self, call_id: str, target: Path) -> None:
        """The step wrote a file: kept with it, so the reply can offer it to the user."""
        part = self._find_part(call_id)
        if part is None:
            return
        # No folder of its own: the file is in Rafiq's documents, so the card is how it's reached.
        home = Path(self.working_dir) if self.working_dir else workspace_root() / "documents"
        try:
            path = target.resolve().relative_to(home.resolve()).as_posix()
            size = target.stat().st_size
        except (OSError, ValueError):
            return
        part["file"] = {"dir": str(home), "path": path, "size": size, **({} if self.working_dir else {"loose": True})}

    async def _permit(
        self, name: str, category: str, args: dict[str, Any], preview: str | None = None
    ) -> bool:
        decision = policy_decision(
            name, category, self.settings.permissions, sandboxed=sandbox.auto_approves(self.settings)
        )
        if decision == "allow" and self.ask_every_step:
            decision = "ask"
        if decision != "ask":
            return decision == "allow"

        request_id = uuid.uuid4().hex[:12]
        call: dict[str, Any] = {"tool": name, "category": category, "args": args}
        if preview:
            call["preview"] = preview
        if self.settings.smart_approvals and not self.ask_every_step and reviewer.reviewable(name, permission_key(name)):
            # A second model reads the step against what the user asked (core/reviewer.py).
            verdict = await reviewer.review(name, args, preview, self.content, self.model_id)
            if verdict.verdict == "safe":
                call["review"] = verdict.reason
                self.parts.append({"kind": "permission", "id": request_id, "call": call, "resolution": "reviewed"})
                self._emit({"type": "permission", "id": request_id, "call": call})
                self._emit({"type": "permission_resolved", "id": request_id, "resolution": "reviewed"})
                return True
            if verdict.reason:
                call["review"] = verdict.reason
        self.parts.append({"kind": "permission", "id": request_id, "call": call, "resolution": "pending"})
        future: asyncio.Future[str] = asyncio.get_running_loop().create_future()
        _pending[request_id] = future
        _pending_by_chat.setdefault(self.chat_id, set()).add(request_id)
        self._emit({"type": "permission", "id": request_id, "call": call})
        try:
            resolution = await future
        finally:
            _pending_by_chat.get(self.chat_id, set()).discard(request_id)
        if resolution == "always":
            await allow_always(name, self.settings.permissions)
            resolution = "approved"
        part = self._find_part(request_id)
        if part:
            part["resolution"] = resolution
        self._emit({"type": "permission_resolved", "id": request_id, "resolution": resolution})
        return resolution == "approved"

    # ── Running ──────────────────────────────────────────────────────────────────────

    def _usage(self, spent: Any) -> dict[str, Any] | None:
        """What this reply cost, so the number is in front of the person who pays it."""
        total = spent.total()
        if not total:
            return None
        # How full the model's window is now: the last call read the whole conversation
        # and added its answer — what the next message starts from.
        last = spent.calls[-1] if spent.calls else None
        window = getattr(self.llm, "context_window", None)
        return {
            "prompt_tokens": total.prompt_tokens,
            "completion_tokens": total.completion_tokens,
            "cached_tokens": total.cached_tokens,
            "cost_usd": round(total.cost_usd, 6),
            "context_tokens": (last.prompt_tokens + last.completion_tokens) if last else None,
            "context_window": window if isinstance(window, int) else None,
            # How fast the model wrote, and how long it took to start (reading the prompt).
            "tokens_per_second": spent.tokens_per_second(),
            "first_token_seconds": round(total.first_token, 2) if total.first_token is not None else None,
        }

    def _on_retry(self, attempt: int) -> None:
        """The provider stumbled and is being asked again: said, so the wait isn't a mystery."""
        self._emit({"type": "retrying", "attempt": attempt})

    async def _finish(self, content: str, parts: list[dict[str, Any]], spent: dict[str, Any] | None = None) -> None:
        """Saves the reply and closes the stream with it. A reply with nothing in it (or whose
        chat was deleted meanwhile) isn't kept: the stream just ends."""
        self.saved = True
        saved = None
        if content or parts or self.reasoning:
            # How long it took and whether it was stopped stay with it, whatever it cost.
            took = {"seconds": round(time.monotonic() - self.began, 1), **({"stopped": True} if self.stopped else {})}
            saved = await save_assistant(self.chat_id, content, self.reasoning, parts, self.model_id, {**(spent or {}), **took})
        if saved is None:
            self._emit({"type": "stopped"})
            return
        if spent:
            self._emit({"type": "usage", **spent})
        self._emit({"type": "done", "message": saved.model_dump()})

    def _text_so_far(self) -> str:
        return "".join(p.get("text", "") for p in self.parts if p["kind"] == "text")

    async def _start_ollama(self) -> None:
        """Ollama isn't running: start it (core/local_model.py) and say so in the reply."""
        from rafiq_agent.core.local_model import ensure_running

        outcome = await ensure_running(getattr(self, "base_url", None))
        if outcome == "started":
            part = {"kind": "notice", "text": tr("Ollama ما كان شغّال، فشغّلته.")}
            self.parts.append(part)
            self._emit({"type": "notice", "part": part})

    async def _run(self, messages: list[dict[str, Any]], registry: ToolRegistry) -> None:
        from rafiq_agent.core.motion import CodeFilter, engine_only

        motion = getattr(self, "motion_mode", False)
        self.code_filter = CodeFilter() if motion else None
        # Everything this turn spends is counted against the chat (see llm/usage.py).
        usage.scope("chat", self.chat_id, self.model_id, getattr(self, "workspace_id", None)).apply()
        spent = usage.collect()
        spent.__enter__()
        if hasattr(self.llm, "on_retry"):
            self.llm.on_retry = self._on_retry
        try:
            if self.routed:
                self._emit({"type": "routed", "part": self.routed})
            if getattr(self, "provider", None) == "ollama":
                await self._start_ollama()
            cap_limit = self.reply.cost_cap_usd if self.reply.cost_cap_usd is not None else self.settings.chat_cost_cap_usd
            cap = usage.SpendCap(cap_limit, await usage.spent_on("chat", self.chat_id) if cap_limit else 0.0, spent)

            async def spend_gate() -> bool:
                return await cap.gate(self._permit)

            result = await run_agent_loop(
                self.llm,
                messages,
                registry,
                LoopCallbacks(
                    permit=self._permit,
                    on_text_delta=self._on_text_delta,
                    on_reasoning_delta=self._on_reasoning_delta,
                    on_turn_text=self._on_turn_text,
                    on_tool_call=self._on_tool_call,
                    on_tool_result=self._on_tool_result,
                    on_preparing=self._on_preparing,
                    on_file=self._on_file,
                    on_redo=self._on_redo,
                    spend_gate=spend_gate,
                ),
                max_iterations=MOTION_TURN_ITERATIONS if motion else MAX_TURN_ITERATIONS,
                check_reply=engine_only if motion else self._board_check if getattr(self, "design_board", False) else self._source_check,
            )
            if result.status == "capped":
                self._emit({"type": "error", "message": tr("وقفت عند حد المصروف لهالمحادثة ({0}$). غيّره من /إعدادات إذا بدك تكمّل.", f"{cap.limit:g}")})
            if result.status == "cut":
                self._emit(
                    {
                        "type": "error",
                        "message": tr(
                            "الموديل وصل لأقصى طول بيقدر يكتبه بمرة وحدة، حتى بعد ما طلبت منه يقسّم الشغل. "
                            "اطلب منه أجزاء أصغر (صفحة صفحة مثلاً) أو جرّب موديل بيكتب ردود أطول."
                        ),
                    }
                )
            if result.status == "empty":
                # The model ended its turn without writing anything — say so instead of
                # leaving the UI on a spinner forever.
                self._emit(
                    {
                        "type": "error",
                        "message": tr(
                            "النموذج رجّع رد فاضي. جرّب ابعت «أكمل» أو بدّل النموذج — بعض النماذج بتقصّر لما يوصلها سياق كبير."
                        ),
                    }
                )
            if result.status == "max_iterations":
                # Out of steps, not out of work: say so, with a way to go on.
                part = {
                    "kind": "notice",
                    "text": tr("وصلت لحد الخطوات بالرد الواحد، والشغل لسا ما خلص."),
                    "action": "continue",
                }
                self.parts.append(part)
                self._emit({"type": "notice", "part": part})
            self.reasoning = result.reasoning or self.reasoning
            await self._finish(result.text, self.parts, self._usage(spent))
        except asyncio.CancelledError:
            # Stopped (by the user, or the app closing): keep whatever was produced, so the
            # history stays honest. The stop was asked for, so it ends the reply quietly.
            await self._save_partial(self._usage(spent))
        except Exception as exc:  # noqa: BLE001 - provider failures are reported in-stream
            self._emit({"type": "error", **error_event(exc, getattr(self.llm, "model", None))})
            # What arrived is kept, and goes out as the saved message: the page then knows it
            # by its real id (to star it, to try again).
            await self._finish(self._text_so_far(), self._settled_parts(), self._usage(spent))
        finally:
            spent.__exit__(None, None, None)
            await registry.aclose()  # the turn's browser tab, its hold on the desktop
            self._end()

    async def _save_partial(self, spent: dict[str, Any] | None = None) -> None:
        if self.saved:
            return
        await asyncio.shield(self._finish(self._text_so_far(), self._settled_parts(), spent))

    def _settled_parts(self) -> list[dict[str, Any]]:
        """The parts of a reply cut short: an approval nobody answered counts as refused."""
        return [
            {**p, "resolution": "denied"} if p["kind"] == "permission" and p.get("resolution") == "pending" else p
            for p in self.parts
        ]

    def _end(self) -> None:
        self.ended = True
        for listener in self.listeners:
            listener.put_nowait(None)
        if _turns.get(self.chat_id) is self:
            del _turns[self.chat_id]

    def _release_pending(self) -> None:
        """The reply was stopped: treat open approvals as denied."""
        for request_id in list(_pending_by_chat.pop(self.chat_id, set())):
            future = _pending.pop(request_id, None)
            if future and not future.done():
                future.set_result("denied")

    def stop(self) -> None:
        self._release_pending()
        self.stopped = True
        if self.worker is not None and not self.worker.done():
            self.worker.cancel()

    async def start(self) -> None:
        """Starts the reply and returns — it does not wait for it to be ready to talk.

        Deciding what the model sees is not instant: the tool schemas are assembled, and an
        MCP server that isn't up yet is connected. Doing that here meant the request didn't
        answer, the page had no stream, and `stop()` had no task to cancel — press the
        button and nothing happened until the model finally started thinking. So the worker
        is created first and does that work as its own first step.
        """
        self._emit({"type": "start", "user_message": self.user_out.model_dump(), "title": self.title})
        self.worker = asyncio.create_task(self._work())
        self.worker.add_done_callback(self._on_worker_done)

    async def _work(self) -> None:
        """Get ready, then reply. Both halves are cancellable, which is the point."""
        if self.stopped:  # stopped while the message was still being stored
            return
        try:
            self.settings = await load_settings()
            await self._fold()
            messages, registry = await self._build_context()
        except asyncio.CancelledError:
            raise  # `_on_worker_done` says «stopped» and closes the stream
        except Exception as exc:  # noqa: BLE001 - reported in-stream, like any other failure
            self._emit({"type": "error", **error_event(exc, getattr(getattr(self, "llm", None), "model", None))})
            self.saved = True  # the error is the reply; don't also say «stopped»
            return
        await self._run(messages, registry)

    def _on_worker_done(self, _: asyncio.Task) -> None:
        # Stopped before it even began: _run's own cleanup never ran, so close up here.
        if not self.ended:
            if not self.saved:
                self._emit({"type": "stopped"})
            self._end()

    async def subscribe(self) -> AsyncIterator[str]:
        """The reply's events as SSE lines: everything so far, then live until it ends.
        Leaving (the page closes the stream) only stops the watching, never the reply."""
        queue: asyncio.Queue[dict[str, Any] | None] = asyncio.Queue()
        for item in self.events:
            queue.put_nowait(item)
        if self.ended:
            queue.put_nowait(None)
        self.listeners.add(queue)
        try:
            item = await queue.get()
            while item is not None:
                # Whatever piled up while the last piece was on its way goes out together.
                following: dict[str, Any] | None = None
                waiting = False
                while not queue.empty():
                    following = queue.get_nowait()
                    waiting = True
                    if following is None or not _joins(item, following):
                        break
                    item = {"type": item["type"], "text": item["text"] + following["text"]}
                    waiting = False
                yield sse(item)
                item = following if waiting else await queue.get()
        finally:
            self.listeners.discard(queue)
