"""Ready shots for real-world films (space, science, history): the model names a shot and a
few words, and a tested scene comes out with the photoreal look baked in — the real model,
the real maps, a real star sky, the camera finish, a caption. A weak model writes a handful
of fields instead of hundreds of lines of 3D, and still gets a documentary picture.

Every shot is a list of layers whose ids start with the shot's id, so calling the same
shot again replaces it."""

from __future__ import annotations

import math
from typing import Any

# Real maps (Solar System Scope, CC BY 4.0, via Wikimedia Commons) and models (NASA).
PLANET_MAPS: dict[str, dict[str, str]] = {
    "earth": {"day": "Solarsystemscope_texture_8k_earth_daymap.jpg", "night": "Solarsystemscope_texture_8k_earth_nightmap.jpg", "clouds": "Solarsystemscope_texture_2k_earth_clouds.jpg"},
    "moon": {"day": "Solarsystemscope_texture_8k_moon.jpg"},
    "mars": {"day": "Solarsystemscope_texture_8k_mars.jpg"},
    "jupiter": {"day": "Solarsystemscope_texture_8k_jupiter.jpg"},
    "saturn": {"day": "Solarsystemscope_texture_8k_saturn.jpg"},
    "uranus": {"day": "Solarsystemscope_texture_2k_uranus.jpg"},
    "neptune": {"day": "Solarsystemscope_texture_2k_neptune.jpg"},
}
SKY_MAP = "Solarsystemscope_texture_8k_stars_milky_way.jpg"
PROBE_MODELS: dict[str, str] = {
    "voyager": "https://assets.science.nasa.gov/content/dam/science/psd/solar/2023/09/v/Voyager.glb",
}
ATMOSPHERE = {"earth": "#4f9bff", "mars": "#d9906a", "uranus": "#9fe3f0", "neptune": "#5c86ff"}
TILT = {"earth": 23.4, "mars": 25, "jupiter": 3, "saturn": 26.7, "uranus": 97.8, "neptune": 28, "moon": 6.7}

SHOT_TYPES = ("title", "archive", "probe_recede", "flyby", "photo_to_planet", "signal", "counter")
DEFAULT_LENGTH = {"title": 7, "archive": 10, "probe_recede": 14, "flyby": 14, "photo_to_planet": 16, "signal": 12, "counter": 10}


def asset_key(kind: str, name: str) -> str:
    """The scene asset a shot uses for a planet's map or a probe's model."""
    return {"day": f"{name}map", "night": f"{name}night", "clouds": f"{name}clouds", "model": f"{name}model", "sky": "milkyway"}[kind]


def needed_assets(shot: dict[str, Any]) -> list[tuple[str, str, str]]:
    """(asset key, kind, name) the shot needs that the tool fetches by itself."""
    out = [("milkyway", "sky", "milkyway")] if shot["type"] in ("title", "probe_recede", "flyby", "photo_to_planet", "signal", "counter") else []
    planet = shot.get("planet")
    if planet and planet in PLANET_MAPS and shot["type"] in ("probe_recede", "flyby", "photo_to_planet", "signal"):
        for kind in PLANET_MAPS[planet]:
            out.append((asset_key(kind, planet), kind, planet))
    probe = shot.get("probe")
    if probe and shot["type"] in ("probe_recede", "flyby", "signal"):
        out.append((asset_key("model", probe), "model", probe))
    return out


# ── building blocks ──────────────────────────────────────────────────────────────────────


def look(quality: str = "high", dof: str | None = None, blur: float = 0.5) -> dict[str, Any]:
    """The documentary finish: AgX, cinematic grade, occlusion, bloom on real highlights,
    film grain, a little lens fringing, motion blur and (on a subject) depth of field."""
    post: dict[str, Any] = {
        "bloom": 0.7, "bloomThreshold": 1, "ao": 0.4, "motionBlur": blur,
        "grade": {"look": "cinematic", "saturation": 1.04}, "vignette": 0.3, "grain": 0.035, "chroma": 0.12,
    }
    if dof:
        post["dof"] = {"focus": dof, "amount": 0.18}
    return {"quality": quality, "tone": "agx", "post": post}


def space_env(has_sky: bool) -> dict[str, Any]:
    # the real Milky Way behind, dim: it lights almost nothing, the sun does
    return {"map": "milkyway", "intensity": 0.35, "background": True} if has_sky else {"preset": "night", "intensity": 0.02}


def sun_light(direction: tuple[float, float, float] = (10, 3, -2), giant: bool = False) -> list[dict[str, Any]]:
    # gas giants' cloud tops are bright: a softer sun keeps their bands from washing out
    return [{"type": "key", "color": "#fff4e6", "intensity": 3.6 if giant else 6.5, "position": list(direction), "shadow": True}]


def sun_disc(direction: tuple[float, float, float], distance: float = 150) -> dict[str, Any]:
    n = math.sqrt(sum(c * c for c in direction)) or 1
    return {"id": "sun", "kind": "sphere", "radius": 2.4, "material": "glow", "color": "#fff1dc", "shadow": False, "position": [round(c / n * distance, 2) for c in direction]}


def planet_objects(name: str, radius: float, position: list[float], spin: float = 4, assets: set[str] | None = None) -> list[dict[str, Any]]:
    assets = assets or set()
    maps = PLANET_MAPS.get(name, {})
    tilt = TILT.get(name, 10)
    body: dict[str, Any] = {
        # Saturn leans toward the camera so its rings open up instead of showing edge-on
        "id": name, "kind": "sphere", "radius": radius, "segments": 160, "position": position, "rotation": [24 if name == "saturn" else 0, -40, tilt],
        "material": {"preset": "plastic", "roughness": 0.75, "clearcoat": 0.1},
        "animate": [{"preset": "turntable", "at": 0, "amount": spin}],
    }
    if asset_key("day", name) in assets:
        body["texture"] = asset_key("day", name)
    else:
        body["color"] = {"earth": "#3a6fb0", "mars": "#b5603a", "jupiter": "#c9a27a", "saturn": "#d8c28f", "moon": "#9a9a96"}.get(name, "#8a8a8a")
    if "night" in maps and asset_key("night", name) in assets:
        body["material"].update({"emissiveMap": asset_key("night", name), "emissiveIntensity": 1.6})
    if name in ATMOSPHERE:
        body["atmosphere"] = ATMOSPHERE[name]
    out = [body]
    if "clouds" in maps and asset_key("clouds", name) in assets:
        out.append({"id": f"{name}clouds", "kind": "sphere", "radius": round(radius * 1.012, 3), "segments": 160, "position": position, "rotation": [0, -36, tilt], "color": "#ffffff", "shadow": False,
                    "material": {"preset": "matte", "alphaMap": asset_key("clouds", name)}, "animate": [{"preset": "turntable", "at": 0, "amount": spin * 1.3}]})
    if name == "saturn":
        body["rings"] = True
    return out


def probe_object(name: str, assets: set[str], size: float, position: list[float], keyframes: dict[str, Any] | None = None) -> dict[str, Any]:
    key = asset_key("model", name)
    if key in assets:
        o: dict[str, Any] = {"id": "probe", "kind": "model", "asset": key, "size": size, "position": position}
    else:
        # no model to be had: a simple stand-in, far and small, so it never fills the frame as a toy
        o = {"id": "probe", "kind": "sphere", "radius": 0.05, "material": "glow", "color": "#fff4e6", "position": position}
    if keyframes:
        o["keyframes"] = keyframes
    return o


def caption(shot_id: str, text: str, start: float, end: float, sub: str | None = None, top_label: str | None = None) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    if not text and not top_label:
        return out
    if text:
        out.append({
            "id": f"{shot_id}_cap", "type": "text", "text": text, "style": "title", "color": "#f3f1ec", "shadow": True,
            "start": round(start + 0.6, 2), "end": round(end - 0.2, 2), "layout": {"anchor": "bottom", "y": -4, "width": 150},
            "animate": [{"preset": "fadeUp", "at": round(start + 0.6, 2), "duration": 0.8}, {"preset": "fadeOut", "at": round(end - 0.8, 2), "duration": 0.5}],
        })
        if sub:
            out.append({
                "id": f"{shot_id}_sub", "type": "text", "text": sub, "style": "body", "color": "#c9ccd6", "shadow": True,
                "start": round(start + 1.0, 2), "end": round(end - 0.2, 2), "layout": {"below": f"{shot_id}_cap", "gap": 2, "width": 150},
                "animate": [{"preset": "fadeUp", "at": round(start + 1.0, 2), "duration": 0.8}, {"preset": "fadeOut", "at": round(end - 0.8, 2), "duration": 0.5}],
            })
    if top_label:
        out.append({
            "id": f"{shot_id}_label", "type": "text", "text": top_label, "style": "caption", "color": "#e9e6df",
            "background": {"color": "#00000088", "padding": 1, "radius": 1}, "start": round(start + 0.4, 2), "end": round(end - 0.2, 2),
            "layout": {"anchor": "topStart"}, "animate": [{"preset": "fadeIn", "at": round(start + 0.4, 2), "duration": 0.6}],
        })
    return out


def fades(shot_id: str, start: float, end: float) -> list[dict[str, Any]]:
    """A black dip in and out, so every shot starts and ends clean (cuts look intended)."""
    return [{
        "id": f"{shot_id}_dip", "type": "shape", "shape": "rect", "fill": "#000000", "important": False, "start": start, "end": end,
        "layout": {"anchor": "center", "width": 400, "height": 400},
        "keyframes": {"opacity": [{"t": start, "v": 1}, {"t": round(start + 0.7, 2), "v": 0, "ease": "inOut"}, {"t": round(end - 0.6, 2), "v": 0}, {"t": end, "v": 1, "ease": "inOut"}]},
    }]


def scene3d_layer(shot_id: str, start: float, end: float, spec: dict[str, Any]) -> dict[str, Any]:
    return {"id": f"{shot_id}_3d", "type": "scene3d", "start": start, "end": end, "scene3d": {"background": "#000000", **spec}}


def k(t0: float, t1: float, a: Any, b: Any) -> list[dict[str, Any]]:
    return [{"t": round(t0, 2), "v": a, "ease": "inOut"}, {"t": round(t1, 2), "v": b}]


# ── the shots ────────────────────────────────────────────────────────────────────────────


def build(shot: dict[str, Any], assets: dict[str, dict[str, Any]], comp: dict[str, Any]) -> list[dict[str, Any]]:
    kind = shot["type"]
    sid = shot["id"]
    a = float(shot["at"])
    b = a + float(shot["duration"])
    have = set(assets)
    has_sky = "milkyway" in have
    quality = shot.get("quality") or "high"
    text, sub = shot.get("caption") or "", shot.get("subcaption")
    probe = shot.get("probe") or "voyager"
    planet = shot.get("planet") or "earth"

    if kind == "title":
        spec = {**look(quality, blur=0), "environment": space_env(has_sky), "lights": sun_light(),
                "camera": {"fov": 30, "keyframes": {"position": k(a, b, [0, 0, 10], [0, 0.3, 8.6]), "target": k(a, b, [0, 0, 0], [0, 0.2, 0])}},
                "objects": [] if has_sky else [{"id": "stars", "kind": "particles", "count": 12000, "shape": "shell", "radius": 160, "size": 0.3, "shadow": False, "colors": ["#ffffff", "#dbe6ff", "#fff1d6"]}]}
        title = {"id": f"{sid}_title", "type": "text", "text": shot.get("title") or text, "style": "display", "color": "#f6f3ea", "shadow": True,
                 "start": round(a + 0.8, 2), "end": round(b - 0.3, 2), "layout": {"anchor": "center", "width": 180},
                 "animate": [{"preset": "blurIn", "at": round(a + 0.8, 2), "duration": 1.4}, {"preset": "fadeOut", "at": round(b - 1.1, 2), "duration": 0.7}]}
        extra = caption(sid, "", a, b)
        if sub or (shot.get("title") and text):
            extra = [{"id": f"{sid}_sub", "type": "text", "text": sub or text, "style": "title", "color": "#c9ccd6", "shadow": True,
                      "start": round(a + 1.8, 2), "end": round(b - 0.3, 2), "layout": {"below": f"{sid}_title", "gap": 3, "width": 170},
                      "animate": [{"preset": "fadeUp", "at": round(a + 1.8, 2), "duration": 0.9}, {"preset": "fadeOut", "at": round(b - 1.1, 2), "duration": 0.7}]}]
        return [scene3d_layer(sid, a, b, spec), title, *extra, *fades(sid, a, b)]

    if kind == "archive":
        key = shot["asset"]
        entry = assets.get(key) or {}
        push_in = shot.get("push", "in") != "out"
        if entry.get("type") == "video":
            media: dict[str, Any] = {"id": f"{sid}_media", "type": "video", "asset": key, "fit": "cover", "start": a, "end": b, "volume": 0, "in": float(shot.get("from") or 0),
                                     "keyframes": {"scale": k(a, b, 1.0, 1.06) if push_in else k(a, b, 1.06, 1.0)}}
        else:
            media = {"id": f"{sid}_media", "type": "image", "asset": key, "fit": shot.get("fit") or "cover", "start": a, "end": b,
                     "keyframes": {"scale": k(a, b, 1.0, 1.14) if push_in else k(a, b, 1.14, 1.0)}}
        media["filters"] = {"contrast": 1.06, "saturation": 0.96, "vignette": 0.35}
        credit = entry.get("credit") or "NASA"
        out = [media]
        out += [{"id": f"{sid}_credit", "type": "text", "text": f"{credit}", "style": "caption", "color": "#d8d8d8", "important": False,
                 "start": round(a + 0.5, 2), "end": round(b - 0.2, 2), "layout": {"anchor": "bottomEnd"}, "opacity": 0.7}]
        out += caption(sid, text, a, b, sub, shot.get("label"))
        return [*out, *fades(sid, a, b)]

    if kind == "probe_recede":
        # the probe faces us, the planet behind it; it drifts away and turns slowly
        sun = (10, 3, -2)
        giant = planet in ("jupiter", "saturn")
        objects = [sun_disc(sun), *planet_objects(planet, 7 if giant else 6, [-8, -3.5, -34] if giant else [-6, -3.5, -24], assets=have),
                   probe_object(probe, have, 3.4, [0.6, 0.1, 0], {"position": k(a, b, [0.6, 0.1, 0], [0.2, 0.3, -9]), "rotation": k(a, b, [-6, 160, 4], [-2, 185, 8])})]
        spec = {**look(quality, dof="probe"), "environment": space_env(has_sky), "lights": sun_light(sun, giant), "exposure": 0.9 if giant else 1.05,
                "camera": {"fov": 32, "keyframes": {"position": k(a, b, [3.6, 1.0, 5.2], [2.4, 0.6, 3.6]), "target": k(a, b, [0.4, 0.1, 0], [0, 0, -8])}},
                "objects": objects}
        return [scene3d_layer(sid, a, b, spec), *caption(sid, text, a, b, sub, shot.get("label")), *fades(sid, a, b)]

    if kind == "flyby":
        # the planet slides through the background, the probe crosses the foreground; at the
        # closest moment a white flash (the cameras firing)
        sun = (12, 4, 6)
        radius = 8 if planet in ("jupiter", "saturn") else 6
        objects = [sun_disc(sun), *planet_objects(planet, radius, [-4, -2, -42] if planet == "saturn" else [-4, -2, -32], spin=8, assets=have),
                   probe_object(probe, have, 3.0, [4, 0.5, 2], {"position": k(a, b, [5.5, 0.8, 1.5], [-3.5, -0.2, 0.5]), "rotation": k(a, b, [-10, 120, 0], [-4, 200, 6])})]
        spec = {**look(quality, dof="probe", blur=0.6), "environment": space_env(has_sky), "lights": sun_light(sun, giant=planet in ("jupiter", "saturn")), "exposure": 0.85,
                "camera": {"fov": 34, "keyframes": {"position": k(a, b, [6, 1.5, 9], [-2, 0.4, 8]), "target": k(a, b, [0, 0, -10], [-3, -1, -20])}},
                "objects": objects}
        mid = a + (b - a) * 0.55
        flash = {"id": f"{sid}_flash", "type": "shape", "shape": "rect", "fill": "#ffffff", "important": False, "blend": "add", "start": round(mid - 0.2, 2), "end": round(mid + 0.6, 2),
                 "layout": {"anchor": "center", "width": 400, "height": 400},
                 "keyframes": {"opacity": [{"t": round(mid - 0.2, 2), "v": 0}, {"t": round(mid, 2), "v": 0.85, "ease": "out"}, {"t": round(mid + 0.6, 2), "v": 0, "ease": "out"}]}}
        return [scene3d_layer(sid, a, b, spec), flash, *caption(sid, text, a, b, sub, shot.get("label")), *fades(sid, a, b)]

    if kind == "photo_to_planet":
        # a real photo; the camera dives into one point of it, and the point becomes the planet
        key = shot["asset"]
        px, py = (shot.get("point") or [0.5, 0.5])[:2]
        w, h = float(comp.get("width", 1920)), float(comp.get("height", 1080))
        unit = min(w, h) / 135
        cut = a + (b - a) * 0.45
        zoom = 6.0
        rtl = comp.get("direction", "rtl") == "rtl"
        # the point is given in the photo; the photo sits letterboxed (contain) in the frame
        entry = assets.get(key) or {}
        iw, ih = float(entry.get("width") or w), float(entry.get("height") or h)
        fit = min(w / iw, h / ih)
        fx = ((w - iw * fit) / 2 + float(px) * iw * fit) / w
        fy = ((h - ih * fit) / 2 + float(py) * ih * fit) / h
        # moving the point to the centre at scale `zoom`: shift by (0.5 - p) × size × zoom
        dx = (0.5 - fx) * w * zoom / unit
        dy = (0.5 - fy) * h * zoom / unit
        photo = {"id": f"{sid}_photo", "type": "image", "asset": key, "fit": "contain", "start": a, "end": round(cut + 0.8, 2),
                 "keyframes": {"scale": k(a + 1.2, cut + 0.8, 1.0, zoom), "x": k(a + 1.2, cut + 0.8, 0, round(-dx if rtl else dx, 1)), "y": k(a + 1.2, cut + 0.8, 0, round(dy, 1)),
                               "opacity": [{"t": round(cut, 2), "v": 1}, {"t": round(cut + 0.8, 2), "v": 0, "ease": "inOut"}]}}
        sun = (10, 3, -2)
        spec = {**look(quality), "environment": space_env(has_sky), "lights": sun_light(sun), "exposure": 1.05,
                "camera": {"fov": 30, "keyframes": {"position": k(cut, b, [0, 0, 160], [0, 0.5, 16]), "target": k(cut, b, [0, 0, 0], [0, 0, 0])}},
                "objects": [sun_disc(sun), *planet_objects(planet, 6, [0, 0, 0], assets=have)]}
        layer3d = scene3d_layer(sid, round(cut, 2), b, spec)
        return [layer3d, photo, *caption(sid, text, a, b, sub, shot.get("label")), *fades(sid, a, b)]

    if kind == "signal":
        # Earth's dish on one side, the probe on the other, a pulse of light travelling between
        sun = (10, 4, 6)
        home = [-7, -1.5, -6]
        far = [6, 0.8, -2]
        objects = [sun_disc(sun), *planet_objects(planet, 2.6, home, assets=have), probe_object(probe, have, 1.6, far, {"rotation": k(a, b, [0, -110, 0], [0, -100, 4])})]
        objects.append({"id": "beam", "kind": "tube", "points": [home, [0, 1.2, -4], far], "radius": 0.012, "material": "glow", "color": "#7fd3ff", "opacity": 0.35, "shadow": False})
        for i in range(3):
            t0 = a + 1.2 + i * 2.6
            objects.append({"id": f"pulse{i}", "kind": "sphere", "radius": 0.09, "material": "glow", "color": "#bfe9ff", "shadow": False, "position": far,
                            "keyframes": {"position": [{"t": round(t0, 2), "v": far}, {"t": round(t0 + 1.2, 2), "v": [0, 1.2, -4]}, {"t": round(t0 + 2.4, 2), "v": home}]}})
        spec = {**look(quality, blur=0.3), "environment": space_env(has_sky), "lights": sun_light(sun),
                "camera": {"fov": 38, "keyframes": {"position": k(a, b, [0, 3, 14], [0.5, 2.2, 12]), "target": k(a, b, [-0.5, 0, -4], [0, 0, -4])}},
                "objects": objects}
        label = shot.get("label") or "تصوّر توضيحي"
        return [scene3d_layer(sid, a, b, spec), *caption(sid, text, a, b, sub, label), *fades(sid, a, b)]

    if kind == "counter":
        start_v, end_v = float(shot.get("from") or 0), float(shot.get("to") or 0)
        spec = {**look(quality, blur=0), "environment": space_env(has_sky), "lights": sun_light(),
                "camera": {"fov": 30, "keyframes": {"position": k(a, b, [0, 0, 10], [0, 0, 6]), "target": k(a, b, [0, 0, 0], [0, 0, -40])}},
                "objects": [] if has_sky else [{"id": "stars", "kind": "particles", "count": 12000, "shape": "shell", "radius": 160, "size": 0.3, "shadow": False}]}
        unit_text = shot.get("unit") or ""
        number = {"id": f"{sid}_num", "type": "text", "text": "{count}" + (f" {unit_text}" if unit_text else ""), "style": "display", "color": "#f6f3ea", "shadow": True,
                  "format": {"group": True}, "start": round(a + 0.5, 2), "end": round(b - 0.2, 2), "layout": {"anchor": "center"},
                  "keyframes": {"count": [{"t": round(a + 0.8, 2), "v": start_v}, {"t": round(b - 2.0, 2), "v": end_v, "ease": "outExpo"}]},
                  "animate": [{"preset": "fadeIn", "at": round(a + 0.5, 2), "duration": 0.6}, {"preset": "fadeOut", "at": round(b - 0.8, 2), "duration": 0.5}]}
        return [scene3d_layer(sid, a, b, spec), number, *caption(sid, text, a, b, sub, shot.get("label")), *fades(sid, a, b)]

    raise ValueError(f"unknown shot type {kind!r}")
