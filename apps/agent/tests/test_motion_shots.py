"""Documentary shots from a few words, and the checks that refuse an unfinished video:
black stretches, media fetched and never used, a real machine built from boxes."""

import httpx
import pytest

from rafiq_agent.motion import lint, shots
from rafiq_agent.motion import scene as rms
from rafiq_agent.tools import motion_media as mm
from rafiq_agent.tools.motion import REFUSE_RENDER, draft_scene

ASSETS = {
    "launch": {"type": "image", "src": "asset://a1", "width": 1760, "height": 2227, "credit": "NASA/JPL"},
    "clip": {"type": "video", "src": "asset://a2"},
    "pbd": {"type": "image", "src": "asset://a3", "width": 5230, "height": 5175},
    "milkyway": {"type": "image", "src": "asset://a4"},
    "earthmap": {"type": "image", "src": "asset://a5"},
    "earthnight": {"type": "image", "src": "asset://a6"},
    "earthclouds": {"type": "image", "src": "asset://a7"},
    "saturnmap": {"type": "image", "src": "asset://a8"},
    "voyagermodel": {"type": "model", "src": "asset://a9"},
}
ARGS = {
    "title": {"title": "فوييجر ١", "subcaption": "رسالة من الأرض"},
    "archive": {"asset": "launch", "caption": "الإطلاق", "label": "صورة حقيقية"},
    "probe_recede": {"planet": "earth", "caption": "يبتعد"},
    "flyby": {"planet": "saturn", "caption": "زحل"},
    "photo_to_planet": {"asset": "pbd", "point": [0.6, 0.5], "planet": "earth", "caption": "هي إحنا"},
    "signal": {"planet": "earth", "caption": "الإشارة"},
    "counter": {"from": 0, "to": 6_000_000_000, "unit": "كم", "caption": "٦ مليار كم"},
}


def _scene_with(*built_shots):
    scene = rms.new_scene("16:9", duration=10)
    scene["assets"] = dict(ASSETS)
    layers, t = [], 0.0
    for i, (kind, args) in enumerate(built_shots):
        shot = {"type": kind, "id": f"s{i + 1}", "at": t, "duration": shots.DEFAULT_LENGTH[kind], "probe": "voyager", **args}
        layers += shots.build(shot, scene["assets"], scene["composition"])
        t += shot["duration"]
    scene["layers"] = layers
    scene["composition"]["duration"] = t
    return scene


@pytest.mark.parametrize("kind", shots.SHOT_TYPES)
def test_every_shot_is_a_valid_scene_with_the_photoreal_look(kind):
    scene = _scene_with((kind, ARGS[kind]))
    assert rms.validate(scene) == []
    three = [layer for layer in scene["layers"] if layer["type"] == "scene3d"]
    for layer in three:
        assert layer["scene3d"]["quality"] in ("high", "ultra") and layer["scene3d"]["tone"] == "agx"
    if kind in ("probe_recede", "flyby", "signal"):
        objects = three[0]["scene3d"]["objects"]
        assert any(o.get("kind") == "model" and o.get("asset") == "voyagermodel" for o in objects)
    # every layer belongs to its shot, so calling it again replaces it
    assert all(layer["id"].startswith("s1_") for layer in scene["layers"])


def test_a_whole_documentary_from_shots_has_no_holes_or_toys():
    scene = _scene_with(*((k, ARGS[k]) for k in shots.SHOT_TYPES))
    codes = {i["code"] for i in lint.structural(scene)}
    assert not codes & {"M020", "M022"}
    # the video asset and the unused texture keys are reported, the shots' own ones are not
    unused = set(lint.unused_assets(scene))
    assert "clip" in unused and "launch" not in unused and "voyagermodel" not in unused


def test_saturn_gets_its_rings_and_the_probe_a_real_model_only_when_there_is_one():
    flyby = _scene_with(("flyby", ARGS["flyby"]))
    saturn = next(o for o in flyby["layers"][0]["scene3d"]["objects"] if o.get("id") == "saturn")
    assert saturn["rings"] is True
    bare = {"type": "probe_recede", "id": "s1", "at": 0, "duration": 10, "planet": "earth", "probe": "voyager"}
    objects = shots.build(bare, {}, {"width": 1920, "height": 1080})[0]["scene3d"]["objects"]
    assert not any(o.get("kind") == "model" for o in objects)


def test_holes_unused_media_and_toy_machines_are_named():
    scene = rms.new_scene("16:9", duration=152)
    scene["assets"] = {"voyager1-launch": {"type": "image", "src": "asset://x"}}
    rocket = {"id": "titan", "kind": "group", "children": [{"kind": "lathe"}, {"kind": "cone"}, {"kind": "box"}, {"kind": "cylinder"}, {"kind": "cylinder"}]}
    scene["layers"] = [
        {"id": "s1launch", "type": "scene3d", "start": 0, "end": 14, "scene3d": {"objects": [rocket]}},
        {"id": "late", "type": "shape", "shape": "rect", "start": 20, "end": 30},
    ]
    issues = lint.structural(scene)
    by = {}
    for i in issues:
        by.setdefault(i["code"], []).append(i)
    assert [i["t"] for i in by["M020"]] == [14, 30]
    assert "152" in by["M020"][1]["message"]
    assert "voyager1-launch" in by["M021"][0]["message"]
    assert by["M022"][0]["layer"] == "s1launch"
    assert all(i["blocking"] for code in REFUSE_RENDER for i in by[code])


def test_a_short_cut_between_shots_is_not_a_hole():
    scene = rms.new_scene("16:9", duration=10)
    scene["layers"] = [{"id": "a", "type": "shape", "shape": "rect", "start": 0, "end": 4.6}, {"id": "b", "type": "shape", "shape": "rect", "start": 5.2, "end": 10}]
    assert lint.coverage_gaps(scene) == []


def test_draft_frames_draw_3d_at_the_plain_render_and_leave_the_scene_alone():
    scene = _scene_with(("flyby", ARGS["flyby"]))
    draft = draft_scene(scene)
    assert draft["layers"][0]["scene3d"]["quality"] == "standard"
    assert scene["layers"][0]["scene3d"]["quality"] == "high"


async def test_nasa_library_lists_then_adds_the_picked_item(monkeypatch):
    search = {"collection": {"items": [{"href": "https://images-assets.nasa.gov/image/PIA00452/collection.json", "data": [{"nasa_id": "PIA00452", "title": "Pale Blue Dot", "date_created": "1996-09-12T00:00:00Z", "description": "Earth as a dot", "center": "JPL"}]}]}}
    manifest = ["http://images-assets.nasa.gov/image/PIA00452/PIA00452~orig.jpg", "http://images-assets.nasa.gov/image/PIA00452/PIA00452~thumb.jpg"]
    stored = {}

    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        if url.startswith(mm.NASA_LIBRARY):
            return httpx.Response(200, json=search)
        if url.endswith("collection.json"):
            return httpx.Response(200, json=manifest)
        if url.endswith("~orig.jpg"):
            return httpx.Response(200, content=b"\xff\xd8jpeg", headers={"content-length": "6", "content-type": "image/jpeg"})
        return httpx.Response(404)

    async def store(_s, _p, data, name, mime, kind, *_a, **kw):
        stored.update({"data": data, "name": name, "kind": kind, **kw})
        return object()

    async def attach(*_a, **_kw):
        return "palebluedot", 3

    class FakeSession:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *exc):
            return False

        async def get(self, *_):
            return type("P", (), {"scene": {}})()

        async def commit(self):
            pass

    monkeypatch.setattr(mm, "_http", lambda **kw: httpx.AsyncClient(transport=httpx.MockTransport(handler), **kw))
    monkeypatch.setattr(mm.media, "store", store)
    monkeypatch.setattr(mm, "_attach", attach)
    monkeypatch.setattr(mm, "SessionLocal", FakeSession)

    tool = mm.MotionFetchNasaTool("p")
    listed = await tool.run({"query": "Pale Blue Dot"})
    assert listed.ok and "1. Pale Blue Dot (1996-09-12, JPL)" in listed.output and not stored
    added = await tool.run({"query": "Pale Blue Dot", "pick": 1, "name": "palebluedot"})
    assert added.ok, added.output
    assert stored["kind"] == "image" and stored["license"] == "Public domain (NASA)" and "type=archive" in added.output
