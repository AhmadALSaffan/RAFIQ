"""motion_fetch_image: a dead or flaky link never stalls the model — busy answers are
retried, stale Wikimedia links resolve to the file's current address, and a 404 comes back
with real images to pick from (or, with `search`, the closest one already fetched)."""

import io
import json

import httpx
import pytest
from PIL import Image

from rafiq_agent.tools import motion_media as mm


def _png() -> bytes:
    out = io.BytesIO()
    Image.new("RGB", (64, 32), (10, 80, 200)).save(out, "PNG")
    return out.getvalue()


PNG = _png()

COMMONS_HIT = {
    "query": {
        "pages": {
            "1": {
                "index": 1,
                "title": "File:Solarsystemscope texture 8k earth daymap.jpg",
                "imageinfo": [{
                    "mime": "image/png", "width": 8192, "height": 4096,
                    "url": "https://upload.wikimedia.org/wikipedia/commons/0/04/earth.png?utm_source=x",
                    "descriptionurl": "https://commons.wikimedia.org/wiki/File:earth.png",
                    "extmetadata": {"Artist": {"value": "<b>Solar System Scope</b>"}, "LicenseShortName": {"value": "CC BY 4.0"}},
                }],
            }
        }
    }
}


class FakeSession:
    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        return False

    async def get(self, *_):
        return type("P", (), {"scene": {}})()

    async def commit(self):
        pass


@pytest.fixture()
def net(monkeypatch):
    """A fake internet: `routes` maps a URL prefix to a list of responses, served in order."""
    routes: dict[str, list[httpx.Response]] = {}
    seen: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        seen.append(url)
        for prefix, answers in routes.items():
            if url.startswith(prefix):
                return answers.pop(0) if len(answers) > 1 else answers[0]
        return httpx.Response(404)

    async def public(_url):
        return None

    monkeypatch.setattr(mm, "_http", lambda **kw: httpx.AsyncClient(transport=httpx.MockTransport(handler), **kw))
    monkeypatch.setattr(mm, "RETRY_DELAYS", (0, 0))
    monkeypatch.setattr("rafiq_agent.tools.web._public_only", public)
    stored: dict = {}

    async def store(_session, _project, data, name, mime, *_a, **kw):
        stored.update({"data": data, "name": name, "mime": mime, **kw})
        return object()

    async def attach(*_a, **_kw):
        return "earth", 2

    monkeypatch.setattr(mm.media, "store", store)
    monkeypatch.setattr(mm, "_attach", attach)
    monkeypatch.setattr(mm, "SessionLocal", FakeSession)
    return routes, seen, stored


def _img() -> httpx.Response:
    return httpx.Response(200, content=PNG, headers={"content-type": "image/png"})


async def test_a_busy_server_is_asked_again(net):
    routes, seen, stored = net
    routes["https://img.example/earth.png"] = [httpx.Response(503), httpx.Response(429), _img()]
    result = await mm.MotionFetchImageTool("p").run({"url": "https://img.example/earth.png", "name": "earth"})
    assert result.ok, result.output
    assert seen.count("https://img.example/earth.png") == 3
    assert stored["data"] == PNG


async def test_a_dead_link_comes_back_with_images_that_exist(net):
    routes, _, stored = net
    routes["https://img.example/8k_earth_daymap.jpg"] = [httpx.Response(404)]
    routes[mm.COMMONS_API] = [httpx.Response(200, json=COMMONS_HIT)]
    result = await mm.MotionFetchImageTool("p").run({"url": "https://img.example/8k_earth_daymap.jpg", "name": "earth"})
    assert not result.ok
    assert "404" in result.output
    # a direct link without the tracking query, its credit and licence, and what to do next
    assert "https://upload.wikimedia.org/wikipedia/commons/0/04/earth.png —" in result.output
    assert "Solar System Scope, CC BY 4.0" in result.output
    assert "Don't retry the same link" in result.output and "search" in result.output
    assert not stored


async def test_with_search_the_closest_image_is_fetched_instead(net):
    routes, _, stored = net
    routes["https://img.example/gone.jpg"] = [httpx.Response(404)]
    routes[mm.COMMONS_API] = [httpx.Response(200, json=COMMONS_HIT)]
    routes["https://upload.wikimedia.org/wikipedia/commons/0/04/earth.png"] = [_img()]
    result = await mm.MotionFetchImageTool("p").run({"url": "https://img.example/gone.jpg", "name": "earth", "search": "earth equirectangular"})
    assert result.ok, result.output
    assert "closest image on Wikimedia Commons" in result.output
    assert stored["credit"] == "Solar System Scope" and stored["license"] == "CC BY 4.0"
    assert stored["meta"]["asked"] == "https://img.example/gone.jpg"


async def test_a_commons_file_page_resolves_to_the_file(net):
    routes, seen, stored = net
    one = json.loads(json.dumps(COMMONS_HIT))
    routes[mm.COMMONS_API] = [httpx.Response(200, json=one)]
    routes["https://upload.wikimedia.org/wikipedia/commons/0/04/earth.png"] = [_img()]
    result = await mm.MotionFetchImageTool("p").run({"url": "https://commons.wikimedia.org/wiki/File:Earth.png", "name": "earth"})
    assert result.ok, result.output
    assert any("titles=File%3AEarth.png" in u for u in seen)
    assert stored["license"] == "CC BY 4.0"


def test_wikimedia_links_name_their_file():
    thumb = "https://upload.wikimedia.org/wikipedia/commons/thumb/9/97/The_Earth.jpg/1024px-The_Earth.jpg"
    assert mm._commons_file(thumb) == "The_Earth.jpg"
    assert mm._commons_file("https://upload.wikimedia.org/wikipedia/commons/9/97/The_Earth.jpg") == "The_Earth.jpg"
    assert mm._commons_file("https://commons.wikimedia.org/wiki/File:Blue_Marble.jpg") == "Blue_Marble.jpg"
    assert mm._commons_file("https://img.example/earth.jpg") is None


def test_the_search_words_get_shorter_until_something_is_found():
    words = mm._search_words({"name": "earth"}, "https://x.example/textures/8k_earth_daymap_old.jpg")
    assert words[0] == "8k earth daymap old" and words[-1] == "earth"
    assert mm._search_words({"search": "mars texture"}, "https://x.example/a.jpg")[0] == "mars texture"


async def test_not_an_image_says_so(net):
    routes, _, _ = net
    routes["https://img.example/page"] = [httpx.Response(200, text="<html>", headers={"content-type": "text/html"})]
    routes[mm.COMMONS_API] = [httpx.Response(200, json={"query": {}})]
    result = await mm.MotionFetchImageTool("p").run({"url": "https://img.example/page"})
    assert not result.ok
    assert "not an image" in result.output


# ── motion_fetch_model: NASA's 3D catalogue ──

NASA_HITS = [
    {"title": "Saturn &#8211; Titan", "url": "https://science.nasa.gov/3d-resources/saturn-titan/"},
    {"title": "Voyager Probe (A)", "url": "https://science.nasa.gov/3d-resources/voyager-probe-a/"},
    {"title": "A news story", "url": "https://www.nasa.gov/news/voyager/"},
]
GLB = b"glTF" + b"\x02\x00\x00\x00" + b"\x00" * 32
VOYAGER_GLB = "https://assets.science.nasa.gov/content/dam/science/cds/3d/resources/model/voyager-probe-(a)/Voyager%20Probe%20(A).glb"


async def test_a_real_spacecraft_comes_from_nasas_catalogue(net):
    routes, seen, stored = net
    routes[mm.NASA_SEARCH] = [httpx.Response(200, json=NASA_HITS)]
    routes["https://science.nasa.gov/3d-resources/voyager-probe-a/"] = [httpx.Response(200, text=f'<a href="{VOYAGER_GLB}?emrc=1">GLB</a>')]
    routes[VOYAGER_GLB] = [httpx.Response(200, content=GLB, headers={"content-type": "model/gltf-binary"})]
    result = await mm.MotionFetchModelTool("p").run({"query": "Voyager", "name": "voyager"})
    assert result.ok, result.output
    # the best title match is taken, the news story never looked at
    assert "Voyager Probe (A)" in result.output and '"kind": "model"' in result.output
    assert not any("nasa.gov/news" in u for u in seen)
    assert stored["data"] == GLB and stored["credit"] == "NASA"


async def test_a_link_that_is_not_a_glb_is_refused(net):
    routes, _, stored = net
    routes["https://x.example/model.glb"] = [httpx.Response(200, content=b"<html>", headers={"content-type": "text/html"})]
    result = await mm.MotionFetchModelTool("p").run({"url": "https://x.example/model.glb"})
    assert not result.ok and "not a .glb" in result.output
    assert not stored


async def test_nothing_found_says_what_to_try(net):
    routes, _, _ = net
    routes[mm.NASA_SEARCH] = [httpx.Response(200, json=[])]
    result = await mm.MotionFetchModelTool("p").run({"query": "Starship"})
    assert not result.ok and "English name" in result.output
