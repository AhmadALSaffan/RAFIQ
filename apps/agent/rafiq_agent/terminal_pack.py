"""Terminal updates on their own: a small signed file that brings a newer `rafiq` screen
without building or downloading the whole program.

The terminal's code is plain Python. `install/publish_terminal.py` zips those files, signs the
zip with the key the app's updater uses, and publishes it as `terminal.json` on the GitHub
release "cli". `rafiq` looks for it in the background (at most every few hours) or with
`rafiq update`, keeps it in `<data dir>/terminal/`, and from the next start runs those files
in place of the ones it was built with.

A pack is used only when all of this holds; otherwise the built-in files run as always:
- it carries Rafiq's signature (checked at every start, not only when downloaded);
- its number is above the built-in terminal's (TERMINAL in version.py), so a newer Rafiq
  never goes back to an older screen;
- this Rafiq is at least the version it needs, and has every module it imports;
- it didn't fail right after starting before (then it's set aside for good).

This file and version.py are the part a pack can't replace: they decide whether to trust it.
The agent (models, tools, permissions) isn't in a pack either; that needs a new Rafiq.

RAFIQ_PACK=0 runs the built-in terminal; RAFIQ_NO_UPDATES=1 never looks for a new one.
"""

from __future__ import annotations

import ast
import base64
import contextlib
import hashlib
import importlib
import importlib.abc
import importlib.util
import io
import json
import os
import re
import subprocess
import sys
import time
import urllib.request
import zipfile
from collections.abc import Callable
from pathlib import Path
from typing import Any

from rafiq_agent.version import TERMINAL, VERSION

URL = "https://github.com/AhmadALSaffan/RAFIQ/releases/download/cli/terminal.json"
# plugins.updater.pubkey in tauri.conf.json, unwrapped (minisign: "Ed", key id, Ed25519 key).
PUBKEY = "RWSS9KBa+kaDCYvi0Vt8XTLc4Iw/n8dczzr5sTdaVUP0DC0Ecj7+oaZr"
AGENT = {"User-Agent": "rafiq-terminal"}
PACKAGE = "rafiq_agent"
# What a pack holds, and what it may never bring.
MODULES = ("cli", "repl", "tui", "terminal_view", "terminal_logo", "terminal_update", "rtl", "acp")
KEPT = frozenset({"terminal_pack", "version", "__init__"})
LIMIT = 8 << 20
LOOK_EVERY = 6 * 3600
EARLY = 10.0  # seconds after starting in which a crash is the pack's fault
# Only on some systems, and imported where it's fine not to have them.
OPTIONAL = frozenset({"readline", "msvcrt", "winreg", "termios", "tty", "fcntl"})

active = 0  # the number of the pack that is running, 0 with the built-in files


class PackError(Exception):
    """Why a pack isn't used (for the log and the publishing script, not the user)."""


def data_dir() -> Path:
    base = os.environ.get("RAFIQ_DATA_DIR")
    if base:
        return Path(base)
    appdata = os.environ.get("APPDATA")
    return Path(appdata) / "Rafiq" if appdata else Path.home() / ".rafiq"


def folder() -> Path:
    return data_dir() / "terminal"


def parse(version: str) -> tuple[tuple[int, ...], tuple[int, ...]]:
    """A version that compares: 0.6.1-beta.2 comes before 0.6.1."""
    core, _, pre = version.strip().lstrip("v").partition("-")
    numbers = tuple(int(n) for n in re.findall(r"\d+", core))
    return numbers, (0, *(int(n) for n in re.findall(r"\d+", pre))) if pre else (1,)


def signed(digest: bytes, signature: str, pubkey: str | None = None) -> bool:
    """The updater's check (minisign): the BLAKE2b hash of the content carries Rafiq's
    signature, and so does the comment that travels with it."""
    from cryptography.exceptions import InvalidSignature
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey

    try:
        key = base64.b64decode(pubkey or PUBKEY)
        lines = base64.b64decode(signature).decode("utf-8").splitlines()
        blob, trusted, whole = base64.b64decode(lines[1]), lines[2], base64.b64decode(lines[3])
        if blob[:2] != b"ED" or blob[2:10] != key[2:10]:
            return False
        public = Ed25519PublicKey.from_public_bytes(key[10:])
        public.verify(blob[10:], digest)
        public.verify(whole, blob[10:] + trusted.removeprefix("trusted comment: ").encode("utf-8"))
    except (InvalidSignature, ValueError, IndexError):
        return False
    return True


# ── A pack ─────────────────────────────────────────────────────────────────────────────


class Pack:
    """The published file, opened: its number, the Rafiq it needs, and its files' text.
    Everything read from it is inside what was signed."""

    def __init__(self, data: bytes) -> None:
        try:
            outer = json.loads(data)
            packed = base64.b64decode(outer["zip"], validate=True)
            signature = str(outer["signature"])
        except (ValueError, KeyError, TypeError) as exc:
            raise PackError(f"not a pack: {exc}") from exc
        if not signed(hashlib.blake2b(packed).digest(), signature):
            raise PackError("the signature isn't Rafiq's")
        self.data = data
        try:
            with zipfile.ZipFile(io.BytesIO(packed)) as archive:
                if sum(info.file_size for info in archive.infolist()) > LIMIT:
                    raise PackError("too big")
                about = json.loads(archive.read("pack.json"))
                self.number, self.needs = int(about["terminal"]), str(about["needs"])
                self.sources = {
                    name[:-3]: archive.read(name).decode("utf-8")
                    for name in archive.namelist() if re.fullmatch(r"[a-z_][a-z0-9_]*\.py", name)
                }
        except (zipfile.BadZipFile, ValueError, KeyError, TypeError) as exc:
            raise PackError(f"not a pack: {exc}") from exc
        if "cli" not in self.sources or KEPT & self.sources.keys():
            raise PackError("the wrong files")

    def fits(self) -> bool:
        """It's newer than the built-in terminal, for this Rafiq, and didn't fail before."""
        return self.number > max(TERMINAL, _failed()) and parse(self.needs) <= parse(VERSION)

    def problems(self) -> list[str]:
        """What would keep its files from running here: Python they can't be read with, or a
        module this program wasn't built with."""
        found: list[str] = []
        for name, source in self.sources.items():
            try:
                tree = ast.parse(source, f"{name}.py")
                compile(tree, f"{name}.py", "exec")
            except (SyntaxError, ValueError) as exc:
                found.append(f"{name}: {exc}")
                continue
            for node in ast.walk(tree):
                wanted: list[str] = []
                if isinstance(node, ast.Import):
                    wanted = [alias.name for alias in node.names]
                elif isinstance(node, ast.ImportFrom) and node.level:
                    found.append(f"{name}: a relative import")
                elif isinstance(node, ast.ImportFrom):
                    # `from rafiq_agent import rtl` names a file; elsewhere it's usually a class.
                    wanted = [f"{PACKAGE}.{a.name}" for a in node.names] if node.module == PACKAGE else [node.module or ""]
                found += [f"{name}: no {module}" for module in wanted if not self._has(module)]
        return sorted(set(found))

    def _has(self, module: str) -> bool:
        top, _, rest = module.partition(".")
        if top in OPTIONAL or (top == PACKAGE and rest in self.sources):
            return True
        try:
            return importlib.util.find_spec(module) is not None
        except (ImportError, ValueError, AttributeError):
            return False


def _failed() -> int:
    """The newest pack that crashed right after starting."""
    with contextlib.suppress(OSError, ValueError):
        return int((folder() / "failed").read_text(encoding="ascii"))
    return 0


def _set_aside(number: int) -> None:
    with contextlib.suppress(OSError):
        folder().mkdir(parents=True, exist_ok=True)
        (folder() / "failed").write_text(str(number), encoding="ascii")


def installed() -> Pack | None:
    """The downloaded pack, when it's one to use."""
    with contextlib.suppress(OSError, PackError):
        pack = Pack((folder() / "pack.json").read_bytes())
        return pack if pack.fits() else None
    return None


# ── Getting one ────────────────────────────────────────────────────────────────────────


def look() -> Pack | None:
    """Downloads the published pack and keeps it, when it's newer than what `rafiq` would run.
    None: nothing newer. Raises OSError without a connection."""
    request = urllib.request.Request(os.environ.get("RAFIQ_PACK_URL") or URL, headers=AGENT)
    with urllib.request.urlopen(request, timeout=30) as response:  # noqa: S310 - https, signature checked
        data = response.read(LIMIT + 1)
    with contextlib.suppress(OSError):
        folder().mkdir(parents=True, exist_ok=True)
        (folder() / "checked").touch()
    pack = Pack(data)
    have = installed()
    if not pack.fits() or (have is not None and pack.number <= have.number):
        return None
    if problems := pack.problems():
        raise PackError("; ".join(problems))
    fresh = folder() / f"pack.{os.getpid()}.new"
    try:
        fresh.write_bytes(data)
        os.replace(fresh, folder() / "pack.json")  # whole or not at all
    finally:
        with contextlib.suppress(OSError):
            fresh.unlink(missing_ok=True)
    return pack


def look_quietly(found: Callable[[Pack], Any]) -> None:
    """The background look: seldom, and silent unless something came."""
    if not getattr(sys, "frozen", False) or os.environ.get("RAFIQ_NO_UPDATES") or os.environ.get("RAFIQ_PACK") == "0":
        return
    with contextlib.suppress(OSError):
        if time.time() - (folder() / "checked").stat().st_mtime < LOOK_EVERY:
            return
    with contextlib.suppress(OSError, PackError):
        if pack := look():
            found(pack)


# ── Running one ────────────────────────────────────────────────────────────────────────


class _Files(importlib.abc.MetaPathFinder, importlib.abc.InspectLoader):
    """Gives a pack's files to `import`, before the built-in ones."""

    def __init__(self, pack: Pack) -> None:
        self.pack = pack

    def find_spec(self, fullname: str, path: Any = None, target: Any = None) -> Any:
        package, _, name = fullname.partition(".")
        if package != PACKAGE or name not in self.pack.sources:
            return None
        return importlib.util.spec_from_loader(fullname, self, origin=f"terminal {self.pack.number}/{name}.py")

    def get_source(self, fullname: str) -> str:
        return self.pack.sources[fullname.partition(".")[2]]

    def exec_module(self, module: Any) -> None:
        spec = module.__spec__
        module.__file__ = spec.origin  # for tracebacks; there is no such file
        exec(compile(self.get_source(spec.name), spec.origin, "exec"), module.__dict__)  # noqa: S102 - signed by us


def _start(pack: Pack) -> _Files | None:
    """Puts the pack's files in place; None when they can't even be imported."""
    global active
    files = _Files(pack)
    sys.meta_path.insert(0, files)
    active = pack.number
    try:
        importlib.import_module(f"{PACKAGE}.cli")
    except Exception:  # noqa: BLE001 - whatever it is, the built-in files take over
        active = 0
        sys.meta_path.remove(files)
        package = sys.modules[PACKAGE]
        for name in pack.sources:
            sys.modules.pop(f"{PACKAGE}.{name}", None)
            if hasattr(package, name):
                delattr(package, name)
        _set_aside(pack.number)
        return None
    return files


def _just_opens(args: list[str]) -> bool:
    """`rafiq` with nothing to do yet: no message, no command."""
    rest = iter(args)
    for arg in rest:
        if arg in ("--model", "-m", "--lang", "-l"):
            next(rest, None)
        elif arg not in ("-c", "--continue", "-r", "--resume") and not arg.startswith(("--model=", "--lang=")):
            return False
    return True


def main() -> None:
    """What the `rafiq` program runs."""
    if sys.argv[1:3] == ["--help", "--check-pack"]:  # install/publish_terminal.py, on a built program
        # (--help first: a Rafiq from before packs prints its help. Without it, it would take
        # the words for a message and send them to the user's model.)
        pack = Pack(Path(sys.argv[3]).read_bytes())
        problems = pack.problems()
        print(json.dumps({"terminal": pack.number, "version": VERSION, "built_in": TERMINAL, "problems": problems}))
        sys.exit(1 if problems else 0)
    pack = installed() if getattr(sys, "frozen", False) and os.environ.get("RAFIQ_PACK") != "0" else None
    files = _start(pack) if pack is not None else None
    began = time.monotonic()
    try:
        importlib.import_module(f"{PACKAGE}.cli").main()
    except Exception:
        if files is None or time.monotonic() - began > EARLY:
            raise
        _set_aside(files.pack.number)
        if not _just_opens(sys.argv[1:]):  # it may have begun what it was asked: not twice
            raise
        # Its screen didn't come up: again, with the built-in files.
        sys.exit(subprocess.call([sys.executable, *sys.argv[1:]], env={**os.environ, "RAFIQ_PACK": "0"}))
