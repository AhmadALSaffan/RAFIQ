"""Publishes a new `rafiq` terminal without building Rafiq (rafiq_agent/terminal_pack.py).

    python install/publish_terminal.py               checks, packs and signs: release/terminal.json
    python install/publish_terminal.py --publish     the same, then puts it on the GitHub release "cli"

    --needs 0.6.1    the oldest Rafiq it works with (default: the version in version.py). Go
                     lower only when the terminal asks nothing new of the agent.
    --rafiq PATH     a built rafiq program to check it against (default: apps/agent/dist, or the
                     installed app). Without one, a module that wasn't built in goes unnoticed
                     here; there, `rafiq` would refuse the update and stay as it is.

It gets the number after the published one, which is also written to TERMINAL in version.py:
commit that, so the next build of Rafiq knows it already has these changes. The key is the app
updater's own (~/.tauri/rafiq-updater.key, or RAFIQ_SIGN_KEY); it never leaves this computer.
Run it with the agent's Python (apps/agent/.venv).
"""

from __future__ import annotations

import argparse
import base64
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import urllib.error
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
AGENT = ROOT / "apps/agent"
sys.path.insert(0, str(AGENT))

from rafiq_agent import terminal_pack as packs  # noqa: E402
from rafiq_agent.version import TERMINAL, VERSION  # noqa: E402

TESTS = ["test_tui.py", "test_rtl.py", "test_repl.py", "test_acp.py", "test_cli.py", "test_i18n.py", "test_terminal_update.py", "test_terminal_pack.py"]


def published() -> int:
    """The number of the pack that's out now, 0 without one."""
    try:
        with urllib.request.urlopen(urllib.request.Request(packs.URL, headers=packs.AGENT), timeout=30) as response:
            return packs.Pack(response.read()).number
    except urllib.error.HTTPError as exc:
        if exc.code == 404:
            return 0
        raise


def check() -> None:
    subprocess.run([sys.executable, "-m", "ruff", "check", "rafiq_agent", "tests"], cwd=AGENT, check=True)
    tests = [f"tests/{name}" for name in TESTS if (AGENT / "tests" / name).exists()]
    subprocess.run([sys.executable, "-m", "pytest", "-q", *tests], cwd=AGENT, check=True)


def build(number: int, needs: str) -> bytes:
    """The files, always packed the same way (sorted, no dates)."""
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
        files = {f"{name}.py": (AGENT / "rafiq_agent" / f"{name}.py").read_bytes() for name in packs.MODULES}
        files["pack.json"] = json.dumps({"terminal": number, "needs": needs}).encode()
        for name in sorted(files):
            archive.writestr(zipfile.ZipInfo(name), files[name], zipfile.ZIP_DEFLATED)
    return out.getvalue()


def sign(packed: bytes) -> str:
    key = Path(os.environ.get("RAFIQ_SIGN_KEY") or Path.home() / ".tauri/rafiq-updater.key")
    if not key.exists():
        sys.exit(f"The signing key isn't at {key}.")
    npx = shutil.which("npx")
    if npx is None:
        sys.exit("npx (Node) is needed: Tauri's signer makes the signature.")
    with tempfile.TemporaryDirectory() as folder:
        file = Path(folder) / "terminal.zip"
        file.write_bytes(packed)
        env = {**os.environ, "TAURI_SIGNING_PRIVATE_KEY_PASSWORD": os.environ.get("TAURI_SIGNING_PRIVATE_KEY_PASSWORD", "")}
        done = subprocess.run(
            [npx, "tauri", "signer", "sign", "-f", str(key), "-p", env["TAURI_SIGNING_PRIVATE_KEY_PASSWORD"], str(file)],
            cwd=ROOT / "apps/desktop", env=env, capture_output=True, text=True, encoding="utf-8", errors="replace", check=False,
        )
        signature = file.with_name(file.name + ".sig")
        if not signature.exists():
            sys.exit(f"It wasn't signed: {done.stderr.strip() or done.stdout.strip()}")
        return signature.read_text(encoding="utf-8").strip()


def programs(given: str | None) -> list[Path]:
    name = "rafiq.exe" if sys.platform == "win32" else "rafiq"
    if given:
        return [Path(given)]
    places = [AGENT / "dist/rafiq-agent" / name]
    if on_path := shutil.which("rafiq"):
        places.append(Path(on_path))
    return [place for place in places if place.suffix != ".cmd" and place.exists()]


def try_on(program: Path, file: Path) -> str | None:
    """What the built program says about the pack; None when it can't tell (an older one, which
    prints its help). It never sees the user's Rafiq: its data folder is an empty one."""
    try:
        with tempfile.TemporaryDirectory() as empty:
            env = {**os.environ, "RAFIQ_DATA_DIR": empty, "RAFIQ_PACK": "0"}
            done = subprocess.run([str(program), "--help", "--check-pack", str(file)], env=env, capture_output=True, stdin=subprocess.DEVNULL, timeout=60, check=False)
        answer = json.loads(done.stdout.decode("utf-8", errors="replace").strip().splitlines()[-1])
        return "; ".join(answer["problems"])
    except (OSError, ValueError, IndexError, KeyError, TypeError, subprocess.TimeoutExpired):
        return None


def main() -> None:
    options = argparse.ArgumentParser(description="Publishes a new rafiq terminal without building Rafiq.")
    options.add_argument("--publish", action="store_true")
    options.add_argument("--needs", default=VERSION)
    options.add_argument("--rafiq")
    args = options.parse_args()
    if not re.fullmatch(r"\d+\.\d+\.\d+(-[a-z]+\.\d+)?", args.needs):
        sys.exit(f"--needs wants a version like {VERSION}")

    check()
    number = max(published(), TERMINAL) + 1
    packed = build(number, args.needs)
    data = json.dumps({"terminal": number, "signature": sign(packed), "zip": base64.b64encode(packed).decode()}).encode()
    problems = packs.Pack(data).problems()  # opened as `rafiq` opens it, signature included
    if problems:
        sys.exit("It wouldn't run: " + "; ".join(problems))
    out = ROOT / "release/terminal.json"
    out.parent.mkdir(exist_ok=True)
    out.write_bytes(data)
    print(f"Terminal {number}, for Rafiq {args.needs} and later: {out} ({len(data) >> 10} KB)")

    answers = {program: try_on(program, out) for program in programs(args.rafiq)}
    for program, answer in answers.items():
        print(f"  {program}: {'too old to check it' if answer is None else answer or 'runs it'}")
        if answer:
            sys.exit("Not published: that Rafiq is missing something. Leave it out, or make a new build.")
    if "" not in answers.values():
        print("  Not checked against a built Rafiq (--rafiq PATH).")

    if not args.publish:
        print("Not published. Add --publish to send it to everyone.")
        return
    subprocess.run(["gh", "release", "upload", "cli", str(out), "--clobber"], cwd=ROOT, check=True)
    version = AGENT / "rafiq_agent/version.py"
    version.write_text(re.sub(r"(?m)^TERMINAL = \d+$", f"TERMINAL = {number}", version.read_text(encoding="utf-8")), encoding="utf-8", newline="\n")
    print(f"Published. Commit version.py (TERMINAL = {number}).")


if __name__ == "__main__":
    main()
