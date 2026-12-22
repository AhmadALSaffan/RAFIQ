"""motion_library: the real shapes a video is built from, for the model to choose and arrange
itself — not a finished film. Search by words, add what fits the story, get back a piece ready
to drop into a scene (sized, standing on the ground, its maps tiled), or the base of a scene
for a mood (space, day, sunset, night, studio) with the light and the finish already right.

Sources: Poly Haven (CC0: ~500 models — trees, plants, rocks, furniture, lamps, props —
~1000 skies, ~900 materials), NASA's 3D catalogue (spacecraft, rovers, telescopes), real planet
maps (Solar System Scope, CC BY 4.0) and NASA's image library. Everything is fetched once into
a library every project shares."""

from __future__ import annotations

import asyncio
import json
import re
from typing import Any

from rafiq_agent.motion import film, library, media
from rafiq_agent.storage.db import SessionLocal
from rafiq_agent.storage.models import MotionProject
from rafiq_agent.tools.base import Tool, ToolResult

KINDS = ("model", "sky", "material", "spacecraft", "planet", "photo")
MOODS = ("space", "day", "sunset", "night", "studio")
# rough real heights (m) by what a model is, so a tree isn't the size of a cup
SIZE_BY_WORD = [(r"tree|palm|sapling|fir|pine", 6.0), (r"lamp|pole|light|hydrant|sign", 4.0), (r"rock|boulder|stump|root", 1.6), (r"bush|shrub", 1.4),
                (r"flower|grass|plant|fern|weed|moss", 0.6), (r"chair|seat|bench|table|sofa|desk|bed", 1.0), (r"barrel|crate|box|bag|bin", 0.9),
                (r"laptop|camera|phone|radio|cassette|tool|drill|book|cup|bottle|lantern", 0.4), (r"tv|television|console|monitor", 0.9)]


def _guess_size(name: str) -> float:
    for pattern, size in SIZE_BY_WORD:
        if re.search(pattern, name.lower()):
            return size
    return 1.2


class MotionLibraryTool(Tool):
    name = "motion_library"
    category = "write"
    description = (
        "START HERE for any 3D video: the library of REAL shapes to build your own scenes from — you choose "
        "and arrange them for the story, every video different (nothing here is a finished film). Typical "
        "flow: look (the mood's base) → add the shapes the story needs → one motion_patch_scene per shot "
        "with your camera and your arrangement. Actions:\n"
        "- search {query, kind}: find by words (Arabic or English). kind: model (trees, palms, plants, rocks, "
        "furniture, street lamps, props — real scanned objects), sky (360° real skies: day, sunset, overcast, "
        "night with stars), material (asphalt, grass, sand, brick, wood, concrete, snow…), spacecraft (NASA "
        "models: Voyager, Cassini, Hubble, ISS, James Webb, rovers…), planet (sun, mercury…neptune, moon), "
        "photo (NASA's real photographs).\n"
        "- add {id or query, kind, key?}: brings it into the project and returns a ready piece of scene3d "
        "(a model sized and standing on the ground, a planet with its atmosphere, a tiled ground, a sky as "
        "the environment). Put it in your scene where your story needs it; repeat it with other positions, "
        "rotations and sizes.\n"
        "- look {mood: space|day|sunset|night|studio}: the base of a scene3d for that mood — sky, light, "
        "stars, ground, camera finish — to build your objects on.\n"
        "Things not in the library: the engine's own kinds (building, city, house, road, car, person, "
        "streetLamp, tree with variant pine/palm/round/autumn) are stylized; for real people use a photo or "
        "video (motion_stock)."
    )
    parameters = {
        "type": "object",
        "properties": {
            "action": {"type": "string", "enum": ["search", "add", "look"]},
            "query": {"type": "string", "description": "search/add: words for what you want («palm tree», «سماء ليل بنجوم», «Cassini»)"},
            "kind": {"type": "string", "enum": list(KINDS)},
            "id": {"type": "string", "description": "add: an id from search (else the best match for query)"},
            "key": {"type": "string", "description": "add: the asset's name in the scene (default: from the id)"},
            "mood": {"type": "string", "enum": list(MOODS)},
        },
        "required": ["action"],
    }

    def __init__(self, project_id: str, on_change: Any = None) -> None:
        self.project_id = project_id
        self.on_change = on_change

    async def run(self, args: dict[str, Any]) -> ToolResult:
        action = args.get("action")
        try:
            if action == "search":
                return await self._search(str(args.get("query") or ""), str(args.get("kind") or "model"))
            if action == "add":
                return await self._add(args)
            if action == "look":
                return await self._look(str(args.get("mood") or "space"))
        except Exception as exc:  # noqa: BLE001 — a failed fetch is a message to the model, not a crash
            return ToolResult(ok=False, output=f"{action} failed: {exc}")
        return ToolResult(ok=False, output="action must be search, add or look")

    # ── search ────────────────────────────────────────────────────────────────────────────

    async def _search(self, query: str, kind: str) -> ToolResult:
        if kind in ("model", "sky", "material"):
            hits = await asyncio.to_thread(library.search, query, kind, 10)
            pick = library.picked_model(query) if kind == "model" else None
            lines = [f"- {h['id']}: {h['name']} ({', '.join(h['categories'][:3])})" + ("  ← recommended" if h["id"] == pick else "") for h in hits]
            if pick and pick not in [h["id"] for h in hits]:
                lines.insert(0, f"- {pick}: recommended for «{query}»")
            return ToolResult(ok=True, output="\n".join(lines) or f"nothing for «{query}» — try other words (English works best)")
        if kind == "planet":
            return ToolResult(ok=True, output="planets: sun, mercury, venus, earth (clouds, city lights, atmosphere), moon, mars, jupiter, saturn (rings), uranus, neptune")
        if kind == "spacecraft":
            import httpx

            from rafiq_agent.tools.motion_media import nasa_models

            async with httpx.AsyncClient(timeout=60, follow_redirects=True) as http:
                found = await nasa_models(http, query or "spacecraft", want=8)
            return ToolResult(ok=True, output="\n".join(f"- {f['title']}" for f in found) or f"no NASA model for «{query}»")
        if kind == "photo":
            import httpx

            async with httpx.AsyncClient(timeout=60) as http:
                r = await http.get("https://images-api.nasa.gov/search", params={"q": query, "media_type": "image"})
            items = r.json().get("collection", {}).get("items", [])[:10]
            return ToolResult(ok=True, output="\n".join(f"- {i['data'][0]['nasa_id']}: {i['data'][0]['title'][:80]}" for i in items) or "no photos")
        return ToolResult(ok=False, output=f"kind must be one of {', '.join(KINDS)}")

    # ── add ───────────────────────────────────────────────────────────────────────────────

    async def _store(self, items: list[tuple[str, bytes, str, str]], credit: str) -> list[str]:
        """Stores (key hint, data, mime, kind) items in the project; returns their scene keys."""
        from rafiq_agent.tools.motion_media import _attach

        keys = []
        async with SessionLocal() as session:
            project = await session.get(MotionProject, self.project_id)
            if not project:
                raise RuntimeError("project not found")
            for hint, data, mime, kind in items:
                name = f"{hint}{'.glb' if kind == 'model' else '.png' if mime == 'image/png' else '.jpg'}"
                asset = await media.store(session, project, data, name, mime, kind, "library", credit=credit)
                key, version = await _attach(session, project, asset, hint, summary=f"library: {hint}")
                keys.append(key)
            await session.commit()
        if self.on_change:
            await self.on_change(version)
        return keys

    async def _add(self, args: dict[str, Any]) -> ToolResult:
        kind = str(args.get("kind") or "model")
        query = str(args.get("query") or args.get("id") or "")
        aid = str(args.get("id") or "")
        hint = re.sub(r"[^a-zA-Z0-9_]", "", (args.get("key") or aid or query).replace(" ", "_"))[:24] or kind
        if kind == "model":
            if aid:
                data = await asyncio.to_thread(library.model, aid)
            else:
                aid, data = await asyncio.to_thread(library.find_model, query)
            if not args.get("key"):
                hint = re.sub(r"[^a-zA-Z0-9_]", "", aid)[:24] or hint
            [key] = await self._store([(hint, data, "model/gltf-binary", "model")], "Poly Haven (CC0)")
            cats = " ".join(library.index("model").get(aid, {}).get("categories", []))
            size = _guess_size(" ".join([aid, *library._words(query), cats]))
            piece = {"kind": "model", "asset": key, "size": size, "pivot": "bottom", "position": [0, 0, 0], "rotation": [0, 0, 0]}
            return ToolResult(ok=True, output=f"added «{aid}» as asset «{key}». Piece (≈{size:g} m tall; scene units are metres; repeat it with other positions/rotations/sizes):\n{json.dumps(piece)}")
        if kind == "sky":
            if aid:
                data = await asyncio.to_thread(library.sky, aid)
            else:
                aid, data = await asyncio.to_thread(library.find_sky, query)
            if not args.get("key"):
                hint = re.sub(r"[^a-zA-Z0-9_]", "", aid)[:24] or hint
            [key] = await self._store([(hint, data, "image/jpeg", "image")], "Poly Haven (CC0)")
            pure = "puresky" in aid
            env = {"map": key, "background": True, "intensity": 1.0} if pure else {"map": key, "intensity": 1.0, "ground": {"height": 15, "radius": 120}}
            return ToolResult(ok=True, output=f"added the sky «{aid}» as «{key}». Use as the scene3d environment"
                              + (" (a pure sky: add your own ground — a plane with a material)" if pure else " (its own real ground is projected under your scene)")
                              + f":\n\"environment\": {json.dumps(env)}\nLight it from the sun's side: a key light, intensity 3, shadow true.")
        if kind == "material":
            if not aid:
                hits = await asyncio.to_thread(library.search, query, "material", 1)
                if not hits:
                    return ToolResult(ok=False, output=f"no material for «{query}»")
                aid = hits[0]["id"]
            maps = await asyncio.to_thread(library.material, aid)
            if not args.get("key"):
                hint = re.sub(r"[^a-zA-Z0-9_]", "", aid)[:24] or hint
            items = [(hint + suffix, maps[role], "image/jpeg", "image") for role, suffix in (("color", ""), ("normal", "_normal"), ("rough", "_rough")) if role in maps]
            keys = await self._store(items, "Poly Haven (CC0)")
            mat: dict[str, Any] = {"preset": "matte", "repeat": [20, 20]}
            for k_ in keys[1:]:
                mat["normalMap" if k_.endswith("normal") else "roughnessMap"] = k_
            piece = {"kind": "plane", "width": 100, "height": 100, "rotation": [-90, 0, 0], "position": [0, 0, 0], "texture": keys[0], "material": mat}
            return ToolResult(ok=True, output=f"added the material «{aid}». A ground of it (repeat = how many times the picture tiles; ~1 tile per 5 m looks real):\n{json.dumps(piece)}")
        if kind == "planet":
            name = query.lower().strip()
            name = {"الأرض": "earth", "الارض": "earth", "القمر": "moon", "المريخ": "mars", "المشتري": "jupiter", "زحل": "saturn", "الشمس": "sun"}.get(name, name)
            if name == "sun":
                return ToolResult(ok=True, output='the Sun is light, not a map: {"kind": "sphere", "radius": 2, "material": "glow", "color": "#fff1dc"} far away, plus a key light from its direction (intensity 6, shadow). In space keep everything else unlit.')
            if name not in film.PLANETS:
                return ToolResult(ok=False, output=f"planet must be one of: sun, {', '.join(film.PLANETS)}")
            from rafiq_agent.tools.motion_film import _library_file

            need = [name] + (["earthnight", "earthclouds"] if name == "earth" else [])
            items = []
            for n in need:
                data, mime = await _library_file(film.ASSETS[n]["url"], "image")
                items.append((n, data, mime, "image"))
            keys = await self._store(items, "Solar System Scope (CC BY 4.0)")
            have = set(need)
            parts = film.planet(name, [0, 0, 0], 3.0, 0.0, have)
            text = json.dumps(parts)
            for n, k_ in zip(need, keys, strict=True):
                text = text.replace(f'"{n}"', f'"{k_}"')
            return ToolResult(ok=True, output=f"added {name}. Its pieces (radius 3; change position/radius, keep the clouds 1% bigger and at the same place):\n{text}")
        if kind == "spacecraft":
            from rafiq_agent.tools.motion_media import MotionFetchModelTool

            res = await MotionFetchModelTool(self.project_id, self.on_change).run({"query": query or aid, "name": hint})
            if not res.ok:
                return res
            return ToolResult(ok=True, output=res.output + f'\nPiece: {{"kind": "model", "asset": "{hint}", "size": 3.6, "position": [0, 0, 0], "rotation": [0, 0, 0]}} '
                              "(a probe's dish opens along its +Y: rotation [90, s, 0] turns it to the camera, [-90, s, 0] shows its back). Light it with one hard key light, no fill.")
        if kind == "photo":
            if not aid:
                return ToolResult(ok=False, output="give the photo's NASA id from search (kind=photo)")
            from rafiq_agent.tools.motion_film import _library_file

            data, mime = await _library_file(film.NASA_IMG.format(id=aid), "image")
            [key] = await self._store([(hint, data, mime, "image")], "NASA/JPL")
            return ToolResult(ok=True, output=f'added the photo as «{key}». As a layer: {{"type": "image", "asset": "{key}", "fit": "contain"}}, or on a 3D plane as its texture.')
        return ToolResult(ok=False, output=f"kind must be one of {', '.join(KINDS)}")

    # ── look ──────────────────────────────────────────────────────────────────────────────

    async def _look(self, mood: str) -> ToolResult:
        if mood not in MOODS:
            return ToolResult(ok=False, output=f"mood must be one of {', '.join(MOODS)}")
        post = {"bloom": 0.8, "bloomThreshold": 1, "ao": 0.5, "motionBlur": 0.5, "grade": {"look": "cinematic", "saturation": 1.04}, "vignette": 0.3, "grain": 0.035, "chroma": 0.15}
        if mood == "space":
            from rafiq_agent.tools.motion_film import _library_file

            data, mime = await _library_file(film.ASSETS["milkyway"]["url"], "image")
            [key] = await self._store([("milkyway", data, mime, "image")], "Solar System Scope (CC BY 4.0)")
            base = {"quality": "ultra", "tone": "agx", "background": "#000000", "exposure": 1.0,
                    "environment": {"map": key, "background": True, "intensity": 0.5, "rotation": 90, "tilt": 32, "boost": 2.6},
                    "lights": film.key([10, 3, -2]), "objects": [film.stars()], "post": post}
            tip = ("Space: ONE hard sun (the key light) and nothing else — the dark side stays dark. The stars group and the Milky Way "
                   "are behind everything; turn `rotation` (0–360) to show another stretch of the galaxy. Add planets and spacecraft "
                   "with action=add, and a camera with keyframes.")
        elif mood == "studio":
            base = {"quality": "ultra", "tone": "agx", "exposure": 1.0, "environment": {"preset": "studio", "intensity": 0.9},
                    "background": {"type": "radial", "stops": [{"at": 0, "color": "brand.surface2"}, {"at": 1, "color": "brand.surface"}]},
                    "lights": [{"type": "key", "intensity": 2.6, "position": [4, 5, 6], "shadow": True}, {"type": "rim", "color": "brand.primary", "intensity": 1.2, "position": [-5, 3, -4]},
                               {"type": "fill", "intensity": 0.6, "position": [-4, 1, 5]}],
                    "objects": [{"id": "floor", "kind": "ground", "position": [0, -1, 0], "opacity": 0.35}], "post": {**post, "bloom": 0.3}}
            tip = "Studio: for a product, a device, a logo. Put the subject at the origin on the floor; dof on it."
        else:
            aid, data = await asyncio.to_thread(library.find_sky, mood)
            [key] = await self._store([(f"sky_{mood}", data, "image/jpeg", "image")], "Poly Haven (CC0)")
            night = mood == "night"
            light = {"day": ("#fff3e2", 3.4, [-40, 60, 30]), "sunset": ("#ffb36b", 3.2, [-60, 12, -80]), "night": ("#9fb4ff", 0.6, [30, 60, -40])}[mood]
            base = {"quality": "ultra", "tone": "agx", "exposure": 1.15 if night else 1.0,
                    "environment": {"map": key, "background": True, "intensity": 0.22 if night else 1.0},
                    "fog": {"color": {"day": "#c8d2dc", "sunset": "#d9b89c", "night": "#0b0f1a"}[mood], "near": 120, "far": 520},
                    "lights": [{"type": "key", "color": light[0], "intensity": light[1], "position": light[2], "shadow": True}],
                    "objects": ([{"id": "stars", "kind": "particles", "count": 9000, "shape": "shell", "radius": 190, "size": 0.5, "shadow": False, "opacity": 0.85,
                                  "colors": ["#ffffff", "#dbe6ff", "#fff1d6"]}] if night else []),
                    "post": {**post, "grade": {"look": "cool-night" if night else "teal-orange" if mood == "sunset" else "cinematic"}, "bloom": 0.9 if night else 0.5}}
            tip = (f"{mood.title()} outdoors under a real sky. Add a ground (action=add kind=material: asphalt, grass, sand…), then the things "
                   "(trees, lamps, rocks, benches…) standing on it. Units are metres; a person's eye is at 1.6 m. "
                   + ("At night light the lamps: a small glow sphere at each lamp's head." if night else ""))
        return ToolResult(ok=True, output=f"{tip}\nscene3d base (add your camera and objects):\n{json.dumps(base, ensure_ascii=False)}")
