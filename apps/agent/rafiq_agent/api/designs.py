import re
import shutil
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import String, cast, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from rafiq_agent.api.deps import require_token
from rafiq_agent.core import art_direction, font_catalog, identity_refs, studio
from rafiq_agent.core import designs as design_core
from rafiq_agent.core import identity as identity_core
from rafiq_agent.core.chat_service import active_turn
from rafiq_agent.core.designs import (
    brief_message,
    handoff_message,
    is_board,
    localized_questions,
    merge_files,
    save_preview,
)
from rafiq_agent.core.tasks_service import TaskCreateError, create_task, resolve_working_dir
from rafiq_agent.core.workspace import workspace_root
from rafiq_agent.i18n import tr
from rafiq_agent.skills import editor as skill_editor
from rafiq_agent.skills.install import SkillInstallError, fetch, find_skills, install_folder
from rafiq_agent.skills.registry import USER_DIR, Skill, all_skills, get_skill, reload_skills
from rafiq_agent.storage.db import get_session
from rafiq_agent.storage.models import Attachment, Chat, ChatMessage, Design, DesignIdentity, LlmModel

router = APIRouter(tags=["designs"], dependencies=[Depends(require_token)])


def _now() -> datetime:
    return datetime.now(UTC)


class DesignCreate(BaseModel):
    model_id: str
    brief: dict[str, Any] = {}
    title: str | None = None
    working_dir: str | None = None
    # The design chat starts by sending on its own, so the search tool has to be settled
    # before it exists. None = decide by the model (see ReplySettings.web_search).
    web_search: bool | None = None
    workspace_id: str | None = None
    # The identity the user built for this design (a saved one, or made right there).
    identity: dict[str, Any] | None = None


class DesignUpdate(BaseModel):
    title: str | None = None
    status: str | None = None
    working_dir: str | None = None  # "" clears it


class DesignDocumentOut(BaseModel):
    """One thing the preview can show. "chat" documents came from the conversation and
    their HTML is already in the design; "folder" ones are HTML files sitting in the
    design's folder (the model may have written them with the filesystem tool)."""

    name: str
    source: str  # "chat" | "folder"
    path: str | None = None
    size: int | None = None


class DesignFileOut(BaseModel):
    """One document of a design — what the preview's switcher lists."""

    name: str
    html: str
    path: str | None = None


class DesignOut(BaseModel):
    # The first message of the design chat. Sent automatically when that chat is still
    # empty, so a reload never loses (or duplicates) the kickoff.
    kickoff: str = ""
    id: str
    title: str
    brief: dict[str, Any] | None = None
    identity: dict[str, Any] | None = None
    spec: str | None = None
    preview_html: str | None = None
    # Every document, oldest first; the preview opens on the last one the model touched.
    files: list[DesignFileOut] = []

    @field_validator("files", mode="before")
    @classmethod
    def _no_files_is_an_empty_list(cls, value: Any) -> Any:
        # Designs made before documents were named have NULL in that column.
        return value or []

    chat_id: str
    model_id: str | None = None
    working_dir: str | None = None
    saved_path: str | None = None
    status: str
    # Its chat is replying right now (the model is working on it).
    working: bool = False
    # An app's screens, shown as a board of phone frames (core/designs.py `is_board`).
    board: bool = False
    # The variants the user asked for and hasn't chosen between yet: {key, name, document}.
    variants: list[dict[str, str]] = []
    # Whether the design can ask for variants (a site, not an app or a dashboard).
    can_vary: bool = False
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}


class DesignSummaryOut(BaseModel):
    id: str
    title: str
    chat_id: str
    model_id: str | None = None
    working_dir: str | None = None
    status: str
    has_preview: bool = False
    # an app board (its own list in the creative hub), not a site
    board: bool = False
    workspace_id: str | None = None
    created_at: datetime
    updated_at: datetime


class HandoffIn(BaseModel):
    target: str  # "chat" | "task"
    chat_id: str | None = None
    model_id: str | None = None
    working_dir: str | None = None


class HandoffOut(BaseModel):
    message: str
    chat_id: str | None = None
    task_id: str | None = None


class SkillCommandOut(BaseModel):
    name: str
    description: str = ""
    prompt: str


class SkillOut(BaseModel):
    name: str
    description: str
    source: str
    files: list[str]
    # Slash commands the skill adds to the chat composer.
    commands: list[SkillCommandOut] = []


class SkillInstallOut(BaseModel):
    skills: list[SkillOut]
    # Every command the install brought, so the UI can announce them.
    commands: list[str] = []


def _skill_out(skill: Skill) -> SkillOut:
    return SkillOut(
        name=skill.name,
        description=skill.description,
        source=skill.source,
        files=skill.files,
        commands=[SkillCommandOut(name=c.name, description=c.description, prompt=c.prompt) for c in skill.commands],
    )


@router.get("/skills", response_model=list[SkillOut])
async def list_skills() -> list[SkillOut]:
    return [_skill_out(s) for s in all_skills()]


@router.post("/skills/install", response_model=SkillInstallOut, status_code=201)
async def install_skill_from_url(body: "SkillImport") -> SkillInstallOut:
    """Installs from a URL: a GitHub repo (or folder in one), a raw SKILL.md, or a zip. A
    repository holding several skills installs all of them."""
    if not body.url:
        raise HTTPException(status_code=400, detail=tr("ابعت رابط المهارة"))
    try:
        fetched = await fetch(body.url.strip())
    except SkillInstallError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    try:
        folders = find_skills(fetched.root)
        if not folders:
            raise HTTPException(status_code=400, detail=tr("ما لقيت ملف SKILL.md بهالرابط"))
        installed = []
        for folder in folders:
            name = body.name if len(folders) == 1 else None
            try:
                installed.append(install_folder(folder, name))
            except SkillInstallError as exc:
                raise HTTPException(status_code=400, detail=str(exc)) from exc
    finally:
        if fetched.temp:
            shutil.rmtree(fetched.temp, ignore_errors=True)
    reload_skills()
    skills = [s for s in all_skills() if s.path in installed]
    return SkillInstallOut(
        skills=[_skill_out(s) for s in skills],
        commands=[f"/{c.name}" for s in skills for c in s.commands],
    )


class SkillIssueOut(BaseModel):
    message: str
    line: int | None = None


class SkillCheckOut(BaseModel):
    ok: bool
    name: str
    description: str
    commands: list[dict[str, str]]
    errors: list[SkillIssueOut]
    warnings: list[SkillIssueOut]
    size: int


class SkillText(BaseModel):
    content: str


class SkillFileIn(BaseModel):
    path: str
    content: str


class SkillFileOut(BaseModel):
    path: str
    size: int


def _check_out(check: skill_editor.SkillCheck) -> SkillCheckOut:
    return SkillCheckOut(
        ok=check.ok,
        name=check.name,
        description=check.description,
        commands=[{"name": n, "description": d} for n, d in check.commands],
        errors=[SkillIssueOut(message=i.message, line=i.line) for i in check.errors],
        warnings=[SkillIssueOut(message=i.message, line=i.line) for i in check.warnings],
        size=check.size,
    )


@router.post("/skills/check", response_model=SkillCheckOut)
async def check_skill(body: SkillText) -> SkillCheckOut:
    """What's wrong with a SKILL.md before it's saved — the editor calls this as you type."""
    return _check_out(skill_editor.check_skill(body.content))


@router.post("/skills/create", response_model=SkillOut, status_code=201)
async def create_skill(body: SkillText) -> SkillOut:
    """A new skill written in the app; its folder is named after the `name` in the header."""
    try:
        return _skill_out(skill_editor.create_skill(body.content))
    except skill_editor.SkillEditError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/skills/{name}/copy", response_model=SkillOut, status_code=201)
async def copy_skill(name: str) -> SkillOut:
    """The user's own, editable version of a bundled skill; it takes over the same name."""
    try:
        return _skill_out(skill_editor.copy_skill(name))
    except skill_editor.SkillEditError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/skills/{name}/files", response_model=list[SkillFileOut])
async def skill_files(name: str) -> list[SkillFileOut]:
    skill = get_skill(name)
    if not skill:
        raise HTTPException(status_code=404, detail=tr("ما لقيت هالمهارة."))
    return [SkillFileOut(path=str(f["path"]), size=int(f["size"])) for f in skill_editor.list_files(skill)]  # type: ignore[call-overload]


@router.get("/skills/{name}/file")
async def skill_file(name: str, path: str = "SKILL.md") -> dict[str, str]:
    """The whole file for editing (what the model reads is trimmed; this isn't)."""
    skill = get_skill(name)
    if not skill:
        raise HTTPException(status_code=404, detail=tr("ما لقيت هالمهارة."))
    try:
        return {"path": path, "content": skill_editor.read_file(skill, path)}
    except skill_editor.SkillEditError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.put("/skills/{name}/file", response_model=SkillOut)
async def save_skill_file(name: str, body: SkillFileIn) -> SkillOut:
    try:
        return _skill_out(skill_editor.write_file(name, body.path, body.content))
    except skill_editor.SkillEditError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.delete("/skills/{name}/file", status_code=204)
async def delete_skill_file(name: str, path: str) -> None:
    try:
        skill_editor.delete_file(name, path)
    except skill_editor.SkillEditError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/skills/{name}")
async def read_skill(name: str, file: str | None = None) -> dict[str, str]:
    skill = get_skill(name)
    if not skill:
        raise HTTPException(status_code=404, detail="skill not found")
    try:
        return {"name": skill.name, "file": file or "SKILL.md", "content": skill.read(file)}
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


def _checked_dir(raw: str | None) -> str | None:
    if not raw:
        return None
    try:
        return str(resolve_working_dir(raw))
    except TaskCreateError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


def _out(design: Design) -> DesignOut:
    out = DesignOut.model_validate(design)
    out.kickoff = brief_message(design.brief or {})
    out.working = active_turn(design.chat_id) is not None
    out.board = is_board(design.brief)
    out.can_vary = art_direction.wants_direction(design.brief)
    out.variants = [
        {"key": k, "name": tr(art_direction.DIRECTIONS[k]["name"]), "document": art_direction.VARIANT_PREFIX + k}
        for k in (design.brief or {}).get("variants") or []
        if k in art_direction.DIRECTIONS
    ]
    # A design from before documents were named still has only its preview.
    if not out.files and design.preview_html:
        out.files = [DesignFileOut(name=design.title[:40], html=design.preview_html, path=design.saved_path)]
    return out


class SkillImport(BaseModel):
    """Either a folder to copy, or a name + markdown to write."""

    path: str | None = None
    name: str | None = None
    content: str | None = None
    url: str | None = None


@router.post("/skills", response_model=SkillOut, status_code=201)
async def add_skill(body: SkillImport) -> SkillOut:
    """Adds one of the user's own skills — from a folder on disk, or pasted markdown."""
    USER_DIR.mkdir(parents=True, exist_ok=True)

    if body.path:
        source = Path(body.path).expanduser()
        if source.is_file() and source.name.lower().endswith(".md"):
            source = source.parent if (source.parent / "SKILL.md").is_file() else source
        if source.is_file():
            name = _skill_name(body.name) or source.stem
            target = USER_DIR / name
            target.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(source, target / "SKILL.md")
        elif source.is_dir():
            if not (source / "SKILL.md").is_file():
                raise HTTPException(status_code=400, detail=tr("المجلد لازم يكون فيه ملف SKILL.md"))
            name = _skill_name(body.name) or source.name
            target = USER_DIR / name
            if target.exists():
                shutil.rmtree(target)
            shutil.copytree(
                source, target, ignore=shutil.ignore_patterns(".git", "node_modules", "__pycache__")
            )
        else:
            raise HTTPException(status_code=400, detail=tr("ما لقيت هالمسار"))
    elif body.content:
        name = _skill_name(body.name)
        if not name:
            raise HTTPException(status_code=400, detail=tr("لازم اسم للمهارة"))
        target = USER_DIR / name
        target.mkdir(parents=True, exist_ok=True)
        text = body.content
        if not text.lstrip().startswith("---"):
            text = f"---\nname: {name}\ndescription: {tr('مهارة من عند المستخدم')}\n---\n\n{text}"
        (target / "SKILL.md").write_text(text, encoding="utf-8")
    else:
        raise HTTPException(status_code=400, detail=tr("ابعت مسار مجلد أو محتوى المهارة"))

    reload_skills()
    skill = get_skill(_skill_name(body.name) or target.name) or next(
        (s for s in all_skills() if s.path == target), None
    )
    if not skill:
        raise HTTPException(status_code=500, detail=tr("انضافت المهارة بس ما قدرت أقرأها"))
    return _skill_out(skill)


@router.delete("/skills/{name}", status_code=204)
async def remove_skill(name: str) -> None:
    """Only the user's own skills can be removed; the bundled ones stay."""
    skill = get_skill(name)
    if not skill or skill.source != "user":
        raise HTTPException(status_code=404, detail=tr("ما في مهارة خاصة فيك بهالاسم"))
    shutil.rmtree(skill.path, ignore_errors=True)
    reload_skills()


def _skill_name(raw: str | None) -> str | None:
    """A folder-safe slug — the skill's identity is its folder name."""
    if not raw:
        return None
    cleaned = re.sub(r"[^A-Za-z0-9_-]+", "-", raw.strip()).strip("-").lower()
    return cleaned[:60] or None


@router.get("/workspace")
async def workspace() -> dict[str, str]:
    """Where sessions without a folder of their own keep their files."""
    return {"path": str(workspace_root())}


class IdentityIn(BaseModel):
    name: str | None = None
    data: dict[str, Any]
    workspace_id: str | None = None


class IdentityOut(BaseModel):
    id: str
    name: str
    data: dict[str, Any]
    workspace_id: str | None = None
    updated_at: datetime

    model_config = {"from_attributes": True}


@router.get("/design-identities/options")
async def identity_options() -> dict[str, Any]:
    """What the identity builder offers: the style starting points, the fonts, the roles."""
    return {
        "styles": [{**s, "label": tr(s["label"])} for s in identity_core.presets()],
        "fonts": [{"name": n, "class": c, "arabic": a} for n, c, a, _w in font_catalog.FONTS],
        "weights": identity_core.WEIGHTS,
        "roles": identity_core.COLOR_ROLES,
    }


@router.post("/design-identities/normalize")
async def normalize_identity(body: dict[str, Any]) -> dict[str, Any]:
    """The identity cleaned up, with its tokens and font link — what the builder previews."""
    data = identity_core.normalize(body)
    return {"data": data, "css": identity_core.css_tokens(data), "fonts": identity_core.fonts_link(data)}


class FromReferencesIn(BaseModel):
    model_id: str
    urls: list[str] = []
    attachment_ids: list[str] = []
    notes: str = ""


@router.post("/design-identities/from-references")
async def identity_from_references(body: FromReferencesIn, session: AsyncSession = Depends(get_session)) -> dict[str, Any]:
    """An identity the model proposes from designs the user likes (links, screenshots,
    saved pages), for the builder to open with — nothing is saved until the user saves it."""
    model = await session.get(LlmModel, body.model_id)
    if model is None:
        raise HTTPException(status_code=404, detail=tr("النموذج مش موجود"))
    attachments = [a for a in [await session.get(Attachment, i) for i in body.attachment_ids[:12]] if a is not None]
    if not any(u.strip() for u in body.urls) and not attachments:
        raise HTTPException(status_code=400, detail=tr("أضف رابط أو صورة وحدة على الأقل"))
    refs = await identity_refs.references_from(body.urls, attachments)
    report = [{"label": r.label, "ok": r.ok, "error": r.error} for r in refs]
    if not any(r.ok for r in refs):
        raise HTTPException(status_code=422, detail=tr("ما قدرت أقرأ ولا مرجع — تأكد من الروابط والملفات"))
    try:
        data, why = await identity_refs.propose(model, refs, body.notes)
    except ValueError as exc:
        raise HTTPException(status_code=502, detail=tr("النموذج ما رجّع هوية مفهومة — جرّب مرة تانية أو نموذج تاني")) from exc
    except Exception as exc:  # noqa: BLE001 - the provider's own error, in words
        raise HTTPException(status_code=502, detail=tr("الموديل ما اشتغل: {0}", exc)) from exc
    return {"data": data, "why": why, "references": report}


@router.get("/design-identities", response_model=list[IdentityOut])
async def list_identities(workspace_id: str | None = None, session: AsyncSession = Depends(get_session)) -> list[DesignIdentity]:
    query = select(DesignIdentity).order_by(DesignIdentity.updated_at.desc())
    if workspace_id:
        query = query.where((DesignIdentity.workspace_id == workspace_id) | (DesignIdentity.workspace_id.is_(None)))
    return list((await session.execute(query)).scalars())


@router.post("/design-identities", response_model=IdentityOut, status_code=201)
async def create_identity(body: IdentityIn, session: AsyncSession = Depends(get_session)) -> DesignIdentity:
    data = identity_core.normalize({**body.data, "name": body.name or body.data.get("name")})
    row = DesignIdentity(name=data["name"], data=data, workspace_id=body.workspace_id or None)
    session.add(row)
    await session.commit()
    return row


@router.put("/design-identities/{identity_id}", response_model=IdentityOut)
async def update_identity(identity_id: str, body: IdentityIn, session: AsyncSession = Depends(get_session)) -> DesignIdentity:
    row = await session.get(DesignIdentity, identity_id)
    if not row:
        raise HTTPException(status_code=404, detail="identity not found")
    data = identity_core.normalize({**body.data, "name": body.name or body.data.get("name")})
    row.name, row.data, row.updated_at = data["name"], data, _now()
    await session.commit()
    return row


@router.delete("/design-identities/{identity_id}", status_code=204)
async def delete_identity(identity_id: str, session: AsyncSession = Depends(get_session)) -> None:
    row = await session.get(DesignIdentity, identity_id)
    if row:
        await session.delete(row)
        await session.commit()


@router.get("/designs/questions")
async def init_questions(type: str = "site") -> list[dict[str, Any]]:  # noqa: A002 - the query's name
    """`impeccable init` — the brief Rafiq collects before the design chat opens: a site's,
    or an app board's (`?type=board`)."""
    return localized_questions(board=type == "board")


@router.get("/designs", response_model=list[DesignSummaryOut])
async def list_designs(
    workspace_id: str | None = None, session: AsyncSession = Depends(get_session)
) -> list[DesignSummaryOut]:
    # Whether there's something to preview is asked of the database: the pages themselves
    # (about 100 KB a design) stay there.
    has_html = func.coalesce(func.length(Design.preview_html), 0) > 0
    has_files = func.coalesce(func.length(cast(Design.files, String)), 0) > len("null")
    query = select(
        Design.id, Design.title, Design.chat_id, Design.model_id, Design.working_dir, Design.status, Design.brief,
        Design.workspace_id, Design.created_at, Design.updated_at, or_(has_html, has_files).label("has_preview"),
    ).order_by(Design.updated_at.desc())
    if workspace_id:
        query = query.where(Design.workspace_id == workspace_id)
    rows = (await session.execute(query)).all()
    return [
        DesignSummaryOut(
            id=d.id,
            title=d.title,
            chat_id=d.chat_id,
            model_id=d.model_id,
            working_dir=d.working_dir,
            status=d.status,
            has_preview=bool(d.has_preview),
            board=is_board(d.brief),
            workspace_id=d.workspace_id,
            created_at=d.created_at,
            updated_at=d.updated_at,
        )
        for d in rows
    ]


@router.post("/designs", response_model=DesignOut, status_code=201)
async def create_design(body: DesignCreate, session: AsyncSession = Depends(get_session)) -> DesignOut:
    model = await session.get(LlmModel, body.model_id)
    if not model:
        raise HTTPException(status_code=404, detail="model not found")

    design = await studio.new_design(
        session,
        model,
        body.brief,
        identity=body.identity,
        title=body.title,
        working_dir=_checked_dir(body.working_dir),
        workspace_id=body.workspace_id,
        web_search=body.web_search,
    )
    return _out(design)


@router.get("/designs/{design_id}/preview")
async def design_preview(design_id: str, session: AsyncSession = Depends(get_session)) -> dict[str, str | None]:
    """The page a design opens on, alone: what its card in the list draws."""
    row = (await session.execute(select(Design.preview_html).where(Design.id == design_id))).first()
    if not row:
        raise HTTPException(status_code=404, detail="design not found")
    return {"html": row[0]}


@router.get("/designs/{design_id}", response_model=DesignOut)
async def get_design(design_id: str, session: AsyncSession = Depends(get_session)) -> DesignOut:
    design = await session.get(Design, design_id)
    if not design:
        raise HTTPException(status_code=404, detail="design not found")
    return _out(design)


@router.patch("/designs/{design_id}", response_model=DesignOut)
async def update_design(
    design_id: str, body: DesignUpdate, session: AsyncSession = Depends(get_session)
) -> DesignOut:
    design = await session.get(Design, design_id)
    if not design:
        raise HTTPException(status_code=404, detail="design not found")
    if body.title is not None and body.title.strip():
        design.title = body.title.strip()[:80]
    if body.status is not None:
        design.status = body.status
    if body.working_dir is not None:
        design.working_dir = _checked_dir(body.working_dir)
        chat = await session.get(Chat, design.chat_id)
        if chat:
            chat.working_dir = design.working_dir
    design.updated_at = _now()
    await session.commit()
    await session.refresh(design)
    return _out(design)


MAX_DOCUMENT_BYTES = 4 * 1024 * 1024
DOCUMENT_SUFFIXES = (".html", ".htm")


def _folder_documents(design: Design, taken: set[str]) -> list[DesignDocumentOut]:
    """HTML files in the design's folder, minus the ones a chat document already covers."""
    if not design.working_dir:
        return []
    root = Path(design.working_dir)
    if not root.is_dir():
        return []
    out: list[DesignDocumentOut] = []
    for path in sorted(root.iterdir()):
        if not path.is_file() or path.suffix.lower() not in DOCUMENT_SUFFIXES:
            continue
        resolved = str(path.resolve())
        if resolved in taken:
            continue
        try:
            size = path.stat().st_size
        except OSError:
            continue
        out.append(DesignDocumentOut(name=path.stem, source="folder", path=resolved, size=size))
    return out[:40]


class BoardIn(BaseModel):
    html: str = Field(min_length=1, max_length=40_000_000)


class BoardOut(BaseModel):
    path: str


@router.post("/designs/{design_id}/board", response_model=BoardOut)
async def save_board(design_id: str, body: BoardIn, session: AsyncSession = Depends(get_session)) -> BoardOut:
    """The board as one HTML file (every screen in its frame, the identity first): in the
    design's folder, or Documents/Rafiq/designs when it has none."""
    design = await session.get(Design, design_id)
    if not design:
        raise HTTPException(status_code=404, detail="design not found")
    slug = _BOARD_SLUG.sub("-", design.title.strip()).strip("-")[:60] or "design"
    folder = Path(design.working_dir) if design.working_dir and Path(design.working_dir).is_dir() else workspace_root() / "designs" / slug
    try:
        folder.mkdir(parents=True, exist_ok=True)
        target = folder / f"{slug}-board.html"
        target.write_text(body.html, encoding="utf-8")
    except OSError as exc:
        raise HTTPException(status_code=400, detail=tr("ما قدرت أحفظ اللوحة: {0}", exc)) from exc
    return BoardOut(path=str(target))


_BOARD_SLUG = re.compile(r"[^\w؀-ۿ-]+", re.UNICODE)


@router.get("/designs/{design_id}/documents", response_model=list[DesignDocumentOut])
async def design_documents(design_id: str, session: AsyncSession = Depends(get_session)) -> list[DesignDocumentOut]:
    """Everything the preview can open, in the order the switcher shows it."""
    design = await session.get(Design, design_id)
    if not design:
        raise HTTPException(status_code=404, detail="design not found")
    chat_documents = [
        DesignDocumentOut(name=f.get("name") or design.title, source="chat", path=f.get("path"))
        for f in (design.files or [])
    ]
    if not chat_documents and design.preview_html:
        chat_documents = [DesignDocumentOut(name=design.title[:40], source="chat", path=design.saved_path)]
    taken = {str(Path(d.path).resolve()) for d in chat_documents if d.path}
    return chat_documents + _folder_documents(design, taken)


@router.get("/designs/{design_id}/documents/read")
async def read_design_document(design_id: str, path: str, session: AsyncSession = Depends(get_session)) -> dict[str, str]:
    """One HTML file from the design's folder. Nothing outside that folder is readable."""
    design = await session.get(Design, design_id)
    if not design:
        raise HTTPException(status_code=404, detail="design not found")
    if not design.working_dir:
        raise HTTPException(status_code=400, detail=tr("هالتصميم ما إله مجلد."))
    root = Path(design.working_dir).resolve()
    target = Path(path).expanduser().resolve()
    if root not in target.parents or target.suffix.lower() not in DOCUMENT_SUFFIXES or not target.is_file():
        raise HTTPException(status_code=400, detail=tr("ما فيك تقرأ هالملف."))
    if target.stat().st_size > MAX_DOCUMENT_BYTES:
        raise HTTPException(status_code=400, detail=tr("الملف كبير كتير على المعاينة."))
    return {"name": target.stem, "html": target.read_text(encoding="utf-8", errors="replace")}


# ── History ───────────────────────────────────────────────────────────────────────────


class DesignVersionOut(BaseModel):
    """One version of one document: which reply wrote it, and how much it changed."""

    id: str
    document: str
    number: int
    message_id: str
    created_at: datetime
    lines: int
    # Lines added and removed since this document's previous version.
    added: int
    removed: int
    # The first line of what the model said with it.
    summary: str = ""


class DesignVersionHtml(DesignVersionOut):
    html: str


class DesignDiffOut(BaseModel):
    a: DesignVersionOut
    b: DesignVersionOut
    added: int
    removed: int
    runs: list[dict[str, Any]]


async def _versions(session: AsyncSession, design: Design) -> list[dict[str, Any]]:
    rows = await session.execute(
        select(ChatMessage).where(ChatMessage.chat_id == design.chat_id).order_by(ChatMessage.created_at)
    )
    return design_core.versions(list(rows.scalars().all()), design.title)


async def _design_and_versions(session: AsyncSession, design_id: str) -> tuple[Design, list[dict[str, Any]]]:
    design = await session.get(Design, design_id)
    if not design:
        raise HTTPException(status_code=404, detail="design not found")
    return design, await _versions(session, design)


def _version(found: list[dict[str, Any]], version_id: str) -> dict[str, Any]:
    match = next((v for v in found if v["id"] == version_id), None)
    if match is None:
        raise HTTPException(status_code=404, detail=tr("ما لقيت هالنسخة من التصميم."))
    return match


def _meta(version: dict[str, Any]) -> DesignVersionOut:
    return DesignVersionOut(**{k: v for k, v in version.items() if k != "html"})


@router.get("/designs/{design_id}/versions", response_model=list[DesignVersionOut])
async def design_versions(design_id: str, session: AsyncSession = Depends(get_session)) -> list[DesignVersionOut]:
    """Every version of every document, newest first."""
    _, found = await _design_and_versions(session, design_id)
    return [_meta(v) for v in reversed(found)]


@router.get("/designs/{design_id}/versions/{version_id}", response_model=DesignVersionHtml)
async def design_version(design_id: str, version_id: str, session: AsyncSession = Depends(get_session)) -> DesignVersionHtml:
    _, found = await _design_and_versions(session, design_id)
    return DesignVersionHtml(**_version(found, version_id))


@router.get("/designs/{design_id}/compare", response_model=DesignDiffOut)
async def compare_versions(design_id: str, a: str, b: str, session: AsyncSession = Depends(get_session)) -> DesignDiffOut:
    """What changed from version `a` to version `b` (any two, even of different documents)."""
    _, found = await _design_and_versions(session, design_id)
    old, new = _version(found, a), _version(found, b)
    added, removed = design_core.line_changes(old["html"], new["html"])
    return DesignDiffOut(a=_meta(old), b=_meta(new), added=added, removed=removed, runs=design_core.diff(old["html"], new["html"]))


@router.post("/designs/{design_id}/versions/{version_id}/restore", response_model=DesignOut)
async def restore_version(design_id: str, version_id: str, session: AsyncSession = Depends(get_session)) -> DesignOut:
    """Makes an older version the current one for its document (and the preview, and the
    saved file). The history keeps everything — restoring is a step forward, not a delete."""
    design, found = await _design_and_versions(session, design_id)
    version = _version(found, version_id)
    _set_document(design, version["document"], version["html"])
    design.updated_at = datetime.now(UTC)
    await session.commit()
    await session.refresh(design)
    return _out(design)


def _set_document(design: Design, name: str, html: str) -> None:
    """Makes `html` the current version of document `name` (and the preview, and its file)."""
    files = merge_files(design.files, [{"name": name, "html": html}])
    path = save_preview(design.working_dir, name, html)
    for item in files:
        if item["name"] == name and path:
            item["path"] = path
    design.files = files
    design.preview_html = html
    if path:
        design.saved_path = path


class UndoOut(BaseModel):
    design: DesignOut
    # The documents brought back to how they were, and the ones that reply made new.
    restored: list[str]
    skipped: list[str]


@router.post("/designs/{design_id}/messages/{message_id}/undo", response_model=UndoOut)
async def undo_reply(design_id: str, message_id: str, session: AsyncSession = Depends(get_session)) -> UndoOut:
    """Takes the design back to before one reply: every document that reply wrote returns to
    its version from before it. A document the reply created has nothing to return to and is
    left as it is. Like restoring, it's a step forward — the history keeps everything."""
    design, found = await _design_and_versions(session, design_id)
    touched = [v for v in found if v["message_id"] == message_id]
    if not touched:
        raise HTTPException(status_code=404, detail=tr("هالرد ما غيّر شي بالتصميم."))
    restored: list[str] = []
    skipped: list[str] = []
    for version in touched:
        before = [v for v in found[: found.index(version)] if v["document"] == version["document"]]
        if before:
            _set_document(design, version["document"], before[-1]["html"])
            restored.append(version["document"])
        else:
            skipped.append(version["document"])
    if restored:
        design.updated_at = _now()
        await session.commit()
        await session.refresh(design)
    return UndoOut(design=_out(design), restored=restored, skipped=skipped)


class VariantsOut(BaseModel):
    # What the app sends to the design chat on the user's behalf.
    message: str
    design: DesignOut


@router.post("/designs/{design_id}/variants", response_model=VariantsOut)
async def ask_variants(design_id: str, session: AsyncSession = Depends(get_session)) -> VariantsOut:
    """Three directions for variants of the page, none of them the design's own. The model
    reads them with its next turn (chat_service) and writes one document for each."""
    design = await session.get(Design, design_id)
    if not design:
        raise HTTPException(status_code=404, detail="design not found")
    brief = dict(design.brief or {})
    if not art_direction.wants_direction(brief):
        raise HTTPException(status_code=400, detail=tr("النسخ البديلة للمواقع وصفحات الهبوط بس."))
    rows = (await session.execute(select(Design.brief).order_by(Design.created_at.desc()).limit(8))).scalars().all()
    recent = [str(b.get("art")) for b in rows if isinstance(b, dict) and b.get("art")]
    keys = art_direction.pick_variants(brief, recent)
    design.brief = {**brief, "variants": keys}
    await session.commit()
    await session.refresh(design)
    names = tr("، ").join(f"«{tr(art_direction.DIRECTIONS[k]['name'])}»" for k in keys)
    message = tr("اعملّي 3 نسخ بديلة من الصفحة، كل وحدة باتجاه فني: {0}. نفس الهوية والمحتوى، بس تكوين مختلف — بدي أختار وحدة.", names)
    return VariantsOut(message=message, design=_out(design))


@router.post("/designs/{design_id}/variants/{key}/choose", response_model=DesignOut)
async def choose_variant(design_id: str, key: str, session: AsyncSession = Depends(get_session)) -> DesignOut:
    """The variant the user kept becomes the design's page, and its direction the design's."""
    design = await session.get(Design, design_id)
    if not design:
        raise HTTPException(status_code=404, detail="design not found")
    name = art_direction.VARIANT_PREFIX + key
    chosen = next((f for f in design.files or [] if f.get("name") == name), None)
    if key not in art_direction.DIRECTIONS or chosen is None:
        raise HTTPException(status_code=404, detail=tr("ما لقيت هالنسخة — استنى النموذج يخلّصها."))
    main = next(
        (f["name"] for f in design.files or [] if not str(f.get("name", "")).startswith(art_direction.VARIANT_PREFIX)),
        design.title[:40],
    )
    _set_document(design, main, chosen["html"])
    brief = {k: v for k, v in (design.brief or {}).items() if k != "variants"}
    design.brief = {**brief, "art": key}
    design.updated_at = _now()
    await session.commit()
    await session.refresh(design)
    return _out(design)


@router.delete("/designs/{design_id}", status_code=204)
async def delete_design(design_id: str, session: AsyncSession = Depends(get_session)) -> None:
    design = await session.get(Design, design_id)
    if not design:
        raise HTTPException(status_code=404, detail="design not found")
    chat = await session.get(Chat, design.chat_id)
    if chat:
        await session.delete(chat)
    await session.delete(design)
    await session.commit()


@router.post("/designs/{design_id}/handoff", response_model=HandoffOut)
async def handoff(
    design_id: str, body: HandoffIn, session: AsyncSession = Depends(get_session)
) -> HandoffOut:
    """Sends the finished design to whoever is going to build it."""
    design = await session.get(Design, design_id)
    if not design:
        raise HTTPException(status_code=404, detail="design not found")
    if not design.preview_html and not design.spec:
        raise HTTPException(status_code=400, detail=tr("لسا ما في تصميم — خلّص التصميم أول."))

    message = handoff_message(design.title, design.spec, design.preview_html)

    if body.target == "task":
        try:
            task = await create_task(
                title=tr("ابنِ تصميم: {0}", design.title),
                prompt=message,
                model_id=body.model_id or design.model_id or "",
                working_dir=body.working_dir or design.working_dir,
                origin={"design_id": design.id},
            )
        except TaskCreateError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        design.status = "handed_off"
        design.updated_at = _now()
        await session.commit()
        return HandoffOut(message=message, task_id=task.id)

    if body.target != "chat":
        raise HTTPException(status_code=400, detail=tr("target لازم يكون chat أو task"))

    chat_id = body.chat_id
    if chat_id:
        chat = await session.get(Chat, chat_id)
        if not chat:
            raise HTTPException(status_code=404, detail="chat not found")
    else:
        chat = Chat(title=tr("برمجة: {0}", design.title), model_id=body.model_id or design.model_id)
        session.add(chat)
        await session.flush()
        chat_id = chat.id

    design.status = "handed_off"
    design.updated_at = _now()
    await session.commit()
    return HandoffOut(message=message, chat_id=chat_id)
