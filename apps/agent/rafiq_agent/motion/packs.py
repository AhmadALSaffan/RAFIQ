"""The motion-graphics shots people make most (launch videos for apps and products, kinetic
type, explainers): each a tested layout and motion, built from a few words, drawn in the
film's own palette (brand.*), sized for any aspect from the grid (the short side is 140 units).

A shot ends with a sweep of the brand colour that wipes into the next one, the way a
motion designer cuts a launch film."""

from __future__ import annotations

from typing import Any

from rafiq_agent.motion.film import k

PACK_TYPES: dict[str, str] = {
    "hook": "a bold opening line that grabs attention {text, sub}",
    "words": "a sentence hitting word by word, big, one beat per word {text}",
    "features": "a headline and 2–4 features, each an icon (iconify name like ph:lightning-bold) and a short label {text, items: [{icon, label}]}",
    "stat": "one big number counting up and what it means {value, unit, label}",
    "chart": "a bar or line chart growing in {text, values, labels, unit, chart: bar|line}",
    "steps": "numbered steps sliding in one after another {text, items: [label…]}",
    "quote": "a testimonial or quote with its author {text, author}",
    "compare": "before and after, two columns {left: {title, points}, right: {title, points}}",
    "timeline": "dated milestones along a line {items: [{year, label}]}",
    "globe": "a glowing globe with arcs between real places {text, points: [[lat, lon]…]}",
    "logo": "the brand's name revealed in 3D with light {title, sub}",
    "type3d": "a line of text in bold 3D type {text}",
    "particles": "a word forming out of particles {text}",
    "cta": "the call to action: a big line, a button and a link {title, button, url}",
}
PACK_MIN = {"hook": 3.2, "words": 3.0, "features": 4.5, "stat": 3.6, "chart": 4.5, "steps": 4.5, "quote": 4.5, "compare": 5.0,
            "timeline": 5.0, "globe": 5.0, "logo": 4.0, "type3d": 4.0, "particles": 4.5, "cta": 4.0}


def _grid(comp: dict[str, Any]) -> tuple[float, float]:
    w, h = float(comp.get("width", 1920)), float(comp.get("height", 1080))
    u = min(w, h) / 140
    return w / u, h / u


def _out(sid: str, s: float, e: float) -> list[dict[str, Any]]:
    """The brand-colour sweep that wipes this shot into the next."""
    return [{"id": f"{sid}_sweep", "type": "shape", "shape": "rect", "important": False, "fill": "brand.primary", "start": round(e - 0.28, 3), "end": round(e + 0.28, 3),
             "layout": {"anchor": "center", "width": 400, "height": 400}, "animate": [{"preset": "sweep", "at": round(e - 0.28, 3), "duration": 0.56, "dir": "start"}]}]


def _text(lid: str, text: str, s: float, e: float, style: str, size: int, color: str = "brand.onSurface", layout: dict[str, Any] | None = None,
          enter: str = "fadeUp", at: float | None = None, **extra: Any) -> dict[str, Any]:
    at = s + 0.15 if at is None else at
    return {"id": lid, "type": "text", "text": text, "style": style, "size": size, "color": color, "align": "center",
            "start": round(s, 3), "end": round(e, 3), "layout": layout or {"anchor": "center"},
            "animate": [{"preset": enter, "at": round(at, 3), "duration": 0.6}, {"preset": "fadeOut", "at": round(e - 0.35, 3), "duration": 0.3}], **extra}


def _backdrop(sid: str, s: float, e: float) -> list[dict[str, Any]]:
    """A quiet moving ground: a soft blob of the brand colour and a thin ring, drifting."""
    return [{"id": f"{sid}_blob", "type": "shape", "shape": "path", "opacity": 0.08, "important": False, "fill": "brand.primary", "start": round(s, 3), "end": round(e, 3),
             "path": "M60 4 C88 0 116 18 118 46 C120 74 98 96 68 100 C38 104 6 88 4 58 C2 28 32 8 60 4 Z",
             "layout": {"anchor": "center", "width": 110, "height": 96, "x": 46, "y": -40}, "animate": [{"preset": "scaleIn", "at": round(s, 3), "duration": 1.0}, {"preset": "float", "at": round(s + 1.0, 3)}]},
            {"id": f"{sid}_ring", "type": "shape", "shape": "ring", "opacity": 0.2, "important": False, "thickness": 1, "fill": "brand.accent", "start": round(s, 3), "end": round(e, 3),
             "layout": {"anchor": "center", "width": 60, "height": 60, "x": -48, "y": 40}, "animate": [{"preset": "drawOn", "at": round(s + 0.2, 3), "duration": 1.2}, {"preset": "float", "at": round(s + 1.4, 3)}]}]


def shot_pack(sid: str, s: float, e: float, p: dict[str, Any], comp: dict[str, Any]) -> list[dict[str, Any]]:
    t = p["type"]
    gw, gh = _grid(comp)
    tall = gh > gw
    big = 150 if tall else 132
    out: list[dict[str, Any]] = []

    if t == "hook":
        out += _backdrop(sid, s, e)
        out.append(_text(f"{sid}_text", p.get("text") or "", s, e, "display", big, layout={"anchor": "center", "y": -8, "width": gw - 20}, enter="wordPop"))
        out.append({"id": f"{sid}_swoosh", "type": "shape", "shape": "path", "important": False, "path": "M2 10 C24 2 52 2 74 8 C86 11 96 12 104 8", "fill": "transparent",
                    "stroke": "brand.primary", "strokeWidth": 7, "start": round(s, 3), "end": round(e, 3), "layout": {"below": f"{sid}_text", "gap": 1, "width": 90, "height": 12},
                    "animate": [{"preset": "drawOn", "at": round(s + 0.7, 3), "duration": 0.6}, {"preset": "fadeOut", "at": round(e - 0.35, 3), "duration": 0.3}]})
        if p.get("sub"):
            out.append(_text(f"{sid}_sub", p["sub"], s, e, "title", 52, "brand.muted", {"below": f"{sid}_swoosh", "gap": 4, "width": gw - 30}, at=s + 1.0))
    elif t == "words":
        words = str(p.get("text") or "").split()[:10] or ["…"]
        beat = max(0.32, (e - s - 0.6) / len(words))
        for i, w in enumerate(words):
            a = s + 0.1 + i * beat
            out.append({"id": f"{sid}_w{i}", "type": "text", "text": w, "style": "display", "size": int(big * 1.35), "color": "brand.primary" if i == len(words) - 1 else "brand.onSurface",
                        "align": "center", "start": round(a, 3), "end": round(a + beat if i < len(words) - 1 else e, 3), "layout": {"anchor": "center", "width": gw - 10},
                        "animate": [{"preset": "pop", "at": round(a, 3), "duration": 0.35, "ease": "spring"}] + ([{"preset": "zoomPunch", "at": round(a + 0.1, 3)}] if i == len(words) - 1 else [])})
    elif t == "features":
        items = (p.get("items") or [])[:4]
        n = max(1, len(items))
        out += _backdrop(sid, s, e)
        out.append(_text(f"{sid}_head", p.get("text") or "", s, e, "headline", 96, layout={"anchor": "center", "y": -38 if not tall else -60, "width": gw - 20}, enter="maskReveal"))
        span = min(46.0, (gw - 20) / n)
        for i, it in enumerate(items):
            x = (i - (n - 1) / 2) * span if not tall else 0
            y = 14 if not tall else -24 + i * 46
            a = s + 0.5 + i * 0.15
            icon = it.get("icon") if isinstance(it, dict) else None
            lab = it.get("label") if isinstance(it, dict) else str(it)
            out.append({"id": f"{sid}_c{i}", "type": "shape", "shape": "circle", "fill": "brand.primary", "opacity": 0.16, "important": False, "start": round(s, 3), "end": round(e, 3),
                        "layout": {"anchor": "center", "x": x, "y": y, "width": 30, "height": 30}, "animate": [{"preset": "scaleIn", "at": round(a, 3), "duration": 0.5, "ease": "outBack"}, {"preset": "fadeOut", "at": round(e - 0.35, 3), "duration": 0.3}]})
            out.append({"id": f"{sid}_i{i}", "type": "icon", "icon": icon or "ph:sparkle-bold", "color": "brand.primary", "start": round(s, 3), "end": round(e, 3),
                        "layout": {"anchor": "center", "x": x, "y": y, "width": 16, "height": 16}, "animate": [{"preset": "pop", "at": round(a + 0.1, 3), "duration": 0.45}, {"preset": "fadeOut", "at": round(e - 0.35, 3), "duration": 0.3}]})
            out.append(_text(f"{sid}_l{i}", lab or "", s, e, "body", 44, "brand.muted", {"anchor": "center", "x": x if not tall else 0, "y": y + 22, "width": span - 4 if not tall else gw - 30}, at=a + 0.25))
    elif t == "stat":
        out += _backdrop(sid, s, e)
        unit = p.get("unit") or ""
        out.append({"id": f"{sid}_num", "type": "text", "text": "{count}" + (f" {unit}" if unit else ""), "style": "display", "size": int(big * 1.3), "color": "brand.primary",
                    "align": "center", "format": {"group": True}, "start": round(s, 3), "end": round(e, 3), "layout": {"anchor": "center", "y": -10},
                    "keyframes": {"count": [{"t": round(s + 0.3, 3), "v": 0}, {"t": round(s + (e - s) * 0.6, 3), "v": float(p.get("value") or 0), "ease": "outExpo"}]},
                    "animate": [{"preset": "fadeIn", "at": round(s + 0.2, 3), "duration": 0.4}, {"preset": "fadeOut", "at": round(e - 0.35, 3), "duration": 0.3}]})
        out.append(_text(f"{sid}_label", p.get("label") or "", s, e, "title", 56, "brand.onSurface", {"below": f"{sid}_num", "gap": 3, "width": gw - 30}, at=s + 0.8))
    elif t == "chart":
        vals = [float(v) for v in (p.get("values") or [3, 5, 4, 8])][:8]
        out.append(_text(f"{sid}_head", p.get("text") or "", s, e, "headline", 84, layout={"anchor": "top", "y": 14, "width": gw - 20}, enter="maskReveal"))
        out.append({"id": f"{sid}_chart", "type": "chart", "chart": "line" if p.get("chart") == "line" else "bar", "data": {"values": vals, "labels": [str(x) for x in (p.get("labels") or [])][:8], "unit": p.get("unit") or ""},
                    "color": "brand.primary", "start": round(s, 3), "end": round(e, 3), "layout": {"anchor": "center", "y": 10, "width": min(gw - 30, 180), "height": 70 if not tall else 100},
                    "animate": [{"preset": "drawOn", "at": round(s + 0.5, 3), "duration": 1.4}, {"preset": "fadeOut", "at": round(e - 0.35, 3), "duration": 0.3}]})
    elif t == "steps":
        items = [str(x.get("label") if isinstance(x, dict) else x) for x in (p.get("items") or [])][:5]
        out.append(_text(f"{sid}_head", p.get("text") or "", s, e, "headline", 88, layout={"anchor": "center", "y": -16 - 13 * len(items), "width": gw - 20}, enter="wordPop"))
        prev = f"{sid}_head"
        for i, lab in enumerate(items):
            gid = f"{sid}_s{i}"
            a = s + 0.6 + i * 0.22
            out.append({"id": gid, "type": "group", "start": round(s, 3), "end": round(e, 3), "layout": {"below": prev, "gap": 3 if i else 6, "width": min(gw - 24, 150), "height": 22},
                        "animate": [{"preset": "slideIn", "at": round(a, 3), "duration": 0.55, "dir": "start", "ease": "outExpo"}, {"preset": "fadeOut", "at": round(e - 0.35, 3), "duration": 0.3}],
                        "children": [{"id": f"{gid}bg", "type": "shape", "shape": "rect", "radius": 2, "fill": "brand.surface2", "start": round(s, 3), "end": round(e, 3), "layout": {"anchor": "center", "width": min(gw - 24, 150), "height": 22}},
                                     {"id": f"{gid}n", "type": "text", "text": str(i + 1), "style": "title", "size": 56, "color": "brand.primary", "start": round(s, 3), "end": round(e, 3), "layout": {"anchor": "start", "x": 6}},
                                     {"id": f"{gid}t", "type": "text", "text": lab, "style": "body", "size": 46, "color": "brand.onSurface", "start": round(s, 3), "end": round(e, 3), "layout": {"anchor": "start", "x": 20, "width": min(gw - 24, 150) - 26}}]})
            prev = gid
    elif t == "quote":
        out += _backdrop(sid, s, e)
        out.append(_text(f"{sid}_mark", "”", s, e, "display", 260, "brand.primary", {"anchor": "center", "y": -42}, enter="pop"))
        out.append(_text(f"{sid}_text", p.get("text") or "", s, e, "headline", 76, layout={"anchor": "center", "y": 0, "width": gw - 30}, enter="blurIn", at=s + 0.3))
        if p.get("author"):
            out.append(_text(f"{sid}_by", "— " + p["author"], s, e, "title", 46, "brand.muted", {"below": f"{sid}_text", "gap": 6}, at=s + 0.9))
    elif t == "compare":
        for side, key, x, col in (("a", "left", -gw / 4, "brand.muted"), ("b", "right", gw / 4, "brand.primary")):
            part = p.get(key) or {}
            a = s + (0.2 if side == "a" else 0.6)
            out.append(_text(f"{sid}_{side}t", part.get("title") or "", s, e, "headline", 80, col, {"anchor": "center", "x": -x if comp.get("direction", "rtl") == "rtl" else x, "y": -30, "width": gw / 2 - 16}, at=a))
            for j, pt in enumerate((part.get("points") or [])[:4]):
                out.append(_text(f"{sid}_{side}{j}", pt, s, e, "body", 44, "brand.onSurface", {"anchor": "center", "x": -x if comp.get("direction", "rtl") == "rtl" else x, "y": -6 + j * 14, "width": gw / 2 - 16}, at=a + 0.3 + j * 0.15))
        out.append({"id": f"{sid}_div", "type": "shape", "shape": "rect", "fill": "brand.surface2", "start": round(s, 3), "end": round(e, 3), "layout": {"anchor": "center", "width": 0.6, "height": gh - 40},
                    "animate": [{"preset": "wipe", "at": round(s + 0.1, 3), "duration": 0.6, "dir": "down"}]})
    elif t == "timeline":
        items = (p.get("items") or [])[:5]
        n = max(1, len(items))
        width = gw - 40
        out.append({"id": f"{sid}_line", "type": "shape", "shape": "rect", "fill": "brand.surface2", "start": round(s, 3), "end": round(e, 3), "layout": {"anchor": "center", "width": width, "height": 0.8},
                    "animate": [{"preset": "wipe", "at": round(s + 0.1, 3), "duration": 0.8, "dir": "start"}]})
        for i, it in enumerate(items):
            x = -width / 2 + width * (i + 0.5) / n
            x = -x if comp.get("direction", "rtl") == "rtl" else x
            a = s + 0.5 + i * 0.35
            out.append({"id": f"{sid}_d{i}", "type": "shape", "shape": "circle", "fill": "brand.primary", "start": round(s, 3), "end": round(e, 3), "layout": {"anchor": "center", "x": x, "width": 5, "height": 5},
                        "animate": [{"preset": "pop", "at": round(a, 3), "duration": 0.4}]})
            out.append(_text(f"{sid}_y{i}", str(it.get("year", "")) if isinstance(it, dict) else "", s, e, "title", 60, "brand.primary", {"anchor": "center", "x": x, "y": -12}, at=a + 0.05))
            out.append(_text(f"{sid}_t{i}", str(it.get("label", "")) if isinstance(it, dict) else str(it), s, e, "body", 40, "brand.onSurface", {"anchor": "center", "x": x, "y": 14, "width": width / n - 4}, at=a + 0.15))
    elif t in ("globe", "logo", "type3d", "particles"):
        recipe = {"globe": "globeArcs", "logo": "logoReveal", "type3d": "kineticType3D", "particles": "particleText"}[t]
        params: dict[str, Any] = {}
        if t == "globe":
            # drawn here rather than by the globeArcs recipe (its globe drops out mid-shot):
            # a dotted Earth turning slowly, arcs flying out from the first place one by one
            pts = [pt for pt in (p.get("points") or []) if isinstance(pt, (list, tuple)) and len(pt) == 2] or [[24.7, 46.7], [51.5, -0.1], [40.7, -74], [35.7, 139.7]]
            arcs = [{"from": pts[0], "to": to, "at": round(s + 0.7 + i * 0.35, 3), "duration": 1.3} for i, to in enumerate(pts[1:])]
            dist = 15.5 if tall else 10.5
            globe = {"id": "globe", "kind": "globe", "radius": 2.2, "style": "dots", "color": "brand.primary", "atmosphere": "brand.accent", "arcs": arcs, "markers": pts,
                     "keyframes": {"rotation": k(s, e, [12, -pts[0][1] - 30, 0], [12, -pts[0][1] + 5, 0], "linear")}}
            # the standard render: the high-quality post chain drops the globe after its first frame in 16:9
            spec = {"quality": "standard", "background": {"type": "radial", "stops": [{"at": 0, "color": "brand.surface2"}, {"at": 1, "color": "brand.surface"}]},
                    "camera": {"fov": 32, "keyframes": {"position": k(s, e, [0, 0.5, dist], [0, 0.4, dist * 0.92]), "target": k(s, e, [0, 0, 0], [0, 0, 0])}},
                    "lights": [{"type": "key", "intensity": 1.6, "position": [5, 3, 5]}, {"type": "ambient", "intensity": 0.4}],
                    "objects": [globe, {"id": "stars", "kind": "particles", "shape": "shell", "radius": 40, "count": 1200, "size": 0.08, "color": "#ffffff", "opacity": 0.7}],
                    "post": {"bloom": 0.8, "vignette": 0.4}}
            out.append({"id": f"{sid}_3d", "type": "scene3d", "start": round(s, 3), "end": round(e, 3), "scene3d": spec})
            if p.get("text"):
                out.append(_text(f"{sid}_cap", p["text"], s, e, "headline", 72, layout={"anchor": "bottom", "y": -14, "width": gw - 20}, at=s + 0.6))
            return out + _out(sid, s, e)
        elif t == "logo":
            params = {"text": p.get("title") or p.get("text") or "", "material": "chrome"}
        else:
            params = {"text": p.get("text") or ""}
        out.append({"id": f"{sid}_3d", "type": "scene3d", "start": round(s, 3), "end": round(e, 3), "scene3d": {"recipe": recipe, "params": params, "quality": "high"}})
        if t == "globe" and p.get("text"):
            out.append(_text(f"{sid}_cap", p["text"], s, e, "headline", 72, layout={"anchor": "bottom", "y": -14, "width": gw - 20}, at=s + 0.6))
        if t == "logo" and p.get("sub"):
            out.append(_text(f"{sid}_sub", p["sub"], s, e, "title", 52, "brand.muted", {"anchor": "bottom", "y": -16, "width": gw - 20}, at=s + 1.6))
    elif t == "cta":
        out += _backdrop(sid, s, e)
        out.append(_text(f"{sid}_title", p.get("title") or "", s, e, "display", int(big * 1.1), "brand.primary", {"anchor": "center", "y": -22, "width": gw - 20}, enter="pop", at=s + 0.2))
        out.append({"id": f"{sid}_btn", "type": "text", "text": p.get("button") or "حمّله الآن", "style": "title", "size": 58, "color": "brand.onPrimary", "align": "center",
                    "background": {"color": "brand.primary", "padding": 4, "radius": 3}, "start": round(s, 3), "end": round(e, 3), "layout": {"below": f"{sid}_title", "gap": 8},
                    "animate": [{"preset": "scaleIn", "at": round(s + 0.8, 3), "duration": 0.5, "ease": "outBack"}, {"preset": "pulse", "at": round(s + 1.5, 3)}]})
        if p.get("url"):
            out.append({"id": f"{sid}_url", "type": "text", "text": p["url"], "style": "caption", "size": 34, "font": "latin", "color": "brand.muted", "align": "center",
                        "start": round(s, 3), "end": round(e, 3), "layout": {"below": f"{sid}_btn", "gap": 6}, "animate": [{"preset": "fadeIn", "at": round(s + 1.2, 3), "duration": 0.5}]})
        return out  # the last word: no sweep after it
    return out + _out(sid, s, e)


THEMES = {
    "midnight": {"surface": "#0a0c14", "surface2": "#171b2a", "onSurface": "#f2f3f8", "muted": "#9aa0b4", "primary": "#5b8cff", "onPrimary": "#06102a", "accent": "#7ee0d0"},
    "ember": {"surface": "#0d0c0b", "surface2": "#1f1c19", "onSurface": "#f6f1ea", "muted": "#a8a097", "primary": "#ff8a3d", "onPrimary": "#1c0d02", "accent": "#7ee0b5"},
    "mono": {"surface": "#0b0b0b", "surface2": "#1b1b1b", "onSurface": "#f5f5f5", "muted": "#9a9a9a", "primary": "#ffffff", "onPrimary": "#0b0b0b", "accent": "#d0d0d0"},
    "paper": {"surface": "#f4f1ea", "surface2": "#e6e1d6", "onSurface": "#17150f", "muted": "#6b665b", "primary": "#e2562b", "onPrimary": "#fff8f2", "accent": "#2b6be2"},
    "neon": {"surface": "#07060d", "surface2": "#161229", "onSurface": "#f4f0ff", "muted": "#a49cc0", "primary": "#c25bff", "onPrimary": "#12051f", "accent": "#3cf2c4"},
    "forest": {"surface": "#0b120e", "surface2": "#17241c", "onSurface": "#eef5ef", "muted": "#98ab9d", "primary": "#4fd08a", "onPrimary": "#04170c", "accent": "#e8c35a"},
}


def palette(theme: str | None, color: str | None) -> dict[str, str]:
    """The film's colours: a named theme, with the brand's own colour as primary if given."""
    base = dict(THEMES.get(theme or "", THEMES["midnight"]))
    if color and len(color) == 7 and color.startswith("#"):
        base["primary"] = color
    return base
