# PyInstaller spec for the packaged backend.
#
# Build with:  .venv/Scripts/pyinstaller rafiq-agent.spec --noconfirm
# Output:      dist/rafiq-agent/rafiq-agent.exe  (a folder, shipped as a Tauri resource)
#
# One-folder on purpose: one-file would unpack ~200MB of litellm on every launch.

import sys

from PyInstaller.utils.hooks import collect_all, collect_data_files, collect_submodules

datas = []
binaries = []
hiddenimports = []

# litellm reads its model-price table and tokenizer data at runtime, and imports provider
# modules dynamically — nothing short of collect_all catches all of it.
# The MCP client (and its own HTTP stack) is imported lazily when a server connects, so it's
# collected whole as well.
# (mcp's own `mcp.cli` needs typer and exits when imported — Rafiq only uses the client.)
mcp_datas, mcp_binaries, mcp_hidden = collect_all("mcp", filter_submodules=lambda name: not name.startswith("mcp.cli"))
datas += mcp_datas
binaries += mcp_binaries
hiddenimports += mcp_hidden

for package in (
    "litellm",
    "tiktoken",
    "tiktoken_ext",
    "keyring",
    "jiter",
    "mcp_types",
    "httpx2",
    "httpcore2",
    "sse_starlette",
    "opentelemetry",
    # Vertex AI signs its requests with a service account; boto3 signs Bedrock's.
    "google.auth",
    "botocore",
):
    package_datas, package_binaries, package_hidden = collect_all(package)
    datas += package_datas
    binaries += package_binaries
    hiddenimports += package_hidden

hiddenimports += collect_submodules("uvicorn")
hiddenimports += collect_submodules("aiosqlite")
hiddenimports += [
    "keyring.backends.Windows",
    "win32ctypes.core",
    "win32ctypes.core.cffi",
    "encodings.idna",
    "email.mime.multipart",
]

# GitHub Copilot's SDK is optional: bundled when installed in the build venv. Its runtime
# (~100 MB) is not — the SDK downloads and checksum-verifies it on the first Copilot sign-in.
try:
    import copilot  # noqa: F401

    copilot_datas, copilot_binaries, copilot_hidden = collect_all("copilot")
    datas += copilot_datas
    binaries += copilot_binaries
    hiddenimports += copilot_hidden
except ImportError:
    pass

# Motion: the scene schema is checked with jsonschema (its meta-schemas are data files), and
# text becomes Lottie outlines through HarfBuzz and fontTools (WOFF2 needs brotli).
for package in ("jsonschema", "jsonschema_specifications", "uharfbuzz", "fontTools", "pypdfium2", "pypdfium2_raw"):
    package_datas, package_binaries, package_hidden = collect_all(package)
    datas += package_datas
    binaries += package_binaries
    hiddenimports += package_hidden
hiddenimports += ["brotli"]
# motion modules imported inside functions (FFmpeg, local models, outlines)
hiddenimports += collect_submodules("rafiq_agent.motion")

# The skills ship with the app: they're markdown next to the package, not importable code.
# Motion brings its fonts (OFL, with their licences) and the icon names the checks know.
datas += collect_data_files(
    "rafiq_agent",
    includes=["skills/bundled/**/*", "data/*.json", "motion/fonts/*", "motion/icon_names.txt"],
)

analysis = Analysis(
    ["run_agent.py"],
    pathex=[],
    binaries=binaries,
    datas=datas,
    hiddenimports=hiddenimports,
    hookspath=[],
    runtime_hooks=[],
    excludes=["tkinter", "matplotlib", "notebook", "IPython", "pytest"],
    noarchive=False,
)

pyz = PYZ(analysis.pure)

exe = EXE(
    pyz,
    analysis.scripts,
    [],
    exclude_binaries=True,
    name="rafiq-agent",
    debug=False,
    strip=False,
    upx=False,
    # No terminal window when the desktop app starts it.
    console=False,
)

extra = []
if sys.platform == "win32":
    # The launcher for sandboxed commands (rafiq_agent/sandbox_run.py, core/sandbox.py): its
    # own small console program, so it starts fast and hands its pipes to the command. The
    # desktop app never shows it a window (the agent starts it with CREATE_NO_WINDOW).
    sandbox_analysis = Analysis(
        ["rafiq_agent/sandbox_run.py"],
        pathex=[],
        binaries=[],
        datas=[],
        hiddenimports=[],
        excludes=["tkinter", "pytest"],
        noarchive=False,
    )
    sandbox_exe = EXE(
        PYZ(sandbox_analysis.pure),
        sandbox_analysis.scripts,
        [],
        exclude_binaries=True,
        name="rafiq-sandbox",
        debug=False,
        strip=False,
        upx=False,
        console=True,
    )
    extra = [sandbox_exe, sandbox_analysis.binaries, sandbox_analysis.datas]

# `rafiq`: the command line and the program code editors start (ACP, rafiq_agent/acp.py). A
# console program: Windows doesn't wait for the windowed agent, so an editor starting it through
# PowerShell saw it exit at once. Standard library only, so it's small.
cli_analysis = Analysis(
    ["rafiq_cli.py"],
    pathex=[],
    binaries=[],
    datas=[],
    # (terminal_pack.py picks which cli.py to run, so nothing imports it by name. The standard
    # modules at the end aren't used yet: a terminal update may use them without a new build.)
    hiddenimports=["rafiq_agent.cli", "rafiq_agent.acp", "rafiq_agent.repl", "rafiq_agent.tui", "rafiq_agent.rtl", "rafiq_agent.terminal_logo", "rafiq_agent.terminal_view", "rafiq_agent.terminal_update", *collect_submodules("rich"), *collect_submodules("prompt_toolkit"), *collect_submodules("bidi"), "colorsys", "csv", "difflib", "html.parser", "math", "random", "sqlite3", "statistics", "uuid", "webbrowser", "xml.etree.ElementTree", "zoneinfo"],
    excludes=["tkinter", "pytest"],
    noarchive=False,
)
cli_exe = EXE(
    PYZ(cli_analysis.pure),
    cli_analysis.scripts,
    [],
    exclude_binaries=True,
    name="rafiq",
    debug=False,
    strip=False,
    upx=False,
    console=True,
)
extra += [cli_exe, cli_analysis.binaries, cli_analysis.datas]

collect = COLLECT(
    exe,
    analysis.binaries,
    analysis.datas,
    *extra,
    strip=False,
    upx=False,
    name="rafiq-agent",
)
