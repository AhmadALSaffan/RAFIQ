# Rafiq: architecture and design

This is the full design of Rafiq: what it has to do, the parts it's made of, how they talk to each other, what it stores, and why it was built this way. Everything here describes the code of version 0.6.1, and names the file to open for each part.

For a short version, see [Architecture](../README.md#architecture) in the README. For «where do I change this?» in Arabic, see [ARCHITECTURE.md](../ARCHITECTURE.md).

The diagrams are images in [`diagrams/`](diagrams), each with its Mermaid source (`.mmd`) beside it. To change one, paste the source into [mermaid.live](https://mermaid.live).

## Contents

1. [The system in one page](#1-the-system-in-one-page)
2. [Requirements](#2-requirements)
3. [Use cases](#3-use-cases)
4. [System context](#4-system-context)
5. [Processes and how they talk](#5-processes-and-how-they-talk)
6. [Inside the agent](#6-inside-the-agent)
7. [Inside the interface](#7-inside-the-interface)
8. [Main classes](#8-main-classes)
9. [The agent loop](#9-the-agent-loop)
10. [Permissions](#10-permissions)
11. [Chats](#11-chats)
12. [Tasks](#12-tasks)
13. [Tasks and git](#13-tasks-and-git)
14. [Issue trackers](#14-issue-trackers)
15. [The model layer](#15-the-model-layer)
16. [Knowledge bases (RAG)](#16-knowledge-bases-rag)
17. [Video](#17-video)
18. [Data model](#18-data-model)
19. [Security](#19-security)
20. [Build, release and updates](#20-build-release-and-updates)
21. [Testing](#21-testing)
22. [Design decisions](#22-design-decisions)
23. [Limits and future work](#23-limits-and-future-work)
24. [Glossary](#24-glossary)

---

## 1. The system in one page

**Problem.** Chat assistants answer, but the work stays with you: copying code, running commands, moving an issue, writing the document. The assistants that can act are usually tied to one company's models, and few treat Arabic as a first language.

**Solution.** Rafiq is a desktop app that connects the AI model you choose to real tools on your own computer, and asks you before it changes anything.

| | |
|---|---|
| Kind of system | Desktop application with a local server (client–server on one machine) |
| Architectural style | Layered agent (API → core → capabilities → storage) behind a thin client, with an event stream back to the interface |
| Interface | React 19 and TypeScript in a Tauri 2 window |
| Agent | Python 3.11+, FastAPI, SQLite |
| Shell | Rust (Tauri 2) |
| Platforms | Windows 10/11 and macOS on Apple Silicon |
| Languages | Arabic (the source), English, Russian |

| Part | Files | Lines | Where |
|---|---:|---:|---|
| Agent | 197 | about 48,800 | `apps/agent/rafiq_agent` |
| Interface | 406 | about 82,000 | `apps/desktop/src` |
| Shell | 7 | about 1,400 | `apps/desktop/src-tauri/src` |

---

## 2. Requirements

### Functional

| # | The system must | Where it's done |
|---|---|---|
| F1 | Connect models from many providers, with an API key, an account sign-in, or a local model | `llm/`, `auth/` |
| F2 | Hold a conversation, streaming the reply, with files and pictures attached | `core/chat_service.py` |
| F3 | Let the model use tools: files, commands, the web, a browser, Office documents | `tools/` |
| F4 | Ask the user before any action that changes something, showing what it would change | `core/agent_runtime.py` |
| F5 | Run long tasks in the background, several at once, and keep their transcripts | `core/manager.py` |
| F6 | Start tasks by schedule, or when a file lands, text is copied or a program opens | `core/schedules.py`, `core/triggers.py` |
| F7 | Show a task's changes, and apply, commit or revert them | `core/task_git.py` |
| F8 | Read and update issues in 12 trackers, and move an issue along with its task | `integrations/`, `core/issues.py` |
| F9 | Answer from the user's own folders, with citations to the lines | `core/agent_knowledge.py` |
| F10 | Design pages and app screens, and make videos, with a live preview | `core/designs.py`, `motion/` |
| F11 | Accept outside tools through the Model Context Protocol | `mcp_bridge.py` |
| F12 | Count what every model call costs, and stop at a budget | `llm/usage.py` |
| F13 | Back up everything to one file and restore it | `core/backup.py` |

### Non-functional

| # | Quality | How the design meets it |
|---|---|---|
| N1 | **Privacy** | Data stays on the computer. The agent has no server of its own to send it to |
| N2 | **Security** | Secrets live in the system vault, the API needs a token made at each launch, and tools are gated by permission ([section 19](#19-security)) |
| N3 | **Provider independence** | One loop and one tool format for every model |
| N4 | **Reliability** | Retries, a fallback model, and tasks that can resume. A reply survives closing the page |
| N5 | **Responsiveness** | Replies stream, pages load on demand, SQLite runs in write-ahead mode, and indexing happens in the background |
| N6 | **Arabic first** | Right-to-left layout, Arabic-aware search, and Arabic as the source language of every string |
| N7 | **Extensibility** | A new tool, tracker or sign-in is one new class |
| N8 | **Testability** | Providers and network transports can be swapped for fakes. The agent runs without the window |

---

## 3. Use cases

<picture><source media="(prefers-color-scheme: dark)" srcset="diagrams/use-cases-dark.png"><img src="diagrams/use-cases-light.png" width="880" alt="Use cases"></picture>

### The main use case: run a task

| | |
|---|---|
| Actor | User |
| Before | At least one model is connected |
| Main flow | 1. The user writes what they want and picks a folder and a model.<br/>2. The task is saved as *queued* and starts when nothing else is editing the same files.<br/>3. The model works in steps, each one a tool call.<br/>4. When a step would change something, a card shows what it would change, and the task waits.<br/>5. The user allows it, and the task carries on.<br/>6. The task ends with a report, and its changes can be reviewed. |
| Other flows | **4a.** The user refuses: the model is told, and looks for another way.<br/>**4b.** The user chooses «always allow»: that kind of step stops asking.<br/>**2a.** Plan first: the model writes a plan, and nothing runs until the user approves it.<br/>**3a.** The provider fails: the call is retried, then goes to the fallback model if there is one.<br/>**3b.** The app closes: the task is marked failed when it opens again, and can be resumed. |
| After | The transcript is stored. In a git project, the changes can be reverted |

---

## 4. System context

Who and what Rafiq talks to. Everything on the right is optional and chosen by the user; at least one model is needed.

<picture><source media="(prefers-color-scheme: dark)" srcset="diagrams/context-dark.png"><img src="diagrams/context-light.png" width="823" alt="System context"></picture>

---

## 5. Processes and how they talk

Rafiq is several processes on one machine. The window can't touch files or run commands for the model: it can only ask the agent.

<picture><source media="(prefers-color-scheme: dark)" srcset="diagrams/processes-dark.png"><img src="diagrams/processes-light.png" width="880" alt="Processes and how they talk"></picture>

| Channel | Used for | Why this one |
|---|---|---|
| Tauri commands | The port and token, native dialogs, the tray, the selected text, updates | Only the shell can do these |
| HTTP + JSON | Every ordinary request | Simple, typed with Pydantic, easy to test |
| Server-sent events | A chat reply, one event per piece of text or step | One direction is enough, and it's plain HTTP |
| WebSocket | A task's live transcript | Starts with a snapshot, then every new event |

### Starting up

<picture><source media="(prefers-color-scheme: dark)" srcset="diagrams/startup-dark.png"><img src="diagrams/startup-light.png" width="880" alt="Starting up"></picture>

If the app is killed, Windows ends the agent and everything it started, because they're in one Job Object (`src-tauri/src/job.rs`).

---

## 6. Inside the agent

Four layers. Requests come down from the top, and each layer has one job.

<picture><source media="(prefers-color-scheme: dark)" srcset="diagrams/agent-layers-dark.png"><img src="diagrams/agent-layers-light.png" width="880" alt="The four layers of the agent"></picture>

| Package | Files | Lines | Responsibility |
|---|---:|---:|---|
| `api/` | 22 | 7,012 | 280 routes, one module per domain |
| `core/` | 55 | 14,194 | Chats, tasks, permissions, schedules, git, search, knowledge |
| `llm/` | 12 | 2,966 | Providers, model lists, retries, prices, budgets |
| `tools/` | 30 | 6,097 | Every tool the model can call |
| `integrations/` | 19 | 5,638 | 12 trackers behind one interface, team channels |
| `auth/` | 10 | 1,619 | Sign-in with GitHub Copilot, OpenRouter and ChatGPT |
| `motion/` | 19 | 3,950 | Video scenes: format, checks, library, export |
| `storage/` | 4 | 792 | Tables, additive migrations, the vault |
| `schemas/` | 10 | 964 | The request and response types shared with the interface |
| `skills/` | 4 | 612 | Loading skills, bundled and the user's own |
| top level | 15 | 6,013 | Startup, the MCP bridge, the `rafiq` command, code editors, translations |

The layers are a rule of thumb the code mostly follows, not one a tool enforces. Some tools and routes read the database directly for simple lookups.

### Background work

These loops start with the agent and stop with it (`main.py`):

| Loop | What it does |
|---|---|
| Task scheduler | Starts waiting tasks that may run now |
| `run_schedules` | Checks every half minute for schedules that are due |
| `run_triggers` | Watches folders, the clipboard and programs. At most 30 tasks an hour per trigger |
| `watch_issues` | Looks for new assignments, mentions and reviews on the connected trackers |
| `run_file_index` | Keeps the index of the user's files current |
| `run_knowledge` | Keeps the knowledge folders current |
| `keep_fresh` | Renews short-lived sign-ins before they run out |

---

## 7. Inside the interface

<picture><source media="(prefers-color-scheme: dark)" srcset="diagrams/interface-dark.png"><img src="diagrams/interface-light.png" width="520" alt="Inside the interface"></picture>

- **One door to the agent.** Only `lib/api/client.ts` knows the address and the token.
- **Loaded when needed.** Home and the chats come with the window. The motion engine, the design workspace and the note editor load when they're opened.
- **No business rules.** The interface doesn't decide whether a step is allowed or a task may run. It shows what the agent says.
- **Three windows, one bundle.** The main window, the quick-ask box (`/quick`), and a small Markdown window (`/lite`).
- **Arabic is the source.** The Arabic text is the key, `en.ts` and `ru.ts` hold the translations, and a test fails when one is missing.

---

## 8. Main classes

A chat turn, and what it uses:

<picture><source media="(prefers-color-scheme: dark)" srcset="diagrams/classes-chat-dark.png"><img src="diagrams/classes-chat-light.png" width="853" alt="Classes behind a chat turn"></picture>

Tasks, and the trackers:

<picture><source media="(prefers-color-scheme: dark)" srcset="diagrams/classes-tasks-dark.png"><img src="diagrams/classes-tasks-light.png" width="880" alt="Classes behind tasks and trackers"></picture>

There is one subclass per tracker, in `integrations/providers/`.

| Pattern | Where | What it gives |
|---|---|---|
| **Strategy** | `Integration`, `Tool`, the providers | The caller doesn't know which one it has |
| **Decorator** | `ResilientProvider` around a provider | Retries and a fallback, without touching any provider |
| **Registry** | `ToolRegistry`, `auth/registry.py` | Adding one is adding an entry |
| **Observer** | `TaskManager` subscribers, `ChatTurn.subscribe` | Several windows can watch the same work |
| **Adapter** | `llm/copilot.py`, `llm/chatgpt.py`, `mcp_bridge.py` | Something with its own protocol looks like the rest |
| **Facade** | `core/issues.py` | One door to every tracker, so every change is recorded |

---

## 9. The agent loop

`run_agent_loop` in `core/loop.py` is the heart of Rafiq. Chats and tasks both use it, with different callbacks: a chat streams its events, a task stores them.

<picture><source media="(prefers-color-scheme: dark)" srcset="diagrams/agent-loop-dark.png"><img src="diagrams/agent-loop-light.png" width="880" alt="The agent loop"></picture>

The 25 rounds are the default. When a chat reaches the limit, the reply says so and offers to carry on.

---

## 10. Permissions

Every tool declares a category, and belongs to a permission group the user can set to *auto*, *ask* or *deny* (`schemas/settings.py`).

<picture><source media="(prefers-color-scheme: dark)" srcset="diagrams/permissions-dark.png"><img src="diagrams/permissions-light.png" width="772" alt="How a permission is decided"></picture>

Smart approvals don't apply to step-by-step tasks: there, every change is shown.

| Group | Default | Covers |
|---|---|---|
| `filesystem_write` | ask | Creating, editing and deleting files |
| `shell` | ask | Running commands |
| `process` | ask | Ending programs |
| `browser_navigate` | ask | Driving the browser |
| `desktop_control` | ask | Mouse and keyboard. Off until it's turned on in Settings |
| `issue_write` | ask | Changing anything on a tracker |
| `git_publish` | ask | Pushing a branch, opening a pull request |
| `mcp` | ask | Tools from MCP servers, which can also be set per server and per tool |
| `memory` | ask | Remembering something about the user |
| `task_create` | ask | Starting tasks and schedules |
| `notify_send` | ask | Posting to the team's channels |
| `media` | ask | Paid speech and image services |
| `notes` · `notes_new` | ask · auto | Changing a note · writing a new one |
| `motion` | auto | Changing a video scene, where every change is a version that can be restored |

The reviewer (`core/reviewer.py`) is a second model that reads the step against what the user asked. It can only turn *ask* into *allow*. If it can't be reached, or its answer isn't clear, the user is asked.

---

## 11. Chats

<picture><source media="(prefers-color-scheme: dark)" srcset="diagrams/chat-turn-dark.png"><img src="diagrams/chat-turn-light.png" width="880" alt="A chat turn, step by step"></picture>

- **A reply doesn't depend on the page.** It runs in the agent, and closing the page only stops the watching. A page that opens mid-reply gets every event from the beginning.
- **Long chats fold.** Older messages are summarised in the background. The summary stands in for them in what's sent; what's stored stays whole.
- **One reply at a time.** A second message to a chat that's still answering gets a 409.

---

## 12. Tasks

A task is a request that runs in the background, on its own transcript.

<picture><source media="(prefers-color-scheme: dark)" srcset="diagrams/task-states-dark.png"><img src="diagrams/task-states-light.png" width="880" alt="The states of a task"></picture>

| Mode | How it runs |
|---|---|
| `auto` | Works through the request, asking where the settings say to ask |
| `plan` | Writes a plan with no tools, then waits for approval |
| `step` | Asks before every change, whatever the settings say |

**Running side by side.** Each task has a *claim*: its whole folder, or the paths it said it would change. Two tasks run together unless their claims overlap or one depends on the other. The rest wait in the order they were created. The user sets how many run at once, up to 100.

**Resuming.** The saved steps are turned into a short recap for the model, so it continues without repeating what's done (`core/resume.py`).

---

## 13. Tasks and git

In a git project, a task works in a copy of its own, so several can work on the same project and nothing reaches the user's files half-done.

<picture><source media="(prefers-color-scheme: dark)" srcset="diagrams/task-git-dark.png"><img src="diagrams/task-git-light.png" width="880" alt="A task in its own worktree"></picture>

| State | Means |
|---|---|
| `applied` | The changes are in the user's folder, and can be reverted |
| `pending` | The task stopped early. Its changes are kept and can be applied |
| `conflict` | The folder changed meanwhile, and the patch didn't fit |
| `reverted` · `empty` · `error` | Taken back · nothing changed · git failed |

A folder that isn't a git project is edited in place, without this safety net. If git itself fails, the task still runs.

---

## 14. Issue trackers

Jira, Linear, GitHub, GitLab, Azure DevOps, Trello, Asana, ClickUp, YouTrack, Bitbucket, Gitea and Plane. Each is one class with the same methods, and says what it supports (`capabilities`), so the interface hides what a tracker can't do.

Every change goes through `core/issues.py`, which checks that the account isn't read-only, records who asked for the change, and keeps what's needed to undo it.

<picture><source media="(prefers-color-scheme: dark)" srcset="diagrams/issue-lifecycle-dark.png"><img src="diagrams/issue-lifecycle-light.png" width="880" alt="An issue moving along with its task"></picture>

Each step is a setting of the account, and a failure on the tracker's side is written in the transcript without stopping the task.

A desktop app can't receive webhooks, so the agent asks each tracker every few minutes and slows down when the tracker tells it to (`core/issue_watch.py`).

---

## 15. The model layer

<picture><source media="(prefers-color-scheme: dark)" srcset="diagrams/model-layer-dark.png"><img src="diagrams/model-layer-light.png" width="693" alt="From a request to a model"></picture>

| Provider path | File | For |
|---|---|---|
| LiteLLM | `llm/base.py` | Anthropic, OpenAI, Gemini, DeepSeek, Ollama and any OpenAI-compatible server |
| Copilot SDK | `llm/copilot.py` | A GitHub Copilot account, with Copilot's own tools switched off so Rafiq's permissions apply |
| Responses API | `llm/chatgpt.py` | A ChatGPT Plus or Pro account |

- **The window.** `core/context.py` leaves room for the reply first, shortens old tool results, then drops the oldest turns. Only the request changes, never what's stored.
- **The cost.** Each call's tokens are priced and written to `usage_records` with the chat, task and workspace they belong to. Budgets are checked before the call.
- **No retry after the first word.** A reply that has started can't be replayed without the user seeing it twice, so retries and the fallback only happen before that.
- **The smart route is plain rules**, not another model call, and stays with the chosen model when in doubt (`llm/router.py`).

---

## 16. Knowledge bases (RAG)

Each agent can be given folders to answer from. A folder is indexed once, and an agent sees it only while it holds a *grant*.

**Indexing**

<picture><source media="(prefers-color-scheme: dark)" srcset="diagrams/rag-indexing-dark.png"><img src="diagrams/rag-indexing-light.png" width="880" alt="Indexing a knowledge folder"></picture>

**Answering**

<picture><source media="(prefers-color-scheme: dark)" srcset="diagrams/rag-answering-dark.png"><img src="diagrams/rag-answering-light.png" width="880" alt="Answering from a knowledge folder"></picture>

A folder can hold Markdown, text, PDF and Word files (`core/kb_reader.py`). The text of an Arabic PDF is put together from the position of each letter, since the stored order is often scrambled; a passage of a PDF keeps its page.

A passage's score is the sum, over the two lists, of `1 / (60 + rank)`. A passage high on either list comes out high, and the two kinds of score never have to be compared.

**Reranking (optional, `core/rerank.py`).** A model reads the question with the best twenty passages and returns their order, best first. It can only reorder; when it fails or takes too long, the fused order stands.

**Measuring (`core/search_quality.py`).** The search is tested on questions the model writes from random passages of the agent's own files, so each question's right passage is known. The key words are written in a separate call that sees only the question, or the score would be inflated. The result is recall@6, hit@1 and MRR for each way of searching (words, words and meaning, reranked), on the same kept questions every time, so a change can be judged by numbers.

Citations carry the file and line range (or page), so a click opens the passage. The reply is checked before it's accepted: if it used the knowledge base without citing it, the model is asked to redo it.

More in the README: [RAG / Agent Knowledge Bases](../README.md#rag--agent-knowledge-bases).

---

## 17. Video

The model never draws pixels. It writes a *scene*, a JSON description with layers, timing and 3D objects, and the engine in the window draws it.

<picture><source media="(prefers-color-scheme: dark)" srcset="diagrams/video-dark.png"><img src="diagrams/video-light.png" width="450" alt="From a scene to a video"></picture>

The agent needs the window for anything that draws. It keeps a stream open to it: a request goes down, and the answer comes back by POST (`motion/bridge.py`). If no window is open, the tools use the checks Python can do alone.

---

## 18. Data model

The main database is `rafiq.db`, in SQLite. These are the main tables. A solid line is a foreign key in the database; a dashed line is an id kept by the application.

**Models and tasks**

<picture><source media="(prefers-color-scheme: dark)" srcset="diagrams/data-models-tasks-dark.png"><img src="diagrams/data-models-tasks-light.png" width="435" alt="Tables: models and tasks"></picture>

**Chats.** `chats.model_id` names a row of `llm_models`. Tasks and designs carry a `workspace_id` too.

<picture><source media="(prefers-color-scheme: dark)" srcset="diagrams/data-chats-dark.png"><img src="diagrams/data-chats-light.png" width="464" alt="Tables: chats"></picture>

**Schedules and trackers.** `schedule_runs.task_id` names the task that was started.

<picture><source media="(prefers-color-scheme: dark)" srcset="diagrams/data-schedules-trackers-dark.png"><img src="diagrams/data-schedules-trackers-light.png" width="880" alt="Tables: schedules and trackers"></picture>

**Designs and videos.** Each one belongs to a chat, through `chat_id`.

<picture><source media="(prefers-color-scheme: dark)" srcset="diagrams/data-designs-videos-dark.png"><img src="diagrams/data-designs-videos-light.png" width="880" alt="Tables: designs and videos"></picture>

The other tables: `usage_records` (one row per model call), `memories`, `prompts`, `task_templates`, `suggestions`, `radio_episodes`, `attachments`, `design_identities`, `mcp_servers`, `notify_channels` and `settings` (one JSON value per key).

### Where everything lives

| Store | Holds | Why it's separate |
|---|---|---|
| `rafiq.db` | Chats, tasks, settings, everything above | The app's own data |
| `agent_knowledge.db` | Sources, grants, passages, vectors | Can be rebuilt from the files |
| `knowledge.db`, `file_index.db` | Search indexes of the user's documents | A long scan never holds up the app |
| The system vault | API keys, sign-in tokens, MCP credentials | Encrypted by the operating system |
| `Documents/Rafiq/notes` | Notes, as Markdown files | Open in any editor, and outlive Rafiq |

**Migrations are additive.** New columns are added when the app starts, and nothing is renamed or removed, so an old database always opens (`storage/db.py`).

---

## 19. Security

The model's output is treated as untrusted: a web page or a file it reads could tell it to do something harmful. So the model can only *ask* for an action, and code outside the model decides.

<picture><source media="(prefers-color-scheme: dark)" srcset="diagrams/security-dark.png"><img src="diagrams/security-light.png" width="880" alt="What stands between the model and the computer"></picture>

| Threat | Protection |
|---|---|
| Another program calls the agent | It listens on `127.0.0.1` only, and every request needs the token made at this launch |
| A web page calls the agent | Only the app's own origins pass CORS, and the page has no token |
| Hidden instructions in a page or file | Anything that changes something goes through the permission policy, whatever the model was told |
| A harmful command | The card shows it first. The *strict* sandbox lets it write only inside the folder (low integrity on Windows, `sandbox-exec` on macOS) |
| Leaving the working folder | File paths are resolved and checked against the folder |
| Stolen database or backup | Neither holds secrets, only their names in the vault |
| Secrets in logs | Credentials are redacted before an error is shown or logged |
| Runaway cost | Daily and monthly budgets, and a cap per chat and per task |
| A tampered update | Every update is signed, and the app checks it against its public key |

---

## 20. Build, release and updates

<picture><source media="(prefers-color-scheme: dark)" srcset="diagrams/release-dark.png"><img src="diagrams/release-light.png" width="601" alt="From code to an update"></picture>

### On the user's computer

<picture><source media="(prefers-color-scheme: dark)" srcset="diagrams/deployment-dark.png"><img src="diagrams/deployment-light.png" width="880" alt="On the user's computer"></picture>

The program and the data are apart, so an update replaces the first and never touches the second.

---

## 21. Testing

| Level | Tool | What it covers |
|---|---|---|
| Agent | pytest, about 660 tests | The loop, permissions, tasks in parallel, git, the sandbox, search, trackers, sign-in |
| Interface | Vitest, 64 test files | Text direction, prices, permission labels, the motion engine, missing translations |
| Whole app | Playwright | A smoke test against a fake model |
| Static | Ruff, ESLint, TypeScript | On every push |
| macOS | GitHub Actions | The agent's tests, then whether the built app and agent really start |

No test needs a paid model. A fake provider returns scripted replies, and the trackers' network is swapped for a mock transport.

---

## 22. Design decisions

| Decision | Instead of | Why | The price |
|---|---|---|---|
| **A separate Python agent** | Everything in Rust or Node | The best libraries for models, documents and automation are in Python. A crash there doesn't take the window with it | A larger install, two languages to package |
| **Tauri** | Electron | It uses the system's WebView, so the shell is small, and Rust reaches the system directly | Two WebView engines to test on |
| **Local HTTP** | Calls through the shell | The terminal and code editors use the same API, and it can be tested alone | Needs a token and a port |
| **SQLite** | A database server | Nothing to install or run, and a backup is one file | One writer at a time, which is enough for one user |
| **One loop of our own** | An agent framework, or each provider's agent | The same tools, permissions and transcript for every model | We maintain it |
| **LiteLLM** | A client per provider | One format for most providers | A heavy dependency, kept behind one class |
| **Ask by default** | Trusting the model | A mistake on a real computer can't always be undone | More clicks, eased by «always allow», smart approvals and the sandbox |
| **Git worktrees for tasks** | Editing in place | Tasks run together, and every change can be taken back | Works fully only in git projects |
| **SSE for chats, WebSocket for tasks** | One of them for both | A reply only flows one way. A task page wants a snapshot, then updates | Two mechanisms |
| **Word search first, meaning optional** | Vectors only | It works offline, costs nothing and sends nothing out | Needs a setting for search by meaning |
| **Scenes instead of generated video** | A video model | Editable, repeatable and rendered at home for free | Limited to what the engine can draw |

---

## 23. Limits and future work

| Limit today | What could follow |
|---|---|
| The Mac version is for Apple Silicon only | A build for Intel |
| The strict sandbox limits writing, not reading or the network | Limits on both, per task |
| The interface sets no content security policy | A strict policy for the WebView |
| Scanned PDF pages aren't read by agent knowledge bases | Reading them with OCR while indexing |
| The search test measures retrieval, not the answers | Judging answers against the cited passages |
| Vectors are compared one by one | A vector index, for very large folders |
| Trackers are asked every few minutes | Webhooks, through a small server |
| One user on one computer | Shared workspaces for a team |
| The layers inside the agent are a convention | A check in CI for forbidden imports |

---

## 24. Glossary

| Term | Meaning here |
|---|---|
| **Agent** | The Python process. In the interface, also a model with its settings and knowledge |
| **Tool** | One action the model can ask for |
| **Turn** | One message from the user and the reply to it |
| **Task** | A request that runs in the background |
| **Claim** | The files a task may change |
| **Permission group** | A kind of action with one setting: auto, ask or deny |
| **Skill** | Written guidance the model reads when it needs it |
| **MCP** | Model Context Protocol, a standard way to add outside tools |
| **ACP** | Agent Client Protocol, how code editors talk to Rafiq |
| **SSE** | Server-sent events: one-way streaming over HTTP |
| **RAG** | Retrieval-augmented generation: answering from passages found first |
| **Worktree** | A second working copy of a git project |
| **Scene** | The JSON description of a video |
