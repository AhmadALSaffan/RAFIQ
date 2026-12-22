"""motion_shot: a whole documentary shot from a few words. The tool fetches what the shot
needs (the real planet maps, the probe's NASA model, the Milky Way) the first time, builds
the tested scene with the photoreal look, places it in the timeline and checks it."""

from __future__ import annotations

import re
from typing import Any

from rafiq_agent.core import motion as service
from rafiq_agent.motion import shots
from rafiq_agent.storage.db import SessionLocal
from rafiq_agent.storage.models import MotionProject
from rafiq_agent.tools.base import Tool, ToolResult


def _shot_ids(layers: list[dict[str, Any]]) -> list[str]:
    seen: list[str] = []
    for layer in layers:
        m = re.match(r"^(s\d+)_", str(layer.get("id") or ""))
        if m and m.group(1) not in seen:
            seen.append(m.group(1))
    return seen


class MotionShotTool(Tool):
    name = "motion_shot"
    category = "write"
    description = (
        "Build a whole shot of a documentary in one call — the engine makes a tested, photoreal scene "
        "(real NASA model, real planet maps, the real Milky Way, the camera finish, a caption). Use it "
        "for space, science and history films instead of writing 3D by hand. Shots go one after the "
        "other in the timeline (`at` defaults to the end of the last shot); calling again with the same "
        "`id` replaces that shot. Types:\n"
        "- title: a title (and subcaption) over the real star sky. {title, subcaption}\n"
        "- archive: a real photo or archive video (asset from motion_fetch_nasa / motion_fetch_image) with a "
        "slow push and a caption. {asset, caption, push: in|out, from: seconds into a video}\n"
        "- probe_recede: the probe faces the camera with a planet behind, and drifts away. {probe, planet, caption}\n"
        "- flyby: a planet slides past, the probe crosses the foreground, a camera flash. {probe, planet, caption}\n"
        "- photo_to_planet: a real photo, the camera dives into one point of it, which becomes the 3D planet. "
        "{asset, point: [x, y] in 0..1 where the planet is in the photo, planet, caption}\n"
        "- signal: a pulse of light between Earth and the probe, labelled as a visualization. {probe, planet, caption}\n"
        "- counter: a number counting up over the stars (distance, years). {from, to, unit, caption}\n"
        "planet: earth, moon, mars, jupiter, saturn, uranus, neptune. probe: voyager (NASA's model), or another "
        "mission's name (fetched from NASA's 3D catalogue). Captions in the user's language. After building all "
        "shots, look at a few draft frames (motion_render_frames)."
    )
    parameters = {
        "type": "object",
        "properties": {
            "type": {"type": "string", "enum": list(shots.SHOT_TYPES)},
            "id": {"type": "string", "description": "s1, s2… — the same id replaces that shot"},
            "at": {"type": "number", "description": "start, seconds (default: after the last shot)"},
            "duration": {"type": "number", "description": "seconds (default per type: 7–16)"},
            "caption": {"type": "string"},
            "subcaption": {"type": "string"},
            "title": {"type": "string"},
            "label": {"type": "string", "description": "a small tag at the top (e.g. «تصوّر توضيحي», «صورة حقيقية»)"},
            "asset": {"type": "string", "description": "archive / photo_to_planet: the photo or video asset"},
            "point": {"type": "array", "items": {"type": "number"}, "description": "photo_to_planet: [x, y] 0..1"},
            "planet": {"type": "string"},
            "probe": {"type": "string"},
            "push": {"type": "string", "enum": ["in", "out"]},
            "from": {"type": "number", "description": "archive video: start this many seconds in · counter: first number"},
            "to": {"type": "number", "description": "counter: last number"},
            "unit": {"type": "string", "description": "counter: «كم», «سنة»…"},
            "quality": {"type": "string", "enum": ["high", "ultra"]},
        },
        "required": ["type"],
    }

    def __init__(self, project_id: str, on_change: Any = None) -> None:
        self.project_id = project_id
        self.on_change = on_change

    async def _fetch(self, key: str, kind: str, name: str) -> str | None:
        """Gets a map or model into the project; None when it worked, else why not."""
        from rafiq_agent.tools.motion_media import MotionFetchImageTool, MotionFetchModelTool

        if kind == "model":
            url = shots.PROBE_MODELS.get(name)
            res = await MotionFetchModelTool(self.project_id).run({"url": url, "name": key} if url else {"query": name, "name": key})
        else:
            file = shots.SKY_MAP if kind == "sky" else shots.PLANET_MAPS[name][kind]
            res = await MotionFetchImageTool(self.project_id).run({"url": f"https://commons.wikimedia.org/wiki/File:{file}", "name": key})
        return None if res.ok else res.output.splitlines()[0]

    async def run(self, args: dict[str, Any]) -> ToolResult:
        kind = str(args.get("type") or "")
        if kind not in shots.SHOT_TYPES:
            return ToolResult(ok=False, output=f"type must be one of: {', '.join(shots.SHOT_TYPES)}")
        planet = str(args.get("planet") or "earth").lower().strip()
        if planet not in shots.PLANET_MAPS:
            return ToolResult(ok=False, output=f"planet must be one of: {', '.join(shots.PLANET_MAPS)}")
        async with SessionLocal() as session:
            project = await session.get(MotionProject, self.project_id)
            if not project:
                return ToolResult(ok=False, output="project not found")
            scene = project.scene
        layers = scene.get("layers") or []
        assets = scene.get("assets") or {}
        if kind in ("archive", "photo_to_planet"):
            if not args.get("asset"):
                return ToolResult(ok=False, output=f"{kind} needs `asset`: a real photo or video — get one with motion_fetch_nasa (query, media, pick) first")
            if args["asset"] not in assets:
                return ToolResult(ok=False, output=f"no asset {args['asset']!r} — the scene has: {', '.join(assets) or 'none'}")
            if kind == "photo_to_planet" and assets[args["asset"]].get("type") != "image":
                return ToolResult(ok=False, output="photo_to_planet needs a photo (image asset)")
        if kind == "counter" and args.get("to") is None:
            return ToolResult(ok=False, output="counter needs `to` (and `from`, `unit`)")
        ids = _shot_ids(layers)
        sid = str(args.get("id") or f"s{len(ids) + 1}")
        if not re.match(r"^s\d+$", sid):
            return ToolResult(ok=False, output="id must look like s1, s2…")
        others = [layer for layer in layers if not str(layer.get("id", "")).startswith(f"{sid}_")]
        last = max((float(layer.get("end", 0)) for layer in others), default=0.0)
        old = [layer for layer in layers if str(layer.get("id", "")).startswith(f"{sid}_")]
        at = float(args["at"]) if args.get("at") is not None else (min(float(layer["start"]) for layer in old) if old else last)
        duration = float(args.get("duration") or shots.DEFAULT_LENGTH[kind])
        duration = max(4.0, min(60.0, duration))
        shot = {**args, "type": kind, "id": sid, "at": round(at, 2), "duration": duration, "planet": planet, "probe": str(args.get("probe") or "voyager").lower()}

        problems = []
        for key, need, name in shots.needed_assets(shot):
            if key in assets:
                continue
            why = await self._fetch(key, need, name)
            if why:
                problems.append(f"{key}: {why}")
        async with SessionLocal() as session:
            project = await session.get(MotionProject, self.project_id)
            scene = project.scene
            comp = scene.get("composition") or {}
            built = shots.build(shot, scene.get("assets") or {}, comp)
            end = round(at + duration, 2)
            kept = [layer for layer in scene.get("layers") or [] if not str(layer.get("id", "")).startswith(f"{sid}_")]
            index = next((i for i, layer in enumerate(scene.get("layers") or []) if str(layer.get("id", "")).startswith(f"{sid}_")), None)
            if index is None:
                # in time order: before the first layer that starts after this shot
                index = next((i for i, layer in enumerate(kept) if float(layer.get("start", 0)) >= end - 1e-6), len(kept))
            else:
                index = sum(1 for layer in (scene.get("layers") or [])[:index] if not str(layer.get("id", "")).startswith(f"{sid}_"))
            new_layers = kept[:index] + built + kept[index:]
            patch: list[dict[str, Any]] = [{"op": "replace", "path": "/layers", "value": new_layers}]
            if end > float(comp.get("duration") or 0):
                patch.append({"op": "replace", "path": "/composition/duration", "value": end})
            try:
                scene, version = await service.change(session, project, patch, "model", f"shot {sid}: {kind}")
            except service.MotionChangeError as exc:
                detail = "; ".join(f"{e['path']}: {e['message']}" for e in exc.errors[:6])
                return ToolResult(ok=False, output=f"the shot didn't fit the scene: {detail}")
            kit = await service.kit_for(session, project, scene)
            await session.commit()
        result = await service.check(scene, kit)
        if self.on_change:
            await self.on_change(version.number)
        note = f"\n(could not fetch: {'; '.join(problems)} — the shot uses a plain stand-in there)" if problems else ""
        mid = round(at + duration * 0.5, 1)
        return ToolResult(
            ok=True,
            output=f"v{version.number}: shot {sid} ({kind}) {at:g}–{end:g} s.{note}\n"
            f"check:\n{service.format_issues(result['issues'])}\n"
            f"Next: the next shot (at {end:g}), or look: motion_render_frames times=[{mid}].",
        )
