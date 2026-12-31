from typing import Literal

from pydantic import BaseModel, Field

PermissionMode = Literal["auto", "ask", "deny"]

PermissionKey = Literal[
    "filesystem_write",
    "shell",
    "process",
    "browser_navigate",
    "desktop_control",
    "issue_write",
    "mcp",
    "memory",
    # Changing a motion scene: every change is a version that can be restored.
    "motion",
    # Outside services for media: text to speech, speech to text, stock images, image generation.
    "media",
    # The model starting background tasks (or schedules) of its own.
    "task_create",
    # Pushing a task's branch and opening a pull/merge request: it leaves the machine.
    "git_publish",
    # Posting to the team's Slack, Teams or Discord channels.
    "notify_send",
    # The model writing a new note, and changing one the user already has.
    "notes_new",
    "notes",
]

DEFAULT_PERMISSIONS: dict[PermissionKey, PermissionMode] = {
    "filesystem_write": "ask",
    "shell": "ask",
    "process": "ask",
    "browser_navigate": "ask",
    "desktop_control": "ask",
    "issue_write": "ask",
    "mcp": "ask",
    "memory": "ask",
    "motion": "auto",
    "media": "ask",
    "task_create": "ask",
    "git_publish": "ask",
    "notify_send": "ask",
    "notes_new": "auto",
    "notes": "ask",
}

WebSearchProvider = Literal["none", "brave", "tavily", "searxng"]


class QuickAction(BaseModel):
    """One of the user's own buttons in the quick-ask box: `prompt` is what the model is
    told to do with the selected (or typed) text."""

    id: str = Field(min_length=1, max_length=40)
    label: str = Field(min_length=1, max_length=40)
    prompt: str = Field(min_length=1, max_length=2000)


class AppSettings(BaseModel):
    permissions: dict[PermissionKey, PermissionMode] = DEFAULT_PERMISSIONS
    # The first-run welcome has been finished or skipped (it also never shows once a model
    # exists, so people updating from an older version don't get it).
    onboarded: bool = False
    # Which updates the app offers: "stable" releases only, or "beta" builds too.
    update_channel: Literal["stable", "beta"] = "stable"
    desktop_control_enabled: bool = False
    # How many tasks may run at once (tasks that would edit the same files still take turns).
    max_parallel_tasks: int = Field(default=100, ge=1, le=100)
    # Requests to one provider credential in flight at once; the rest wait instead of
    # collecting rate-limit errors.
    provider_concurrency: int = Field(default=6, ge=1, le=50)
    # Tasks on a git repository work in their own worktree, so they can all run at once.
    task_isolation: bool = True
    # How the operating system boxes in the commands the model runs (core/sandbox.py):
    # "off", "contained" (the whole tree stops together) or "strict" (writes only inside
    # the working folder).
    shell_sandbox: Literal["off", "contained", "strict"] = "contained"
    # With strict on, commands run without the permission card (one set to "deny" stays denied).
    sandbox_auto_approve: bool = False
    # Smart approvals (core/reviewer.py): a reviewer model clears a step that plainly serves the
    # request and can't do lasting damage; anything else still asks, with its reason.
    smart_approvals: bool = False
    # The reviewer (None = the helper model, else the cheap model, else the chat's own).
    reviewer_model_id: str | None = None
    # The model that carries out tasks a chat creates (None = the chat's own model) — plan
    # with a strong model, execute with a fast, cheaper one.
    task_model_id: str | None = None
    # Rafiq's own housekeeping — folding a long chat into a summary, writing a commit
    # message from a diff — runs on this model instead of the expensive one you chat with.
    helper_model_id: str | None = None
    # Which service answers `web_search` ("none" = the tool is off). Keys live in the keychain.
    web_search_provider: WebSearchProvider = "none"
    searxng_url: str | None = None
    # The browser tool opens a visible Edge window (off = it works headless).
    browser_visible: bool = False
    # Closing the window keeps Rafiq running in the tray, so tasks and schedules go on.
    run_in_background: bool = True
    # Stop calling providers once this much has been spent today / this month (0 = no limit).
    daily_budget_usd: float = Field(default=0.0, ge=0)
    monthly_budget_usd: float = Field(default=0.0, ge=0)
    # Turns speech into text for the microphone in the composer (a Whisper-compatible model).
    transcribe_model: str = "whisper-1"
    # Who turns speech into text (the mic and the voice conversation): "auto" = the first
    # OpenAI, Groq or Azure model, else ElevenLabs when its key is saved.
    listen_provider: Literal["auto", "openai", "groq", "azure", "elevenlabs"] = "auto"
    # Rafiq keeps short facts the user asked it to remember (core/memory.py) and offers them
    # to every chat. Off = nothing remembered and nothing offered.
    memory_enabled: bool = True
    # What a new chat's "توفير التوكنز" starts at: on names the skills and lets the model
    # read the ones it wants, off describes every skill in every message. Off by default —
    # the skills are worth their tokens until the user says otherwise. Each chat can still
    # flip its own copy from /إعدادات.
    token_saver: bool = False
    # The global shortcut that opens the quick-ask box from anywhere in Windows (a Tauri
    # accelerator, e.g. "Ctrl+Shift+Space"). None switches it off.
    quick_ask_shortcut: str | None = "Ctrl+Shift+Space"
    # The shortcut also picks up the text selected in the program in front (copied and the
    # clipboard put back), so the box opens on it with translate, fix, summarise and so on.
    quick_ask_selection: bool = True
    # Another shortcut takes a picture of the screen under the mouse, lets the user drag out
    # the part they mean, and opens the quick box with it attached. None switches it off.
    screen_ask_shortcut: str | None = "Ctrl+Alt+S"
    # The user's own actions for that text, next to the built-in ones.
    quick_actions: list[QuickAction] = Field(default_factory=list, max_length=20)
    # The brand kit for motion and design work outside any workspace (motion/brand.py).
    # None = the dark template.
    brand_kit: dict | None = None
    # A model that can see images, asked to describe motion frames for a model that can't
    # (the "vision helper"). None = none set; the text report is used alone.
    vision_model_id: str | None = None
    # Voice-overs: which provider speaks (keys stay in the keychain) and with which voice.
    tts_provider: str = "none"  # none | openai | azure | elevenlabs | local
    tts_voice: str | None = None
    # Reading chat replies out loud: "system" = Windows' own voices, in the app itself (free,
    # nothing leaves the machine); the others are the voice-over providers above.
    speak_provider: Literal["system", "openai", "elevenlabs", "azure", "local"] = "system"
    speak_voice: str | None = None
    # Search inside the user's files by what they say (core/file_index.py): an index kept on
    # this machine only. Empty folders = Documents, Desktop and Downloads.
    file_search_enabled: bool = True
    file_search_dirs: list[str] = Field(default_factory=list, max_length=30)
    # The folders replies can answer from, with the file and page (core/knowledge.py). Empty =
    # the feature is off: unlike file search, nothing is read until the user picks a folder.
    knowledge_dirs: list[str] = Field(default_factory=list, max_length=30)
    # Scanned PDFs in those folders are read by the vision model (core/ocr.py): it costs what
    # that model costs, so it's off until the user turns it on.
    knowledge_ocr: bool = False
    # Embeddings for the agents' knowledge bases (core/embeddings.py): off = words only and no
    # file text leaves the computer; "ollama" = a model on this computer; "agent" = one of the
    # user's agents lends its provider, and the files' text is sent there while indexing.
    rag_embedding: Literal["off", "ollama", "agent"] = "off"
    rag_embedding_agent_id: str | None = None
    rag_embedding_model: str | None = Field(default=None, max_length=120)
    # The smarter order (core/rerank.py): a model reads the best twenty passages and puts the
    # ones that answer the question first. "self" = the agent that's searching; "agent" = the
    # one named below. One more model call per search, so it's off until the user turns it on.
    rag_rerank: Literal["off", "self", "agent"] = "off"
    rag_rerank_agent_id: str | None = None
    # The smart route (llm/router.py): simple questions go to this cheaper model.
    smart_route: bool = False
    cheap_model_id: str | None = None
    # Stop and ask once one task or chat has cost this much (0 = no cap). A chat can set its own.
    task_cost_cap_usd: float = Field(default=0.0, ge=0)
    chat_cost_cap_usd: float = Field(default=0.0, ge=0)
    # Morning radio (core/radio.py): a short spoken show about the day, written at this time.
    radio_enabled: bool = False
    radio_time: str = "08:00"
    # What the news part is about (needs a web search service). Empty = no news.
    radio_topics: str | None = Field(default=None, max_length=200)
    # Rafiq notices what the user keeps doing and offers to do it (core/patterns.py). Local
    # counting only, and off until they turn it on.
    notice_patterns: bool = False
    # Where the notes are kept (core/notes.py). None = Documents/Rafiq/notes.
    notes_dir: str | None = None
    # Notes pinned to the top of the list, by their path in the notes folder.
    notes_pinned: list[str] = Field(default_factory=list, max_length=200)

    def model_post_init(self, __context: object) -> None:
        # Settings saved before a permission existed get its default, not a validation error.
        self.permissions = {**DEFAULT_PERMISSIONS, **self.permissions}
