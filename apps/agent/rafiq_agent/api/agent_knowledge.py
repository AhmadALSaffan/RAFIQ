"""An agent's knowledge base: the folders attached to it, their index, and its citations.

Mounted under /settings (api/settings.py): /settings/knowledge-bases/…. Every route that reads
a passage takes the agent and checks its grant first (core/agent_knowledge.py).
"""

import asyncio
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from rafiq_agent.core import agent_knowledge, embeddings, rerank, search_quality
from rafiq_agent.core.local import is_local
from rafiq_agent.i18n import current_locale, tr
from rafiq_agent.llm import usage
from rafiq_agent.storage.db import get_session
from rafiq_agent.storage.models import LlmModel

router = APIRouter(prefix="/knowledge-bases", tags=["knowledge-bases"])


class AttachIn(BaseModel):
    path: str = Field(min_length=1, max_length=1000)


async def _agent(session: AsyncSession, agent_id: str) -> LlmModel:
    agent = await session.get(LlmModel, agent_id)
    if agent is None:
        raise HTTPException(status_code=404, detail="agent not found")
    return agent


async def _overview(session: AsyncSession, agent: LlmModel) -> dict:
    from rafiq_agent.core.agent_runtime import load_settings

    settings = await load_settings()
    embedding_agent = None
    if settings.rag_embedding == "agent" and settings.rag_embedding_agent_id:
        embedding_agent = await session.get(LlmModel, settings.rag_embedding_agent_id)
    reader = await session.get(LlmModel, reader_id) if (reader_id := await rerank.reader_id(agent.id)) else None
    sources = agent_knowledge.sources_for(agent.id)
    # A folder left "indexing" by a closed app is picked up again.
    for source in sources:
        if source["status"] in ("queued", "indexing") and source["id"] not in agent_knowledge._jobs:
            agent_knowledge.refresh_soon(source["id"])
    return {
        "agent_id": agent.id,
        "sources": sources,
        "formats": sorted(agent_knowledge.EXTENSIONS),
        "index_path": str(agent_knowledge.db_path()),
        "embedding": embeddings.describe(settings, embedding_agent),
        "rerank": {"mode": settings.rag_rerank, "agent_id": reader.id if reader else None, "agent_name": reader.name if reader else None,
                   "provider": reader.provider if reader else None, "local": is_local(reader.provider) if reader else True},
        # Retrieved excerpts go to this agent's provider when it writes an answer.
        "chat_provider": agent.provider,
        "chat_local": is_local(agent.provider),
    }


@router.get("/agents/{agent_id}")
async def overview(agent_id: str, session: AsyncSession = Depends(get_session)) -> dict:
    return await _overview(session, await _agent(session, agent_id))


@router.post("/agents/{agent_id}/sources", status_code=201)
async def attach(agent_id: str, body: AttachIn, session: AsyncSession = Depends(get_session)) -> dict:
    agent = await _agent(session, agent_id)
    try:
        await asyncio.to_thread(agent_knowledge.attach, agent.id, body.path)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return await _overview(session, agent)


@router.delete("/agents/{agent_id}/sources/{source_id}")
async def detach(agent_id: str, source_id: str, session: AsyncSession = Depends(get_session)) -> dict:
    agent = await _agent(session, agent_id)
    if not await asyncio.to_thread(agent_knowledge.detach, agent.id, source_id):
        raise HTTPException(status_code=404, detail="this agent doesn't have that folder")
    return await _overview(session, agent)


@router.post("/agents/{agent_id}/sources/{source_id}/refresh", status_code=202)
async def refresh(agent_id: str, source_id: str, session: AsyncSession = Depends(get_session)) -> dict:
    agent = await _agent(session, agent_id)
    if not agent_knowledge.granted(agent.id, source_id):
        raise HTTPException(status_code=404, detail="this agent doesn't have that folder")
    agent_knowledge.refresh_soon(source_id)
    return await _overview(session, agent)


@router.get("/agents/{agent_id}/citations/{citation_id}")
async def citation(agent_id: str, citation_id: str) -> dict:
    """The cited passage with a few lines around it — only for an agent that still has the
    folder. A citation the app can't find here is shown as unverified, never as a link."""
    found = await asyncio.to_thread(agent_knowledge.citation, agent_id, citation_id)
    if found is None:
        raise HTTPException(status_code=404, detail="citation not found for this agent")
    return found


@router.post("/agents/{agent_id}/citations/{citation_id}/open")
async def open_citation(agent_id: str, citation_id: str) -> dict:
    opened = await asyncio.to_thread(agent_knowledge.open_citation, agent_id, citation_id)
    if opened is None:
        raise HTTPException(status_code=404, detail="citation not found for this agent")
    return opened


# ── Testing the search (core/search_quality.py) ────────────────────────────────────────


class TestIn(BaseModel):
    count: Literal[10, 20, 40] = 20
    # New questions instead of the ones kept from the last test.
    fresh: bool = False
    # Also search with the smarter order, to see what it changes (one model call a question).
    rerank: bool = True


async def _test_overview(session: AsyncSession, agent: LlmModel) -> dict:
    reader_id = await rerank.reader_id(agent.id)
    reader = (await session.get(LlmModel, reader_id) if reader_id else None) or agent
    out = await asyncio.to_thread(search_quality.overview, agent.id)
    rows = await asyncio.to_thread(search_quality._rows, agent.id)
    return {**out, "passages": len(rows), "estimate": search_quality.estimate(rows, out["ready"], agent, reader)}


@router.get("/agents/{agent_id}/test")
async def test_overview(agent_id: str, session: AsyncSession = Depends(get_session)) -> dict:
    return await _test_overview(session, await _agent(session, agent_id))


@router.post("/agents/{agent_id}/test", status_code=202)
async def start_test(agent_id: str, body: TestIn, session: AsyncSession = Depends(get_session)) -> dict:
    agent = await _agent(session, agent_id)
    sources = agent_knowledge.sources_for(agent.id)
    if any(s["status"] in ("queued", "indexing") for s in sources):
        raise HTTPException(status_code=409, detail=tr("استنى تخلص الفهرسة، وبعدها جرّب."))
    if not any(s["chunks"] for s in sources):
        raise HTTPException(status_code=400, detail=tr("ما في نص مفهرس ليختبره. ضيف مجلد فيه ملفات بالأول."))
    try:
        usage.check_budget()
    except usage.BudgetExceeded as exc:
        raise HTTPException(status_code=402, detail=str(exc)) from exc
    search_quality.start(agent.id, body.count, body.fresh, body.rerank, current_locale())
    return await _test_overview(session, agent)


@router.delete("/agents/{agent_id}/test")
async def stop_test(agent_id: str, session: AsyncSession = Depends(get_session)) -> dict:
    agent = await _agent(session, agent_id)
    await search_quality.stop(agent.id)
    return await _test_overview(session, agent)
