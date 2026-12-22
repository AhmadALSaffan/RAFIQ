"""The real-asset library behind the shot templates: Poly Haven's CC0 catalogue — about a
thousand real skies (day, sunset, overcast, night with and without stars), five hundred real
models (trees, plants, rocks, furniture, street lamps, electronics…) and nine hundred
materials (asphalt, brick, concrete, grass, sand…) — searched by words, fetched once and kept
in a library every project shares.

Models come as glTF split over several files; they are packed here into one .glb the engine
reads. Skies come as a tonemapped panorama, shrunk to 4096×2048 (enough behind a camera, a
quarter of the memory)."""

from __future__ import annotations

import hashlib
import io
import json
import re
import struct
import time
from pathlib import Path
from typing import Any

from rafiq_agent.config import DATA_DIR

API = "https://api.polyhaven.com"
LIBRARY = DATA_DIR / "motion-library"
AGENT = "Rafiq/1.0 (motion asset library; +https://rafiqagent.com)"
INDEX_DAYS = 7
KINDS = {"sky": "hdris", "model": "models", "material": "textures"}

# Words people use → the catalogue's own words (Arabic and English), so «شجرة» finds trees.
SYNONYMS = {
    "شجرة": "tree", "شجر": "tree", "اشجار": "tree", "أشجار": "tree", "نخلة": "palm", "نبات": "plant", "زرع": "plant", "صخرة": "rock", "صخور": "rock",
    "حجر": "stone", "طريق": "road", "شارع": "street", "اسفلت": "asphalt", "أسفلت": "asphalt", "رصيف": "pavement", "عشب": "grass", "عشبة": "grass",
    "رمل": "sand", "صحراء": "desert", "ثلج": "snow", "طوب": "brick", "حيط": "wall", "جدار": "wall", "خشب": "wood", "معدن": "metal", "بلاط": "tiles",
    "سما": "sky", "سماء": "sky", "ليل": "night", "نجوم": "night", "غروب": "sunset", "شروق": "sunrise", "غيوم": "cloudy", "غائم": "overcast",
    "صافي": "clear", "مدينة": "urban", "شارع_ليلي": "street night", "استوديو": "studio", "غرفة": "indoor", "داخلي": "indoor", "خارجي": "outdoor",
    "كرسي": "chair", "طاولة": "table", "كنبة": "sofa", "لمبة": "lamp", "ضوء": "light", "عمود": "pole", "لابتوب": "laptop", "تلفزيون": "television",
    "كاميرا": "camera", "سيارة": "car", "باب": "door", "شباك": "window", "برميل": "barrel", "صندوق": "box",
}


def _cache_dir() -> Path:
    LIBRARY.mkdir(parents=True, exist_ok=True)
    return LIBRARY


def _get(url: str, timeout: float = 300) -> bytes:
    import httpx

    last = ""
    for attempt in range(3):
        try:
            with httpx.Client(timeout=timeout, follow_redirects=True, headers={"User-Agent": AGENT, "Accept-Encoding": "identity"}) as http:
                r = http.get(url)
            if r.status_code < 400:
                return r.content
            last = f"{r.status_code}"
            if r.status_code in (403, 404):
                break
        except Exception as exc:  # noqa: BLE001
            last = str(exc) or type(exc).__name__
        time.sleep(1.5 * (attempt + 1))
    raise RuntimeError(f"{url.rsplit('/', 1)[-1]}: {last}")


def index(kind: str) -> dict[str, dict[str, Any]]:
    """The catalogue of one kind (sky | model | material), cached for a week."""
    path = _cache_dir() / f"polyhaven-{KINDS[kind]}.json"
    if path.exists() and time.time() - path.stat().st_mtime < INDEX_DAYS * 86400:
        return json.loads(path.read_text(encoding="utf-8"))
    data = json.loads(_get(f"{API}/assets?t={KINDS[kind]}"))
    path.write_text(json.dumps(data), encoding="utf-8")
    return data


def _words(text: str) -> list[str]:
    out = []
    for w in re.split(r"[\s,،_\-/]+", text.lower()):
        if not w:
            continue
        out += SYNONYMS.get(w, w).split()
    return out


def search(query: str, kind: str, limit: int = 8) -> list[dict[str, Any]]:
    """The best matches for `query`: name, categories and tags all count; popular ones first
    among equals."""
    words = _words(query)
    found = []
    for aid, a in index(kind).items():
        hay = " ".join([aid.replace("_", " "), a.get("name", "")] + a.get("categories", []) + a.get("tags", [])).lower()
        score = sum(3 if w in aid.lower() else 2 if w in (a.get("name") or "").lower() else 1 if w in hay else 0 for w in words)
        if words and score == 0:
            continue
        found.append((score, a.get("download_count", 0), aid, a))
    found.sort(key=lambda x: (-x[0], -x[1]))
    return [{"id": aid, "name": a.get("name", aid), "categories": a.get("categories", [])[:6]} for _, _, aid, a in found[:limit]]


def _cached(key: str, suffix: str) -> Path:
    return _cache_dir() / (hashlib.sha1(key.encode()).hexdigest()[:20] + suffix)


def sky(asset_id: str) -> bytes:
    """A real sky panorama (JPEG, 4096×2048)."""
    path = _cached(f"ph-sky-{asset_id}", ".jpg")
    if path.exists():
        return path.read_bytes()
    files = json.loads(_get(f"{API}/files/{asset_id}"))
    data = _get(files["tonemapped"]["url"])
    try:
        from PIL import Image

        with Image.open(io.BytesIO(data)) as img:
            img = img.convert("RGB")
            if img.width > 4096:
                img = img.resize((4096, 2048), Image.LANCZOS)
            buf = io.BytesIO()
            img.save(buf, "JPEG", quality=90)
            data = buf.getvalue()
    except Exception:  # noqa: BLE001 — keep the original when it can't be shrunk
        pass
    path.write_bytes(data)
    return data


def material(asset_id: str, res: str = "2k") -> dict[str, bytes]:
    """A real surface: its colour map, and its normal and roughness maps when it has them."""
    files = json.loads(_get(f"{API}/files/{asset_id}"))
    out: dict[str, bytes] = {}
    for role, key in (("color", "Diffuse"), ("normal", "nor_gl"), ("rough", "Rough")):
        entry = (files.get(key) or {}).get(res) or (files.get(key) or {}).get("1k")
        if not entry:
            continue
        url = (entry.get("jpg") or entry.get("png") or {}).get("url")
        if not url:
            continue
        path = _cached(url, Path(url).suffix)
        if not path.exists():
            path.write_bytes(_get(url))
        out[role] = path.read_bytes()
    return out


MAX_MODEL_MB = 60


class TooHeavy(RuntimeError):
    pass


def model(asset_id: str, res: str = "1k", max_mb: float = MAX_MODEL_MB) -> bytes:
    """A real model as one .glb: the glTF, its buffer and its textures packed together.
    Raises TooHeavy (before downloading) when it would be over `max_mb` — some scanned trees
    run to hundreds of megabytes, too much for a video's memory."""
    path = _cached(f"ph-model-{asset_id}-{res}", ".glb")
    if path.exists():
        return path.read_bytes()
    files = json.loads(_get(f"{API}/files/{asset_id}"))
    entry = files["gltf"].get(res) or files["gltf"].get("1k") or next(iter(files["gltf"].values()))
    size = entry["gltf"].get("size", 0) + sum(i.get("size", 0) for i in entry["gltf"].get("include", {}).values())
    if size > max_mb * 1024 * 1024:
        raise TooHeavy(f"{asset_id}: {size / 1024 / 1024:.0f} MB")
    gltf = json.loads(_get(entry["gltf"]["url"]))
    parts = {name: _get(info["url"]) for name, info in entry["gltf"].get("include", {}).items()}
    path.write_bytes(pack_glb(gltf, parts))
    return path.read_bytes()


def pack_glb(gltf: dict[str, Any], files: dict[str, bytes]) -> bytes:
    """A glTF and its side files (buffers, images) as one binary .glb."""
    blob = bytearray()

    def add(data: bytes) -> tuple[int, int]:
        while len(blob) % 4:
            blob.append(0)
        start = len(blob)
        blob.extend(data)
        return start, len(data)

    def side(uri: str) -> bytes:
        for name, data in files.items():
            if name == uri or name.endswith("/" + uri) or Path(name).name == Path(uri).name:
                return data
        raise KeyError(uri)

    # buffers: all into the one binary chunk, views shifted by where each landed
    offsets = []
    for buf in gltf.get("buffers", []):
        start, _ = add(side(buf["uri"]))
        offsets.append(start)
    for view in gltf.get("bufferViews", []):
        view["byteOffset"] = view.get("byteOffset", 0) + offsets[view.get("buffer", 0)]
        view["buffer"] = 0
    # images: each as a new view of the same chunk
    views = gltf.setdefault("bufferViews", [])
    for img in gltf.get("images", []):
        uri = img.pop("uri", None)
        if not uri or uri.startswith("data:"):
            continue
        start, size = add(side(uri))
        views.append({"buffer": 0, "byteOffset": start, "byteLength": size})
        img["bufferView"] = len(views) - 1
        img["mimeType"] = "image/png" if uri.lower().endswith(".png") else "image/jpeg"
    while len(blob) % 4:
        blob.append(0)
    gltf["buffers"] = [{"byteLength": len(blob)}]
    js = json.dumps(gltf, separators=(",", ":")).encode()
    js += b" " * ((4 - len(js) % 4) % 4)
    total = 12 + 8 + len(js) + 8 + len(blob)
    return b"".join([struct.pack("<4sII", b"glTF", 2, total), struct.pack("<I4s", len(js), b"JSON"), js, struct.pack("<I4s", len(blob), b"BIN\x00"), bytes(blob)])


# Hand-picked for the words people use most: upright, light enough, good in a shot. Asked
# for by any of their words (after SYNONYMS), they come before a free search.
MODEL_PICKS: list[tuple[tuple[str, ...], str]] = [
    (("palm", "quiver", "aloe"), "quiver_tree_01"),
    (("sapling", "pine", "fir"), "pine_sapling_small"),
    (("tree",), "searsia_lucida"),
    (("bush", "shrub", "hedge"), "shrub_02"),
    (("flower", "flowers"), "flower_gazania"),
    (("grass", "lawn"), "grass_medium_01"),
    (("rock", "rocks", "stone", "boulder"), "rock_moss_set_02"),
    (("lamp", "streetlight", "lantern"), "street_lamp_01"),
    (("bench", "seat", "seating"), "modular_street_seating"),
    (("pole", "poles", "electricity", "wires"), "modular_electricity_poles"),
    (("hydrant",), "fire_hydrant"),
    (("pot", "potted", "plant", "plants"), "potted_plant_02"),
    (("table", "chair", "chairs", "cafe"), "outdoor_table_chair_set_01"),
    (("laptop",), "classic_laptop"),
    (("tv", "television"), "Television_01"),
    (("barrel", "barrels"), "Barrel_01"),
]
SKY_PICKS = {
    "day": "kloofendal_48d_partly_cloudy_puresky", "clear": "kloofendal_43d_clear_puresky", "overcast": "kloofendal_overcast_puresky",
    "sunset": "qwantani_sunset_puresky", "sunrise": "qwantani_sunrise_puresky", "dusk": "qwantani_dusk_2_puresky", "night": "qwantani_night_puresky",
}


def picked_model(query: str) -> str | None:
    words = set(_words(query))
    for keys, aid in MODEL_PICKS:
        if words & set(keys):
            return aid
    return None


def find_model(query: str, res: str = "1k", tries: int = 6) -> tuple[str, bytes]:
    """The model for `query`: the hand-picked one for its words, else the best light-enough
    match from the catalogue. Returns (its id, the .glb)."""
    why = "nothing matches"
    pick = picked_model(query)
    if pick:
        try:
            return pick, model(pick, res, max_mb=40)
        except Exception as exc:  # noqa: BLE001
            why = str(exc)
    for hit in search(query, "model", tries):
        try:
            return hit["id"], model(hit["id"], res)
        except TooHeavy as exc:
            why = f"too heavy ({exc})"
        except Exception as exc:  # noqa: BLE001
            why = str(exc)
    raise RuntimeError(f"no model for «{query}»: {why}")


def find_sky(query: str) -> tuple[str, bytes]:
    words = _words(query)
    for w in words:
        if w in SKY_PICKS:
            try:
                return SKY_PICKS[w], sky(SKY_PICKS[w])
            except Exception:  # noqa: BLE001
                break
    for hit in search(query, "sky", 4):
        try:
            return hit["id"], sky(hit["id"])
        except Exception:  # noqa: BLE001
            continue
    raise RuntimeError(f"no sky for «{query}»")
