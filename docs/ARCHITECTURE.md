# Rafiq: architecture and design

This is the full design of Rafiq: what it has to do, the parts it's made of, how they talk to each other, what it stores, and why it was built this way. Everything here describes the code of version 0.6.0, and names the file to open for each part.

For a short version, see [Architecture](../README.md#architecture) in the README. For «where do I change this?» in Arabic, see [ARCHITECTURE.md](../ARCHITECTURE.md).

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

```mermaid
flowchart LR
    user(["User"])
    time(["Clock · folder ·<br/>clipboard · program"])
    model(["AI model"])
    tracker(["Issue tracker"])

    subgraph rafiq["Rafiq"]
        direction TB
        u1(["Connect a model"])
        u2(["Chat"])
        u3(["Ask about selected text"])
        u4(["Run a task"])
        u5(["Approve or refuse a step"])
        u6(["Review and apply changes"])
        u7(["Schedule or trigger a task"])
        u8(["Work on an issue"])
        u9(["Answer from my files"])
        u10(["Design a page or a video"])
        u11(["Back up and restore"])
    end

    user --> u1
    user --> u2
    user --> u3
    user --> u4
    user --> u5
    user --> u6
    user --> u7
    user --> u8
    user --> u9
    user --> u10
    user --> u11
    time --> u7
    u2 --> model
    u4 --> model
    u8 --> tracker
    u2 -. may need .-> u5
    u4 -. may need .-> u5
    u7 -. starts .-> u4
    u8 -. starts .-> u4
```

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

```mermaid
flowchart LR
    user(["User"]) --> rafiq
    terminal["Terminal<br/>the rafiq command"] --> rafiq
    editor["Code editors<br/>Agent Client Protocol"] --> rafiq
    rafiq["Rafiq<br/>on the user's computer"]
    rafiq --> cloud["Model providers<br/>Anthropic · OpenAI · Gemini · DeepSeek …"]
    rafiq --> local["Local models<br/>Ollama · LM Studio"]
    rafiq --> trackers["12 issue trackers<br/>Jira · Linear · GitHub · GitLab …"]
    rafiq --> mcp["MCP servers"]
    rafiq --> web["The web<br/>pages · search"]
    rafiq --> team["Slack · Teams · Discord"]
    rafiq --> releases["GitHub Releases<br/>updates"]
    rafiq --> machine["The computer<br/>files · shell · browser · desktop"]
```

---

## 5. Processes and how they talk

Rafiq is several processes on one machine. The window can't touch files or run commands for the model: it can only ask the agent.

```mermaid
flowchart TB
    subgraph app["Rafiq.exe · Rust and WebView"]
        shell["Tauri shell<br/>window · tray · shortcut · updates"]
        ui["React interface"]
        shell <-->|"Tauri commands"| ui
    end
    subgraph agentp["rafiq-agent · Python"]
        api["FastAPI on 127.0.0.1"]
        engine["Agent core"]
        api --> engine
    end
    shell -->|"starts it with a port and a token"| api
    ui -->|"HTTP and bearer token"| api
    api -->|"SSE: chat replies"| ui
    api -->|"WebSocket: task steps"| ui
    engine --> db[("rafiq.db<br/>SQLite")]
    engine --> vault[("System vault<br/>Credential Manager or Keychain")]
    engine --> children["Child processes<br/>commands · Edge · MCP servers"]
    cli["rafiq in a terminal<br/>or a code editor"] -->|"port and token from agent.json"| api
```

| Channel | Used for | Why this one |
|---|---|---|
| Tauri commands | The port and token, native dialogs, the tray, the selected text, updates | Only the shell can do these |
| HTTP + JSON | Every ordinary request | Simple, typed with Pydantic, easy to test |
| Server-sent events | A chat reply, one event per piece of text or step | One direction is enough, and it's plain HTTP |
| WebSocket | A task's live transcript | Starts with a snapshot, then every new event |

### Starting up

```mermaid
sequenceDiagram
    actor U as User
    participant S as Tauri shell
    participant A as Agent
    participant V as Interface
    U->>S: opens Rafiq
    S->>S: finds a free port, makes a 32-byte token
    S->>S: stops an agent left by a terminal, if there is one
    S->>A: starts rafiq-agent with the port and token
    S->>S: ties the agent's life to the app's
    A->>A: opens the database, adds missing columns
    A->>A: puts queued tasks back in line
    A->>A: starts schedules, triggers, indexing, issue watching
    V->>S: get_api_config
    S-->>V: address and token
    loop until it answers
        V->>A: GET /health
    end
    A-->>V: ready
    V->>U: home page
```

If the app is killed, Windows ends the agent and everything it started, because they're in one Job Object (`src-tauri/src/job.rs`).

---

## 6. Inside the agent

Four layers. Requests come down from the top, and each layer has one job.

```mermaid
flowchart TB
    subgraph L1["1 · API"]
        api["api · schemas<br/>routes, input checks, response shapes"]
    end
    subgraph L2["2 · Core"]
        chat["chat_service<br/>one chat turn"]
        manager["manager<br/>tasks side by side"]
        issues["issues<br/>the door to trackers"]
        runtime["agent_runtime<br/>one task · permissions"]
        loop["loop<br/>model and tools"]
    end
    subgraph L3["3 · Capabilities"]
        llm["llm · auth<br/>models and sign-in"]
        tools["tools · skills · mcp_bridge<br/>what the model can do"]
        integrations["integrations<br/>12 trackers"]
        motion["motion<br/>video"]
    end
    subgraph L4["4 · Storage"]
        storage[("db · models · secrets")]
    end
    api --> chat
    api --> manager
    api --> issues
    manager --> runtime
    chat --> loop
    runtime --> loop
    loop --> llm
    loop --> tools
    tools --> motion
    issues --> integrations
    L2 --> L4
    L3 --> L4
```

| Package | Files | Lines | Responsibility |
|---|---:|---:|---|
| `api/` | 22 | 6,959 | 277 routes, one module per domain |
| `core/` | 52 | 13,174 | Chats, tasks, permissions, schedules, git, search, knowledge |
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

```mermaid
flowchart TB
    main["App.tsx<br/>routes"] --> gate["BootGate<br/>waits for the agent"]
    gate --> shellc["Shell<br/>rail · tabs · toasts"]
    shellc --> routes["routes<br/>one file per page"]
    routes --> features["features<br/>chat · tasks · work · motion · notes …"]
    features --> components["components<br/>shared parts"]
    features --> apic["lib/api<br/>one module per domain"]
    features --> i18n["i18n<br/>ar · en · ru"]
    components --> i18n
    apic --> client["client.ts<br/>address · token · errors"]
    client -->|"HTTP · SSE · WebSocket"| agent["Agent"]
```

- **One door to the agent.** Only `lib/api/client.ts` knows the address and the token.
- **Loaded when needed.** Home and the chats come with the window. The motion engine, the design workspace and the note editor load when they're opened.
- **No business rules.** The interface doesn't decide whether a step is allowed or a task may run. It shows what the agent says.
- **Three windows, one bundle.** The main window, the quick-ask box (`/quick`), and a small Markdown window (`/lite`).
- **Arabic is the source.** The Arabic text is the key, `en.ts` and `ru.ts` hold the translations, and a test fails when one is missing.

---

## 8. Main classes

A chat turn, and what it uses:

```mermaid
classDiagram
    class Tool {
        <<abstract>>
        +name
        +category
        +parameters
        +run(args) ToolResult
        +preview(args) str
    }
    class ToolRegistry {
        +register(tool)
        +get(name) Tool
        +schemas() list
    }
    class ResilientProvider {
        +inner
        +fallback
        +stream_chat(messages, tools)
        +complete(messages) str
    }
    class LlmProvider {
        +model
        +stream_chat(messages, tools)
        +complete(messages) str
    }
    class LoopCallbacks {
        +permit
        +on_text_delta
        +on_tool_call
        +on_tool_result
        +spend_gate
    }
    class ChatTurn {
        +prepare()
        +start()
        +subscribe()
        +stop()
    }
    ChatTurn --> ToolRegistry : offers
    ChatTurn --> LoopCallbacks : passes to the loop
    ChatTurn --> ResilientProvider : talks to
    ToolRegistry o-- Tool
    ResilientProvider o-- LlmProvider
    Tool <|-- ShellRunTool
    Tool <|-- WordWriteTool
```

Tasks, and the trackers:

```mermaid
classDiagram
    class TaskManager {
        +enqueue(task_id, working_dir, paths, depends_on)
        +cancel(task_id)
        +recover()
        +emit_event(task_id, type, payload)
        +await_permission(task_id, event_id)
        +resolve_permission(event_id, answer)
    }
    class Claim {
        +overlaps(other) bool
    }
    class Integration {
        <<abstract>>
        +spec
        +capabilities
        +verify() Account
        +list_issues()
        +get_issue(key) Issue
        +supports(capability) bool
    }
    TaskManager o-- Claim
    Integration <|-- JiraIntegration
    Integration <|-- LinearIntegration
    Integration <|-- GitHubIntegration
```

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

```mermaid
flowchart TD
    start(["Messages and tools"]) --> budget{"Within the<br/>spending cap?"}
    budget -- no --> capped(["Stopped: cap reached"])
    budget -- yes --> fit["Fit the request to<br/>the model's window"]
    fit --> ask["Send it, stream the reply"]
    ask --> cut{"Cut off<br/>midway?"}
    cut -- yes --> smaller["Ask for smaller pieces<br/>up to 3 times"] --> budget
    cut -- no --> calls{"Tool calls?"}
    calls -- no --> check{"Is the answer<br/>acceptable?"}
    check -- "no, up to twice" --> redo["Send back what's wrong"] --> budget
    check -- yes --> done(["Completed"])
    calls -- yes --> preview["Preview what it would change"]
    preview --> permit{"Allowed?"}
    permit -- no --> refused["Tell the model it was refused"]
    permit -- yes --> run["Run the tool"]
    refused --> result["Add the result to the messages"]
    run --> result
    result --> limit{"25 rounds<br/>reached?"}
    limit -- yes --> max(["Stopped: out of steps"])
    limit -- no --> budget
```

The 25 rounds are the default. When a chat reaches the limit, the reply says so and offers to carry on.

---

## 10. Permissions

Every tool declares a category, and belongs to a permission group the user can set to *auto*, *ask* or *deny* (`schemas/settings.py`).

```mermaid
flowchart TD
    call(["Tool call"]) --> ro{"read_only?"}
    ro -- yes --> allow(["Allow"])
    ro -- no --> mode{"The group's setting"}
    mode -- deny --> deny(["Refuse"])
    mode -- auto --> step{"Step-by-step task?"}
    step -- no --> allow
    mode -- ask --> sand{"A command, in the strict sandbox,<br/>with «run without asking» on?"}
    sand -- yes --> step
    step -- yes --> card
    sand -- no --> review{"Smart approvals on, and<br/>the reviewer says safe?"}
    review -- yes --> allow
    review -- no --> card["Show the card and wait"]
    card --> answer{"The user's answer"}
    answer -- allow --> allow
    answer -- "always allow" --> save["Set the group to auto"] --> allow
    answer -- refuse --> deny
```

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

```mermaid
sequenceDiagram
    actor U as User
    participant V as Interface
    participant C as ChatTurn
    participant L as Agent loop
    participant M as Model
    participant T as Tool
    U->>V: writes a message
    V->>C: POST …/messages
    C->>C: saves it, picks the model
    C-->>V: SSE: start
    C->>C: builds the context
    C->>L: runs the loop
    L->>M: request with the tools
    M-->>L: text, piece by piece
    L-->>V: SSE: text
    M-->>L: call filesystem_edit
    L->>T: preview
    T-->>L: the diff
    L-->>V: SSE: permission and diff
    U->>V: Allow
    V->>C: POST …/permissions/{id}
    L->>T: run
    T-->>L: result
    L-->>V: SSE: tool result
    L->>M: request with the result
    M-->>L: the final answer
    C->>C: saves reply, steps, cost
    C-->>V: SSE: done
```

- **A reply doesn't depend on the page.** It runs in the agent, and closing the page only stops the watching. A page that opens mid-reply gets every event from the beginning.
- **Long chats fold.** Older messages are summarised in the background. The summary stands in for them in what's sent; what's stored stays whole.
- **One reply at a time.** A second message to a chat that's still answering gets a 409.

---

## 12. Tasks

A task is a request that runs in the background, on its own transcript.

```mermaid
stateDiagram-v2
    [*] --> queued: created
    queued --> running: its files are free and its dependencies are done
    queued --> failed: a task it depends on failed
    queued --> cancelled: stopped by the user
    running --> planned: plan-first, the plan is written
    planned --> queued: plan approved
    planned --> cancelled: plan refused
    running --> completed: the work is done
    running --> failed: an error, or the app closed
    running --> cancelled: stopped by the user
    failed --> queued: resumed
    cancelled --> queued: resumed
    completed --> [*]
```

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

```mermaid
sequenceDiagram
    participant R as Task
    participant G as task_git
    participant W as Worktree
    participant P as The user's folder
    R->>G: prepare
    G->>P: snapshot, including what isn't committed
    G->>W: a worktree at that snapshot
    R->>W: edits files, runs commands
    R->>G: settle
    G->>W: records the result
    alt completed, and the changes fit
        G->>P: applies the patch
    else the changes don't fit
        G->>G: marks it conflict, for the user to decide
    else the task didn't complete
        G->>G: marks it pending, applies nothing
    end
    G->>W: removes the worktree
```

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

```mermaid
sequenceDiagram
    actor U as User
    participant T as Task
    participant I as Tracker
    participant G as Git host
    U->>T: start a task from an issue
    T->>I: move it to In Progress
    T->>T: does the work
    T->>T: commits it to rafiq/KEY-12-short-title
    T->>U: may I push it and open a pull request?
    U-->>T: yes
    T->>G: push the branch, open the pull request
    T->>I: comment with a summary and the link
    T->>I: log the time, move it to review
```

Each step is a setting of the account, and a failure on the tracker's side is written in the transcript without stopping the task.

A desktop app can't receive webhooks, so the agent asks each tracker every few minutes and slows down when the tracker tells it to (`core/issue_watch.py`).

---

## 15. The model layer

```mermaid
flowchart TD
    need["A chat or a task"] --> route{"Smart route on,<br/>and a simple question?"}
    route -- yes --> cheap["The cheap model"]
    route -- no --> picked["The chosen model"]
    cheap --> resolve["auth/resolve<br/>key or account"]
    picked --> resolve
    resolve --> budget{"Budget left?"}
    budget -- no --> stop(["Stops, and says so"])
    budget -- yes --> gate["Limit per key<br/>6 at once by default"]
    gate --> ask["Provider"]
    ask --> good(["Reply streams"])
    ask -- "busy or timed out" --> again["Wait, then try again<br/>3 tries in all"]
    again --> gate
    ask -- "still failing" --> fallback["The fallback model"]
```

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

```mermaid
flowchart LR
    files["Markdown and<br/>text files"] --> split["Cut at headings,<br/>about 1,200 characters"]
    split --> fts[("Word index<br/>FTS5")]
    split -->|"if turned on"| embed["Embeddings<br/>Ollama or a provider"]
    embed --> vec[("Vectors")]
```

**Answering**

```mermaid
flowchart LR
    q["Question"] --> grants["Folders this<br/>agent holds"]
    grants --> kw["Search by words"]
    grants --> sem["Search by meaning"]
    kw --> rrf["Reciprocal<br/>rank fusion"]
    sem --> rrf
    rrf --> top["Best 6<br/>passages"]
    top --> ans["Answer with<br/>citations"]
```

A passage's score is the sum, over the two lists, of `1 / (60 + rank)`. A passage high on either list comes out high, and the two kinds of score never have to be compared.

Citations carry the file and line range, so a click opens the passage. The reply is checked before it's accepted: if it used the knowledge base without citing it, the model is asked to redo it.

More in the README: [RAG / Agent Knowledge Bases](../README.md#rag--agent-knowledge-bases).

---

## 17. Video

The model never draws pixels. It writes a *scene*, a JSON description with layers, timing and 3D objects, and the engine in the window draws it.

```mermaid
flowchart TB
    model["Model"] -->|"changes to the scene"| tool["motion tools"]
    tool --> lint["Checks<br/>format · overlaps · timing"]
    lint -->|"problems"| model
    lint --> versions[("Scene versions")]
    versions --> engine["Engine in the window<br/>three.js · canvas · audio"]
    engine -->|"frames to look at"| model
    engine --> export["Encodes the video<br/>on the user's computer"]
    export --> file["MP4 file"]
```

The agent needs the window for anything that draws. It keeps a stream open to it: a request goes down, and the answer comes back by POST (`motion/bridge.py`). If no window is open, the tools use the checks Python can do alone.

---

## 18. Data model

The main database is `rafiq.db`, in SQLite. These are the main tables. A solid line is a foreign key in the database; a dashed line is an id kept by the application.

**Models and tasks**

```mermaid
erDiagram
    auth_accounts |o--o{ llm_models : "signs in"
    llm_models ||--o{ tasks : "runs"
    tasks ||--o{ task_events : "has steps"
    auth_accounts {
        string id PK
        string provider
        string label
        string secret_ref "name in the vault"
        string status
        datetime expires_at
    }
    llm_models {
        string id PK
        string name
        string provider
        string model_id
        string api_key_ref "name in the vault"
        string auth_method
        string account_id FK
        string fallback_model_id
        json options
    }
    tasks {
        string id PK
        string title
        string prompt
        string model_id FK
        string working_dir
        json paths "what it may change"
        json depends_on
        json git
        string mode
        string plan
        json issue
        string status
    }
    task_events {
        string id PK
        string task_id FK
        string type
        json payload
        datetime created_at
    }
```

**Chats.** `chats.model_id` names a row of `llm_models`. Tasks and designs carry a `workspace_id` too.

```mermaid
erDiagram
    chats ||--o{ chat_messages : "has"
    workspaces |o..o{ chats : "groups"
    workspaces {
        string id PK
        string name
        string instructions
        float daily_budget_usd
        json brand_kit
    }
    chats {
        string id PK
        string title
        string model_id
        string mode "chat, design or motion"
        string working_dir
        string summary
        string workspace_id
    }
    chat_messages {
        string id PK
        string chat_id FK
        string role
        string content
        json parts "steps and permission cards"
        json attachments
        json usage
    }
```

**Schedules and trackers.** `schedule_runs.task_id` names the task that was started.

```mermaid
erDiagram
    schedules ||..o{ schedule_runs : "started"
    integrations ||..o{ integration_actions : "recorded"
    integrations ||..o{ issue_notices : "noticed"
    schedules {
        string id PK
        string title
        string prompt
        string kind "timed, folder, clipboard or app"
        datetime next_run_at
        bool enabled
    }
    schedule_runs {
        string id PK
        string schedule_id
        string task_id
        string error
    }
    integrations {
        string id PK
        string provider
        json config
        string secret_ref "name in the vault"
        json settings
    }
    integration_actions {
        string id PK
        string integration_id
        string key
        string action
        json undo
        json source "who asked for it"
    }
    issue_notices {
        string id PK
        string integration_id
        string kind
        string key
        datetime read_at
    }
```

**Designs and videos.** Each one belongs to a chat, through `chat_id`.

```mermaid
erDiagram
    motion_projects ||..o{ motion_versions : "has"
    motion_projects ||..o{ motion_renders : "exported"
    motion_projects ||..o{ motion_assets : "uses"
    designs {
        string id PK
        string chat_id
        json files
        json identity
        string status
    }
    motion_projects {
        string id PK
        string chat_id
        json scene
        int version
    }
    motion_versions {
        string id PK
        string project_id
        int number
        json scene
        string author
    }
    motion_renders {
        string id PK
        string project_id
        string path
        string status
    }
    motion_assets {
        string id PK
        string project_id
        string kind
        string source
        string license
    }
```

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

```mermaid
flowchart TB
    subgraph outside["Not trusted"]
        web["Web pages · files · issues"]
        model["Model output"]
    end
    subgraph gate["The gate"]
        policy["Permission policy"]
        person(["The user"])
        sandbox["System sandbox"]
    end
    subgraph protected["Protected"]
        fs["Files"]
        sys["Programs and system"]
        ext["Accounts and trackers"]
        vault[("Vault")]
    end
    web --> model
    model -->|"asks for a tool"| policy
    policy <--> person
    policy --> fs
    policy --> sandbox --> sys
    policy --> ext
    vault -->|"read by the agent only,<br/>never sent to the interface"| ext
```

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

```mermaid
flowchart TB
    code["Code on GitHub"] --> ci["CI on every push<br/>lint · types · tests"]
    code --> agent["PyInstaller<br/>freezes the agent"]
    agent --> win["Windows installer<br/>built on the developer's PC"]
    agent --> mac["macOS app<br/>built by GitHub Actions"]
    win --> sign["Signed for the updater"]
    mac --> sign
    sign --> release["GitHub Release"]
    release --> stable["Stable channel<br/>latest.json"]
    release --> beta["Beta channel<br/>updates/beta.json"]
    stable --> user(["The app checks, verifies and installs"])
    beta --> user
```

### On the user's computer

```mermaid
flowchart TB
    subgraph pc["The user's computer"]
        subgraph install["Program folder"]
            exe["Rafiq.exe"]
            side["agent/<br/>frozen Python, nothing to install"]
            cmd["rafiq.cmd"]
        end
        subgraph data["Data folder"]
            dbs[("Databases")]
            skills["Skills · attachments"]
            info["agent.json<br/>while it runs"]
        end
        keychain[("System vault")]
    end
    exe --> side
    cmd --> side
    side --> dbs
    side --> skills
    side --> info
    side --> keychain
```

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
| Agent knowledge bases read Markdown and plain text | PDF and Office files |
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
