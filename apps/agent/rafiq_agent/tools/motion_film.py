"""motion_film: a whole documentary from one short storyboard.

The model sends the film as a list of shots — each a type, a line of narration and one or two
fields — and this tool does the rest in one go: fetches every real model, map and photograph
the shots need (kept in a library shared by all projects, so the next film costs nothing),
speaks each line with the user's voice provider, times each shot to its line, writes the
subtitles, lays a score under the voice, builds every shot from the tested library
(motion/film.py) and saves the scene as one version. A weak model makes one call of a few
hundred characters instead of thousands of lines of 3D, and needs no taste of its own: the
taste is in the library."""

from __future__ import annotations

import hashlib
import io
from pathlib import Path
from typing import Any

from rafiq_agent.config import DATA_DIR
from rafiq_agent.core import motion as service
from rafiq_agent.motion import film, media, packs, places
from rafiq_agent.storage.db import SessionLocal
from rafiq_agent.storage.models import MotionProject
from rafiq_agent.tools.base import Tool, ToolResult

LIBRARY = DATA_DIR / "motion-library"
AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"
LEAD, TAIL = 0.5, 0.9            # silence before a shot's line, and after it


def mp3_seconds(data: bytes) -> float | None:
    """Length of an MP3 by walking its frames (no decoder needed)."""
    i = 0
    if data[:3] == b"ID3" and len(data) > 10:
        i = 10 + ((data[6] & 0x7F) << 21 | (data[7] & 0x7F) << 14 | (data[8] & 0x7F) << 7 | (data[9] & 0x7F))
    rates = {3: [None, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320], 2: [None, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160]}
    srs = {3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000]}
    seconds, frames = 0.0, 0
    while i + 4 <= len(data):
        if data[i] != 0xFF or (data[i + 1] & 0xE0) != 0xE0:
            i += 1
            continue
        ver = (data[i + 1] >> 3) & 3
        layer = (data[i + 1] >> 1) & 3
        bi, si, pad = (data[i + 2] >> 4) & 15, (data[i + 2] >> 2) & 3, (data[i + 2] >> 1) & 1
        if ver == 1 or layer != 1 or bi in (0, 15) or si == 3:
            i += 1
            continue
        kbps = rates[3 if ver == 3 else 2][bi]
        sr = srs[ver][si]
        samples = 1152 if ver == 3 else 576
        size = int((samples / 8) * kbps * 1000 / sr) + pad
        if size < 4:
            i += 1
            continue
        seconds += samples / sr
        frames += 1
        i += size
    return round(seconds, 3) if frames else None


async def _library_file(url: str, kind: str) -> tuple[bytes, str]:
    """A shot's model or picture, from the shared library or downloaded once into it."""
    import httpx

    LIBRARY.mkdir(parents=True, exist_ok=True)
    name = hashlib.sha1(url.encode()).hexdigest()[:20] + Path(url.split("?")[0]).suffix.lower()
    path = LIBRARY / name
    mime = "model/gltf-binary" if kind == "model" else ("image/png" if name.endswith(".png") else "image/jpeg")
    if path.exists() and path.stat().st_size > 1000:
        return path.read_bytes(), mime
    import asyncio

    from rafiq_agent.tools.motion_media import COMMONS_AGENT

    # the same file elsewhere when the first source is down: Solar System Scope's maps are on
    # Wikimedia Commons too; NASA's originals have a smaller "large" copy
    tries = [(url, AGENT)]
    if url.startswith(film.SSS):
        tries.append(("https://commons.wikimedia.org/wiki/Special:FilePath/Solarsystemscope_texture_" + url[len(film.SSS):], COMMONS_AGENT))
    if url.endswith("~orig.jpg"):
        tries.append((url.replace("~orig.jpg", "~large.jpg"), AGENT))
    data, why = b"", ""
    for link, agent in tries:
        for attempt in range(3):
            try:
                async with httpx.AsyncClient(timeout=300, follow_redirects=True, headers={"User-Agent": agent, "Accept": "*/*", "Accept-Encoding": "identity"}) as http:
                    resp = await http.get(link)
                if resp.status_code < 400:
                    data = resp.content
                    break
                why = f"the server answered {resp.status_code}"
                if resp.status_code in (403, 404):
                    break
            except httpx.HTTPError as exc:
                why = str(exc) or type(exc).__name__
            await asyncio.sleep(1.5 * (attempt + 1))
        if data:
            break
    if not data:
        raise RuntimeError(f"{url.rsplit('/', 1)[-1]}: {why}")
    if kind == "model" and data[:4] != b"glTF":
        raise RuntimeError(f"{url.rsplit('/', 1)[-1]}: not a 3D model")
    if kind == "image" and data[:3] != b"\xff\xd8\xff" and data[:8] != b"\x89PNG\r\n\x1a\n":
        raise RuntimeError(f"{url.rsplit('/', 1)[-1]}: not a picture")
    path.write_bytes(data)
    return data, mime


class MotionFilmTool(Tool):
    name = "motion_film"
    category = "write"
    description = (
        "READY-MADE TEMPLATES — only when the user asks for a quick ready video or a template (\"سريع\", \"جاهز\", "
        "\"قالب\"). Otherwise build the video yourself from motion_library's real shapes, your way. "
        "Makes a WHOLE video in ONE call from a short storyboard — a launch film for an app or product, a "
        "kinetic-type reel, an explainer, a real place (a city at night, a desert at sunset, a road through "
        "trees), a space documentary — or any mix. Give the shots in order; each has a `type`, an optional "
        "narration line `say` (spoken and subtitled), and its own one to four fields. The tool fetches every "
        "real model, sky, material and photograph, records the narration, times each shot to its line, adds "
        "subtitles, music and transitions, and builds each shot from a tested template. Do not write layers "
        "or 3D yourself for such a video; do not call it once per shot.\n"
        "MOTION GRAPHICS (launch, promo, explainer):\n" + "\n".join(f"- {k}: {v}" for k, v in packs.PACK_TYPES.items())
        + "\nREAL PLACES AND DEVICES:\n"
        "- place: a real-world scene {time: day|sunset|night, sky: words, ground: asphalt|grass|sand|snow|dirt|cobblestone|concrete|none, "
        "road: true, city: true, things: [{model: words like tree|street lamp|rock|bench|shrub|flower|palm, count}], camera: drive|orbit|crane|push|aerial|static, label}\n"
        "- device: a modern phone or laptop turning in a studio with the user's screenshot on it {device: phone|laptop, image: an image asset key, title}\n"
        "SPACE DOCUMENTARY:\n" + "\n".join(f"- {k}: {v}" for k, v in film.SHOT_TYPES.items())
        + "\nplanet: " + ", ".join(film.PLANETS) + ". Real photos (type photo) are only the spacecraft's own.\n"
        "Pick `theme` (midnight, ember, mono, paper, neon, forest) and the brand's `color` if it has one; `music` fits the mood. "
        "Write lines a person would say: short, concrete, real numbers and dates."
    )
    parameters = {
        "type": "object",
        "properties": {
            "title": {"type": "string", "description": "the video's title (title and solar_system shots use it when they have none)"},
            "subtitle": {"type": "string"},
            "theme": {"type": "string", "enum": list(packs.THEMES), "description": "the colours of the motion-graphics shots (default midnight)"},
            "color": {"type": "string", "description": "the brand's main colour, #rrggbb (optional)"},
            "probe": {"type": "string", "description": "space: the spacecraft (default voyager)"},
            "voice": {"type": "boolean", "description": "speak the narration (default true; false = subtitles only)"},
            "music": {"type": "string", "enum": ["cinematic", "ambient", "epic", "corporate", "house", "lofi", "synthwave", "piano", "arabic", "playful", "tension", "none"],
                      "description": "the score (default: cinematic for space and places, corporate for launches)"},
            "shots": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "type": {"type": "string", "enum": [*packs.PACK_TYPES, "place", "device", *film.SHOT_TYPES]},
                        "say": {"type": "string", "description": "the narration over this shot (one to three sentences)"},
                        "text": {"type": "string"}, "sub": {"type": "string"}, "title": {"type": "string"}, "subtitle": {"type": "string"},
                        "label": {"type": "string", "description": "a small corner tag (place and date)"},
                        "items": {"type": "array", "items": {}, "description": "features: [{icon, label}] · steps: [label] · timeline: [{year, label}]"},
                        "value": {"type": "number"}, "unit": {"type": "string"}, "values": {"type": "array", "items": {"type": "number"}},
                        "labels": {"type": "array", "items": {"type": "string"}}, "chart": {"type": "string", "enum": ["bar", "line"]},
                        "author": {"type": "string"}, "left": {"type": "object"}, "right": {"type": "object"},
                        "points": {"type": "array", "items": {"type": "array", "items": {"type": "number"}}, "description": "globe: [[lat, lon]…], the first is home"},
                        "button": {"type": "string"}, "url": {"type": "string"},
                        "time": {"type": "string", "enum": list(places.TIMES)}, "sky": {"type": "string"}, "ground": {"type": "string"},
                        "road": {"type": "boolean"}, "city": {"type": "boolean"}, "things": {"type": "array", "items": {}},
                        "camera": {"type": "string", "enum": list(places.CAMERAS)}, "device": {"type": "string", "enum": list(places.DEVICES)},
                        "image": {"type": "string", "description": "device: the screenshot's asset key in the scene"},
                        "planet": {"type": "string", "enum": list(film.PLANETS)}, "photo": {"type": "string", "enum": list(film.PHOTOS)},
                        "to": {"type": "number"},
                    },
                    "required": ["type"],
                },
            },
        },
        "required": ["shots"],
    }

    def __init__(self, project_id: str, on_change: Any = None) -> None:
        self.project_id = project_id
        self.on_change = on_change

    async def run(self, args: dict[str, Any]) -> ToolResult:
        from rafiq_agent.core.agent_runtime import load_settings

        raw = args.get("shots") or []
        if not isinstance(raw, list) or not raw:
            return ToolResult(ok=False, output="give `shots`: the film's shots in order, each {type, say, …}")
        probe_name = str(args.get("probe") or "voyager").lower().strip()
        if probe_name not in film.ASSETS or film.ASSETS[probe_name]["kind"] != "model":
            probe_name = "voyager"
        problems: list[str] = []
        shots: list[dict[str, Any]] = []
        for i, s in enumerate(raw):
            kinds = [*packs.PACK_TYPES, "place", "device", *film.SHOT_TYPES]
            if not isinstance(s, dict) or s.get("type") not in kinds:
                problems.append(f"shot {i + 1}: type must be one of {', '.join(kinds)}")
                continue
            shot = {**s, "id": f"f{i + 1}", "probe": probe_name}
            if shot["type"] in ("leave", "flyby") and shot.get("planet") not in film.PLANETS:
                shot["planet"] = "earth" if shot["type"] == "leave" else "jupiter"
            if shot["type"] == "photo" and shot.get("photo") not in film.PHOTOS:
                problems.append(f"shot {i + 1}: photo must be one of {', '.join(film.PHOTOS)}")
                continue
            if shot["type"] in ("title", "solar_system"):
                shot.setdefault("title", args.get("title") or "")
                shot.setdefault("subtitle", args.get("subtitle") or "")
            shots.append(shot)
        if problems and not shots:
            return ToolResult(ok=False, output="\n".join(problems))

        settings = await load_settings()
        speak = args.get("voice", True) is not False and (settings.tts_provider or "none") != "none"
        async with SessionLocal() as session:
            project = await session.get(MotionProject, self.project_id)
            if not project:
                return ToolResult(ok=False, output="project not found")
            comp = {**(project.scene.get("composition") or {})}
            # the user's own pictures (a screenshot for a device shot) stay; an earlier film's don't pile up
            assets_entries: dict[str, dict[str, Any]] = {k: v for k, v in (project.scene.get("assets") or {}).items()
                                                         if not (k in film.ASSETS or k.startswith(("vo_", "sky_", "mat_", "model_")))}
            # the real things the shots need, from the shared library
            need = list(dict.fromkeys(n for shot in shots for n in film.needed_assets(shot)))
            import asyncio

            gate = asyncio.Semaphore(4)

            async def fetch(key: str) -> tuple[bytes, str] | Exception:
                async with gate:
                    try:
                        return await _library_file(film.ASSETS[key]["url"], film.ASSETS[key]["kind"])
                    except Exception as exc:  # noqa: BLE001 — a missing map makes a plainer shot, not a failed film
                        return exc

            fetched = dict(zip(need, await asyncio.gather(*(fetch(k) for k in need)), strict=True))
            for key in need:
                src = film.ASSETS[key]
                got = fetched[key]
                if isinstance(got, Exception):
                    problems.append(f"{key}: {got}")
                    continue
                data, mime = got
                width = height = None
                if src["kind"] == "image":
                    try:
                        from PIL import Image

                        with Image.open(io.BytesIO(data)) as img:
                            width, height = img.size
                    except Exception:  # noqa: BLE001
                        pass
                name = f"{key}.glb" if src["kind"] == "model" else f"{key}{'.png' if mime == 'image/png' else '.jpg'}"
                asset = await media.store(session, project, data, name, mime, src["kind"], "library", credit=src.get("credit"), width=width, height=height)
                entry: dict[str, Any] = {"type": src["kind"], "src": f"asset://{asset.id}", "name": name, "credit": src.get("credit") or ""}
                if width:
                    entry.update({"width": width, "height": height})
                assets_entries[key] = entry
            # real skies, materials and models for the place shots, from Poly Haven's library
            from rafiq_agent.motion import library

            lib_need = list(dict.fromkeys(n for shot in shots if shot["type"] == "place" for n in places.place_needs(shot)))

            def lib_fetch(kind: str, words: str) -> list[tuple[str, bytes, str]]:
                if kind == "sky":
                    _, data = library.find_sky(words)
                    return [("", data, "image/jpeg")]
                if kind == "model":
                    _, data = library.find_model(words)
                    return [("", data, "model/gltf-binary")]
                hits = library.search(words, "material", 1)
                if not hits:
                    raise RuntimeError(f"no material for «{words}»")
                maps = library.material(hits[0]["id"])
                return [(suffix, maps[role], "image/jpeg") for role, suffix in (("color", ""), ("normal", "_normal")) if role in maps]

            async def lib_get(item: tuple[str, str, str]) -> list[tuple[str, bytes, str]] | Exception:
                async with gate:
                    try:
                        return await asyncio.to_thread(lib_fetch, item[1], item[2])
                    except Exception as exc:  # noqa: BLE001
                        return exc

            for (key, kind, words), got in zip(lib_need, await asyncio.gather(*(lib_get(n) for n in lib_need)), strict=True):
                if isinstance(got, Exception):
                    problems.append(f"{words}: {got}")
                    continue
                for suffix, data, mime in got:
                    kind_ = "model" if kind == "model" else "image"
                    name = f"{key}{suffix}{'.glb' if kind_ == 'model' else '.jpg'}"
                    asset = await media.store(session, project, data, name, mime, kind_, "library", credit="Poly Haven (CC0)")
                    assets_entries[f"{key}{suffix}"] = {"type": kind_, "src": f"asset://{asset.id}", "name": name, "credit": "Poly Haven (CC0)"}
            have = set(assets_entries)

            # the narration: one line per shot, each shot as long as its line needs
            audio: list[dict[str, Any]] = []
            lengths: list[tuple[float, float | None]] = []
            voice_failed = ""
            for shot in shots:
                text = str(shot.get("say") or "").strip()
                speech = None
                if text and speak and not voice_failed:
                    try:
                        data, mime = await media.speak(session, text, settings.tts_provider, settings.tts_voice)
                        vo = await media.store_voiceover(session, project, data, mime, text)
                        speech = vo.duration or (mp3_seconds(data) if mime != "audio/wav" else None) or len(text) / 14
                        key = f"vo_{shot['id']}"
                        assets_entries[key] = {"type": "audio", "src": f"asset://{vo.id}", "name": vo.name}
                        audio.append({"id": key, "source": "asset", "asset": key, "at": 0.0, "gain": -4, "duck": "score"})
                    except media.MediaError as exc:
                        voice_failed = str(exc)
                least = film.MIN_LENGTH.get(shot["type"]) or packs.PACK_MIN.get(shot["type"]) or {"place": 6.0, "device": 4.5}[shot["type"]]
                if speech is None and text:
                    lengths.append((max(least, len(text) / 13 + LEAD + TAIL), None))
                else:
                    lengths.append((max(least, (speech or 0) + LEAD + TAIL), speech))

            # the timeline
            layers: list[dict[str, Any]] = []
            t = 0.0
            for shot, (length, speech) in zip(shots, lengths, strict=True):
                s, e = round(t, 3), round(t + length, 3)
                if shot["type"] in packs.PACK_TYPES:
                    layers += packs.shot_pack(shot["id"], s, e, shot, comp)
                elif shot["type"] == "place":
                    layers += places.shot_place(shot["id"], s, e, shot, have)
                elif shot["type"] == "device":
                    layers += places.shot_device(shot["id"], s, e, shot, have)
                else:
                    layers += film.build_shot(shot, s, e, have, comp)
                text = str(shot.get("say") or "").strip()
                if text:
                    layers += film.subtitles(shot["id"], text, s + LEAD, speech or (length - LEAD - TAIL))
                if speech is not None:
                    for track in audio:
                        if track["id"] == f"vo_{shot['id']}":
                            track["at"] = round(s + LEAD, 3)
                t = e
            total = round(t, 3)
            graphic = sum(shot["type"] in packs.PACK_TYPES or shot["type"] == "device" for shot in shots) > len(shots) / 2
            music = args.get("music") or ("corporate" if graphic else "cinematic")
            if music != "none":
                audio.insert(0, {"id": "score", "source": "compose", "style": music, "key": "Am", "tempo": 60, "at": 0.0, "end": total,
                                 "gain": -24 if audio else -18, "fadeIn": 2.0, "fadeOut": 4.0})
            comp.update({"duration": total, "background": "brand.surface", "fps": comp.get("fps") or 30})
            scene = {**project.scene, "composition": comp, "assets": assets_entries, "layers": layers, "audio": audio,
                     "palette": packs.palette(args.get("theme"), args.get("color")),
                     "fonts": {"display": "Readex Pro", "body": "IBM Plex Sans Arabic", "latin": "Inter"}}
            if args.get("title"):
                scene["title"] = args["title"]
            patch = [{"op": "replace", "path": "", "value": scene}]
            try:
                scene, version = await service.change(session, project, patch, "model", f"film: {len(shots)} shots, {total:g} s")
            except service.MotionChangeError as exc:
                detail = "; ".join(f"{e['path']}: {e['message']}" for e in exc.errors[:6])
                return ToolResult(ok=False, output=f"the film didn't fit the scene format: {detail}")
            await session.commit()
        # the kit reads the settings in a session of its own: only after this one has let go
        async with SessionLocal() as session:
            project = await session.get(MotionProject, self.project_id)
            kit = await service.kit_for(session, project, scene)
        if self.on_change:
            await self.on_change(version.number)
        result = await service.check(scene, kit)
        plan = "\n".join(f"  {sh['id']} {sh['type']}: {round(sum(x[0] for x in lengths[:i]), 1)}–{round(sum(x[0] for x in lengths[:i + 1]), 1)} s"
                         for i, sh in enumerate(shots))
        notes = []
        if voice_failed:
            notes.append(f"no voice ({voice_failed}) — the narration is on screen as subtitles")
        elif not speak:
            notes.append("no voice provider is set — the narration is on screen as subtitles")
        if problems:
            notes.append("skipped: " + "; ".join(problems[:6]))
        return ToolResult(
            ok=True,
            output=f"v{version.number}: the film is built — {len(shots)} shots, {total:g} s.\n{plan}\n"
            + ("\n".join(notes) + "\n" if notes else "")
            + f"check:\n{service.format_issues([i for i in result['issues'] if i['code'] != 'M001'], limit=8)}\n"
            "Done. Tell the user it's ready to watch in the preview and to export when happy. "
            "Change one shot only if the user asks (call motion_film again with the whole list).",
        )
