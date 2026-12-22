"""Real-world shots built from the library: a place (a real sky, real ground, real trees and
street lamps, a city, a road) under a chosen light and camera move, and a device (a phone or a
laptop) showing the user's own screen. The shot names what it wants by words; the film tool
fetches the real assets (motion/library.py) and passes their scene keys back in.

Every combination of sky × ground × things × city × time × camera is a different shot, and
every one holds up, because each part was tuned on its own."""

from __future__ import annotations

import math
import random
import re
from typing import Any

from rafiq_agent.motion.film import dip, k, label

TIMES = ("day", "sunset", "night")
CAMERAS = ("drive", "orbit", "crane", "push", "aerial", "static")
SKY_FOR_TIME = {"day": "day", "sunset": "sunset", "night": "night"}
GROUNDS = ("asphalt", "grass", "sand", "snow", "dirt", "cobblestone", "concrete", "none")
DEVICES = ("phone", "laptop")


def slug(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", text.lower()).strip("_")[:40] or "x"


def place_needs(shot: dict[str, Any]) -> list[tuple[str, str, str]]:
    """(scene key, library kind, words) the place shot needs."""
    time = shot.get("time") if shot.get("time") in TIMES else "day"
    sky_words = str(shot.get("sky") or SKY_FOR_TIME[time])
    need = [(f"sky_{slug(sky_words)}", "sky", sky_words)]
    ground = shot.get("ground") or ("asphalt" if shot.get("road") else "grass")
    if ground != "none":
        need.append((f"mat_{slug(ground)}", "material", ground))
    if shot.get("road") and ground != "asphalt":
        need.append(("mat_asphalt", "material", "asphalt"))
    for thing in (shot.get("things") or [])[:6]:
        words = str(thing.get("model") if isinstance(thing, dict) else thing)
        need.append((f"model_{slug(words)}", "model", words))
    return need


def _camera(kind: str, s: float, e: float, focus_h: float, reach: float) -> dict[str, Any]:
    if kind == "drive":
        return {"fov": 50, "keyframes": {"position": k(s, e, [0.6, 1.6, reach * 0.45], [0.6, 1.6, -reach * 0.15], "linear"),
                                         "target": k(s, e, [0.6, 1.5, reach * 0.2], [0.6, 1.5, -reach * 0.4], "linear")}}
    if kind == "orbit":
        keys_p, keys_t = [], []
        for i in range(9):
            u = i / 8
            a = math.radians(-30 + 70 * u)
            keys_p.append({"t": round(s + (e - s) * u, 3), "v": [round(math.sin(a) * reach * 0.24, 2), focus_h + 2, round(math.cos(a) * reach * 0.24, 2)], **({"ease": "linear"} if i else {})})
            keys_t.append({"t": round(s + (e - s) * u, 3), "v": [0, focus_h, 0], **({"ease": "linear"} if i else {})})
        return {"fov": 42, "keyframes": {"position": keys_p, "target": keys_t}}
    if kind == "crane":
        return {"fov": 45, "keyframes": {"position": k(s, e, [3, 1.2, reach * 0.35], [5, focus_h + 14, reach * 0.5]), "target": k(s, e, [0, 1.5, 0], [0, focus_h * 0.6, -reach * 0.2])}}
    if kind == "aerial":
        return {"fov": 45, "keyframes": {"position": k(s, e, [-reach * 0.3, 40, reach * 0.6], [reach * 0.2, 32, reach * 0.2], "linear"),
                                         "target": k(s, e, [0, 4, -reach * 0.1], [0, 4, -reach * 0.3], "linear")}}
    if kind == "push":
        return {"fov": 40, "keyframes": {"position": k(s, e, [2.5, 1.8, reach * 0.4], [1.5, 1.7, reach * 0.22]), "target": k(s, e, [0, focus_h, 0], [0, focus_h, 0])}}
    return {"fov": 42, "keyframes": {"position": k(s, e, [3, 1.8, reach * 0.35], [2.8, 1.8, reach * 0.33]), "target": k(s, e, [0, focus_h, 0], [0, focus_h, 0])}}


def shot_place(sid: str, s: float, e: float, p: dict[str, Any], have: set[str]) -> list[dict[str, Any]]:
    rnd = random.Random(hash(sid) & 0xFFFF)
    time = p.get("time") if p.get("time") in TIMES else "day"
    cam = p.get("camera") if p.get("camera") in CAMERAS else ("drive" if p.get("road") else "orbit")
    sky_words = str(p.get("sky") or SKY_FOR_TIME[time])
    sky_key = f"sky_{slug(sky_words)}"
    ground = p.get("ground") or ("asphalt" if p.get("road") else "grass")
    reach = 60.0
    objs: list[dict[str, Any]] = []
    # the ground: a tiled real material, wide, fading into the sky photo's own ground by fog
    if ground != "none":
        gkey = f"mat_{slug(ground)}"
        g = {"kind": "plane", "width": 200, "height": 200, "rotation": [-90, 0, 0], "position": [0, 0, 0],
             "material": {"preset": "matte", "roughness": 0.95, "repeat": [40, 40]}}
        if gkey in have:
            g["texture"] = gkey
            if f"{gkey}_normal" in have:
                g["material"]["normalMap"] = f"{gkey}_normal"
        else:
            g["material"]["color"] = {"grass": "#5f6a3c", "sand": "#c9b48a", "snow": "#eef2f5", "dirt": "#6b5a44"}.get(ground, "#6c6a66")
        objs.append({"id": "ground", "kind": "group", "position": [0, 0, 0], "children": [g], "keyframes": {"scale": [{"t": round(s, 3), "v": 2.0}]}})
    if p.get("road"):
        rkey = "mat_asphalt" if "mat_asphalt" in have else f"mat_{slug(ground)}"
        road = {"id": "road", "kind": "plane", "width": 8, "height": 200, "rotation": [-90, 0, 0], "position": [0, 0.02, -40],
                "material": {"preset": "matte", "roughness": 0.9, "repeat": [2, 50]}}
        if rkey in have:
            road["texture"] = rkey
        else:
            road["material"]["color"] = "#3b3b3d"
        objs.append(road)
        for i in range(-8, 8):
            objs.append({"kind": "box", "width": 0.15, "height": 0.01, "depth": 3, "position": [0, 0.03, i * 9 - 20], "material": {"preset": "matte", "color": "#e8e4d8"}})
    # the things: real models, set along the road's sides or scattered round the middle
    for thing in (p.get("things") or [])[:6]:
        words = str(thing.get("model") if isinstance(thing, dict) else thing)
        count = int(thing.get("count", 4)) if isinstance(thing, dict) else 4
        size = float(thing.get("size", 0)) if isinstance(thing, dict) else 0
        key = f"model_{slug(words)}"
        if key not in have:
            continue
        lamp = bool(re.search(r"lamp|pole|عمود|light|ضو", words))
        tall = size or (6.5 if re.search(r"tree|palm|شجر|نخل", words) else 4.5 if lamp else 4.0 if re.search(r"rock|صخر|حجر", words) else 2.0)
        for j in range(max(1, min(12, count))):
            if p.get("road"):
                side = -1 if j % 2 else 1
                pos = [side * (5.5 + rnd.uniform(0, 3 if tall > 3 else 1)), 0, 10 - j * (reach / max(1, count)) - rnd.uniform(0, 3)]
            else:
                a, r = rnd.uniform(0, math.tau), rnd.uniform(3, 12)
                pos = [round(math.cos(a) * r, 2), 0, round(math.sin(a) * r, 2)]
            h = tall * rnd.uniform(0.85, 1.15)
            objs.append({"kind": "model", "asset": key, "size": h, "pivot": "bottom", "position": pos, "rotation": [0, rnd.uniform(0, 360) if not lamp else (90 if pos[0] > 0 else -90), 0]})
            if lamp and time == "night":
                # the lamp's lantern lit: a warm glow and a pool of light under it
                objs.append({"kind": "sphere", "radius": 0.22, "position": [pos[0], round(h * 0.9, 2), pos[2]], "material": {"preset": "glow", "color": "#ffd59a"}, "shadow": False})
    if p.get("city"):
        objs.append({"id": "city", "kind": "city", "rows": 5, "cols": 7, "size": 14, "height": 95, "gap": 0.5, "position": [0, 0, -120],
                     "windows": {"lit": 0.45, "style": "bands"} if time == "night" else False})
    # light: the sun for day and sunset (low and warm), the moon and lamps for night
    if time == "night":
        lights = [{"type": "key", "color": "#9fb4ff", "intensity": 0.6, "position": [30, 60, -40], "shadow": True},
                  {"type": "point", "color": "#ffc47a", "intensity": 120, "position": [4, 5, 0]}]
        exposure = 1.15
    elif time == "sunset":
        lights = [{"type": "key", "color": "#ffb36b", "intensity": 3.2, "position": [-60, 12, -80], "shadow": True}]
        exposure = 1.0
    else:
        lights = [{"type": "key", "color": "#fff3e2", "intensity": 3.4, "position": [-40, 60, 30], "shadow": True}]
        exposure = 1.0
    env: dict[str, Any] = {"map": sky_key, "background": True, "intensity": 0.22 if time == "night" else 1.0} if sky_key in have \
        else {"preset": "night" if time == "night" else "sunset" if time == "sunset" else "sky", "background": True, "intensity": 0.8}
    if time == "night":
        objs.append({"id": "stars", "kind": "particles", "count": 9000, "shape": "shell", "radius": 190, "size": 0.5, "shadow": False,
                     "colors": ["#ffffff", "#dbe6ff", "#fff1d6"], "opacity": 0.85})
    spec = {"quality": "ultra", "tone": "agx", "exposure": exposure, "environment": env,
            "fog": {"color": {"day": "#c8d2dc", "sunset": "#d9b89c", "night": "#0b0f1a"}[time], "near": 120, "far": 520},
            "camera": _camera(cam, s, e, 4 if p.get("city") else 2.5, reach), "lights": lights, "objects": objs,
            "post": {"bloom": 0.9 if time == "night" else 0.5, "bloomThreshold": 1, "ao": 0.6, "motionBlur": 0.5,
                     "grade": {"look": "cool-night" if time == "night" else "teal-orange" if time == "sunset" else "cinematic"},
                     "vignette": 0.3, "grain": 0.04, "chroma": 0.12}}
    out = [{"id": f"{sid}_3d", "type": "scene3d", "start": round(s, 3), "end": round(e, 3), "scene3d": spec}, dip(sid, s, e, fade_in=0.6, fade_out=0.6)]
    if p.get("label"):
        out.append(label(sid, p["label"], s + 0.5, e - 0.3))
    return out


def shot_device(sid: str, s: float, e: float, p: dict[str, Any], have: set[str]) -> list[dict[str, Any]]:
    """A modern phone or laptop in a soft studio, turning slowly, with the user's screenshot
    on its screen (or a clean lit screen when there's none)."""
    kind = p.get("device") if p.get("device") in DEVICES else "phone"
    shot_key = p.get("image") if p.get("image") in have else None
    glass = {"preset": "plastic", "color": "#0b0c0f", "roughness": 0.08, "clearcoat": 1}
    frame = {"preset": "metal", "color": "#9aa0a8", "roughness": 0.28}
    screen = {"kind": "plane", "position": [0, 0, 0], "shadow": False}
    if shot_key:
        screen["texture"] = shot_key
        screen["material"] = {"preset": "matte", "color": "#000000", "emissive": "#ffffff", "emissiveMap": shot_key, "emissiveIntensity": 1.0}
    else:
        screen["material"] = {"preset": "matte", "color": "#0f1117", "emissive": "brand.primary", "emissiveIntensity": 0.12}
    if kind == "phone":
        body = [{"kind": "box", "width": 1.56, "height": 3.24, "depth": 0.16, "radius": 0.22, "material": frame, "position": [0, 0, 0]},
                {"kind": "box", "width": 1.5, "height": 3.18, "depth": 0.17, "radius": 0.2, "material": glass, "position": [0, 0, 0]},
                {**screen, "width": 1.42, "height": 3.08, "position": [0, 0, 0.087]},
                {"kind": "capsule", "radius": 0.06, "height": 0.36, "position": [0, 1.42, 0.09], "material": {"preset": "matte", "color": "#000000"}, "rotation": [0, 0, 90]},
                {"kind": "box", "width": 0.04, "height": 0.5, "depth": 0.06, "position": [0.79, 0.6, 0], "material": frame}]
        rot = k(s, e, [-6, -22, 2], [-4, 18, -2])
        cam = {"fov": 30, "keyframes": {"position": k(s, e, [0, 0.2, 9.4], [0.2, 0.1, 8.2]), "target": k(s, e, [0, 0, 0], [0, 0, 0])}}
    else:
        lid = {"kind": "group", "position": [0, 0, -1.02], "rotation": [-12, 0, 0],
               "children": [{"kind": "box", "width": 3.3, "height": 2.15, "depth": 0.07, "radius": 0.08, "material": frame, "position": [0, 1.08, 0]},
                            {"kind": "box", "width": 3.24, "height": 2.09, "depth": 0.075, "radius": 0.06, "material": glass, "position": [0, 1.08, 0]},
                            {**screen, "width": 3.06, "height": 1.92, "position": [0, 1.1, 0.04]}]}
        body = [{"kind": "box", "width": 3.3, "height": 0.1, "depth": 2.1, "radius": 0.06, "material": frame, "position": [0, -0.05, 0]},
                {"kind": "box", "width": 2.9, "height": 0.01, "depth": 1.0, "position": [0, 0.005, -0.25], "material": {"preset": "matte", "color": "#2b2d31"}},
                {"kind": "box", "width": 1.1, "height": 0.01, "depth": 0.6, "position": [0, 0.005, 0.6], "material": {"preset": "metal", "color": "#8d939b", "roughness": 0.35}},
                lid]
        rot = k(s, e, [8, -28, 0], [6, 16, 0])
        cam = {"fov": 30, "keyframes": {"position": k(s, e, [0, 2.2, 8.2], [0.3, 1.9, 7.2]), "target": k(s, e, [0, 0.7, -0.4], [0, 0.7, -0.4])}}
    device = {"id": "device", "kind": "group", "position": [0, 0, 0], "children": body, "keyframes": {"rotation": rot},
              "animate": [{"preset": "rise", "at": round(s + 0.1, 3), "duration": 1.0}, {"preset": "float", "at": round(s + 1.1, 3), "amount": 0.05}]}
    spec = {"quality": "ultra", "tone": "agx", "exposure": 1.0, "environment": {"preset": "studio", "intensity": 0.9},
            "background": {"type": "radial", "stops": [{"at": 0, "color": "brand.surface2"}, {"at": 1, "color": "brand.surface"}]},
            "camera": cam,
            "lights": [{"type": "key", "intensity": 2.6, "position": [4, 5, 6], "shadow": True}, {"type": "rim", "color": "brand.primary", "intensity": 1.2, "position": [-5, 3, -4]},
                       {"type": "fill", "intensity": 0.6, "position": [-4, 1, 5]}],
            "objects": [device, {"id": "floor", "kind": "ground", "position": [0, -1.9 if kind == "phone" else -0.12, 0], "opacity": 0.35}],
            "post": {"bloom": 0.25, "bloomThreshold": 1.2, "ao": 0.5, "dof": {"focus": "device", "amount": 0.1}, "vignette": 0.3, "grain": 0.03}}
    out = [{"id": f"{sid}_3d", "type": "scene3d", "start": round(s, 3), "end": round(e, 3), "scene3d": spec}, dip(sid, s, e, fade_in=0.5, fade_out=0.5)]
    if p.get("title"):
        out.append({"id": f"{sid}_title", "type": "text", "text": p["title"], "style": "headline", "size": 72, "color": "brand.onSurface", "shadow": True,
                    "start": round(s + 0.5, 3), "end": round(e - 0.2, 3), "layout": {"anchor": "bottom", "y": -14, "width": 180},
                    "animate": [{"preset": "fadeUp", "at": round(s + 0.5, 3), "duration": 0.6}, {"preset": "fadeOut", "at": round(e - 0.7, 3), "duration": 0.5}]})
    return out
