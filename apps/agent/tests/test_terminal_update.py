"""`rafiq update` (terminal_update.py): versions, the signature, and changing the files."""

import base64
import hashlib
import json
import sys
import zipfile
from pathlib import Path

import pytest
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat

from rafiq_agent import terminal_update as update

REPO = Path(__file__).resolve().parents[3]


def test_versions_compare():
    order = ["0.5.18", "0.6.0-beta.1", "0.6.0-beta.10", "0.6.0", "v0.6.1", "0.10.0"]
    mixed = [order[i] for i in (4, 0, 5, 2, 1, 3)]
    assert sorted(mixed, key=update.parse) == order


def test_the_key_is_the_app_updaters():
    config = json.loads((REPO / "apps/desktop/src-tauri/tauri.conf.json").read_text(encoding="utf-8"))
    assert base64.b64decode(config["plugins"]["updater"]["pubkey"]).decode().splitlines()[1] == update.pack.PUBKEY


def test_only_a_file_with_our_signature_passes(tmp_path):
    key = Ed25519PrivateKey.generate()
    public = base64.b64encode(b"Ed" + b"12345678" + key.public_key().public_bytes(Encoding.Raw, PublicFormat.Raw)).decode()
    file = tmp_path / "setup.exe"
    file.write_bytes(b"the installer")
    signature = key.sign(hashlib.blake2b(b"the installer").digest())
    comment = "timestamp:1\tfile:setup.exe"
    lines = [
        "untrusted comment: signature",
        base64.b64encode(b"ED" + b"12345678" + signature).decode(),
        f"trusted comment: {comment}",
        base64.b64encode(key.sign(signature + comment.encode())).decode(),
    ]
    text = base64.b64encode("\n".join(lines).encode()).decode()
    assert update.signed(file, text, public)
    assert not update.signed(file, text)  # another key
    assert not update.signed(file, "nonsense", public)
    changed = base64.b64encode("\n".join([*lines[:2], lines[2] + "x", lines[3]]).encode()).decode()
    assert not update.signed(file, changed, public)
    file.write_bytes(b"another installer")
    assert not update.signed(file, text, public)


def test_where_it_was_installed(tmp_path):
    app = tmp_path / "Rafiq"
    (app / "agent").mkdir(parents=True)
    (app / "Rafiq.exe").touch()
    assert update.installed(app / "agent" / "rafiq.exe", True) == ("app", app)
    assert update.installed(tmp_path / "cli" / "rafiq.exe", True) == ("cli", tmp_path / "cli")
    bundle = tmp_path / "Rafiq.app"
    assert update.installed(bundle / "Contents/Resources/agent/rafiq", True) == ("app", bundle)
    assert update.installed(Path(sys.executable), False)[0] == "source"


def _tree(folder: Path, files: dict[str, str]) -> Path:
    for name, text in files.items():
        (folder / name).parent.mkdir(parents=True, exist_ok=True)
        (folder / name).write_text(text)
    return folder


def _read(folder: Path) -> dict[str, str]:
    return {f.relative_to(folder).as_posix(): f.read_text() for f in folder.rglob("*") if f.is_file()}


def test_the_new_files_take_the_place_of_the_old(tmp_path):
    folder = _tree(tmp_path / "cli", {"rafiq.exe": "1", "lib/a.dll": "1", "lib/gone/b.dll": "1"})
    fresh = _tree(tmp_path / "cli.new", {"rafiq.exe": "2", "lib/a.dll": "2", "lib/c.dll": "2"})
    update.swap(folder, fresh)
    assert _read(folder) == {"rafiq.exe": "2", "lib/a.dll": "2", "lib/c.dll": "2"}
    assert not fresh.exists() and not (folder / "lib/gone").exists()
    update.clean(folder)
    assert [p.name for p in tmp_path.iterdir()] == ["cli"]


@pytest.mark.skipif(sys.platform != "win32", reason="Windows keeps an open file in place")
def test_a_file_in_use_puts_everything_back(tmp_path):
    before = {"a.dll": "1", "rafiq.exe": "1", "z/last.dll": "1"}
    folder = _tree(tmp_path / "cli", before)
    fresh = _tree(tmp_path / "cli.new", {"a.dll": "2", "rafiq.exe": "2"})
    with (folder / "z/last.dll").open(), pytest.raises(update.UpdateError):
        update.swap(folder, fresh)
    assert _read(folder) == before


def _published(tmp_path, monkeypatch, checksum=None):
    """A release on disk, and an installed `rafiq` that thinks it's older."""
    site = tmp_path / "site"
    site.mkdir()
    name = "Rafiq-CLI-windows-x64.zip"
    with zipfile.ZipFile(site / name, "w") as archive:
        archive.writestr("rafiq.exe", "new")
    digest = checksum or hashlib.sha256((site / name).read_bytes()).hexdigest()
    (site / f"{name}.sha256").write_text(f"{digest}  {name}\n")
    (site / "latest.json").write_text(json.dumps({"version": "99.0.0", "platforms": {}}))
    folder = _tree(tmp_path / "cli", {"rafiq.exe": "old"})
    monkeypatch.setenv("RAFIQ_UPDATE_URL", (site / "latest.json").as_uri())
    monkeypatch.setenv("RAFIQ_CLI_BASE", site.as_uri())
    monkeypatch.setenv("RAFIQ_DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("RAFIQ_LANG", "en")
    monkeypatch.setattr(sys, "platform", "win32")
    monkeypatch.setattr(update, "installed", lambda *_: ("cli", folder))
    monkeypatch.setattr(update, "others", lambda *_, **__: False)
    ended: list[int] = []
    monkeypatch.setattr(update.os, "_exit", ended.append)
    return folder, ended


def test_the_terminal_on_its_own_updates_itself(tmp_path, monkeypatch, capsys):
    folder, ended = _published(tmp_path, monkeypatch)
    update.main([])
    assert _read(folder) == {"rafiq.exe": "new"} and ended == [0]
    assert "Rafiq is now 99.0.0" in capsys.readouterr().out


def test_a_download_that_does_not_match_installs_nothing(tmp_path, monkeypatch, capsys):
    folder, ended = _published(tmp_path, monkeypatch, checksum="0" * 64)
    assert update.main([]) == 1
    assert _read(folder) == {"rafiq.exe": "old"} and not ended
    assert "Nothing was installed" in capsys.readouterr().out


def test_the_latest_version_has_nothing_to_do(tmp_path, monkeypatch, capsys):
    folder, _ = _published(tmp_path, monkeypatch)
    monkeypatch.setattr(update, "VERSION", "99.0.0")
    assert update.main([]) == 0
    assert "latest version (99.0.0)" in capsys.readouterr().out and _read(folder) == {"rafiq.exe": "old"}


@pytest.mark.parametrize("app_open", [True, False])
def test_the_app_is_updated_by_its_signed_installer(tmp_path, monkeypatch, capsys, app_open):
    _, ended = _published(tmp_path, monkeypatch)
    setup = tmp_path / "site" / "setup.exe"
    setup.write_bytes(b"installer")
    manifest = {"version": "99.0.0", "platforms": {"windows-x86_64": {"signature": "", "url": setup.as_uri()}}}
    (tmp_path / "site" / "latest.json").write_text(json.dumps(manifest))
    monkeypatch.setattr(update, "installed", lambda *_: ("app", tmp_path / "Rafiq"))
    monkeypatch.setattr(update, "running_app", lambda: {"update_channel": "stable"} if app_open else None)
    started: list[list[str]] = []
    monkeypatch.setattr(update.subprocess, "Popen", lambda command, **_: started.append(command))
    assert update.main(["--yes"]) == 1 and not started  # no signature, no installer
    monkeypatch.setattr(update, "signed", lambda *_: True)
    if app_open:
        monkeypatch.setattr(update.Screen, "yes", lambda self: False)
        assert update.main([]) == 1 and not started  # the app is open and the answer was no
    update.main(["--yes"])
    assert started[0][1:] == ["/P", "/UPDATE", *(["/R"] if app_open else [])] and ended == [0]
    assert Path(started[0][0]).read_bytes() == b"installer"
    assert "small window" in capsys.readouterr().out
