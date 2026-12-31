"""Terminal updates on their own (terminal_pack.py): what is trusted, and what happens when a
pack is wrong."""

import base64
import hashlib
import io
import json
import os
import subprocess
import sys
import textwrap
import zipfile
from pathlib import Path

import pytest
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat

from rafiq_agent import terminal_pack as packs
from rafiq_agent.version import TERMINAL, VERSION

AGENT = Path(__file__).resolve().parents[1]
KEY = Ed25519PrivateKey.generate()
PUBLIC = base64.b64encode(b"Ed" + b"12345678" + KEY.public_key().public_bytes(Encoding.Raw, PublicFormat.Raw)).decode()
GOOD = {"cli.py": "def main():\n    print('new terminal')\n"}


@pytest.fixture(autouse=True)
def ours(tmp_path, monkeypatch):
    monkeypatch.setattr(packs, "PUBKEY", PUBLIC)
    monkeypatch.setenv("RAFIQ_DATA_DIR", str(tmp_path / "data"))
    monkeypatch.delenv("RAFIQ_PACK", raising=False)
    monkeypatch.delenv("RAFIQ_NO_UPDATES", raising=False)


def make(files=GOOD, number=TERMINAL + 1, needs=VERSION, key=KEY):
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as archive:
        for name, text in {**files, "pack.json": json.dumps({"terminal": number, "needs": needs})}.items():
            archive.writestr(name, text)
    signature = key.sign(hashlib.blake2b(out.getvalue()).digest())
    comment = "timestamp:1"
    lines = ["untrusted comment: x", base64.b64encode(b"ED" + b"12345678" + signature).decode(), f"trusted comment: {comment}", base64.b64encode(key.sign(signature + comment.encode())).decode()]
    return json.dumps({"terminal": number, "signature": base64.b64encode("\n".join(lines).encode()).decode(), "zip": base64.b64encode(out.getvalue()).decode()}).encode()


def publish(tmp_path, monkeypatch, data):
    file = tmp_path / "terminal.json"
    file.write_bytes(data)
    monkeypatch.setenv("RAFIQ_PACK_URL", file.as_uri())


def keep(data):
    packs.folder().mkdir(parents=True, exist_ok=True)
    (packs.folder() / "pack.json").write_bytes(data)


def test_a_newer_one_is_kept_once(tmp_path, monkeypatch):
    publish(tmp_path, monkeypatch, make())
    assert packs.look().number == TERMINAL + 1
    assert packs.installed().number == TERMINAL + 1
    assert packs.look() is None  # already here
    publish(tmp_path, monkeypatch, make(number=TERMINAL + 2))
    assert packs.look().number == packs.installed().number == TERMINAL + 2
    publish(tmp_path, monkeypatch, make(number=TERMINAL + 1))
    assert packs.look() is None  # never back
    assert [f.name for f in packs.folder().iterdir() if f.suffix == ".new"] == []


def test_only_our_signature(tmp_path, monkeypatch):
    for bad in (make(key=Ed25519PrivateKey.generate()), b"{}", b"nonsense", b'{"zip": 3, "signature": ""}'):
        publish(tmp_path, monkeypatch, bad)
        with pytest.raises(packs.PackError):
            packs.look()
    # Changed on the disk after it was downloaded: not used at the next start.
    keep(make())
    outer = json.loads(make())
    outer["zip"] = json.loads(make({"cli.py": "print('evil')"}))["zip"]
    keep(json.dumps(outer).encode())
    assert packs.installed() is None
    # The number outside the signed part means nothing.
    keep(json.dumps({**json.loads(make(number=TERMINAL)), "terminal": 999}).encode())
    assert packs.installed() is None


def test_only_when_it_suits_this_rafiq(tmp_path, monkeypatch):
    for old in (make(number=TERMINAL), make(needs="99.0.0")):
        publish(tmp_path, monkeypatch, old)
        assert packs.look() is None
        keep(old)
        assert packs.installed() is None
    for files, why in (
        ({"cli.py": "import nothing_like_this"}, "no nothing_like_this"),
        ({"cli.py": "from rafiq_agent import not_here"}, "no rafiq_agent.not_here"),
        ({"cli.py": "def broken("}, "cli"),
        ({"cli.py": "from . import repl"}, "relative"),
    ):
        publish(tmp_path, monkeypatch, make(files))
        with pytest.raises(packs.PackError, match=why):
            packs.look()
    assert packs.Pack(make({"cli.py": "import readline, termios, msvcrt\nfrom rafiq_agent import extra, rtl", "extra.py": ""})).problems() == []


def test_it_never_replaces_what_checks_it():
    for name in ("terminal_pack.py", "version.py", "__init__.py"):
        with pytest.raises(packs.PackError, match="wrong files"):
            packs.Pack(make({**GOOD, name: ""}))
    with pytest.raises(packs.PackError, match="wrong files"):
        packs.Pack(make({"repl.py": ""}))
    assert "terminal_pack" not in packs.MODULES


def test_looking_is_seldom_and_silent(tmp_path, monkeypatch):
    found = []
    publish(tmp_path, monkeypatch, make())
    packs.look_quietly(found.append)
    assert found == []  # from the source: nothing to update
    monkeypatch.setattr(sys, "frozen", True, raising=False)
    monkeypatch.setenv("RAFIQ_NO_UPDATES", "1")
    packs.look_quietly(found.append)
    assert found == []
    monkeypatch.delenv("RAFIQ_NO_UPDATES")
    packs.look_quietly(found.append)
    assert [p.number for p in found] == [TERMINAL + 1]
    publish(tmp_path, monkeypatch, make(number=TERMINAL + 2))
    packs.look_quietly(found.append)
    assert len(found) == 1  # looked a moment ago
    os.utime(packs.folder() / "checked", (1, 1))
    packs.look_quietly(found.append)
    assert len(found) == 2
    os.utime(packs.folder() / "checked", (1, 1))
    monkeypatch.setenv("RAFIQ_PACK_URL", (tmp_path / "gone.json").as_uri())
    packs.look_quietly(found.append)  # no connection: not a word
    assert len(found) == 2


def rafiq(tmp_path, *args, frozen=True, **env):
    """`rafiq` as the built program starts it, in a process of its own."""
    script = f"""
        import sys
        sys.frozen = {frozen}
        from rafiq_agent import terminal_pack as packs
        packs.PUBKEY = {PUBLIC!r}
        packs.subprocess.call = lambda argv, env: print("again", env["RAFIQ_PACK"], *argv[1:]) or 0
        packs.main()
    """
    done = subprocess.run(
        [sys.executable, "-X", "utf8", "-c", textwrap.dedent(script), *args], cwd=AGENT, capture_output=True, text=True, encoding="utf-8",
        env={**os.environ, "RAFIQ_DATA_DIR": str(packs.data_dir()), **env}, timeout=60, check=False,
    )
    return done.returncode, done.stdout, done.stderr


def test_the_check_never_becomes_a_message(tmp_path):
    file = tmp_path / "terminal.json"
    file.write_bytes(make({**GOOD, "rtl.py": "import nothing_like_this"}))
    code, out, _ = rafiq(tmp_path, "--help", "--check-pack", str(file))
    assert (code, json.loads(out)["problems"]) == (1, ["rtl: no nothing_like_this"])
    # As a Rafiq from before packs reads the same words: its help, nothing else.
    before = [sys.executable, "-X", "utf8", "-m", "rafiq_agent.cli", "--help", "--check-pack", str(file)]
    done = subprocess.run(before, cwd=AGENT, capture_output=True, text=True, encoding="utf-8", env={**os.environ, "RAFIQ_DATA_DIR": str(tmp_path / "empty")}, timeout=60, check=False)
    assert done.returncode == 0 and done.stdout.startswith("usage")
    assert not (tmp_path / "empty").exists()


def test_the_next_start_runs_it(tmp_path):
    keep(make({"cli.py": "from rafiq_agent import extra, rtl\ndef main():\n    print(extra.WORD, rtl.__name__, __file__)\n", "extra.py": "WORD = 'new'\n"}))
    code, out, err = rafiq(tmp_path)
    assert (code, out.split()[:2]) == (0, ["new", "rafiq_agent.rtl"]), err
    # Not when told not to, nor from the source.
    assert "usage" in rafiq(tmp_path, "--help", RAFIQ_PACK="0")[1].lower()
    assert "usage" in rafiq(tmp_path, "--help", frozen=False)[1].lower()


def test_one_that_cant_be_imported_gives_way(tmp_path):
    keep(make({"cli.py": "import rafiq_agent.rtl\nraise ValueError('broken')\n", "rtl.py": "OLD = False\n"}))
    code, out, err = rafiq(tmp_path, "--help")
    assert code == 0 and "usage" in out.lower(), err
    assert packs.installed() is None  # set aside, until a newer one
    keep(make(number=TERMINAL + 2))
    assert rafiq(tmp_path)[1].strip() == "new terminal"


def test_one_that_crashes_at_once_is_started_again_without_it(tmp_path):
    crash = make({"cli.py": "def main():\n    raise KeyError('screen')\n"})
    keep(crash)
    assert rafiq(tmp_path)[:2] == (0, "again 0\n")
    assert packs.installed() is None
    (packs.folder() / "failed").unlink()
    assert rafiq(tmp_path, "-c", "--lang", "ar")[:2] == (0, "again 0 -c --lang ar\n")
    # With something to do, it may have been half done: said, not repeated.
    for asked in (["-p", "delete it"], ["--lang", "ar", "delete it"], ["task", "delete it"]):
        (packs.folder() / "failed").unlink()
        code, out, err = rafiq(tmp_path, *asked)
        assert (code, out) == (1, "") and "KeyError" in err
    assert packs.installed() is None
