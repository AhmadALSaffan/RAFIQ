"""The documentary shot library builds valid scenes for every shot type, with or without the
real assets, and the film tool's helpers measure narration and cut subtitles sensibly."""

from rafiq_agent.motion import film
from rafiq_agent.motion import scene as rms
from rafiq_agent.tools.motion_film import mp3_seconds

COMP = {"width": 1920, "height": 1080, "fps": 30, "duration": 10, "direction": "rtl"}


def _scene(layers, have):
    assets = {k: {"type": film.ASSETS[k]["kind"], "src": f"asset://{k}", "name": k} for k in have}
    return {"version": 1, "composition": {**COMP, "duration": max(layer["end"] for layer in layers)}, "assets": assets, "layers": layers}


def _board():
    return [
        {"type": "title", "title": "فوييجر ١", "subtitle": "الرحلة"},
        {"type": "launch", "label": "٥ سبتمبر ١٩٧٧"},
        {"type": "leave", "planet": "earth"},
        {"type": "photo", "photo": "jupiter_red_spot"},
        {"type": "flyby", "planet": "jupiter"},
        {"type": "flyby", "planet": "saturn"},
        {"type": "counter", "to": 6_000_000_000, "unit": "كم"},
        {"type": "turn_back"},
        {"type": "pale_blue_dot"},
        {"type": "talk"},
        {"type": "signal"},
        {"type": "dish"},
        {"type": "solar_system", "title": "فوييجر ١"},
    ]


def test_every_shot_builds_a_valid_scene_with_and_without_assets():
    for have in (set(), set(film.ASSETS)):
        layers, t = [], 0.0
        for i, shot in enumerate(_board()):
            shot = {**shot, "id": f"f{i + 1}", "probe": "voyager"}
            length = film.MIN_LENGTH[shot["type"]]
            layers += film.build_shot(shot, t, t + length, have, COMP)
            t += length
        errors = rms.validate(_scene(layers, have))
        assert not errors, errors[:5]


def test_shots_ask_for_what_they_draw():
    assert "voyager" in film.needed_assets({"type": "flyby", "planet": "saturn"})
    assert "saturn" in film.needed_assets({"type": "flyby", "planet": "saturn"})
    assert "photo_pale_blue_dot" in film.needed_assets({"type": "pale_blue_dot"})
    assert film.needed_assets({"type": "photo", "photo": "io_volcano"}) == ["photo_io_volcano"]
    assert "skyday" in film.needed_assets({"type": "launch"})


def test_subtitles_are_even_short_lines_in_order():
    lines = film.phrases("في الخامسِ من سبتمبر، عامَ ألفٍ وتسعِمئةٍ وسبعةٍ وسبعين... انطلقَ من فلوريدا مسبارٌ صغير، اسمُه فوييجر واحد.")
    assert all(1 < len(x.split()) <= 6 for x in lines)
    assert "ِ" not in "".join(lines)  # no harakat on screen
    subs = film.subtitles("f2", "جملة أولى قصيرة. وجملة ثانية أطول قليلاً من الأولى.", 1.0, 4.0)
    assert subs[0]["start"] == 1.0 and subs[-1]["end"] <= 5.0
    assert all(a["end"] <= b["start"] for a, b in zip(subs, subs[1:], strict=False))


def test_mp3_length_is_read_from_its_frames():
    # 10 MPEG-1 layer III frames, 128 kbps, 44.1 kHz: 1152 samples each
    header = bytes([0xFF, 0xFB, 0x90, 0x00])
    size = int(144 * 128000 / 44100)
    frame = header + bytes(size - 4)
    assert abs(mp3_seconds(frame * 10) - 10 * 1152 / 44100) < 1e-3
    assert mp3_seconds(b"not audio") is None
