"""`rafiq update`: gets the newest version and installs it, from the terminal.

What it does depends on where this `rafiq` came from:

- **With the app (Windows).** It downloads the app's installer, checks its signature against
  the same public key the app's own updater uses, and starts it in its small progress window.
  The installer replaces this very program, so `rafiq` ends right after starting it.
- **With the app (Mac).** The signed app archive is checked, unpacked next to the app and put
  in its place.
- **The terminal on its own** (install.ps1 / install.sh). The published archive is checked
  against its published SHA-256, unpacked next to the installed folder, and the two change
  places. Windows lets a running program's files be renamed (not deleted), so the old ones
  wait in "<folder>.old", which the next `rafiq` removes.

With no newer Rafiq, it looks for a newer terminal alone: a small signed file, used from the
next start (terminal_pack.py).

Nothing is replaced before the download is checked, and when a replacement fails halfway the
old files go back. `--yes` doesn't ask; `--beta` looks at the beta channel (the app's own
choice is followed when it's running).
"""

from __future__ import annotations

import contextlib
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import time
import urllib.request
import zipfile
from collections.abc import Callable
from pathlib import Path
from typing import Any

from rafiq_agent import rtl
from rafiq_agent import terminal_pack as pack
from rafiq_agent.repl import TEXTS, YES, pick_lang
from rafiq_agent.terminal_pack import AGENT, parse
from rafiq_agent.version import VERSION

REPO = "https://github.com/AhmadALSaffan/RAFIQ/releases"
STABLE = f"{REPO}/latest/download/latest.json"
BETA = "https://raw.githubusercontent.com/AhmadALSaffan/RAFIQ/main/updates/beta.json"
CLI_BASE = f"{REPO}/download/cli"


class UpdateError(Exception):
    """What the user reads when it doesn't work."""


# ── What there is ──────────────────────────────────────────────────────────────────────


def installed(exe: Path, frozen: bool) -> tuple[str, Path]:
    """("source" | "app" | "cli", the folder an update replaces)."""
    if not frozen:
        return "source", exe.parent
    exe = exe.resolve()
    for parent in exe.parents:
        if parent.suffix == ".app":
            return "app", parent
    if exe.parent.name == "agent" and (exe.parent.parent / "Rafiq.exe").exists():
        return "app", exe.parent.parent
    return "cli", exe.parent


def _get(url: str) -> bytes:
    with urllib.request.urlopen(urllib.request.Request(url, headers=AGENT), timeout=30) as response:  # noqa: S310 - fixed https addresses
        return response.read()


def download(url: str, target: Path, progress: Callable[[int, int], None]) -> None:
    with urllib.request.urlopen(urllib.request.Request(url, headers=AGENT), timeout=60) as response, target.open("wb") as out:  # noqa: S310 - https, checked after
        total, done = int(response.headers.get("Content-Length") or 0), 0
        while block := response.read(1 << 18):
            out.write(block)
            done += len(block)
            progress(done, total)


# ── Is it ours ─────────────────────────────────────────────────────────────────────────


def signed(file: Path, signature: str, pubkey: str | None = None) -> bool:
    with file.open("rb") as stream:
        return pack.signed(hashlib.file_digest(stream, "blake2b").digest(), signature, pubkey)


# ── Putting it in place ────────────────────────────────────────────────────────────────


def swap(folder: Path, fresh: Path) -> None:
    """`fresh` takes the place of `folder`, whose files go to "<folder>.old". Files move one by
    one: Windows won't move a folder with a running program in it, but it will move the files."""
    old = folder.with_name(folder.name + ".old")
    shutil.rmtree(old, ignore_errors=True)
    if sys.platform != "win32":
        # Here a folder moves whole, running or not.
        try:
            os.rename(folder, old)
            try:
                os.rename(fresh, folder)
            except OSError:
                os.rename(old, folder)
                raise
        except OSError as exc:
            raise UpdateError(str(exc)) from exc
        shutil.rmtree(old, ignore_errors=True)
        return
    if old.exists():
        old = folder.with_name(f"{folder.name}.{os.getpid()}.old")
    moved: list[tuple[Path, Path]] = []

    def move(source: Path, target: Path) -> None:
        target.parent.mkdir(parents=True, exist_ok=True)
        os.rename(source, target)
        moved.append((source, target))

    try:
        for here, there in ((folder, old), (fresh, folder)):
            for root, _, files in os.walk(here):
                for name in files:
                    source = Path(root) / name
                    move(source, there / source.relative_to(here))
            for root, _, _ in os.walk(here, topdown=False):  # the folders left empty
                with contextlib.suppress(OSError):
                    os.rmdir(root)
    except OSError as exc:
        for source, target in reversed(moved):
            with contextlib.suppress(OSError):
                source.parent.mkdir(parents=True, exist_ok=True)
                os.rename(target, source)
        raise UpdateError(str(exc)) from exc
    shutil.rmtree(fresh, ignore_errors=True)


def clean(folder: Path) -> None:
    """Removes what an earlier update left (its files were still running then)."""
    ours = re.compile(re.escape(folder.name) + r"(\.\d+)?\.old")
    with contextlib.suppress(OSError):
        for old in folder.parent.iterdir():
            if ours.fullmatch(old.name) and old.is_dir():
                shutil.rmtree(old, ignore_errors=True)
        for old in Path(tempfile.gettempdir()).glob("rafiq-update-*"):
            if time.time() - old.stat().st_mtime > 3600:
                shutil.rmtree(old, ignore_errors=True)


def unpack(archive: Path, target: Path) -> None:
    shutil.rmtree(target, ignore_errors=True)
    target.mkdir(parents=True)
    if archive.suffix == ".zip":
        with zipfile.ZipFile(archive) as packed:
            packed.extractall(target)
    else:
        with tarfile.open(archive) as packed:
            packed.extractall(target, filter="tar")


def others(folder: Path, agents: bool) -> bool:
    """Another `rafiq` from this same folder is running in some terminal (`agents`: an agent
    from it counts too; not when the app is open, which has one of its own)."""
    if sys.platform == "win32":
        script = "Get-Process rafiq,rafiq-agent -ErrorAction SilentlyContinue | ForEach-Object { \"$($_.Id)|$($_.Path)\" }"
        command = ["powershell", "-NoProfile", "-Command", f"[Console]::OutputEncoding=[Text.Encoding]::UTF8; {script}"]
        done = subprocess.run(command, capture_output=True, stdin=subprocess.DEVNULL, creationflags=0x08000000, check=False)
        rows = [line.partition("|")[::2] for line in done.stdout.decode("utf-8", errors="replace").splitlines()]
    else:
        done = subprocess.run(["ps", "-axo", "pid=,comm="], capture_output=True, stdin=subprocess.DEVNULL, check=False)
        rows = [line.strip().partition(" ")[::2] for line in done.stdout.decode("utf-8", errors="replace").splitlines()]
    inside = os.path.normcase(str(folder)) + os.sep
    mine = {str(os.getpid()), str(os.getppid())}
    names = {"rafiq", "rafiq-agent"} if agents else {"rafiq"}
    return any(
        pid.strip() not in mine and os.path.normcase(path.strip()).startswith(inside) and Path(path.strip()).stem.lower() in names
        for pid, path in rows
    )


# ── The command ────────────────────────────────────────────────────────────────────────


class Screen:
    """The few lines it writes, in the terminal's language."""

    def __init__(self, lang: str) -> None:
        self.text = TEXTS[lang]
        self.live = sys.stdout.isatty()

    def say(self, key: str, **values: Any) -> None:
        line = self.text[key].format(**values)
        print(rtl.visual(line) if rtl.enabled() and self.live else line, flush=True)

    def progress(self, label: str) -> Callable[[int, int], None]:
        shown = [-1]
        name = rtl.visual(label) if rtl.enabled() and self.live else label

        def step(done: int, total: int) -> None:
            percent = done * 100 // total if total else 0
            if not self.live or percent == shown[0]:
                return
            shown[0] = percent
            filled = percent * 24 // 100
            print(f"\r{name}  {'█' * filled}{'░' * (24 - filled)}  {percent:3d}%  {done >> 20}/{total >> 20} MB ", end="", flush=True)
            if total and done >= total:
                print(flush=True)

        return step

    def yes(self) -> bool:
        if not sys.stdin.isatty():
            return False
        prompt = self.text["up_yes"]
        try:
            answer = input(rtl.visual(prompt, False) if rtl.enabled() else prompt).strip().lower()
        except (EOFError, KeyboardInterrupt):
            return False
        return answer in YES


def running_app() -> dict[str, Any] | None:
    """The settings of the app that's open now (it answers), or None. Not a terminal's agent."""
    from rafiq_agent.acp import AgentApi
    from rafiq_agent.cli import DISCOVERY, data_dir

    with contextlib.suppress(OSError, ValueError, RuntimeError):
        if json.loads((data_dir() / DISCOVERY).read_text(encoding="utf-8")).get("owner") != "terminal":
            return AgentApi()._request("GET", "/settings") or {}
    return None


def _update_app(folder: Path, found: dict[str, Any], app_open: bool, screen: Screen, tmp: Path) -> bool:
    """True when this program has to end right away (the installer replaces it)."""
    new = found["version"]
    build = found["platforms"].get("windows-x86_64" if sys.platform == "win32" else "darwin-aarch64")
    if not build:
        raise UpdateError(f"{new}: {sys.platform}")
    name = "Rafiq-setup.exe" if sys.platform == "win32" else "Rafiq.app.tar.gz"
    file = tmp / name
    download(build["url"], file, screen.progress(screen.text["up_download"].format(new=new)))
    if not signed(file, build["signature"]):
        raise UpdateError(screen.text["up_bad"])
    if sys.platform == "win32":
        # As the app's updater starts it: a small progress window, and the app opens again
        # after it if it was open.
        subprocess.Popen([str(file), "/P", "/UPDATE", *(["/R"] if app_open else [])], creationflags=0x00000008 | 0x00000200, close_fds=True)
        screen.say("up_installer", new=new)
        return True
    fresh = folder.with_name(folder.name + ".new")
    unpack(file, fresh)
    inner = next(fresh.glob("*.app"), None)
    if inner is None:
        raise UpdateError(screen.text["up_bad"])
    done = screen.text["up_reopen" if app_open else "up_done"].format(new=new)
    swap(folder, inner)
    shutil.rmtree(fresh, ignore_errors=True)
    print(rtl.visual(done) if rtl.enabled() and screen.live else done, flush=True)
    return True


def _update_cli(folder: Path, found: dict[str, Any], screen: Screen, tmp: Path) -> bool:
    new = found["version"]
    base = os.environ.get("RAFIQ_CLI_BASE") or CLI_BASE
    name = "Rafiq-CLI-windows-x64.zip" if sys.platform == "win32" else "Rafiq-CLI-macos-arm64.tar.gz"
    expected = _get(f"{base}/{name}.sha256").decode("ascii", errors="replace").split()[0].lower()
    file = tmp / name
    download(f"{base}/{name}", file, screen.progress(screen.text["up_download"].format(new=new)))
    with file.open("rb") as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != expected:
            raise UpdateError(screen.text["up_bad"])
    fresh = folder.with_name(folder.name + ".new")
    unpack(file, fresh)
    # Everything it still needs is loaded by now: after the swap this program's own file is
    # another one, and importing from it would read the wrong place.
    done = screen.text["up_done"].format(new=new)
    done = rtl.visual(done) if rtl.enabled() and screen.live else done
    swap(folder, fresh)
    print(done, flush=True)
    return True


def _update_terminal(screen: Screen) -> int:
    """The terminal's own update (terminal_pack.py): small, and nothing has to be closed."""
    try:
        fresh = pack.look()
    except (OSError, pack.PackError) as exc:
        if getattr(exc, "code", 0) != 404:  # (404: none published yet)
            screen.say("up_failed", why=exc)
            return 1
        fresh = None
    if fresh is None:
        screen.say("up_latest", version=VERSION)
    else:
        screen.say("up_screen")
    return 0


def main(argv: list[str]) -> int:
    for stream in (sys.stdout, sys.stderr):
        with contextlib.suppress(AttributeError, ValueError):
            stream.reconfigure(encoding="utf-8")  # type: ignore[union-attr]
    screen = Screen(pick_lang(None))
    kind, folder = installed(Path(sys.executable), bool(getattr(sys, "frozen", False)))
    if kind == "source":
        screen.say("up_source")
        return 0
    screen.say("up_checking")
    settings = running_app()
    beta = "--beta" in argv or (settings or {}).get("update_channel") == "beta"
    try:
        found = json.loads(_get(os.environ.get("RAFIQ_UPDATE_URL") or (BETA if beta else STABLE)))
        newer = parse(found["version"]) > parse(VERSION)
    except (OSError, ValueError, KeyError) as exc:
        screen.say("up_offline", why=exc)
        return 1
    if not newer:
        return _update_terminal(screen)
    screen.say("up_found", new=found["version"], version=VERSION)
    # (The app itself is Rafiq.exe one folder up.)
    if others(folder / "agent" if kind == "app" and sys.platform == "win32" else folder, agents=kind == "cli" or settings is None):
        screen.say("up_others")
        return 1
    if kind == "app" and settings is not None and "--yes" not in argv and "-y" not in argv:
        screen.say("up_app_open")
        if not screen.yes():
            return 1
    tmp = Path(tempfile.mkdtemp(prefix="rafiq-update-"))
    keep = False
    try:
        if kind == "app":
            replaced = _update_app(folder, found, settings is not None, screen, tmp)
            keep = sys.platform == "win32"  # the installer is running from there
        else:
            replaced = _update_cli(folder, found, screen, tmp)
    except (OSError, ValueError, UpdateError, tarfile.TarError, zipfile.BadZipFile) as exc:
        screen.say("up_failed", why=exc)
        return 1
    finally:
        if not keep:
            shutil.rmtree(tmp, ignore_errors=True)
    if replaced:
        # Without Python's own way out: it could still import something from the replaced file.
        sys.stdout.flush()
        os._exit(0)
    return 0
