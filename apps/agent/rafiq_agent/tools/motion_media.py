"""Media tools for a motion project: voice-over, captions from speech, stock photos, a
generated image, and the project's own asset list. The ones that reach an outside service
are category "write" under the "media" permission, so the user approves each call."""

import json
from pathlib import Path
from typing import Any

from sqlalchemy import select

from rafiq_agent.core import motion as service
from rafiq_agent.core.agent_runtime import load_settings
from rafiq_agent.motion import media
from rafiq_agent.storage.db import SessionLocal
from rafiq_agent.storage.models import MotionAsset, MotionProject
from rafiq_agent.tools.base import Tool, ToolResult


class _MediaTool(Tool):
    def __init__(self, project_id: str, on_change: Any = None) -> None:
        self.project_id = project_id
        self.on_change = on_change


def _asset_key(scene: dict[str, Any], base: str) -> str:
    assets = scene.get("assets") or {}
    key = "".join(c for c in base if c.isalnum() or c in "_-")[:30] or "asset"
    if not key[0].isalpha():
        key = "a" + key
    n, out = 1, key
    while out in assets:
        n += 1
        out = f"{key}{n}"
    return out


async def _attach(session: Any, project: MotionProject, asset: MotionAsset, key_hint: str, extra: list[dict[str, Any]] | None = None, summary: str = "") -> tuple[str, int]:
    """Adds the asset to the scene's assets (and anything in `extra`) as one version."""
    key = _asset_key(project.scene, key_hint)
    entry: dict[str, Any] = {"type": asset.kind, "src": f"asset://{asset.id}", "name": asset.name}
    if asset.credit:
        entry["credit"] = asset.credit
    if asset.license:
        entry["license"] = asset.license
    if asset.width:
        entry["width"] = asset.width
    if asset.height:
        entry["height"] = asset.height
    patch: list[dict[str, Any]] = []
    if "assets" not in project.scene:
        patch.append({"op": "add", "path": "/assets", "value": {}})
    patch.append({"op": "add", "path": f"/assets/{key}", "value": entry})
    for op in extra or []:
        patch.append(json.loads(json.dumps(op).replace("__KEY__", key)))
    _, version = await service.change(session, project, patch, "model", summary or f"add asset {key}")
    return key, version.number


class MotionTtsTool(_MediaTool):
    name = "motion_tts"
    category = "write"
    description = (
        "حوّل نص لتعليق صوتي بمزوّد الصوت اللي اختاره المستخدم، وضيفه للمشهد كأصل + مسار صوت يبلّش بـ at. "
        "duck_music: اسم مسار الموسيقى اللي لازم تنخفض تحته. إذا ما في مزوّد، رح ترجع خطأ — استعمل كابشن بدلها."
    )
    parameters = {
        "type": "object",
        "properties": {
            "text": {"type": "string"},
            "voice": {"type": "string", "description": "اسم الصوت عند المزوّد (اختياري)"},
            "at": {"type": "number", "description": "متى يبلّش (ثواني)"},
            "duck_music": {"type": "string"},
        },
        "required": ["text"],
    }

    async def run(self, args: dict[str, Any]) -> ToolResult:
        settings = await load_settings()
        async with SessionLocal() as session:
            project = await session.get(MotionProject, self.project_id)
            if not project:
                return ToolResult(ok=False, output="project not found")
            try:
                data, mime = await media.speak(session, str(args.get("text") or ""), settings.tts_provider, args.get("voice") or settings.tts_voice)
            except media.MediaError as exc:
                return ToolResult(ok=False, output=str(exc))
            asset = await media.store_voiceover(session, project, data, mime, str(args.get("text") or ""))
            track_id = _asset_key({"assets": {t["id"]: 1 for t in project.scene.get("audio", [])}}, "vo")
            track: dict[str, Any] = {"id": track_id, "source": "asset", "asset": "__KEY__", "at": float(args.get("at") or 0), "gain": -6}
            if args.get("duck_music"):
                track["duck"] = args["duck_music"]
            ops = []
            if "audio" not in project.scene:
                ops.append({"op": "add", "path": "/audio", "value": []})
            ops.append({"op": "add", "path": "/audio/-", "value": track})
            try:
                key, number = await _attach(session, project, asset, "vo", ops, "voice-over")
            except service.MotionChangeError as exc:
                return ToolResult(ok=False, output=f"voice saved but the scene didn't take it: {exc} {exc.errors}")
            await session.commit()
        if self.on_change:
            await self.on_change(number)
        return ToolResult(ok=True, output=f"v{number}: asset «{key}» and audio track «{track_id}» at {track['at']}s")


class MotionTranscribeTool(_MediaTool):
    name = "motion_transcribe"
    category = "write"
    description = (
        "حوّل كلام فيديو أو صوت من أصول المشهد لنص بتوقيت كلمة كلمة (بيتبعت للمزوّد اللي اختاره المستخدم). "
        "بيرجع الكلمات، وبيحفظها بالأصل فطبقة captions بـ source=<الأصل> بتستعملها مباشرة."
    )
    parameters = {
        "type": "object",
        "properties": {"asset": {"type": "string"}, "language": {"type": "string", "description": "ar, en… (اختياري)"}},
        "required": ["asset"],
    }

    async def run(self, args: dict[str, Any]) -> ToolResult:
        async with SessionLocal() as session:
            project = await session.get(MotionProject, self.project_id)
            if not project:
                return ToolResult(ok=False, output="project not found")
            entry = (project.scene.get("assets") or {}).get(str(args.get("asset")))
            if not entry:
                return ToolResult(ok=False, output="no such asset in the scene")
            asset = await session.get(MotionAsset, entry["src"].replace("asset://", ""))
            if not asset:
                return ToolResult(ok=False, output="the asset file is missing")
            try:
                result = await media.transcribe_words(session, Path(asset.path), args.get("language"))
            except media.MediaError as exc:
                return ToolResult(ok=False, output=str(exc))
            asset.meta = {**(asset.meta or {}), "words": result["words"], "transcript": result["text"]}
            await session.commit()
        words = result["words"]
        preview = " ".join(w["w"] for w in words[:60])
        return ToolResult(ok=True, output=f"{len(words)} words saved on «{args.get('asset')}». Text: {result['text'][:1500]}\nFirst words: {preview}")


class MotionAssetsTool(_MediaTool):
    name = "motion_assets"
    category = "read_only"
    description = (
        "أصول المشروع: action=list لقائمة الملفات المرفوعة وغيرها (مع المقاس والمدة)، "
        "action=icons مع queries (قائمة كلمات بالإنجليزي، كلها بطلب واحد) للبحث بمكتبة الأيقونات "
        "(أكتر من 46 ألف: tabler و ph و lucide و mdi و ri و iconoir و heroicons بلون الطبقة، si للعلامات "
        "التجارية، و fluent-emoji-flat و logos و circle-flags ملوّنة بألوانها — المعلّمة بـ (colour))."
    )
    parameters = {
        "type": "object",
        "properties": {
            "action": {"type": "string", "enum": ["list", "icons"]},
            "queries": {"type": "array", "items": {"type": "string"}, "description": "كلمات البحث عن أيقونات، وحدة لكل أيقونة"},
            "query": {"type": "string"},
        },
        "required": ["action"],
    }

    async def run(self, args: dict[str, Any]) -> ToolResult:
        if args.get("action") == "icons":
            from rafiq_agent.motion.icons import search

            queries = [str(q) for q in (args.get("queries") or []) if str(q).strip()]
            if args.get("query"):
                queries.append(str(args["query"]))
            if len(queries) <= 1:
                from rafiq_agent.motion.icons import is_colour

                names = [f"{n} (colour)" if is_colour(n) else n for n in search(queries[0] if queries else "")]
                return ToolResult(ok=True, output="\n".join(names) or "no icons match")
            from rafiq_agent.motion.icons import is_colour

            lines = []
            for q in queries[:20]:
                found = [f"{n} (colour)" if is_colour(n) else n for n in search(q, limit=10)]
                lines.append(f"{q}: {', '.join(found) if found else 'no icons match'}")
            return ToolResult(ok=True, output="\n".join(lines))
        async with SessionLocal() as session:
            rows = (await session.execute(select(MotionAsset).where(MotionAsset.project_id == self.project_id))).scalars().all()
            project = await session.get(MotionProject, self.project_id)
        used = {v["src"].replace("asset://", ""): k for k, v in ((project.scene.get("assets") or {}) if project else {}).items()}
        lines = [
            f"- {a.id} {a.kind} «{a.name}» {a.width or ''}×{a.height or ''} {f'{a.duration:.1f}s' if a.duration else ''}"
            f" {'(in scene as ' + used[a.id] + ')' if a.id in used else ''} {a.credit or ''}"
            for a in rows
        ]
        return ToolResult(ok=True, output="\n".join(lines) or "no assets yet — the user can upload, or use motion_stock / motion_image")


class MotionStockTool(_MediaTool):
    name = "motion_stock"
    category = "write"
    description = (
        "دوّر على صور مجانية (Unsplash أو Pexels بمفتاح المستخدم) وضيف وحدة للمشهد مع اعتمادها. "
        "بدون pick: بيرجع النتائج. مع pick (رقم من النتائج): بينزّلها ويضيفها كأصل."
    )
    parameters = {
        "type": "object",
        "properties": {
            "query": {"type": "string"},
            "provider": {"type": "string", "enum": ["unsplash", "pexels"]},
            "orientation": {"type": "string", "enum": ["landscape", "portrait", "squarish"]},
            "pick": {"type": "integer", "description": "رقم النتيجة (من 1)"},
        },
        "required": ["query"],
    }

    async def run(self, args: dict[str, Any]) -> ToolResult:
        provider = args.get("provider") or ("unsplash" if media.secret("unsplash") else "pexels")
        try:
            results = await media.stock_search(provider, str(args.get("query")), args.get("orientation"))
        except media.MediaError as exc:
            return ToolResult(ok=False, output=str(exc))
        pick = args.get("pick")
        if not pick:
            return ToolResult(ok=True, output="\n".join(f"{i + 1}. {r['alt'][:80]} — {r['width']}×{r['height']} — {r['credit']}" for i, r in enumerate(results)) or "nothing found")
        if not 1 <= int(pick) <= len(results):
            return ToolResult(ok=False, output="pick is out of range")
        item = results[int(pick) - 1]
        try:
            data = await media.stock_download(item)
        except media.MediaError as exc:
            return ToolResult(ok=False, output=str(exc))
        async with SessionLocal() as session:
            project = await session.get(MotionProject, self.project_id)
            if not project:
                return ToolResult(ok=False, output="project not found")
            asset = await media.store(
                session, project, data, f"{provider}-{item['id']}.jpg", "image/jpeg", "image", "stock",
                credit=f"{item['credit']} ({item['author_url']})", license=item["license"], width=item["width"], height=item["height"],
            )
            key, number = await _attach(session, project, asset, "photo", summary=f"stock photo: {item['credit']}")
            await session.commit()
        if self.on_change:
            await self.on_change(number)
        return ToolResult(ok=True, output=f"v{number}: asset «{key}» — {item['credit']} ({item['license']}). Use it in an image layer.")


class MotionImageTool(_MediaTool):
    name = "motion_image"
    category = "write"
    description = "ولّد صورة بموديل صور (مفتاح OpenAI تبع المستخدم) وضيفها للمشهد كأصل."
    parameters = {
        "type": "object",
        "properties": {"prompt": {"type": "string"}, "size": {"type": "string", "enum": ["1024x1024", "1024x1536", "1536x1024"]}},
        "required": ["prompt"],
    }

    async def run(self, args: dict[str, Any]) -> ToolResult:
        async with SessionLocal() as session:
            project = await session.get(MotionProject, self.project_id)
            if not project:
                return ToolResult(ok=False, output="project not found")
            try:
                data = await media.generate_image(session, str(args.get("prompt")), str(args.get("size") or "1024x1024"))
            except media.MediaError as exc:
                return ToolResult(ok=False, output=str(exc))
            w, h = (int(x) for x in str(args.get("size") or "1024x1024").split("x"))
            asset = await media.store(session, project, data, "generated.png", "image/png", "image", "generated", meta={"prompt": args.get("prompt")}, width=w, height=h)
            key, number = await _attach(session, project, asset, "image", summary="generated image")
            await session.commit()
        if self.on_change:
            await self.on_change(number)
        return ToolResult(ok=True, output=f"v{number}: asset «{key}» ({w}×{h}). Use it in an image layer.")


MAX_IMAGE = 30 * 1024 * 1024
IMAGE_TYPES = {"image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp", "image/gif": ".gif"}
# Answers worth asking again a moment later (busy, rate-limited, a hiccup upstream).
RETRY_STATUS = {408, 425, 429, 500, 502, 503, 504}
RETRY_DELAYS = (0.8, 2.0)
# Some image hosts refuse an unnamed client; Wikimedia asks for a name with a contact link.
BROWSER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Rafiq/1.0 (+https://github.com/AhmadALSaffan/RAFIQ)"


def _http(**kwargs: Any) -> Any:
    """The HTTP client the image fetch uses (tests swap it for a fake one)."""
    import httpx

    return httpx.AsyncClient(**kwargs)


class FetchFailed(Exception):
    """Why one link didn't give a picture: `status` is the HTTP answer when there was one."""

    def __init__(self, reason: str, status: int | None = None) -> None:
        super().__init__(reason)
        self.status = status


def _agent_for(url: str) -> str:
    from urllib.parse import urlparse

    host = (urlparse(url).hostname or "").lower()
    return COMMONS_AGENT if host.endswith(("wikimedia.org", "wikipedia.org")) else BROWSER_AGENT


async def _download(http: Any, url: str) -> tuple[bytes, str]:
    """One image file, retried on busy/flaky answers. Raises FetchFailed with the reason."""
    import asyncio

    import httpx

    from rafiq_agent.tools.web import _public_only

    if why := await _public_only(url):
        raise FetchFailed(why)
    last: FetchFailed | None = None
    headers = {"User-Agent": _agent_for(url), "Accept": "image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8"}
    for attempt in range(len(RETRY_DELAYS) + 1):
        if attempt:
            await asyncio.sleep(RETRY_DELAYS[attempt - 1])
        try:
            async with http.stream("GET", url, headers=headers) as resp:
                if resp.status_code in RETRY_STATUS:
                    last = FetchFailed(f"the server answered {resp.status_code}", resp.status_code)
                    wait = resp.headers.get("retry-after", "")
                    if wait.isdigit() and int(wait) <= 5:
                        await asyncio.sleep(int(wait))
                    continue
                if resp.status_code >= 400:
                    raise FetchFailed(f"the server answered {resp.status_code}", resp.status_code)
                if why := await _public_only(str(resp.url)):
                    raise FetchFailed(why)
                mime = resp.headers.get("content-type", "").split(";")[0].strip().lower()
                if mime not in IMAGE_TYPES:
                    raise FetchFailed(f"not an image ({mime or 'unknown type'}), the link must be the image file itself", 415)
                chunks: list[bytes] = []
                size = 0
                async for chunk in resp.aiter_bytes():
                    size += len(chunk)
                    if size > MAX_IMAGE:
                        raise FetchFailed("the image is bigger than 30MB", 413)
                    chunks.append(chunk)
                return b"".join(chunks), mime
        except httpx.TimeoutException:
            last = FetchFailed("the server took too long")
        except httpx.TransportError as exc:
            last = FetchFailed(f"couldn't reach it ({type(exc).__name__})")
    raise last or FetchFailed("couldn't download it")


def _commons_file(url: str) -> str | None:
    """The Commons file name behind a Wikimedia image or file-page link, if it is one."""
    from urllib.parse import unquote, urlparse

    parsed = urlparse(url)
    host = (parsed.hostname or "").lower()
    path = unquote(parsed.path)
    if host == "upload.wikimedia.org":
        parts = [p for p in path.split("/") if p]
        # /wikipedia/commons/a/ab/Name.jpg or /wikipedia/commons/thumb/a/ab/Name.jpg/1024px-Name.jpg
        # in a thumbnail path the file's own name is the folder the NNNpx- picture sits in
        if "thumb" in parts and len(parts) >= 2:
            return parts[-2]
        return parts[-1] if parts else None
    if host.endswith(("wikimedia.org", "wikipedia.org")) and "/wiki/" in path:
        title = path.split("/wiki/", 1)[1]
        for prefix in ("File:", "Image:"):
            if title.startswith(prefix):
                return title[len(prefix):]
    return None


def _commons_entry(page: dict[str, Any], max_side: int) -> dict[str, Any] | None:
    info = (page.get("imageinfo") or [{}])[0]
    if info.get("mime") not in ("image/jpeg", "image/png", "image/webp"):
        return None
    meta = info.get("extmetadata") or {}
    width, height = info.get("width") or 0, info.get("height") or 0
    # a thumbnail when the original is bigger than needed (and than 30MB would allow)
    big = width > max_side and bool(info.get("thumburl"))
    url = str(info.get("thumburl") if big else info.get("url") or "").split("?utm_", 1)[0]
    return {
        "title": str(page.get("title", "")).removeprefix("File:"),
        "url": url,
        "width": max_side if big else width,
        "height": round(height * max_side / width) if big else height,
        "credit": _meta_text(meta, "Artist") or "Wikimedia Commons",
        "license": _meta_text(meta, "LicenseShortName") or "see the file page",
        "page": info.get("descriptionurl") or "",
    }


async def commons_lookup(http: Any, *, title: str | None = None, query: str | None = None, want: int = 4, max_side: int = 8192, min_width: int = 800) -> list[dict[str, Any]]:
    """Images on Wikimedia Commons: one file by its name, or a search. Each has a direct url."""
    params: dict[str, str] = {
        "action": "query", "format": "json", "prop": "imageinfo",
        "iiprop": "url|size|mime|extmetadata", "iiurlwidth": str(max_side),
    }
    if title:
        params["titles"] = f"File:{title}"
    else:
        params.update({"generator": "search", "gsrnamespace": "6", "gsrsearch": f"{query} filetype:bitmap", "gsrlimit": str(min(20, want + 8))})
    resp = await http.get(COMMONS_API, params=params, headers={"User-Agent": COMMONS_AGENT})
    if resp.status_code >= 400:
        return []
    pages = sorted(((resp.json().get("query") or {}).get("pages") or {}).values(), key=lambda p: p.get("index", 0))
    found = []
    for page in pages:
        if "missing" in page:
            continue
        entry = _commons_entry(page, max_side)
        if entry and entry["url"] and (title or entry["width"] >= min_width):
            found.append(entry)
    return found[:want]


def _search_words(args: dict[str, Any], url: str) -> list[str]:
    """What to look for when a link fails, best guess first: the model's own words, the
    file's name (then shorter and shorter), the asset's name."""
    import re
    from urllib.parse import unquote, urlparse

    out: list[str] = []
    if args.get("search"):
        out.append(str(args["search"])[:120])
    stem = unquote(urlparse(url).path.rsplit("/", 1)[-1]).rsplit(".", 1)[0]
    stem = re.sub(r"^\d+px-", "", stem)
    words = [w for w in re.split(r"[\s_\-()]+", stem) if w and not w.isdigit()]
    for n in range(len(words), 1, -1):
        out.append(" ".join(words[:n]))
    if args.get("name"):
        out.append(str(args["name"])[:60])
    seen: set[str] = set()
    return [q for q in out if q and not (q.lower() in seen or seen.add(q.lower()))][:5]


class MotionFetchImageTool(_MediaTool):
    name = "motion_fetch_image"
    category = "write"
    description = (
        "نزّل صورة من رابط (http/https، حتى 30MB) وضيفها للمشهد كأصل — مثلاً خريطة كوكب (equirectangular) "
        "تلفّها على كرة 3D بـ texture، أو بانوراما 360° للإضاءة والخلفية (environment.map)، أو صورة لطبقة image. "
        "اكتب credit و license إذا الصورة إلها مصدر. حط search (كلمات إنجليزي عن الصورة، مثلاً "
        "«earth night lights equirectangular»): إذا الرابط مات (404) أو انقطع، بدوّر عليها بـ Wikimedia Commons "
        "وبجيب أقرب صورة بنفسي. روابط upload.wikimedia.org وصفحات File: بتنحلّ لرابط الصورة الحالي تلقائياً."
    )
    parameters = {
        "type": "object",
        "properties": {
            "url": {"type": "string", "description": "رابط الصورة نفسها (jpg, png, webp) أو صفحة File: على Wikimedia"},
            "name": {"type": "string", "description": "اسم قصير للأصل بالإنجليزي (earth, mars, saturn-rings…)"},
            "search": {"type": "string", "description": "بالإنجليزي: شو الصورة، للبديل إذا الرابط فشل (earth equirectangular texture…)"},
            "credit": {"type": "string"},
            "license": {"type": "string"},
        },
        "required": ["url"],
    }

    async def run(self, args: dict[str, Any]) -> ToolResult:
        url = str(args.get("url") or "").strip()
        credit = str(args["credit"])[:200] if args.get("credit") else None
        license_ = str(args["license"])[:80] if args.get("license") else None
        tried: list[str] = []
        got: tuple[bytes, str] | None = None
        used = url
        note = ""
        candidates: list[dict[str, Any]] = []
        async with _http(timeout=60, follow_redirects=True) as http:
            # 1. a Commons file page or a stale Wikimedia path goes to that file's current address
            commons_title = _commons_file(url)
            if commons_title:
                try:
                    for entry in await commons_lookup(http, title=commons_title, want=1):
                        got = await _download(http, entry["url"])
                        used, credit, license_ = entry["url"], credit or entry["credit"], license_ or entry["license"]
                except FetchFailed as exc:
                    tried.append(f"{url[:120]} → {exc}")
                except Exception:  # noqa: BLE001 - the Commons API being down falls through to the link itself
                    pass
            if got is None:
                try:
                    got = await _download(http, url)
                except FetchFailed as exc:
                    if not tried:
                        tried.append(f"{url[:120]} → {exc}")
                    if exc.status == 413:
                        return ToolResult(ok=False, output=f"{exc}. Find a smaller version of the image (a thumbnail link, width ≤ 4096).")
            # 2. a dead or refused link: the closest images on Wikimedia Commons
            if got is None:
                words = ""
                for query in _search_words(args, url):
                    try:
                        candidates = await commons_lookup(http, query=query, want=4)
                    except Exception:  # noqa: BLE001 - no fallback when the search itself fails
                        break
                    if candidates:
                        words = query
                        break
                # the model said what the picture is: fetch the best match right away
                if candidates and args.get("search"):
                    for entry in candidates[:3]:
                        try:
                            got = await _download(http, entry["url"])
                        except FetchFailed as exc:
                            tried.append(f"{entry['url'][:120]} → {exc}")
                            continue
                        used, credit, license_ = entry["url"], entry["credit"], entry["license"]
                        note = (
                            f" The link failed ({tried[0].split(' → ', 1)[-1]}), so I used the closest image on "
                            f"Wikimedia Commons for «{words}»: {entry['title']} ({entry['credit']}, {entry['license']}). "
                            "Render a frame to check it's the picture you wanted."
                        )
                        break
        if got is None:
            lines = [f"Couldn't get the image: {'; '.join(tried) or 'unknown error'}."]
            if candidates:
                lines.append("Images that exist now on Wikimedia Commons (call motion_fetch_image again with one url, and its credit/license):")
                lines += [f"{i + 1}. {c['url']} — {c['title']} ({c['width']}×{c['height']}) — {c['credit']}, {c['license']}" for i, c in enumerate(candidates)]
            lines.append(
                "Don't retry the same link. Pick one above, or call again with `search` (English words for the picture) "
                "so I find and fetch one, or use motion_stock / motion_image, or go on without this picture (a plain material colour)."
            )
            return ToolResult(ok=False, output="\n".join(lines))
        data, mime = got
        width = height = None
        try:
            import io

            from PIL import Image

            with Image.open(io.BytesIO(data)) as img:
                width, height = img.size
        except Exception:  # noqa: BLE001 - the engine reads the size again when it opens it
            pass
        base = "".join(c for c in str(args.get("name") or "image") if c.isalnum() or c in "-_")[:30] or "image"
        async with SessionLocal() as session:
            project = await session.get(MotionProject, self.project_id)
            if not project:
                return ToolResult(ok=False, output="project not found")
            asset = await media.store(
                session, project, data, f"{base}{IMAGE_TYPES[mime]}", mime, "image", "web",
                credit=credit, license=license_, meta={"url": used, "asked": url} if used != url else {"url": url},
                width=width, height=height,
            )
            key, number = await _attach(session, project, asset, base, summary=f"image from {used[:80]}")
            await session.commit()
        if self.on_change:
            await self.on_change(number)
        size_note = f" ({width}×{height})" if width else ""
        return ToolResult(
            ok=True,
            output=(
                f"v{number}: asset «{key}»{size_note}. Use it as an image layer, or as a 3D texture: \"texture\": \"{key}\", "
                f"or (a 360° panorama) as the 3D scene's light and backdrop: \"environment\": {{\"map\": \"{key}\"}}.{note}"
            ),
        )


NASA_SEARCH = "https://science.nasa.gov/wp-json/wp/v2/search"
MAX_MODEL = 80 * 1024 * 1024
MODEL_TYPES = ("model/gltf-binary", "application/octet-stream", "binary/octet-stream", "application/glb")


async def nasa_models(http: Any, query: str, want: int = 5) -> list[dict[str, str]]:
    """NASA's free 3D catalogue (science.nasa.gov/3d-resources): the models for `query`, each
    with its page and its .glb link, best title match first."""
    import html
    import re

    resp = await http.get(NASA_SEARCH, params={"search": query, "per_page": "40"}, headers={"User-Agent": BROWSER_AGENT})
    if resp.status_code >= 400:
        return []
    words = [w for w in re.split(r"\W+", query.lower()) if w]
    pages = []
    for hit in resp.json():
        url = str(hit.get("url") or "")
        if "/3d-resources/" not in url and "/resource/" not in url:
            continue
        title = html.unescape(str(hit.get("title") or ""))
        score = sum(w in title.lower() for w in words)
        pages.append((score, title, url))
    pages.sort(key=lambda p: -p[0])
    found: list[dict[str, str]] = []
    for score, title, url in pages:
        if len(found) >= want or (words and score == 0 and found):
            break
        page = await http.get(url, headers={"User-Agent": BROWSER_AGENT})
        if page.status_code >= 400:
            continue
        links = sorted({m.split("?", 1)[0] for m in re.findall(r"https://assets\.science\.nasa\.gov/[^\"'\s<>]+?\.glb(?:\?[^\"'\s<>]*)?", page.text)})
        for link in links[:2]:
            found.append({"title": title, "page": url, "url": link})
    return found[:want]


def _is_glb(data: bytes) -> bool:
    return data[:4] == b"glTF"


class MotionFetchModelTool(_MediaTool):
    name = "motion_fetch_model"
    category = "write"
    description = (
        "Add a REAL, detailed 3D model (.glb) to the scene: a spacecraft, a rover, a telescope, a "
        "planet or moon, from NASA's free 3D catalogue (science.nasa.gov/3d-resources) — give `query` "
        "in English («Voyager», «Cassini», «James Webb», «Perseverance», «ISS», «Hubble») — or from a "
        "direct .glb link (`url`). Use it whenever the video shows a real machine or place: never build "
        "a real spacecraft from boxes and cylinders. Then use it as {\"kind\": \"model\", \"asset\": "
        "\"<key>\", \"size\": <longest side>} with quality high."
    )
    parameters = {
        "type": "object",
        "properties": {
            "query": {"type": "string", "description": "what to find in NASA's catalogue, in English"},
            "url": {"type": "string", "description": "or a direct link to a .glb file (or a science.nasa.gov 3d-resources page)"},
            "pick": {"type": "integer", "description": "which result to take (from 1); default: the best match"},
            "name": {"type": "string", "description": "short English name for the asset (voyager, cassini…)"},
        },
    }

    async def run(self, args: dict[str, Any]) -> ToolResult:
        from urllib.parse import urlparse

        from rafiq_agent.tools.web import _public_only

        query = str(args.get("query") or "").strip()
        url = str(args.get("url") or "").strip()
        if not query and not url:
            return ToolResult(ok=False, output="give `query` (e.g. «Voyager») or `url` (a .glb link)")
        results: list[dict[str, str]] = []
        async with _http(timeout=90, follow_redirects=True) as http:
            try:
                if url and "science.nasa.gov" in (urlparse(url).hostname or "") and not url.split("?")[0].lower().endswith(".glb"):
                    title = url.rstrip("/").rsplit("/", 1)[-1].replace("-", " ")
                    results = [r for r in await nasa_models(http, title, want=8) if r["page"].rstrip("/") == url.rstrip("/")] or await nasa_models(http, title)
                elif url:
                    results = [{"title": url.rsplit("/", 1)[-1], "page": url, "url": url}]
                else:
                    results = await nasa_models(http, query)
            except Exception as exc:  # noqa: BLE001 - the catalogue being down is reported, not raised
                return ToolResult(ok=False, output=f"couldn't search NASA's 3D catalogue ({type(exc).__name__}). Give a direct .glb `url`.")
            if not results:
                return ToolResult(ok=False, output=f"no NASA 3D model for «{query or url}». Try another English name (the mission's name, e.g. «Voyager», «Cassini»), or a direct .glb url.")
            pick = int(args.get("pick") or 1)
            if not 1 <= pick <= len(results):
                return ToolResult(ok=False, output=f"pick is out of range (1–{len(results)})")
            order = [results[pick - 1]] + [r for i, r in enumerate(results) if i != pick - 1]
            data = b""
            chosen: dict[str, str] | None = None
            errors: list[str] = []
            for item in order[:3]:
                if why := await _public_only(item["url"]):
                    errors.append(why)
                    continue
                try:
                    async with http.stream("GET", item["url"], headers={"User-Agent": BROWSER_AGENT}) as resp:
                        if resp.status_code >= 400:
                            errors.append(f"{item['url'][:100]} → the server answered {resp.status_code}")
                            continue
                        chunks: list[bytes] = []
                        size = 0
                        async for chunk in resp.aiter_bytes():
                            size += len(chunk)
                            if size > MAX_MODEL:
                                break
                            chunks.append(chunk)
                        if size > MAX_MODEL:
                            errors.append(f"{item['title']} is bigger than 80MB")
                            continue
                        blob = b"".join(chunks)
                except Exception as exc:  # noqa: BLE001 - try the next result
                    errors.append(f"{item['url'][:100]} → {type(exc).__name__}")
                    continue
                if not _is_glb(blob):
                    errors.append(f"{item['url'][:100]} → not a .glb file")
                    continue
                data, chosen = blob, item
                break
        if not chosen:
            return ToolResult(ok=False, output="couldn't get a model: " + "; ".join(errors) + "\nOther results: " + ", ".join(r["title"] for r in results))
        base = "".join(c for c in str(args.get("name") or query or "model") if c.isalnum() or c in "-_")[:30] or "model"
        nasa = "nasa.gov" in chosen["url"]
        async with SessionLocal() as session:
            project = await session.get(MotionProject, self.project_id)
            if not project:
                return ToolResult(ok=False, output="project not found")
            asset = await media.store(
                session, project, data, f"{base}.glb", "model/gltf-binary", "model", "web",
                credit="NASA" if nasa else None, license="NASA media guidelines (free to use)" if nasa else None,
                meta={"url": chosen["url"], "page": chosen["page"], "title": chosen["title"]},
            )
            key, number = await _attach(session, project, asset, base, summary=f"3D model: {chosen['title'][:60]}")
            await session.commit()
        if self.on_change:
            await self.on_change(number)
        others = [r["title"] for r in results if r is not chosen][:4]
        return ToolResult(
            ok=True,
            output=(
                f"v{number}: model «{key}» — {chosen['title']} ({len(data) // 1024} KB, {chosen['page']}). "
                f"Use it: {{\"kind\": \"model\", \"asset\": \"{key}\", \"size\": 3}} (size = its longest side), "
                "in a scene3d with \"quality\": \"high\" (or \"ultra\" for the final export)."
                + (f" Other versions: {', '.join(others)} (pick)." if others else "")
            ),
        )


NASA_LIBRARY = "https://images-api.nasa.gov/search"
MAX_VIDEO = 400 * 1024 * 1024
# Which rendition to take, best first: big enough for 1080p, never the multi-GB master.
VIDEO_PREFERENCE = ("~large.mp4", "~medium.mp4", "~orig.mp4", "~mobile.mp4", "~preview.mp4")
IMAGE_PREFERENCE = ("~orig.jpg", "~orig.png", "~large.jpg", "~large.png", "~medium.jpg")


async def nasa_library(http: Any, query: str, media: str, want: int = 6) -> list[dict[str, str]]:
    """NASA Image and Video Library (public domain): items for `query`."""
    resp = await http.get(NASA_LIBRARY, params={"q": query, "media_type": media}, headers={"User-Agent": BROWSER_AGENT})
    if resp.status_code >= 400:
        return []
    out = []
    for item in (resp.json().get("collection") or {}).get("items", [])[: want * 2]:
        data = (item.get("data") or [{}])[0]
        if not item.get("href"):
            continue
        out.append({
            "id": str(data.get("nasa_id") or ""),
            "title": str(data.get("title") or "")[:120],
            "date": str(data.get("date_created") or "")[:10],
            "about": " ".join(str(data.get("description") or "").split())[:220],
            "center": str(data.get("center") or "NASA"),
            "manifest": str(item["href"]).replace(" ", "%20"),
        })
    return out[:want]


async def _rendition(http: Any, manifest: str, media: str) -> tuple[str, int] | None:
    """The file to download from an item's manifest (its link and size), the best that fits."""
    resp = await http.get(manifest, headers={"User-Agent": BROWSER_AGENT})
    if resp.status_code >= 400:
        return None
    files = [str(f).replace("http://", "https://").replace(" ", "%20") for f in resp.json()]
    limit = MAX_VIDEO if media == "video" else MAX_IMAGE
    for suffix in VIDEO_PREFERENCE if media == "video" else IMAGE_PREFERENCE:
        for link in files:
            if not link.lower().endswith(suffix):
                continue
            head = await http.head(link, headers={"User-Agent": BROWSER_AGENT})
            size = int(head.headers.get("content-length") or 0)
            if head.status_code < 400 and 0 < size <= limit:
                return link, size
    return None


class MotionFetchNasaTool(_MediaTool):
    name = "motion_fetch_nasa"
    category = "write"
    description = (
        "Real NASA photos and archive VIDEO (NASA Image and Video Library, public domain) into the scene: "
        "launches, mission photos (e.g. «Pale Blue Dot» PIA00452), planets from the probes, mission control, "
        "the Deep Space Network. `query` in English, `media` image|video. Without `pick` it lists what it "
        "found (title, date, what it shows); with `pick` it adds that one as an asset. Real footage and real "
        "photos always beat a 3D rebuild of a real event — show them with motion_shot type=archive."
    )
    parameters = {
        "type": "object",
        "properties": {
            "query": {"type": "string", "description": "English words: «Voyager launch», «Pale Blue Dot», «Deep Space Network antenna»"},
            "media": {"type": "string", "enum": ["image", "video"]},
            "pick": {"type": "integer", "description": "the number of the result to add (from 1)"},
            "name": {"type": "string", "description": "short English asset name (launch, palebluedot, dsn…)"},
        },
        "required": ["query"],
    }

    async def run(self, args: dict[str, Any]) -> ToolResult:
        query = str(args.get("query") or "").strip()
        kind = "video" if args.get("media") == "video" else "image"
        async with _http(timeout=120, follow_redirects=True) as http:
            try:
                items = await nasa_library(http, query, kind)
            except Exception as exc:  # noqa: BLE001 - reported to the model
                return ToolResult(ok=False, output=f"couldn't reach NASA's library ({type(exc).__name__}) — try again, or motion_fetch_image")
            if not items:
                other = "image" if kind == "video" else "video"
                return ToolResult(ok=False, output=f"nothing in NASA's library for «{query}» as {kind}. Try fewer or other English words, or media={other}.")
            pick = args.get("pick")
            if not pick:
                lines = [f"{i + 1}. {it['title']} ({it['date']}, {it['center']}) — {it['about']}" for i, it in enumerate(items)]
                return ToolResult(ok=True, output=f"NASA {kind}s for «{query}» (call again with pick):\n" + "\n".join(lines))
            if not 1 <= int(pick) <= len(items):
                return ToolResult(ok=False, output=f"pick is out of range (1–{len(items)})")
            item = items[int(pick) - 1]
            found = await _rendition(http, item["manifest"], kind)
            if not found:
                return ToolResult(ok=False, output=f"«{item['title']}» has no file small enough to use — pick another")
            link, size = found
            try:
                async with http.stream("GET", link, headers={"User-Agent": BROWSER_AGENT}) as resp:
                    if resp.status_code >= 400:
                        return ToolResult(ok=False, output=f"the server answered {resp.status_code} — pick another")
                    data = b"".join([chunk async for chunk in resp.aiter_bytes()])
            except Exception as exc:  # noqa: BLE001 - reported to the model
                return ToolResult(ok=False, output=f"couldn't download it ({type(exc).__name__}) — try again or pick another")
        ext = link.rsplit(".", 1)[-1].lower()
        mime = "video/mp4" if kind == "video" else ("image/png" if ext == "png" else "image/jpeg")
        width = height = None
        if kind == "image":
            try:
                import io

                from PIL import Image

                with Image.open(io.BytesIO(data)) as img:
                    width, height = img.size
            except Exception:  # noqa: BLE001 - the engine reads it again
                pass
        base = "".join(c for c in str(args.get("name") or query) if c.isalnum() or c in "-_")[:30] or "nasa"
        async with SessionLocal() as session:
            project = await session.get(MotionProject, self.project_id)
            if not project:
                return ToolResult(ok=False, output="project not found")
            asset = await media.store(
                session, project, data, f"{base}.{ext}", mime, kind, "web",
                credit=f"NASA/{item['center']}", license="Public domain (NASA)",
                meta={"url": link, "nasa_id": item["id"], "title": item["title"], "date": item["date"], "about": item["about"]},
                width=width, height=height,
            )
            key, number = await _attach(session, project, asset, base, summary=f"NASA {kind}: {item['title'][:60]}")
            await session.commit()
        if self.on_change:
            await self.on_change(number)
        return ToolResult(
            ok=True,
            output=f"v{number}: {kind} «{key}» — {item['title']} ({item['date']}, {size // 1024} KB). "
            f"Show it with motion_shot type=archive asset={key} (a slow push and a caption).",
        )


COMMONS_API = "https://commons.wikimedia.org/w/api.php"
# Wikimedia asks every client to say who it is
COMMONS_AGENT = "Rafiq/1.0 (https://github.com/AhmadALSaffan/RAFIQ; motion reference photos)"
REFERENCE_SIDE = 1024
COPY_METHOD = (
    "Copy it as a 3D scene, piece by piece — don't invent a different place:\n"
    "1. Name what you see, left → right and front → back: every tower (its place across the picture "
    "as x from -1 to 1, its height against the tallest, how wide, its form box|slab|round|tapered|"
    "twisted|stepped|triangle|lshape, its top flat|spire|pyramid|dome|crown|helipad|antenna, its façade "
    "grid|bands|fins|curtain|diagrid, its colour or glass tint, a podium), then water, roads, trees, "
    "hills, the sky.\n"
    "2. Build each one as its own `building` (or tree, water, mountain…) with those fields — never a "
    "`city` to copy a real place, and never two towers alike unless they are alike in the picture.\n"
    "3. Match the camera to the photo: its height (street level, a rooftop, the air), its distance and "
    "lens (far skylines: fov 25–35), where the horizon sits; the background gradient and light from its "
    "sky and time of day.\n"
    "4. motion_render_frames, compare with the photo, fix the biggest difference, again."
)


class MotionReferenceTool(Tool):
    """A real photo to copy from, looked at, not added: the model sees it and rebuilds it."""

    name = "motion_reference"
    category = "read"
    description = (
        "Find real photos of a place or a thing (Wikimedia Commons; or the link to an image) and look at "
        "them — to copy a real skyline, a landmark, a street, a building or an object in 3D exactly as "
        "it is. The photos come back to you to see; they aren't added to the video (use "
        "motion_fetch_image for that). Search in English with the place's name: «Dubai Marina skyline», "
        "«Manhattan skyline from Brooklyn», «Riyadh Kingdom Centre»."
    )
    parameters = {
        "type": "object",
        "properties": {
            "query": {"type": "string", "description": "what to find, in English (the place's name + skyline / street / building)"},
            "url": {"type": "string", "description": "or the link to one image to look at"},
            "count": {"type": "integer", "minimum": 1, "maximum": 3, "description": "how many photos to see (default 2)"},
            "skip": {"type": "integer", "minimum": 0, "description": "skip this many results (to see others)"},
        },
    }

    def __init__(self, project_id: str, chat_model: str | None = None) -> None:
        self.project_id = project_id
        self.chat_model = chat_model

    async def _search(self, http: Any, query: str, want: int, skip: int) -> list[dict[str, Any]]:
        resp = await http.get(COMMONS_API, params={
            "action": "query", "format": "json", "generator": "search", "gsrnamespace": "6",
            "gsrsearch": f"{query} filetype:bitmap", "gsrlimit": str(min(20, want + skip + 6)),
            "prop": "imageinfo", "iiprop": "url|size|mime|extmetadata", "iiurlwidth": str(REFERENCE_SIDE),
        })
        resp.raise_for_status()
        pages = sorted((resp.json().get("query") or {}).get("pages", {}).values(), key=lambda p: p.get("index", 0))
        found = []
        for page in pages:
            info = (page.get("imageinfo") or [{}])[0]
            if info.get("mime") not in ("image/jpeg", "image/png", "image/webp") or (info.get("width") or 0) < 800:
                continue
            meta = info.get("extmetadata") or {}
            found.append({
                "title": str(page.get("title", "")).removeprefix("File:"),
                "thumb": info.get("thumburl") or info.get("url"),
                "page": info.get("descriptionurl"),
                "credit": _meta_text(meta, "Artist") or "unknown",
                "license": _meta_text(meta, "LicenseShortName") or "see the page",
            })
        return found[skip: skip + want]

    async def run(self, args: dict[str, Any]) -> ToolResult:
        import base64
        import io

        import httpx
        from PIL import Image

        from rafiq_agent.llm.discovery import supports_vision
        from rafiq_agent.tools.web import _public_only

        query = str(args.get("query") or "").strip()
        url = str(args.get("url") or "").strip()
        if not query and not url:
            return ToolResult(ok=False, output="give a query (the place's name in English) or a url")
        want = max(1, min(3, int(args.get("count") or 2)))
        try:
            async with httpx.AsyncClient(timeout=40, follow_redirects=True, headers={"User-Agent": COMMONS_AGENT}) as http:
                if url:
                    if why := await _public_only(url):
                        return ToolResult(ok=False, output=why)
                    items = [{"title": url.rsplit("/", 1)[-1][:80], "thumb": url, "page": url, "credit": "", "license": ""}]
                else:
                    items = await self._search(http, query, want, max(0, int(args.get("skip") or 0)))
                if not items:
                    return ToolResult(ok=False, output="no photos found — try other words (the place's English name, + skyline, + aerial)")
                images: list[str] = []
                lines: list[str] = []
                for item in items:
                    resp = await http.get(item["thumb"])
                    if resp.status_code >= 400 or len(resp.content) > MAX_IMAGE:
                        continue
                    try:
                        with Image.open(io.BytesIO(resp.content)) as img:
                            img = img.convert("RGB")
                            img.thumbnail((REFERENCE_SIDE, REFERENCE_SIDE))
                            out = io.BytesIO()
                            img.save(out, "JPEG", quality=82)
                            size = img.size
                    except Exception:  # noqa: BLE001 - not a picture after all: skip it
                        continue
                    images.append("data:image/jpeg;base64," + base64.b64encode(out.getvalue()).decode())
                    credit = f" — {item['credit']}, {item['license']}" if item["credit"] else ""
                    lines.append(f"{len(images)}. {item['title']} ({size[0]}×{size[1]}){credit} {item['page']}")
        except httpx.HTTPError as exc:
            return ToolResult(ok=False, output=f"couldn't reach the photos: {exc}")
        if not images:
            return ToolResult(ok=False, output="the photos wouldn't open — try another query or skip")
        listing = "\n".join(lines)
        if supports_vision(self.chat_model or "") is False:
            return ToolResult(ok=True, output=f"{listing}\n\n(this model can't see pictures: build from what you know of the place)\n\n{COPY_METHOD}")
        return ToolResult(ok=True, output=f"{listing}\n\n{COPY_METHOD}", images=images)


def _meta_text(meta: dict[str, Any], key: str) -> str:
    """A Commons metadata field (often HTML) as short plain text."""
    import re

    html = str((meta.get(key) or {}).get("value") or "")
    return re.sub(r"\s+", " ", re.sub(r"<[^>]+>", "", html)).strip()[:80]


def media_tools(project_id: str, on_change: Any = None) -> list[Tool]:
    return [
        MotionTtsTool(project_id, on_change),
        MotionTranscribeTool(project_id, on_change),
        MotionAssetsTool(project_id, on_change),
        MotionStockTool(project_id, on_change),
        MotionImageTool(project_id, on_change),
        MotionFetchImageTool(project_id, on_change),
        MotionFetchModelTool(project_id, on_change),
        MotionFetchNasaTool(project_id, on_change),
    ]
