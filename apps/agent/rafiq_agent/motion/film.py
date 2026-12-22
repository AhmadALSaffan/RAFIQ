"""The documentary shot library: whole shots of a real-world film (space first), each one tested
by hand and kept at that quality, built from a handful of words.

A weak model writes a storyboard — a list of shots, each a type and two or three fields — and
`build_film` turns it into the full scene: the real NASA model, the real planet maps, a dense
star sky with the Milky Way, the camera, the light, the finish, the subtitles, the timing.
Everything a director would tune by eye (where the probe's dish points, how fast a dot grows
into a planet, how exhaust smoke billows) lives here, so the model never has to.

Times inside a shot are fractions of it: a shot stretches to the length its narration needs."""

from __future__ import annotations

import math
import random
import re
from typing import Any

# ── what the shots need, and where it comes from ─────────────────────────────────────────────

SSS = "https://www.solarsystemscope.com/textures/download/"
NASA_IMG = "https://images-assets.nasa.gov/image/{id}/{id}~orig.jpg"
ASSETS: dict[str, dict[str, str]] = {
    # key: kind (image | model), url, credit
    "milkyway": {"kind": "image", "url": SSS + "8k_stars_milky_way.jpg", "credit": "Solar System Scope (CC BY 4.0)"},
    "skyday": {"kind": "image", "url": "https://dl.polyhaven.org/file/ph-assets/HDRIs/extra/Tonemapped%20JPG/kloofendal_48d_partly_cloudy_puresky.jpg", "credit": "Poly Haven (CC0)"},
    "earth": {"kind": "image", "url": SSS + "8k_earth_daymap.jpg", "credit": "Solar System Scope (CC BY 4.0)"},
    "earthnight": {"kind": "image", "url": SSS + "8k_earth_nightmap.jpg", "credit": "Solar System Scope (CC BY 4.0)"},
    "earthclouds": {"kind": "image", "url": SSS + "8k_earth_clouds.jpg", "credit": "Solar System Scope (CC BY 4.0)"},
    "moon": {"kind": "image", "url": SSS + "2k_moon.jpg", "credit": "Solar System Scope (CC BY 4.0)"},
    "mercury": {"kind": "image", "url": SSS + "2k_mercury.jpg", "credit": "Solar System Scope (CC BY 4.0)"},
    "venus": {"kind": "image", "url": SSS + "2k_venus_atmosphere.jpg", "credit": "Solar System Scope (CC BY 4.0)"},
    "mars": {"kind": "image", "url": SSS + "8k_mars.jpg", "credit": "Solar System Scope (CC BY 4.0)"},
    "jupiter": {"kind": "image", "url": SSS + "8k_jupiter.jpg", "credit": "Solar System Scope (CC BY 4.0)"},
    "saturn": {"kind": "image", "url": SSS + "8k_saturn.jpg", "credit": "Solar System Scope (CC BY 4.0)"},
    "uranus": {"kind": "image", "url": SSS + "2k_uranus.jpg", "credit": "Solar System Scope (CC BY 4.0)"},
    "neptune": {"kind": "image", "url": SSS + "2k_neptune.jpg", "credit": "Solar System Scope (CC BY 4.0)"},
    "voyager": {"kind": "model", "url": "https://assets.science.nasa.gov/content/dam/science/psd/solar/2023/09/v/Voyager.glb", "credit": "NASA"},
    "dsn": {"kind": "model", "url": "https://assets.science.nasa.gov/content/dam/science/cds/3d/resources/model/deep-space-network-70-meter/Deep%20Space%20Network%2070-meter.glb", "credit": "NASA"},
}
# Real photographs, by name: what the spacecraft itself saw (NASA/JPL, public domain).
PHOTOS: dict[str, dict[str, Any]] = {
    "earth_moon": {"id": "PIA00013", "label": "الأرض والقمر معًا · صورة فوييجر ١ · ١٨ سبتمبر ١٩٧٧"},
    "jupiter_red_spot": {"id": "PIA00014", "label": "البقعة الحمراء العظيمة على المشتري · صورة فوييجر ١ · ١٩٧٩"},
    "jupiter_moons": {"id": "PIA00144", "label": "المشتري وقمراه آيو وأوروبا · صورة فوييجر ١ · ١٩٧٩"},
    "io_volcano": {"id": "PIA00010", "label": "بركان «لوكي» يثور على حافة آيو · صورة فوييجر ١ · ١٩٧٩"},
    "saturn": {"id": "PIA00024", "label": "زحل وقمراه تيثيس وديون · صورة فوييجر ١ · نوفمبر ١٩٨٠"},
    "pale_blue_dot": {"id": "PIA23645", "label": "آخر صورة التقطها فوييجر ١ · «النقطة الزرقاء الباهتة» · ١٤ فبراير ١٩٩٠",
                      "dot": (0.5946, 0.5196), "size": (5230, 5175)},
}
for _name, _p in PHOTOS.items():
    ASSETS[f"photo_{_name}"] = {"kind": "image", "url": NASA_IMG.format(id=_p["id"]), "credit": "NASA/JPL"}

PLANETS = ("mercury", "venus", "earth", "moon", "mars", "jupiter", "saturn", "uranus", "neptune")
ATMOSPHERE = {"earth": "#4f9bff", "mars": "#d9906a", "venus": "#f0d9a0", "jupiter": "#d9b48a", "saturn": "#e9d6a6", "uranus": "#9fe3f0", "neptune": "#5c86ff"}
TILT = {"earth": 23.4, "mars": 25, "jupiter": 3, "saturn": 12, "uranus": 97.8, "neptune": 28, "moon": 6.7, "venus": 3, "mercury": 0}

SHOT_TYPES: dict[str, str] = {
    "title": "the probe in deep space and the film's title {title, subtitle}",
    "launch": "the rocket's launch from the pad, all 3D, smoke and flame {label}",
    "leave": "the probe, its back to us, a planet (and its moon) falling away behind it {planet}",
    "photo": "one of the spacecraft's own real photographs, framed {photo: " + "|".join(PHOTOS) + "}",
    "flyby": "the probe passes a planet, a camera flash {planet}",
    "counter": "the probe alone, the Sun shrinking, a distance counting up {to, unit}",
    "turn_back": "the probe turns its camera home for a last picture, a flash {label}",
    "pale_blue_dot": "the real Pale Blue Dot photo, redrawn in 3D, then the long approach until Earth fills the screen",
    "talk": "the probe's dish turned to us: it is still talking",
    "signal": "radio pulses crossing from the probe to a tiny Earth (labelled a visualization)",
    "dish": "a 70 m Deep Space Network dish at night under the stars {label}",
    "solar_system": "the probe in front, the Sun and the eight planets on their orbits behind it, drawing away; the end title {title, subtitle}",
}
MIN_LENGTH = {"title": 5.5, "launch": 12.8, "leave": 10, "photo": 4.5, "flyby": 9, "counter": 8, "turn_back": 9, "pale_blue_dot": 17,
              "talk": 6, "signal": 6, "dish": 5.5, "solar_system": 16}


def needed_assets(shot: dict[str, Any]) -> list[str]:
    t = shot["type"]
    space = t not in ("photo", "launch", "dish")
    need = ["milkyway"] if space else (["skyday"] if t == "launch" else [])
    if t in ("title", "leave", "flyby", "counter", "turn_back", "talk", "signal", "solar_system"):
        need.append(shot.get("probe") or "voyager")
    planet = shot.get("planet")
    if t in ("leave", "flyby") and planet:
        need.append(planet)
        if planet == "earth":
            need += ["earthnight", "earthclouds", "moon"]
    if t in ("pale_blue_dot", "signal"):
        need += ["earth", "earthnight", "earthclouds"]
    if t == "pale_blue_dot":
        need.append("photo_pale_blue_dot")
    if t == "photo":
        need.append(f"photo_{shot.get('photo')}")
    if t == "dish":
        need.append("dsn")
    if t == "solar_system":
        need += ["earth", "moon", "jupiter", "saturn", "mars"]
    return [n for n in dict.fromkeys(need) if n in ASSETS]


# ── building blocks ──────────────────────────────────────────────────────────────────────────


def k(t0: float, t1: float, a: Any, b: Any, ease: str = "inOut") -> list[dict[str, Any]]:
    """Two keys; the ease belongs to the later key (how the engine reads it)."""
    return [{"t": round(t0, 3), "v": a}, {"t": round(t1, 3), "v": b, "ease": ease}]


def kk(*pts: tuple[float, Any], ease: str = "inOut") -> list[dict[str, Any]]:
    return [{"t": round(t, 3), "v": v} if i == 0 else {"t": round(t, 3), "v": v, "ease": ease} for i, (t, v) in enumerate(pts)]


def look(have: set[str], focus: str | None = None, dof: float = 0.08, blur: float = 0.5, exposure: float = 1.0, grade: str = "cinematic", sky: float = 90) -> dict[str, Any]:
    """The finish of every space shot: AgX, occlusion, bloom on real highlights only, grain,
    a little lens fringing, motion blur; the Milky Way behind, tilted, made visible."""
    post: dict[str, Any] = {"bloom": 0.8, "bloomThreshold": 1, "ao": 0.5, "motionBlur": blur, "grade": {"look": grade, "saturation": 1.04},
                            "vignette": 0.32, "grain": 0.035, "chroma": 0.15}
    if focus:
        post["dof"] = {"focus": focus, "amount": dof}
    env: dict[str, Any] = {"map": "milkyway", "background": True, "intensity": 0.5, "rotation": sky, "tilt": 32, "boost": 2.6} if "milkyway" in have \
        else {"preset": "night", "intensity": 0.02}
    return {"quality": "ultra", "tone": "agx", "background": "#000000", "environment": env, "exposure": exposure, "post": post}


def stars(radius: float = 160, size: float = 0.3) -> dict[str, Any]:
    """Many faint stars and fewer bright ones, in front of the Milky Way."""
    faint = {"kind": "particles", "count": 46000, "shape": "shell", "radius": radius, "size": size * 0.42, "shadow": False, "opacity": 0.9,
             "colors": ["#8d8f96", "#a7a9b0", "#c2c4ca", "#9a9486", "#8e97a8", "#d6d8de"]}
    bright = {"kind": "particles", "count": 4000, "shape": "shell", "radius": radius * 0.98, "size": size, "shadow": False,
              "colors": ["#ffffff", "#dbe6ff", "#fff1d6", "#ffd9b0", "#c9d8ff"]}
    return {"id": "stars", "kind": "group", "position": [0, 0, 0], "children": [faint, bright]}


def sun(pos: list[float], r: float = 2.2, sid: str = "sun") -> dict[str, Any]:
    return {"id": sid, "kind": "sphere", "radius": r, "position": pos, "material": "glow", "color": "#fff1dc", "shadow": False}


def key(pos: list[float], i: float = 6.5, fill: float = 0.12) -> list[dict[str, Any]]:
    """The Sun as the one hard light; a faint fill from the camera side keeps the dark side of
    the spacecraft from going to pure black (as a real camera's exposure would)."""
    out = [{"type": "key", "color": "#fff4e6", "intensity": i, "position": pos, "shadow": True}]
    if fill:
        out.append({"type": "fill", "color": "#9fb2d6", "intensity": fill, "position": [0, 2, 10]})
    return out


def planet(name: str, pos: list[float], r: float, t0: float, have: set[str], rot: tuple[float, float, float] | None = None, spin: float = 5,
           keyframes: dict[str, Any] | None = None, pid: str | None = None) -> list[dict[str, Any]]:
    rot = rot or (0, -40, TILT.get(name, 5))
    body: dict[str, Any] = {"id": pid or name, "kind": "sphere", "radius": r, "segments": 192, "position": pos, "rotation": list(rot),
                            "material": {"preset": "plastic", "roughness": 0.75, "clearcoat": 0.08}, "animate": [{"preset": "turntable", "at": round(t0, 3), "amount": spin}]}
    if name in have:
        body["texture"] = name
    else:
        body["color"] = {"earth": "#3a6fb0", "mars": "#b5603a", "jupiter": "#c9a27a", "saturn": "#d8c28f", "moon": "#9a9a96"}.get(name, "#8a8a8a")
    if name in ATMOSPHERE:
        body["atmosphere"] = ATMOSPHERE[name]
    if name == "saturn":
        body["rings"] = True
    if keyframes:
        body["keyframes"] = keyframes
    out = [body]
    if name == "earth":
        body["material"].update({"roughness": 0.72, "clearcoat": 0.12})
        if "earthnight" in have:
            body["material"].update({"emissiveMap": "earthnight", "emissiveIntensity": 1.6})
        if "earthclouds" in have:
            c = {"id": f"{body['id']}_clouds", "kind": "sphere", "radius": round(r * 1.0117, 4), "segments": 192, "position": pos, "rotation": [rot[0], rot[1] + 4, rot[2]],
                 "color": "#ffffff", "material": {"preset": "matte", "alphaMap": "earthclouds"}, "shadow": False,
                 "animate": [{"preset": "turntable", "at": round(t0, 3), "amount": spin * 1.15}]}
            if keyframes:
                c["keyframes"] = keyframes
            out.append(c)
    return out


def probe(name: str, have: set[str], pos: list[float], size: float = 3.6, pos_k: Any = None, rot_k: Any = None, rot: list[float] | None = None) -> dict[str, Any]:
    """The spacecraft (NASA's model). Its dish opens along the model's +Y: rotation [90, s, 0]
    shows the dish to the camera, [-90, s, 0] its back; s spins it about the dish's axis."""
    o: dict[str, Any] = {"id": "voyager", "kind": "model", "asset": name, "size": size, "position": pos, "rotation": rot or [0, 0, 0]} if name in have \
        else {"id": "voyager", "kind": "sphere", "radius": 0.06, "material": "glow", "color": "#fff4e6", "position": pos}
    kf = {}
    if pos_k:
        kf["position"] = pos_k
    if rot_k:
        kf["rotation"] = rot_k
    if kf:
        o["keyframes"] = kf
    return o


def group(children: list[dict[str, Any]], gid: str | None = None, **extra: Any) -> dict[str, Any]:
    """A group, nested so no group holds more than 100 children (the scene format's limit)."""
    while len(children) > 100:
        children = [{"kind": "group", "position": [0, 0, 0], "children": children[i:i + 100]} for i in range(0, len(children), 100)]
    g: dict[str, Any] = {"kind": "group", "position": [0, 0, 0], "children": children, **extra}
    if gid:
        g["id"] = gid
    return g


def scaled(obj: dict[str, Any], factor: float, t0: float) -> dict[str, Any]:
    """`obj` grown by `factor` (for things bigger than the format lets one piece be)."""
    return {"kind": "group", "position": [0, 0, 0], "children": [obj], "keyframes": {"scale": [{"t": round(t0, 3), "v": factor}]}}


def layer3d(sid: str, s: float, e: float, spec: dict[str, Any], part: str = "3d") -> dict[str, Any]:
    return {"id": f"{sid}_{part}", "type": "scene3d", "start": round(s, 3), "end": round(e, 3), "scene3d": spec}


def dip(sid: str, s: float, e: float, fade_in: float = 0.6, fade_out: float = 0.6, part: str = "dip") -> dict[str, Any]:
    keys = [{"t": round(s, 3), "v": 1}, {"t": round(s + fade_in, 3), "v": 0, "ease": "inOut"}] if fade_in else [{"t": round(s, 3), "v": 0}]
    if fade_out:
        keys += [{"t": round(e - fade_out, 3), "v": 0}, {"t": round(e, 3), "v": 1, "ease": "inOut"}]
    return {"id": f"{sid}_{part}", "type": "shape", "shape": "rect", "fill": "#000000", "important": False, "start": round(s, 3), "end": round(e, 3),
            "layout": {"anchor": "center", "width": 400, "height": 400}, "keyframes": {"opacity": keys}}


def label(sid: str, text: str, s: float, e: float, part: str = "tag") -> dict[str, Any]:
    """The small tag in the corner: what this is, when, whose."""
    return {"id": f"{sid}_{part}", "type": "text", "text": text, "style": "caption", "size": 26, "color": "#ece9e2", "important": False,
            "background": {"color": "#0000008c", "padding": 1, "radius": 1}, "start": round(s, 3), "end": round(e, 3),
            "layout": {"anchor": "topStart", "x": 0, "y": 0},
            "animate": [{"preset": "fadeIn", "at": round(s, 3), "duration": 0.6}, {"preset": "fadeOut", "at": round(e - 0.5, 3), "duration": 0.5}]}


def flash(sid: str, at: float, strength: float = 0.85) -> dict[str, Any]:
    return {"id": f"{sid}_flash", "type": "shape", "shape": "rect", "fill": "#ffffff", "important": False, "blend": "add", "start": round(at, 3), "end": round(at + 0.8, 3),
            "layout": {"anchor": "center", "width": 400, "height": 400},
            "keyframes": {"opacity": [{"t": round(at, 3), "v": 0}, {"t": round(at + 0.12, 3), "v": strength, "ease": "out"}, {"t": round(at + 0.8, 3), "v": 0, "ease": "out"}]}}


def big_title(sid: str, title: str, subtitle: str, s: float, e: float, anchor: str = "center", x: float = 0, y: float = -4) -> list[dict[str, Any]]:
    # a long title steps down in size and stays inside its half of the frame
    size = 120 if len(title) <= 12 else 88 if len(title) <= 22 else 64
    out = [{"id": f"{sid}_title", "type": "text", "text": title, "style": "display", "size": size, "color": "#f4f1ea", "shadow": True, "start": round(s, 3), "end": round(e, 3),
            "layout": {"anchor": anchor, "x": x, "y": y, "width": 110 if x else 200}, "animate": [{"preset": "blurIn", "at": round(s, 3), "duration": 1.2}, {"preset": "fadeOut", "at": round(e - 0.6, 3), "duration": 0.6}]}]
    if subtitle:
        out.append({"id": f"{sid}_subtitle", "type": "text", "text": subtitle, "style": "title", "size": 40, "color": "#d9d4c8", "start": round(s + 0.7, 3), "end": round(e, 3),
                    "layout": {"anchor": anchor, "x": x, "y": y + (22 if size >= 120 else 26 if size >= 88 else 30), "width": 110 if x else 200}, "animate": [{"preset": "fadeUp", "at": round(s + 0.7, 3), "duration": 1.0}, {"preset": "fadeOut", "at": round(e - 0.6, 3), "duration": 0.6}]})
    return out


# ── the shots ────────────────────────────────────────────────────────────────────────────────


def shot_title(sid, s, e, p, have):
    sp = look(have, focus="voyager", dof=0.1, sky=70)
    sp["camera"] = {"fov": 28, "keyframes": {"position": k(s, e, [0.0, 0.3, 7.2], [0.3, 0.2, 6.4]), "target": k(s, e, [-1.5, 0.2, 0], [-1.3, 0.1, 0])}}
    sp["lights"] = key([-12, 4, 6], 7)
    sp["objects"] = [stars(), sun([-150, 40, 60]), probe(p["probe"], have, [-2.4, 0, 0], 3.6, rot_k=k(s, e, [58, 40, 16], [64, 56, 18]))]
    span = e - s
    return [layer3d(sid, s, e, sp), dip(sid, s, e, fade_in=min(1.2, span * 0.2), fade_out=0.5),
            *big_title(sid, p.get("title") or "", p.get("subtitle") or "", s + span * 0.25, e - 0.2, x=-24)]


# Titan IIIE-Centaur, the launcher of both Voyagers, built to size (metres); the solid boosters
# alone burn at liftoff.
WHITE = {"preset": "plastic", "color": "#e3dfd6", "roughness": 0.62, "clearcoat": 0.08}
CORE = {"preset": "metal", "color": "#d9d6cf", "metalness": 0.35, "roughness": 0.5}
SEAM = {"preset": "matte", "color": "#2c2b29", "roughness": 0.8}
DARK = {"preset": "metal", "color": "#34322f", "roughness": 0.55}
RUST = {"preset": "metal", "color": "#7a3524", "roughness": 0.72}
SMOKE_LIT = ["#fbf8f2", "#f1ece3", "#e8e2d8", "#ddd6cb", "#d2cabd"]
SMOKE_FIRE = ["#ffe2b8", "#ffd09a", "#f8e6cf", "#f1e2cd"]
SMOKE_SHADE = ["#bdb6aa", "#aea698", "#c8c1b5", "#a39b8d"]


def _band(x, y, r, h, mat):
    return {"kind": "lathe", "material": mat, "position": [x, y, 0], "pivot": "bottom", "profile": [[r, 0], [r, h]]}


def _titan(t_start, t_end, ignite, rise):
    p = [{"kind": "lathe", "material": CORE, "position": [0, 4.0, 0], "pivot": "bottom", "profile": [[1.52, 0], [1.52, 27.0]]}]
    for y in (5.0, 9.0, 13.5, 18.5, 22.0, 26.5):
        p.append(_band(0, 4.0 + y, 1.535, 0.28 if y in (9.0, 18.5, 26.5) else 0.08, SEAM))
    for dx in (-0.62, 0.62):
        p.append({"kind": "lathe", "material": DARK, "position": [dx, 2.6, 0.2], "pivot": "bottom", "profile": [[0.55, 0], [0.32, 0.9], [0.3, 1.4]]})
    p.append({"kind": "box", "material": DARK, "width": 0.35, "height": 26, "depth": 0.25, "position": [0, 4.2, 1.55], "pivot": "bottom"})
    p.append({"kind": "lathe", "material": WHITE, "position": [0, 31.0, 0], "pivot": "bottom",
              "profile": [[1.52, 0], [2.15, 1.2], [2.15, 11.0], [2.05, 12.6], [1.75, 14.4], [1.25, 16.0], [0.6, 17.2], [0.12, 17.8]]})
    for y in (1.25, 4.0, 6.8, 9.6):
        p.append(_band(0, 31.0 + y, 2.165, 0.22 if y == 1.25 else 0.05, SEAM))
    for a in range(0, 360, 45):
        p.append({"kind": "box", "material": {"preset": "matte", "color": "#bdb8ae"}, "width": 0.05, "height": 9.8, "depth": 0.05,
                  "position": [round(2.168 * math.cos(math.radians(a)), 3), 32.2, round(2.168 * math.sin(math.radians(a)), 3)], "pivot": "bottom"})
    on = [{"t": round(t_start, 3), "v": 0.01}, {"t": round(ignite, 3), "v": 0.01}]
    for side in (-1, 1):
        x = side * 3.22
        p.append({"kind": "lathe", "material": WHITE, "position": [x, 0.8, 0], "pivot": "bottom",
                  "profile": [[1.52, 0], [1.52, 21.4], [1.35, 22.6], [0.9, 24.0], [0.35, 25.0], [0.05, 25.4]]})
        for y in (3.2, 6.6, 10.0, 13.4, 16.8):
            p.append(_band(x, 0.8 + y, 1.535, 0.22, SEAM))
        p.append({"kind": "lathe", "material": DARK, "position": [x, 23.2, 0], "pivot": "bottom", "profile": [[1.14, 0], [0.6, 1.3], [0.06, 2.1]]})
        p.append({"kind": "lathe", "material": WHITE, "position": [x, 0.0, 0], "pivot": "bottom", "profile": [[1.85, 0], [1.6, 1.6], [1.52, 2.4]]})
        p.append({"kind": "lathe", "material": DARK, "position": [x, -0.6, 0], "pivot": "bottom", "profile": [[1.05, 0], [0.75, 0.9]]})
        p.append({"kind": "lathe", "material": WHITE, "position": [x + side * 1.55, 1.2, 0.6], "pivot": "bottom", "profile": [[0.32, 0], [0.32, 3.6], [0.1, 4.0]]})
        p.append({"kind": "box", "material": SEAM, "width": 0.5, "height": 22, "depth": 0.3, "position": [x * 0.86, 1.2, 0], "pivot": "bottom"})
        for y in (3.0, 20.5):
            p.append({"kind": "box", "material": DARK, "width": 0.4, "height": 0.4, "depth": 0.5, "position": [side * 1.62, y, 0], "pivot": "bottom"})
        p.append({"kind": "sphere", "radius": 1.6, "position": [x, -1.2, 0], "shadow": False, "material": {"preset": "glow", "color": "#fff3dc", "emissive": "#fff3dc", "emissiveIntensity": 12},
                  "keyframes": {"scale": on + [{"t": round(ignite + 0.4, 3), "v": 1.0, "ease": "out"}]}})
        p.append({"kind": "cone", "radius": 1.0, "height": 9, "position": [x, -4.5, 0], "rotation": [180, 0, 0], "shadow": False,
                  "material": {"preset": "glow", "color": "#fff6e8", "emissive": "#fff6e8", "emissiveIntensity": 9}, "opacity": 0.95,
                  "keyframes": {"scale": on + [{"t": round(ignite + 0.5, 3), "v": 1.0, "ease": "out"}]}})
        p.append({"kind": "cone", "radius": 2.4, "height": 30, "position": [x, -15.0, 0], "rotation": [180, 0, 0], "shadow": False,
                  "material": {"preset": "glow", "color": "#ffc067", "emissive": "#ffa63d", "emissiveIntensity": 7}, "opacity": 0.55,
                  "keyframes": {"scale": on + [{"t": round(ignite + 0.8, 3), "v": 1.0, "ease": "out"}]}})
    keys = [{"t": round(t_start, 3), "v": [0, 0, 0]}]
    t = rise.t0
    while t <= t_end + 0.01:
        keys.append({"t": round(t, 3), "v": [0, round(rise(t), 2), 0], "ease": "linear"})
        t += 0.25
    return group(p, "titan", keyframes={"position": keys})


class _Rise:
    """Height of the rocket over time: ~4 m/s² off the pad, gathering speed."""

    def __init__(self, t0: float):
        self.t0 = t0

    def __call__(self, t: float) -> float:
        return 0.0 if t <= self.t0 else 0.5 * 4.2 * (t - self.t0) ** 2 + 0.0875 * (t - self.t0) ** 3


def _billow(rnd, p0, p1, born, life, r, t_start, grow, warm=False, dense=1.0):
    lit = SMOKE_FIRE if warm else SMOKE_LIT
    parts = [
        {"kind": "particles", "shape": "sphere", "radius": r * 0.95, "count": 90, "size": 46, "opacity": 0.2 * dense, "colors": lit, "drift": 0.1, "position": [0, r * 0.22, 0], "shadow": False},
        {"kind": "particles", "shape": "sphere", "radius": r * 0.9, "count": 70, "size": 42, "opacity": 0.2 * dense, "colors": SMOKE_SHADE, "drift": 0.1, "position": [0, -r * 0.28, 0], "shadow": False},
        {"kind": "particles", "shape": "sphere", "radius": r * 0.5, "count": 40, "size": 58, "opacity": 0.28 * dense, "colors": lit, "drift": 0.08, "position": [0, 0, 0], "shadow": False},
    ]
    return {"kind": "group", "position": p0, "children": parts,
            "keyframes": {"position": k(born, born + life, p0, p1, "out"),
                          "scale": [{"t": round(t_start, 3), "v": 0.001}, {"t": round(born - 0.01, 3), "v": 0.001}, {"t": round(born, 3), "v": grow[0]}, {"t": round(born + life * 0.8, 3), "v": grow[1], "ease": "out"}],
                          "opacity": [{"t": round(t_start, 3), "v": 0}, {"t": round(born - 0.01, 3), "v": 0}, {"t": round(born + 0.15, 3), "v": 1}]}}


def _smoke(rnd, t_start, t_end, ignite, rise):
    out = []
    for i in range(58):
        born = ignite + 0.05 + i * 0.085
        side = rnd.choice((-1, 1))
        dist = rnd.uniform(6, 70)
        p0 = [side * rnd.uniform(2, 6), rnd.uniform(0.5, 3), rnd.uniform(-3, 3)]
        p1 = [side * dist, 3 + dist * rnd.uniform(0.12, 0.32), rnd.uniform(-16, 16)]
        out.append(_billow(rnd, p0, p1, born, 7.5, rnd.uniform(4.5, 7.0), t_start, (0.3, rnd.uniform(1.7, 2.8)), warm=i < 10))
    t = rise.t0 + 0.15
    while t < t_end:
        y = rise(t) - 5
        p0 = [rnd.uniform(-1.5, 1.5), max(2.0, y), rnd.uniform(-1.5, 1.5)]
        p1 = [p0[0] + rnd.uniform(-2, 9), p0[1] - rnd.uniform(0, 5), p0[2] + rnd.uniform(-4, 4)]
        out.append(_billow(rnd, p0, p1, t, 8.0, 3.0 + min(5.0, rise(t) * 0.012), t_start, (0.45, rnd.uniform(2.0, 3.0)), warm=rnd.random() < 0.2, dense=0.9))
        t += 0.13 if t < rise.t0 + 5 else 0.2
    return group(out, "smoke")


def _truss(x, z, height, width=4.4, mat=RUST):
    h = width / 2
    parts = [{"kind": "box", "width": 0.45, "height": height, "depth": 0.45, "position": [lx, 0, lz], "pivot": "bottom", "material": mat} for lx in (-h, h) for lz in (-h, h)]
    diag = math.degrees(math.atan2(4.0, width))
    length = math.hypot(width, 4.0)
    for y in range(0, int(height), 4):
        for (w, d, px, pz) in ((width, 0.22, 0, -h), (width, 0.22, 0, h), (0.22, width, -h, 0), (0.22, width, h, 0)):
            parts.append({"kind": "box", "width": w, "height": 0.22, "depth": d, "position": [px, y, pz], "material": mat})
        a = diag if y % 8 else -diag
        for pz in (-h, h):
            parts.append({"kind": "box", "width": length, "height": 0.14, "depth": 0.14, "position": [0, y + 2, pz], "rotation": [0, 0, a], "material": mat})
        for px in (-h, h):
            parts.append({"kind": "box", "width": 0.14, "height": 0.14, "depth": length, "position": [px, y + 2, 0], "rotation": [a, 0, 0], "material": mat})
    g = group(parts)
    g["position"] = [x, 0, z]
    return g


def _pad(rnd):
    objs = [
        {"id": "ground", "kind": "group", "position": [0, -6.0, 0], "keyframes": {"scale": [{"t": 0, "v": 4.5}]},
         "children": [{"kind": "plane", "width": 200, "height": 200, "rotation": [-90, 0, 0], "position": [0, 0, 0], "material": {"preset": "matte", "color": "#5f6243", "roughness": 1.0}}]},
        {"id": "deck", "kind": "box", "width": 44, "height": 6, "depth": 36, "position": [0, -3.0, 0], "material": {"preset": "matte", "color": "#a39e93", "roughness": 0.95}},
        {"id": "scorch", "kind": "box", "width": 18, "height": 0.05, "depth": 14, "position": [0, 0.02, 0], "material": {"preset": "matte", "color": "#4d4842"}},
        {"id": "trench", "kind": "box", "width": 80, "height": 0.4, "depth": 9, "position": [0, -0.2, 0], "material": {"preset": "matte", "color": "#57524b"}},
    ]
    ut = _truss(11.0, -1.0, 56)
    for y in (14, 26, 38, 46):
        ut["children"].append({"kind": "box", "width": 5.2, "height": 0.7, "depth": 1.2, "position": [-4.3, y, 0], "material": RUST})
    objs.append({"id": "tower", **ut})
    objs.append({"id": "mst", **_truss(-120, -170, 74, width=18, mat={"preset": "metal", "color": "#8c4a32", "roughness": 0.7})})
    objs.append({"kind": "box", "width": 16, "height": 60, "depth": 16, "position": [-120, -6, -170], "pivot": "bottom", "material": {"preset": "matte", "color": "#b8b2a6"}})
    for (mx, mz) in ((-38, -30), (36, -34)):
        objs.append({"kind": "box", "width": 0.7, "height": 84, "depth": 0.7, "position": [mx, -6, mz], "pivot": "bottom", "material": {"preset": "metal", "color": "#8a8a86"}})
    objs.append({"kind": "lathe", "material": {"preset": "metal", "color": "#c9c6bd"}, "position": [140, 24, -60], "pivot": "bottom", "profile": [[0.1, 0], [7, 2], [8, 6], [7.5, 9], [0.1, 10]]})
    objs.append({"kind": "lathe", "material": {"preset": "metal", "color": "#8f8c85"}, "position": [140, -6, -60], "pivot": "bottom", "profile": [[1.2, 0], [1.2, 30]]})
    for _ in range(12):
        objs.append({"kind": "box", "width": rnd.uniform(10, 30), "height": rnd.uniform(4, 12), "depth": rnd.uniform(8, 22),
                     "position": [rnd.uniform(-450, 450), -6, rnd.uniform(-560, -220)], "pivot": "bottom",
                     "material": {"preset": "matte", "color": rnd.choice(["#c6c0b2", "#a8a395", "#d0cabc"])}})
    return objs


def shot_launch(sid, s, e, p, have):
    """Three cuts: the pad from far (ignition, the clouds rolling out, liftoff), a low tracking
    shot as it clears the tower, then high and small on its column of smoke."""
    rnd = random.Random(1977)
    span = e - s
    ignite = s + span * 0.04
    rise = _Rise(s + span * 0.14)
    c1, c2 = s + span * 0.41, s + span * 0.72

    def shake(a, b, base, amount):
        keys, t, r = [{"t": round(a, 3), "v": base(a)}], a, random.Random(int(a * 100))
        while t < b:
            t = round(t + 0.07, 3)
            g = amount * max(0.0, min(1.0, (t - ignite - 0.1) / 0.6)) * max(0.2, 1 - max(0, t - (s + span * 0.58)) / 6)
            v = base(t)
            keys.append({"t": t, "v": [round(v[0] + r.uniform(-g, g), 3), round(v[1] + r.uniform(-g, g), 3), round(v[2] + r.uniform(-g, g) * 0.5, 3)], "ease": "linear"})
        return keys

    def lerp(a, b, t0, t1):
        return lambda t: [a[i] + (b[i] - a[i]) * min(1, max(0, (t - t0) / (t1 - t0))) for i in range(3)]

    def follow(a, b, off0, off1):
        keys, t = [], a
        while t < b + 0.25:
            tt = min(t, b)
            off = off0 + (off1 - off0) * (tt - a) / (b - a)
            keys.append({"t": round(tt, 3), "v": [0, round(rise(tt) + off, 2), 0]} | ({} if not keys else {"ease": "linear"}))
            t += 0.4
        return keys

    def spec(camera, glow):
        lights = [{"type": "key", "color": "#fff0d8", "intensity": 3.4, "position": [-70, 46, 60], "shadow": True}]
        if glow:
            lights.append({"type": "point", "color": "#ffa24a", "intensity": 500, "position": [0, -1, 3]})
        sky = {"map": "skyday", "background": True, "intensity": 1.0, "rotation": 200} if "skyday" in have else {"preset": "sky", "sun": [32, 140], "background": True, "intensity": 0.6}
        return {"quality": "ultra", "tone": "agx", "exposure": 0.95, "environment": sky, "fog": {"color": "#c6cfd6", "near": 300, "far": 599},
                "lights": lights, "camera": camera, "objects": [*_pad(random.Random(41)), _titan(s, e, ignite, rise), _smoke(rnd, s, e, ignite, rise)],
                "post": {"bloom": 0.9, "bloomThreshold": 1, "ao": 0.6, "motionBlur": 0.5, "grade": {"look": "documentary", "saturation": 0.95, "warmth": 0.06},
                         "vignette": 0.3, "grain": 0.06, "chroma": 0.2}}

    cam1 = {"fov": 13, "keyframes": {"position": shake(s, c1 + 0.2, lerp([150, 4, 330], [146, 5, 326], s, c1), 0.25), "target": k(s, c1 + 0.2, [0, 20, 0], [0, 27, 0])}}
    cam2 = {"fov": 24, "keyframes": {"position": shake(c1, c2 + 0.2, lerp([60, 0, 120], [56, 2, 116], c1, c2), 0.12), "target": follow(c1, c2 + 0.2, 22, 16)}}
    cam3 = {"fov": 16, "keyframes": {"position": k(c2, e, [170, 30, 360], [170, 150, 360], "linear"), "target": follow(c2, e, 14, 14)}}
    out = [layer3d(sid, s, c1 + 0.2, spec(cam1, True), "3d"), layer3d(sid, c1, c2 + 0.2, spec(cam2, False), "3d2"), layer3d(sid, c2, e, spec(cam3, False), "3d3"),
           dip(sid, s, e, fade_in=min(0.8, span * 0.06), fade_out=0.9)]
    if p.get("label"):
        out.append(label(sid, p["label"], s + 1.0, c1 + 0.3))
    return out


def shot_leave(sid, s, e, p, have):
    pl = p.get("planet") or "earth"
    sp = look(have, focus="voyager", dof=0.08, sky=100)
    sp["camera"] = {"fov": 32, "keyframes": {"position": k(s, e, [4.0, 1.4, 6.6], [3.0, 0.9, 5.4]), "target": k(s, e, [0.2, 0.1, 0], [-0.6, -0.4, -4])}}
    sp["lights"] = key([10, 3, -2])
    big = pl in ("jupiter", "saturn")
    r = 9 if big else 6
    objs = [stars(), sun([140, 42, -28]), *planet(pl, [-6, -3.5, -22 - (10 if big else 0)], r, s, have,
                                                    keyframes={"position": k(s, e, [-6, -3.5, -22 - (10 if big else 0)], [-10, -5.0, -46 - (20 if big else 0)])})]
    if pl == "earth":
        objs += planet("moon", [9, 2.6, -46], 1.6, s, have, rot=(0, 0, 6), spin=2, keyframes={"position": k(s, e, [9, 2.6, -46], [7, 2.0, -82])})
    objs.append(probe(p["probe"], have, [0.4, 0.1, 0], 3.6, rot_k=k(s, e, [-64, 205, 8], [-70, 222, 10])))
    sp["objects"] = objs
    return [layer3d(sid, s, e, sp), dip(sid, s, e, fade_in=0.7, fade_out=0.6)]


def shot_photo(sid, s, e, p, have):
    key_ = f"photo_{p.get('photo')}"
    info = PHOTOS.get(p.get("photo") or "", {})
    out = [{"id": f"{sid}_bg", "type": "shape", "shape": "rect", "fill": "#000000", "important": False, "start": round(s, 3), "end": round(e, 3),
            "layout": {"anchor": "center", "width": 400, "height": 400}}]
    if key_ in have:
        out.append({"id": f"{sid}_photo", "type": "image", "asset": key_, "fit": "contain", "start": round(s, 3), "end": round(e, 3),
                    "layout": {"anchor": "center", "width": 230, "height": 128},
                    "keyframes": {"scale": k(s, e, 1.0, 1.07), "opacity": [{"t": round(s, 3), "v": 0}, {"t": round(s + 0.5, 3), "v": 1, "ease": "inOut"},
                                                                            {"t": round(e - 0.5, 3), "v": 1}, {"t": round(e, 3), "v": 0, "ease": "inOut"}]},
                    "filters": {"contrast": 1.04, "vignette": 0.25}})
    out.append(label(sid, p.get("label") or info.get("label") or "صورة حقيقية · NASA/JPL", s + 0.3, e - 0.2))
    return out


def shot_flyby(sid, s, e, p, have):
    pl = p.get("planet") or "jupiter"
    span = e - s
    if pl == "saturn":
        sp = look(have, focus="saturn", dof=0.0, exposure=1.1, sky=95)
        m = s + span * 0.37
        sp["camera"] = {"fov": 32, "keyframes": {"position": kk((s, [9, 0.9, 14]), (m, [4, 1.4, 12]), (e, [-1, 9.0, 17])),
                                                 "target": kk((s, [-2, 0, -30]), (m, [-4, -0.5, -36]), (e, [-5, -3, -38]))}}
        sp["lights"] = key([110, 40, 30], 6.8)
        sp["objects"] = [stars(), *planet("saturn", [-6, -2, -46], 9, s, have, rot=(7, -30, 0), spin=7),
                         probe(p["probe"], have, [4, 0.5, 2], 2.6, pos_k=kk((s, [6.0, 0.4, 2.4]), (m, [2.4, 0.8, 1.4]), (e, [-0.6, 6.2, 4.0])),
                               rot_k=kk((s, [-60, 230, 4]), (e, [-80, 260, 8])))]
        return [layer3d(sid, s, e, sp), dip(sid, s, e, fade_in=0.5, fade_out=0.7), flash(sid, s + span * 0.4)]
    sp = look(have, focus="voyager", dof=0.08, exposure=1.08, sky=125)
    r = 16 if pl == "jupiter" else 7
    sp["camera"] = {"fov": 34, "keyframes": {"position": k(s, e, [6, 1.0, 9], [3.6, 0.6, 7.6]), "target": k(s, e, [-2, 0, -14], [-4, 0, -18])}}
    sp["lights"] = key([120, 12, -30], 6.5 if pl != "jupiter" else 5.5)
    sp["objects"] = [stars(), sun([150, 15, -40]), *planet(pl, [-14, -2, -62], r, s, have, rot=(0, -40, TILT.get(pl, 3)), spin=5),
                     probe(p["probe"], have, [3.2, 0.6, 2.2], 2.6, pos_k=k(s, e, [4.6, 0.8, 2.8], [0.6, 0.2, 0.6]), rot_k=k(s, e, [-62, 230, 6], [-58, 250, 8]))]
    return [layer3d(sid, s, e, sp), dip(sid, s, e, fade_in=0.6, fade_out=0.6), flash(sid, s + span * 0.55)]


def shot_counter(sid, s, e, p, have):
    sp = look(have, focus="voyager", dof=0.1, sky=130)
    sp["camera"] = {"fov": 30, "keyframes": {"position": k(s, e, [2.8, -0.6, 6.4], [3.4, -0.8, 7.4]), "target": k(s, e, [0, 0.2, 0], [0.2, 0.3, -1])}}
    sp["lights"] = key([-60, 18, -70], 6)
    far = sun([-60, 18, -70], 0.55, sid="sunfar")
    far["keyframes"] = {"scale": k(s, e, 1.0, 0.45)}
    sp["objects"] = [stars(), far, probe(p["probe"], have, [0, 0, 0], 3.4, rot_k=k(s, e, [-60, 200, 30], [-62, 214, 32]))]
    span = e - s
    to, fr = float(p.get("to") or 6_000_000_000), float(p.get("from") or 0)
    unit = p.get("unit") or "كم"
    return [layer3d(sid, s, e, sp), dip(sid, s, e, fade_in=0.7, fade_out=0.5),
            {"id": f"{sid}_num", "type": "text", "text": "{count} " + unit, "style": "display", "size": 76, "color": "#f6f3ea", "shadow": True, "format": {"group": True},
             "start": round(s + 0.7, 3), "end": round(e - 0.3, 3), "layout": {"anchor": "top", "y": 14, "width": 160},
             "keyframes": {"count": [{"t": round(s + 0.9, 3), "v": fr}, {"t": round(s + span * 0.45, 3), "v": to, "ease": "outExpo"}]},
             "animate": [{"preset": "fadeIn", "at": round(s + 0.7, 3), "duration": 0.6}, {"preset": "fadeOut", "at": round(e - 0.9, 3), "duration": 0.6}]},
            {"id": f"{sid}_unit", "type": "text", "text": p.get("caption") or "المسافة من الأرض", "style": "caption", "size": 30, "color": "#bdb8ad",
             "start": round(s + 0.9, 3), "end": round(e - 0.3, 3), "layout": {"anchor": "top", "y": 7},
             "animate": [{"preset": "fadeIn", "at": round(s + 0.9, 3), "duration": 0.6}, {"preset": "fadeOut", "at": round(e - 0.9, 3), "duration": 0.6}]}]


def shot_turn_back(sid, s, e, p, have):
    span = e - s
    sp = look(have, focus="voyager", dof=0.08, sky=80)
    sp["camera"] = {"fov": 30, "keyframes": {"position": k(s, e, [1.6, 0.8, 7.0], [1.2, 0.6, 6.0]), "target": k(s, e, [0, 0, -2], [-0.2, 0, -6])}}
    sp["lights"] = key([-6, 2, -80], 6.2)
    m = s + span * 0.6
    sp["objects"] = [stars(), sun([-6, 2, -80], 0.9, sid="sunstar"), probe(p["probe"], have, [0, 0, 0], 3.6, rot_k=kk((s, [-20, 120, 0]), (m, [-84, 180, 4]), (e, [-86, 182, 4])))]
    out = [layer3d(sid, s, e, sp), dip(sid, s, e, fade_in=0.7, fade_out=0.25), flash(sid, e - 0.9)]
    if p.get("label"):
        out.append(label(sid, p["label"], s + 0.8, e - 1.2))
    return out


def shot_pale_blue_dot(sid, s, e, p, have, comp):
    """Its real last picture; the same picture drawn in 3D (the scattered-sunlight rays, the
    stars, the Earth a dot) taking its place; then the crossing — the camera's distance to the
    Earth shrinks by the same factor every second, so the dot grows slowly and steadily into
    the planet."""
    span = e - s
    W, H = float(comp.get("width", 1920)), float(comp.get("height", 1080))
    unit = W / 250
    info = PHOTOS["pale_blue_dot"]
    iw, ih = info["size"]
    sc = max(W / iw, H / ih)
    dot_px = (info["dot"][0] * iw * sc - (iw * sc - W) / 2, info["dot"][1] * ih * sc - (ih * sc - H) / 2)
    fov = 40
    tv = math.tan(math.radians(fov / 2))
    ray = [(dot_px[0] - W / 2) / (W / 2) * tv * W / H, -(dot_px[1] - H / 2) / (H / 2) * tv, -1.0]
    n = math.sqrt(sum(c * c for c in ray))
    ray = [c / n for c in ray]
    d0, d1 = 480.0, 1.32
    earth_at = [round(c * d0, 3) for c in ray]
    t3d, ph_end = s + span * 0.27, s + span * 0.36
    z0, z1 = s + span * 0.37, s + span * 0.98

    def at_dist(d):
        return [round(earth_at[i] - ray[i] * d, 3) for i in range(3)]

    zoom = [{"t": round(t3d, 3), "v": [0, 0, 0]}, {"t": round(z0, 3), "v": [0, 0, 0]}]
    for i in range(1, 55):
        u = i / 54
        sm = u * u * (3 - 2 * u)
        zoom.append({"t": round(z0 + (z1 - z0) * u, 3), "v": at_dist(d0 * (d1 / d0) ** sm), "ease": "linear"})
    zoom.append({"t": round(e, 3), "v": at_dist(d1 * 0.97), "ease": "linear"})
    aim = [{"t": round(t3d, 3), "v": [0, 0, -d0]}, {"t": round(z0, 3), "v": [0, 0, -d0]}, {"t": round(z0 + span * 0.17, 3), "v": earth_at, "ease": "inOut"}]
    sp = look(have, blur=0.25, grade="documentary", sky=86)
    sp["post"]["bloom"] = 0.9
    sp["camera"] = {"fov": fov, "keyframes": {"position": zoom, "target": aim}}
    sp["lights"] = key([300, 90, 300], 6.5, fill=0)
    fade_dot = z0 + span * 0.16
    sp["objects"] = [*planet("earth", earth_at, 0.4, s, have, rot=(0, -70, 23.4), spin=8, pid="earthfar"),
                     {"id": "dot", "kind": "sphere", "radius": 1.3, "position": earth_at, "material": {"preset": "glow", "color": "#9cc4ff"}, "shadow": False,
                      "keyframes": {"opacity": [{"t": round(t3d, 3), "v": 0.95}, {"t": round(fade_dot - 1.6, 3), "v": 0.95}, {"t": round(fade_dot, 3), "v": 0, "ease": "inOut"}]}}]
    out = [layer3d(sid, t3d, e, sp), dip(sid, t3d, e, fade_in=0, fade_out=0.6)]
    dot_x = -round((dot_px[0] - W / 2) / unit, 2) if comp.get("direction", "rtl") == "rtl" else round((dot_px[0] - W / 2) / unit, 2)
    dot_y = round((dot_px[1] - H / 2) / unit, 2)
    for i, (dx, w, col, a) in enumerate([(0, 7.5, "#c7a58a", 0.34), (30, 5.0, "#a98a72", 0.2), (12, 3.2, "#8ea381", 0.16), (-22, 4.2, "#8b9cc4", 0.18), (52, 3.0, "#9e7d66", 0.14)]):
        out.append({"id": f"{sid}_ray{i}", "type": "shape", "shape": "rect", "important": False, "blend": "screen", "start": round(t3d, 3), "end": round(z0 + span * 0.2, 3),
                    "fill": {"type": "linear", "angle": 0, "stops": [{"at": 0, "color": col + "00"}, {"at": 0.5, "color": col}, {"at": 1, "color": col + "00"}]},
                    "layout": {"anchor": "center", "x": dot_x + dx, "y": 0, "width": w, "height": 170},
                    "keyframes": {"rotation": [{"t": round(t3d, 3), "v": -4}], "blur": [{"t": round(t3d, 3), "v": 3}],
                                  "opacity": [{"t": round(t3d, 3), "v": a}, {"t": round(z0 + span * 0.05, 3), "v": a}, {"t": round(z0 + span * 0.18, 3), "v": 0, "ease": "inOut"}]}})
    if "photo_pale_blue_dot" in have:
        out.append({"id": f"{sid}_photo", "type": "image", "asset": "photo_pale_blue_dot", "fit": "cover", "start": round(s, 3), "end": round(ph_end, 3),
                    "keyframes": {"opacity": [{"t": round(s, 3), "v": 0}, {"t": round(s + 0.4, 3), "v": 1, "ease": "inOut"}, {"t": round(t3d + 0.2, 3), "v": 1}, {"t": round(ph_end, 3), "v": 0, "ease": "inOut"}]}})
    ring_on = s + span * 0.19
    out.append({"id": f"{sid}_ring", "type": "shape", "shape": "circle", "fill": "#00000000", "stroke": "#ffd27a", "strokeWidth": 1.4, "important": False,
                "start": round(ring_on, 3), "end": round(ph_end - 0.4, 3), "layout": {"anchor": "center", "x": dot_x, "y": dot_y, "width": 6, "height": 6},
                "keyframes": {"opacity": [{"t": round(ring_on, 3), "v": 0}, {"t": round(ring_on + 0.4, 3), "v": 1, "ease": "out"}, {"t": round(ph_end - 0.9, 3), "v": 1}, {"t": round(ph_end - 0.4, 3), "v": 0}]}})
    out.append(label(sid, p.get("label") or info["label"], s + 0.5, ph_end - 0.4))
    out.append(label(sid, p.get("far_label") or "الأرض · على بُعد ٦ مليارات كم", z0 + 0.4, z0 + span * 0.3, part="far"))
    return out


def shot_talk(sid, s, e, p, have):
    sp = look(have, focus="voyager", dof=0.1, sky=105)
    sp["camera"] = {"fov": 28, "keyframes": {"position": k(s, e, [0.4, 0.2, 7.6], [0.2, 0.1, 6.6]), "target": k(s, e, [0, 0, 0], [0, 0, 0])}}
    sp["lights"] = key([-8, 3, 10], 6.5)
    sp["objects"] = [stars(), probe(p["probe"], have, [0, 0, 0], 3.8, rot_k=k(s, e, [84, 20, 0], [86, 34, 0]))]
    return [layer3d(sid, s, e, sp), dip(sid, s, e, fade_in=0.6, fade_out=0.3)]


def shot_signal(sid, s, e, p, have):
    sp = look(have, blur=0.2, sky=90)
    sp["camera"] = {"fov": 40, "keyframes": {"position": k(s, e, [0, 1.4, 12.5], [0, 1.2, 11.8]), "target": k(s, e, [0, 0, 0], [0, 0, 0])}}
    sp["lights"] = key([0, 4, 60], 6)
    span = e - s
    pulses = []
    for i in range(max(4, int(span / 0.95))):
        t0 = s + 0.2 + i * 0.95
        if t0 > e - 1:
            break
        life = min(4.6, e - t0)
        pulses.append({"id": f"pulse{i}", "kind": "ring", "radius": 0.6, "width": 0.07, "position": [-5.8, 0.4, 0], "rotation": [0, 70, 0], "color": "#9fd0ff",
                       "material": {"preset": "glow", "color": "#9fd0ff", "emissiveIntensity": 2.4}, "shadow": False,
                       "keyframes": {"position": k(t0, t0 + 4.6, [-5.8, 0.4, 0], [5.4, -0.3, 0], "linear"),
                                     "opacity": [{"t": round(s, 3), "v": 0}, {"t": round(t0, 3), "v": 0}, {"t": round(t0 + 0.3, 3), "v": 0.85}, {"t": round(t0 + life - 0.4, 3), "v": 0.85}, {"t": round(t0 + life, 3), "v": 0}],
                                     "scale": k(t0, t0 + 4.6, 0.7, 1.6, "linear")}})
    sp["objects"] = [stars(), probe(p["probe"], have, [-6.3, 0.4, 0], 2.6, rot=[0, 0, -90]), *planet("earth", [6.0, -0.3, 0], 0.6, s, have, rot=(0, -80, 23.4), spin=3), *pulses]
    return [layer3d(sid, s, e, sp), dip(sid, s, e, fade_in=0.3, fade_out=0.3), label(sid, p.get("label") or "تمثيل · موجات الراديو لا تُرى بالعين", s + 0.4, e - 0.2)]


def shot_dish(sid, s, e, p, have):
    sp = {"quality": "ultra", "tone": "agx", "exposure": 1.0, "background": "#000000", "environment": {"preset": "night", "intensity": 0.06},
          "camera": {"fov": 34, "keyframes": {"position": k(s, e, [95, 6, 140], [86, 8, 128]), "target": k(s, e, [0, 34, 0], [0, 38, 0])}},
          "lights": [{"type": "key", "color": "#c4d0ff", "intensity": 2.6, "position": [120, 140, 160], "shadow": True},
                     {"type": "point", "color": "#ffc27a", "intensity": 40, "position": [24, 4, 30]}, {"type": "point", "color": "#ffc27a", "intensity": 30, "position": [-30, 3, 20]}],
          "objects": [scaled(stars(160, 0.87), 3.0, s),
                      {"id": "ground", "kind": "group", "position": [0, 0, 0], "keyframes": {"scale": [{"t": 0, "v": 6}]},
                       "children": [{"kind": "plane", "width": 200, "height": 200, "rotation": [-90, 0, 0], "position": [0, 0, 0], "material": {"preset": "matte", "color": "#1d1a16"}}]}],
          "post": {"bloom": 0.9, "bloomThreshold": 1, "ao": 0.5, "motionBlur": 0.3, "grade": {"look": "cool-night", "saturation": 0.95}, "vignette": 0.35, "grain": 0.05, "chroma": 0.15}}
    if "dsn" in have:
        sp["objects"].append({"id": "dsn", "kind": "model", "asset": "dsn", "size": 74, "position": [0, 36, 0], "rotation": [0, 30, 0]})
    return [layer3d(sid, s, e, sp), dip(sid, s, e, fade_in=0.5, fade_out=0.4), label(sid, p.get("label") or "هوائي شبكة الفضاء العميق · قطره ٧٠ مترًا", s + 0.4, e - 0.2)]


def shot_solar_system(sid, s, e, p, have):
    tilt = -56
    ct, st = math.cos(math.radians(tilt)), math.sin(math.radians(tilt))

    def on_plane(r, deg):
        x, y = r * math.cos(math.radians(deg)), r * math.sin(math.radians(deg))
        return [round(x, 2), round(y * ct, 2), round(y * st, 2)]

    bodies = [("mercury", "moon", 10, 0.7, 40), ("venus", "#e6cf9e", 15, 1.1, 150), ("earth", "earth", 21, 1.2, 250), ("mars", "mars", 28, 0.9, 330),
              ("jupiter", "jupiter", 47, 4.4, 200), ("saturn", "saturn", 66, 3.7, 300), ("uranus", "#a5dbe2", 86, 2.2, 60), ("neptune", "#4b70d8", 104, 2.1, 125)]
    system = [{"id": "sol", "kind": "sphere", "radius": 5.5, "position": [0, 0, 0], "material": {"preset": "glow", "color": "#fff3dd"}, "shadow": False}]
    for name, skin, r, size, deg in bodies:
        size *= 1.45
        system.append({"kind": "ring", "radius": r, "width": 0.16, "position": [0, 0, 0], "rotation": [tilt, 0, 0], "shadow": False,
                       "material": {"preset": "glow", "color": "#9fb3d6"}, "opacity": 0.16, "sides": 64})
        body = {"id": f"p_{name}", "kind": "sphere", "radius": size, "segments": 96, "position": on_plane(r, deg), "shadow": False,
                "animate": [{"preset": "turntable", "at": round(s, 3), "amount": 10}]}
        if skin.startswith("#") or skin not in have:
            col = skin if skin.startswith("#") else {"earth": "#3a6fb0", "mars": "#c2603f", "jupiter": "#c9a27a", "saturn": "#d8c28f", "moon": "#9a9a96"}[skin]
            body["material"] = {"preset": "plastic", "color": col, "roughness": 0.8, "emissive": col, "emissiveIntensity": 0.35}
        else:
            body["texture"] = skin
            body["material"] = {"preset": "plastic", "roughness": 0.8, "emissiveMap": skin, "emissiveIntensity": 0.4, "emissive": "#ffffff"}
        if name == "saturn":
            body["rings"] = True
            body["rotation"] = [18, 0, 0]
        system.append(body)
    sun0, sun1 = [-16, -78, -290], [-16, -84, -370]
    sp = look(have, focus="voyager", dof=0.04, sky=110)
    sp["camera"] = {"fov": 34, "keyframes": {"position": k(s, e, [0.5, 2.2, 9.0], [0.7, 2.6, 13.0]), "target": k(s, e, [-0.5, -0.4, 0], [-0.8, -1.4, -6])}}
    sp["lights"] = key(sun0, 6.5, fill=1.1)
    sp["objects"] = [stars(), {"id": "system", "kind": "group", "position": sun0, "children": system, "keyframes": {"position": k(s, e, sun0, sun1)}},
                     probe(p["probe"], have, [0, 0, 0], 3.4, pos_k=k(s, e, [1.9, 1.0, 1.6], [1.9, 1.3, 4.8]), rot_k=k(s, e, [-118, 30, 10], [-112, 46, 12]))]
    span = e - s
    out = [layer3d(sid, s, e, sp), dip(sid, s, e, fade_in=0.6, fade_out=1.6), label(sid, "المسافات بين الكواكب مُقرَّبة كي تُرى", s + 0.8, s + span * 0.6)]
    if p.get("title"):
        out += big_title(sid, p["title"], p.get("subtitle") or "", s + span * 0.62, e - 0.8, anchor="top", y=16)
    return out


BUILDERS = {"title": shot_title, "launch": shot_launch, "leave": shot_leave, "photo": shot_photo, "flyby": shot_flyby, "counter": shot_counter,
            "turn_back": shot_turn_back, "talk": shot_talk, "signal": shot_signal, "dish": shot_dish, "solar_system": shot_solar_system}


def build_shot(shot: dict[str, Any], s: float, e: float, have: set[str], comp: dict[str, Any]) -> list[dict[str, Any]]:
    t = shot["type"]
    if t == "pale_blue_dot":
        return shot_pale_blue_dot(shot["id"], s, e, shot, have, comp)
    return BUILDERS[t](shot["id"], s, e, shot, have)


# ── subtitles ────────────────────────────────────────────────────────────────────────────────

_HARAKAT = re.compile("[ً-ْٰ]")


def phrases(text: str, max_words: int = 6) -> list[str]:
    """The narration cut into on-screen lines: at punctuation, and never more than a few words."""
    text = _HARAKAT.sub("", text.replace("...", "…")).strip()
    out: list[str] = []
    for part in re.split(r"(?<=[.،,؟?!…:])\s+", text):
        words = part.split()
        if not words:
            continue
        # even chunks of at most max_words (never a lone word left at the end)
        n = math.ceil(len(words) / max_words)
        size = math.ceil(len(words) / n)
        for i in range(0, len(words), size):
            out.append(" ".join(words[i:i + size]).rstrip("…").strip())
    return [p for p in out if p]


def subtitles(sid: str, text: str, s: float, speech: float) -> list[dict[str, Any]]:
    """Lines timed by their share of the characters across the speech (no transcript needed)."""
    lines = phrases(text)
    if not lines:
        return []
    total = sum(len(x) + 4 for x in lines)
    out, t = [], s
    for i, line in enumerate(lines):
        d = speech * (len(line) + 4) / total
        a, b = t, t + d
        t = b
        out.append({"id": f"{sid}_sub{i}", "type": "text", "text": line, "style": "caption", "size": 40, "color": "#f6f3ec", "important": False,
                    "shadow": {"color": "#000000", "blur": 4, "y": 0.4, "opacity": 0.9}, "start": round(a, 3), "end": round(b - 0.04, 3),
                    "layout": {"anchor": "bottom", "y": -7, "width": 150},
                    "animate": [{"preset": "fadeIn", "at": round(a, 3), "duration": 0.15}, {"preset": "fadeOut", "at": round(b - 0.18, 3), "duration": 0.14}]})
    return out
