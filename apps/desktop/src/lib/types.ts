export type Provider =
  | "anthropic"
  | "openai"
  | "gemini"
  | "deepseek"
  | "groq"
  | "mistral"
  | "xai"
  | "openrouter"
  | "azure"
  | "bedrock"
  | "vertex_ai"
  | "cerebras"
  | "fireworks_ai"
  | "together_ai"
  | "dashscope"
  | "moonshot"
  | "zai"
  | "lm_studio"
  | "ollama"
  | "custom"
  | "github_copilot"
  | "chatgpt"
  | "authai";

export interface LlmModel {
  id: string;
  name: string;
  provider: Provider;
  /** What it costs per million tokens (from the provider or the public price table). */
  price?: ModelPrice | null;
  model_id: string;
  base_url?: string | null;
  has_key: boolean;
  created_at: string;
  verify_ok: boolean | null;
  verify_error: string | null;
  /** Which guide explains the failed check (lib/guides.ts). */
  verify_kind?: string | null;
  verify_latency_ms: number | null;
  verified_at: string | null;
  supports_tools: boolean | null;
  /** "api_key" or "oauth" (signs in with a connected account). */
  auth_method: AuthMethod;
  account_id: string | null;
  /** Who the agent signs in as — a display name, never a token. */
  account_label: string | null;
  account_status: "connected" | "disconnected" | null;
  /** Another agent that takes over when this one's provider keeps failing. */
  fallback_model_id?: string | null;
  /** Non-secret provider settings (region, api_version, project…). */
  options?: Record<string, string>;
  /** Tools this model brings itself, so Rafiq doesn't offer a second one (e.g. web_fetch). */
  native_tools?: string[];
}

export type AuthMethod = "api_key" | "oauth";

/** A provider that supports signing in with an account. */
export interface AccountProvider {
  id: Provider;
  name: string;
  method: string;
  experimental: boolean;
  available: boolean;
  unavailable_reason: string | null;
}

export interface AuthAccount {
  id: string;
  provider: Provider;
  method: string;
  label: string;
  status: "connected" | "disconnected";
  created_at: string;
  verified_at: string | null;
  /** Names of the agents that sign in with this account. */
  used_by: string[];
}

export interface ConnectStart {
  flow_id: string;
  /** "device": type `user_code` at `verification_uri`. "browser": open it and approve. */
  kind: "device" | "browser";
  user_code: string;
  verification_uri: string;
  expires_in: number;
  interval: number;
}

/** AuthAI (experimental) settings. The app secret is write-only — only `has_secret` comes back. */
export interface AuthAIConfig {
  enabled: boolean;
  relay_url: string | null;
  has_secret: boolean;
}

export interface ConnectPoll {
  status: "pending" | "complete" | "expired" | "denied" | "error";
  message: string | null;
  account: AuthAccount | null;
  /** A guide to open (lib/guides.ts), e.g. Copilot isn't turned on for this account. */
  kind?: string | null;
}

/** What a model costs, in US dollars per million tokens. */
export interface ModelPrice {
  /** "paid": per-token prices. "free": runs on this machine. "subscription": part of a plan. */
  kind: "paid" | "free" | "subscription" | "unknown";
  input: number | null;
  output: number | null;
  cached_input?: number | null;
}

export interface DiscoveredModel {
  id: string;
  display_name: string;
  price?: ModelPrice | null;
}

export type TaskStatus = "queued" | "pending" | "running" | "planned" | "completed" | "failed" | "cancelled";

/** "auto" runs straight through; "plan" writes a plan and waits for approval; "step" asks
 *  before every write or command. */
export type TaskMode = "auto" | "plan" | "step";

export interface Attachment {
  id: string;
  name: string;
  mime: string;
  kind: "image" | "text" | "pdf" | "binary";
  size: number;
}

export interface TaskSummary {
  id: string;
  title: string;
  model_id: string;
  working_dir: string | null;
  attachments: Attachment[] | null;
  /** Who started it: a chat, a schedule, or a trigger (then `trigger` names the event). */
  origin: { chat_id?: string; schedule_id?: string; trigger?: string } | null;
  mode?: TaskMode;
  /** The plan the model wrote (plan mode), as approved. */
  plan?: string | null;
  workspace_id?: string | null;
  /** The tracker issue it works on (agent: core/issue_lifecycle.py). */
  issue?: TaskIssue | null;
  status: TaskStatus;
  needs_approval: boolean;
  /** Its changes in git (null when the folder isn't a repository). */
  changes?: ChangesState | null;
  /** Works in its own git worktree. */
  isolated?: boolean;
  created_at: string;
  /** Last time the task moved; once it stops running this is when it finished. */
  updated_at: string;
}

export interface TaskIssue {
  integration_id: string;
  provider: string;
  account?: string;
  key: string;
  url: string;
  title: string;
  branch?: string;
  commit?: string;
  pushed?: boolean;
  pr_url?: string;
}

export type ToolCategory = "read_only" | "write" | "exec";

export interface ToolCall {
  tool: string;
  category: ToolCategory;
  args: Record<string, unknown>;
  /** What the call would change — a diff for a file write — shown on the permission card. */
  preview?: string;
  /** What the smart-approvals reviewer said about it (agent core/reviewer.py). */
  review?: string;
}

export type TaskEvent =
  | { id: string; type: "message"; role: "agent"; text: string; created_at: string }
  | { id: string; type: "tool_call"; call: ToolCall; created_at: string }
  | { id: string; type: "tool_result"; tool: string; ok: boolean; output: string; created_at: string }
  | {
      id: string;
      type: "permission_request";
      call: ToolCall;
      resolution: Resolution;
      created_at: string;
    }
  | { id: string; type: "issue_update"; text: string; ok: boolean; created_at: string }
  /** Tools were left out so the task's model could read its instructions (core/fit.py). */
  | { id: string; type: "tools_trimmed"; text: string; created_at: string }
  | { id: string; type: "status"; status: TaskStatus; note?: string; created_at: string }
  | { id: string; type: "plan"; text: string; created_at: string }
  | { id: string; type: "plan_approved"; text: string; created_at: string }
  | { id: string; type: "resumed"; from: TaskStatus; created_at: string }
  | { id: string; type: "error"; message: string; kind?: string | null; provider?: string | null; created_at: string };

export interface TaskDetail extends TaskSummary {
  prompt: string;
  events: TaskEvent[];
  /** What its model calls have cost so far. */
  cost_usd?: number;
  tokens?: number;
}

export type ReplyLength = "short" | "balanced" | "detailed";
export type ReplyLanguage = "auto" | "ar" | "en" | "ru";

/** Per-chat generation settings — each field maps to a real knob on the request. */
export interface ReplySettings {
  /** Stop and ask once this chat has cost this much. null = Settings' cap, 0 = no cap. */
  cost_cap_usd?: number | null;
  length: ReplyLength;
  language: ReplyLanguage;
  temperature: number | null;
  tools: boolean;
  reasoning: boolean;
  reasoning_effort: "low" | "medium" | "high" | null;
  auto_summarize: boolean;
  /** Rafiq's search tool for this chat. null = decide by the model: one that searches the
   *  web itself uses its own; anything else gets Rafiq's. */
  web_search: boolean | null;
  /** The two heaviest tool groups. Off = their schemas are never sent. */
  mcp: boolean;
  browser: boolean;
  /** No tools, no thinking, a short answer — the cheapest a turn can be. */
  economy: boolean;
  /** Token saving. On: skills are named and the model reads the ones it wants. Off: every
   *  skill is described in the prompt, every message. */
  saver: boolean;
}

/** What one reply cost, as the agent counted it. */
export interface TurnUsage {
  /** Missing when the provider counted nothing. */
  prompt_tokens?: number;
  completion_tokens?: number;
  cached_tokens?: number;
  cost_usd?: number;
  /** How long the reply took from the question on, and whether the user stopped it. */
  seconds?: number;
  stopped?: boolean;
  /** How fast the model wrote this reply, and how long it took to start. */
  tokens_per_second?: number | null;
  first_token_seconds?: number | null;
  /** How much of the model's window the conversation filled after this reply. */
  context_tokens?: number | null;
  context_window?: number | null;
}

/** A chat that matched a search inside chats (agent core/search.py). */
export interface ChatSearchResult {
  chat_id: string;
  title: string;
  updated_at: string;
  pinned: boolean;
  title_match: boolean;
  /** Archived chats are still found; the list marks them. */
  archived: boolean;
  /** Messages in this chat containing every word of the search. */
  matches: number;
  /** The best matching message, cut around the match; `marks` are [start, end) in `text`. */
  snippet: { message_id: string; role: string; text: string; marks: [number, number][] } | null;
}

export interface ChatSummary {
  id: string;
  title: string;
  /** Set when archived: out of the list, still searchable, back on the next message. */
  archived_at?: string | null;
  model_id: string | null;
  working_dir: string | null;
  workspace_id?: string | null;
  settings: ReplySettings;
  summary: string | null;
  summary_until: string | null;
  pinned: boolean;
  message_count: number;
  /** A reply is being written right now — the chat page reattaches to it. */
  streaming?: boolean;
  created_at: string;
  updated_at: string;
}

export interface SummarizeResult {
  summary: string;
  summary_until: string;
  folded_messages: number;
  approx_tokens_before: number;
  approx_tokens_after: number;
}

/** "reviewed": the smart-approvals reviewer let it run without asking. */
export type Resolution = "pending" | "approved" | "denied" | "reviewed";

/** A file a step wrote. `loose`: the chat has no folder, so it's in Rafiq's documents. */
export interface MadeFile {
  dir: string;
  path: string;
  size: number;
  loose?: boolean;
}

/** A document the model wrote lately, still where it left it (agent api/home.py). */
export interface MadeDocument {
  id: string;
  dir: string;
  path: string;
  name: string;
  size: number;
  chat_id: string;
  chat_title: string;
  made_at: string;
  /** What wrote it and the beginning of what it was given: its first page is drawn from them. */
  tool: string;
  args: Record<string, unknown>;
}

export type ChatPart =
  | { kind: "text"; text: string }
  | { kind: "tool"; id: string; tool: string; args: Record<string, unknown>; ok?: boolean; output?: string; file?: MadeFile; /** Only while live: the chat has no folder. */ loose?: boolean }
  | { kind: "permission"; id: string; call: ToolCall; resolution: Resolution }
  | { kind: "task"; task_id: string; title: string }
  /** A design or a motion reel the model started from this chat. */
  | { kind: "studio"; studio: "design" | "motion"; id: string; chat_id: string; title: string }
  /** What each model on a council said, kept above its decision. */
  | { kind: "council"; chair: string; seats: CouncilSeat[] }
  /** The smart route sent this question to the cheap model. */
  | { kind: "routed"; from_id: string; from_name: string; to_id: string; to_name: string }
  /** Something the agent did to this reply worth knowing (tools left out to fit the window). */
  | { kind: "notice"; text: string; /** "continue": it stopped short; offer to go on. */ action?: "continue" }
  /** Passages the agent's knowledge base returned in this reply: the only IDs it may cite. */
  | { kind: "citations"; agent_id: string; items: CitationItem[]; sent_to: string | null; embedded_with: string | null; /** The provider whose model put the passages in order, when it isn't local. */ ranked_by?: string | null };

/** One passage of an agent's knowledge base (agent core/agent_knowledge.py). */
export interface CitationItem {
  id: string;
  source_id: string;
  source_name: string;
  rel_path: string;
  heading: string | null;
  line_start: number;
  line_end: number;
  /** In a PDF; then the lines are the page's. */
  page?: number | null;
}

/** A cited passage as the agent can still read it, with lines around it. */
export interface CitationDetail extends CitationItem {
  path: string;
  text: string;
  exists: boolean;
  context_start: number;
  context: string[];
}

export interface KnowledgeSource {
  id: string;
  path: string;
  name: string;
  status: "queued" | "indexing" | "ready" | "error";
  error: string | null;
  indexed_at: number | null;
  files: number;
  chunks: number;
  embedded: number;
  embed_key: string | null;
  /** PDF and Word files with no text to read (scanned pages, a password). */
  unread: number;
  /** Indexed before Rafiq could read PDF and Word files: worth refreshing. */
  outdated: boolean;
}

/** An agent's Knowledge section: its folders, and where their text may go. */
export interface KnowledgeBase {
  agent_id: string;
  sources: KnowledgeSource[];
  formats: string[];
  index_path: string;
  embedding: { mode: "off" | "ollama" | "agent"; provider: string | null; model: string | null; local: boolean; agent_name: string | null };
  /** The smarter order: which agent reads the best passages and orders them. */
  rerank: { mode: "off" | "self" | "agent"; agent_id: string | null; agent_name: string | null; provider: string | null; local: boolean };
  chat_provider: string;
  chat_local: boolean;
}

export interface KnowledgePlace {
  id: string;
  rel_path: string;
  heading: string | null;
  page: number | null;
  text: string;
}

/** One way of searching, over every question of a test. */
export interface KnowledgeVariant {
  key: "words" | "meaning" | "rerank";
  /** Questions whose passage was among the first k. */
  found: number;
  /** …and at the top. */
  first: number;
  /** The average of 1/place: 1 = always first. */
  mrr: number;
  ms: number;
}

export interface KnowledgeTestResult {
  k: number;
  questions: number;
  /** The same for two tests on the same questions. */
  set: string;
  in_use: KnowledgeVariant["key"];
  variants: KnowledgeVariant[];
  misses: { question: string; right: KnowledgePlace; got: KnowledgePlace | null; found_by: KnowledgeVariant["key"][] }[];
  rerank_failed: number;
  cost_usd: number;
  tokens: number;
  seconds: number;
  reader: string | null;
}

export interface KnowledgeTestRun {
  id: string;
  created: number;
  status: "done" | "error" | "stopped";
  error: string | null;
  result: KnowledgeTestResult | null;
}

export interface KnowledgeTestOverview {
  /** Questions kept from the last test whose passage is still there. */
  ready: number;
  counts: number[];
  running: { step: "questions" | "search"; done: number; total: number } | null;
  last: KnowledgeTestRun | null;
  before: KnowledgeTestRun | null;
  error: string | null;
  passages: number;
  /** Dollars by number of questions; null = the price isn't known. */
  estimate: { writing: Record<string, number | null>; reading: Record<string, number | null>; writer_kind: string; reader_kind: string };
}

export interface CouncilSeat {
  id: string;
  name: string;
  answer: string;
  critique: string;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  reasoning?: string | null;
  model_id?: string | null;
  parts?: ChatPart[] | null;
  attachments?: Attachment[] | null;
  /** When the user starred it; absent or null when it isn't. */
  bookmarked_at?: string | null;
  /** What the reply cost and how fast it came (replies saved since 0.6.0). */
  usage?: TurnUsage | null;
  created_at: string;
}

/** A starred message, anywhere — what Ctrl+K lists. */
export interface Bookmark {
  chat_id: string;
  chat_title: string;
  message_id: string;
  role: "user" | "assistant";
  excerpt: string;
  bookmarked_at: string;
  archived: boolean;
}

export interface ChatDetail extends ChatSummary {
  messages: ChatMessage[];
}

export interface IntegrationField {
  key: string;
  label: string;
  kind: "text" | "password" | "url";
  placeholder: string;
  required: boolean;
  help: string;
}

/** What a tracker can do beyond reading and commenting (agent: integrations/base.py). */
export type IntegrationCapability =
  | "search"
  | "create"
  | "update"
  | "subtasks"
  | "link"
  | "attach"
  | "worklog"
  | "dev"
  | "comment_edit"
  | "mentions"
  | "reviews"
  | "sprint"
  | "projects"
  | "users"
  | "pull_request";

export interface IntegrationProvider {
  id: string;
  name: string;
  icon: string;
  color: string;
  docs_url: string;
  token_url: string;
  blurb: string;
  scopes: string;
  group: "tracker" | "git";
  secret_field: string;
  capabilities: IntegrationCapability[];
  fields: IntegrationField[];
}

export interface Lifecycle {
  on_start: "none" | "in_progress";
  on_finish: "none" | "review" | "done";
  comment_plan: boolean;
  comment_summary: boolean;
  log_work: boolean;
  branch: boolean;
  publish: "none" | "commit" | "push" | "pull_request";
  review_status: string;
}

export interface WatchSettings {
  enabled: boolean;
  every_minutes: number;
  kinds: NoticeKind[];
  desktop: boolean;
}

export interface IssueRule {
  id: string;
  enabled: boolean;
  label: string | null;
  project: string | null;
  contains: string | null;
  action: "task" | "plan" | "notify";
  note: string | null;
}

export interface SavedView {
  id: string;
  name: string;
  query: string;
  kind: "search" | "sprint" | "reviews" | "mentions";
}

export interface IntegrationSettings {
  read_only: boolean;
  lifecycle: Lifecycle;
  watch: WatchSettings;
  project_map: Record<string, string>;
  rules: IssueRule[];
  views: SavedView[];
}

export interface IntegrationAccount {
  id: string;
  provider: string;
  name: string;
  config: Record<string, string>;
  account_label: string | null;
  verify_ok: boolean | null;
  verify_error: string | null;
  verified_at: string | null;
  created_at: string;
  settings: IntegrationSettings;
  capabilities: IntegrationCapability[];
  last_check: string | null;
  watch_error: string | null;
}

export interface TrackerIssue {
  integration_id: string;
  integration_name: string;
  provider: string;
  key: string;
  title: string;
  url: string;
  status: string;
  status_category: "todo" | "in_progress" | "done" | null;
  project: string | null;
  updated_at: string | null;
  created_at: string | null;
  description: string | null;
  priority: string | null;
  issue_type: string | null;
  assignee: string | null;
  reporter: string | null;
  labels: string[];
  due_date: string | null;
  parent: string | null;
  milestone: string | null;
  estimate: string | null;
  comment_count: number | null;
  attachments: { name: string; url: string; size?: number | null; mime?: string | null }[];
  subtasks: string[];
  links: { kind: string; key: string; title?: string }[];
  kind: "issue" | "pull_request";
  project_key: string | null;
}

/** A state an issue can move to, as the tracker reports it. */
export interface StatusOption {
  id: string;
  name: string;
  category: "todo" | "in_progress" | "done" | null;
}

export interface IssueComment {
  author: string;
  body: string;
  created_at: string | null;
  id: string | null;
  mine: boolean;
}

export interface DevLink {
  kind: "pull_request" | "branch" | "commit" | "link";
  title: string;
  url: string;
  state: string | null;
}

export interface LinkedTask {
  id: string;
  title: string;
  status: TaskStatus;
  created_at: string;
  branch: string | null;
  pr_url: string | null;
}

export interface TrackerIssueDetail extends TrackerIssue {
  comments: IssueComment[];
  comments_error: string | null;
  dev: DevLink[];
  tasks: LinkedTask[];
}

export interface IssueMeta {
  issue_types: { id: string; name: string; subtask: boolean }[];
  people: { id: string; name: string; handle: string | null }[];
  labels: string[];
  priorities: string[];
}

export interface IssueProject {
  id: string;
  key: string;
  name: string;
  url: string | null;
}

/** One change Rafiq made on a tracker. */
export interface IntegrationAction {
  id: string;
  integration_id: string;
  provider: string;
  key: string;
  action: string;
  summary: string;
  url: string | null;
  can_undo: boolean;
  undone_at: string | null;
  source: { chat_id?: string; task_id?: string; by?: string } | null;
  created_at: string;
}

export type NoticeKind = "assigned" | "mention" | "review" | "comment" | "status" | "update";

export interface IssueNotice {
  id: string;
  integration_id: string;
  kind: NoticeKind;
  key: string;
  title: string;
  url: string | null;
  actor: string | null;
  text: string | null;
  happened_at: string | null;
  read_at: string | null;
  created_at: string;
}

export type ChannelKind = "slack" | "teams" | "discord";
export type ChannelEvent = "assigned" | "mention" | "review" | "comment" | "status" | "task_done" | "report";

export interface NotifyChannel {
  id: string;
  kind: ChannelKind;
  name: string;
  events: ChannelEvent[];
  created_at: string;
}

export interface BulkResult {
  key: string;
  ok: boolean;
  message: string;
}

export interface DeviceSignIn {
  flow_id: string;
  user_code: string;
  verification_uri: string;
  verification_uri_complete: string | null;
  interval: number;
  expires_in: number;
}

export interface WorkspaceFile {
  path: string;
  name: string;
  size: number;
  depth: number;
}

export type PermissionMode = "auto" | "ask" | "deny";

export type PermissionKey =
  | "filesystem_write"
  | "shell"
  | "process"
  | "browser_navigate"
  | "desktop_control"
  | "issue_write"
  | "mcp"
  | "memory"
  | "motion"
  | "media"
  | "task_create"
  | "git_publish"
  | "notify_send"
  | "notes_new"
  | "notes";

export type WebSearchProvider = "none" | "brave" | "tavily" | "searxng";

/** One of the user's own buttons in the quick box: `prompt` says what to do with the text. */
export interface QuickAction {
  id: string;
  label: string;
  prompt: string;
}

export interface AppSettings {
  permissions: Record<PermissionKey, PermissionMode>;
  /** The first-run welcome was finished or skipped. */
  onboarded?: boolean;
  /** Which updates are offered: stable releases only, or beta builds too. */
  update_channel?: "stable" | "beta";
  desktop_control_enabled: boolean;
  /** How many tasks may run at once (1–100); tasks editing the same files still take turns. */
  max_parallel_tasks: number;
  /** Requests to one provider credential in flight at once (the rest wait instead of hitting 429s). */
  provider_concurrency: number;
  /** Tasks on a git repository each work in their own worktree. */
  task_isolation: boolean;
  /** How the system boxes in the commands the model runs: off, the whole tree stops together, or writes only inside the folder. */
  shell_sandbox?: "off" | "contained" | "strict";
  /** With strict on, commands run without the permission card. */
  sandbox_auto_approve?: boolean;
  /** Scanned PDFs in the knowledge folders are read by the vision model. */
  knowledge_ocr?: boolean;
  /** Embeddings for agents' knowledge bases: off (words only), Ollama here, or an agent's provider. */
  rag_embedding?: "off" | "ollama" | "agent";
  rag_embedding_agent_id?: string | null;
  rag_embedding_model?: string | null;
  /** A model puts the best passages in order before the agent answers from them. */
  rag_rerank?: "off" | "self" | "agent";
  rag_rerank_agent_id?: string | null;
  /** A reviewer model clears steps that plainly serve the request; the rest still ask. */
  smart_approvals?: boolean;
  /** The reviewer (null = the helper model, else the cheap one, else the chat's own). */
  reviewer_model_id?: string | null;
  /** Which agent runs the tasks a chat opens (null = the chat's own). */
  task_model_id: string | null;
  /** Which agent does Rafiq's own chores — summaries, commit messages (null = the chat's). */
  helper_model_id: string | null;
  web_search_provider: WebSearchProvider;
  searxng_url: string | null;
  /** The browser tool opens a visible window (off = headless). */
  browser_visible: boolean;
  /** Closing the window keeps Rafiq running in the tray. */
  run_in_background: boolean;
  /** Stop calling providers once this much is spent today / this month (0 = no limit). */
  daily_budget_usd: number;
  monthly_budget_usd: number;
  /** The speech-to-text model the composer's microphone uses. */
  transcribe_model: string;
  /** Who turns speech into text: "auto" = the first OpenAI/Groq/Azure model, else ElevenLabs. */
  listen_provider?: "auto" | "openai" | "groq" | "azure" | "elevenlabs";
  /** Rafiq may remember things across chats (each save still goes through the "memory" permission). */
  memory_enabled: boolean;
  /** What a new chat's "save tokens" starts at; each chat can still flip its own copy. */
  token_saver: boolean;
  /** The global shortcut for the quick-ask box ("Ctrl+Shift+Space"); null = off. */
  quick_ask_shortcut: string | null;
  /** The shortcut also brings the text selected in the program in front. */
  quick_ask_selection: boolean;
  /** The global shortcut for "ask about my screen" ("Ctrl+Alt+S"); null = off. */
  screen_ask_shortcut?: string | null;
  /** The user's own actions in the quick box, next to the built-in ones. */
  quick_actions: QuickAction[];
  /** The app's brand kit — read only here; it's saved through /motion/kit, which checks it. */
  brand_kit?: Record<string, unknown> | null;
  /** A model that can see, to describe frames for chat models that can't (null = none). */
  vision_model_id: string | null;
  /** Who reads the voice-overs in motion projects. */
  tts_provider: "none" | "openai" | "elevenlabs" | "azure" | "local";
  tts_voice: string | null;
  /** Who reads chat replies out loud: Windows' own voices ("system") or a provider. */
  speak_provider?: "system" | "openai" | "elevenlabs" | "azure" | "local";
  speak_voice?: string | null;
  /** Rafiq keeps an index of what's inside the user's files, for search by what they say. */
  file_search_enabled?: boolean;
  /** The folders it covers; empty = Documents, Desktop and Downloads. */
  file_search_dirs?: string[];
  /** The folders replies can answer from, with the file and page. */
  knowledge_dirs?: string[];
  /** Simple questions go to `cheap_model_id`. */
  smart_route?: boolean;
  cheap_model_id?: string | null;
  /** Stop and ask once one task or chat has cost this much (0 = no cap). */
  task_cost_cap_usd?: number;
  chat_cost_cap_usd?: number;
  /** A short spoken show about the day, written at `radio_time`. */
  radio_enabled?: boolean;
  radio_time?: string;
  radio_topics?: string | null;
  /** Rafiq notices what the user keeps doing and offers to do it. */
  notice_patterns?: boolean;
  /** Where the notes are kept; null = Documents/Rafiq/notes. */
  notes_dir?: string | null;
  notes_pinned?: string[];
}

/** What a backup holds, read from its manifest (see agent core/backup.py). */
export interface BackupCounts {
  chats: number;
  messages: number;
  tasks: number;
  models: number;
  memories: number;
  skills: number;
  attachments: number;
}

export interface BackupManifest {
  version: string;
  created_at: string;
  counts: BackupCounts;
}

export interface BackupSaved {
  path: string;
  manifest: BackupManifest;
}

export interface RestoreResult {
  manifest: BackupManifest;
  /** Where the data that was replaced went — restoring it undoes the restore. */
  safety_copy: string;
  /** Models and connections whose key this computer doesn't have (backups carry no secrets). */
  missing_secrets: number;
}

/** Something the user asked Rafiq to remember — shown to every chat and task. */
export interface Memory {
  id: string;
  text: string;
  kind: string;
  source_chat_id: string | null;
  enabled: boolean;
  created_at: string;
}

/** A project: its folder, preferred model and standing instructions. */
export interface Workspace {
  id: string;
  name: string;
  working_dir: string | null;
  model_id: string | null;
  instructions: string | null;
  color: string | null;
  /** What it may spend on models in a day (USD); null = no limit of its own. */
  daily_budget_usd?: number | null;
  /** Spent today by its chats and tasks. */
  today_usd?: number;
  created_at: string;
  chats: number;
  tasks: number;
  designs: number;
}

export type WorkspaceInput = Pick<Workspace, "name" | "working_dir" | "model_id" | "instructions" | "color" | "daily_budget_usd">;

export interface CatalogTemplate {
  name: string;
  prompt: string;
  tags: string[];
}

export interface McpRequirements {
  node: boolean;
  npx: boolean;
  uvx: boolean;
  python: boolean;
  docker: boolean;
}

export interface CommitDescription {
  commit_message: string;
  pr_title: string;
  pr_body: string;
}

export interface UsageByModel {
  model_ref: string | null;
  name: string;
  calls: number;
  prompt_tokens: number;
  completion_tokens: number;
  cached_tokens: number;
  cost_usd: number;
}

/** A chat or task that made model calls in a period — what a usage export can be narrowed to. */
export interface UsageSource {
  kind: "chat" | "task";
  id: string;
  title: string;
  calls: number;
  cost_usd: number;
}

export interface UsageSummary {
  days: number;
  today_usd: number;
  month_usd: number;
  daily_budget_usd: number;
  monthly_budget_usd: number;
  total_usd: number;
  total_tokens: number;
  by_model: UsageByModel[];
  by_day: { date: string; cost_usd: number; tokens: number }[];
  /** Today's spending of each workspace against its own daily limit. */
  by_workspace?: { id: string; name: string; color: string | null; today_usd: number; daily_budget_usd: number | null }[];
}

/** The bug report — see the agent's api/insights.py; carries nothing secret. */
/** A log file the agent can show: its own, or one MCP server's. */
export interface LogInfo {
  id: string;
  name: string;
  kind: "agent" | "mcp";
  size: number;
  modified: string;
}

/** The tail of a log, already scrubbed of secrets by the agent. */
export interface LogOut extends LogInfo {
  text: string;
  lines: number;
  /** Older lines exist that weren't sent. */
  truncated: boolean;
  path: string;
}

export interface Diagnostics {
  generated_at: string;
  version: string;
  python: string;
  platform: string;
  frozen: boolean;
  settings: Record<string, unknown>;
  models: Record<string, unknown>[];
  mcp_servers: Record<string, unknown>[];
  counts: Record<string, number>;
  recent_failures: Record<string, unknown>[];
  usage: Record<string, number>;
}

export interface WebSearchKeys {
  brave: boolean;
  tavily: boolean;
}

/** A task's changes in git — see the agent's core/task_git.py. */
export type ChangesState = "running" | "applied" | "pending" | "conflict" | "reverted" | "empty" | "error";

export interface ChangedFile {
  path: string;
  status: "added" | "modified" | "deleted" | "renamed";
  additions: number;
  deletions: number;
  binary: boolean;
}

export interface TaskChanges {
  available: boolean;
  mode: "worktree" | "inplace" | "none" | null;
  state: ChangesState | null;
  error: string | null;
  files: ChangedFile[];
  diff: string;
  truncated: boolean;
}

/** A saved prompt: text the user keeps retyping, with `{{name}}` for the parts that change. */
export interface SavedPrompt {
  id: string;
  title: string;
  body: string;
  variables: string[];
  uses: number;
  last_used_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface TaskTemplate {
  id: string;
  name: string;
  prompt: string;
  model_id: string | null;
  working_dir: string | null;
  created_at: string;
}

export type ScheduleKind = "interval" | "daily" | "weekly" | EventKind;
/** Triggers: a new file in a folder, copied text, a program opening. */
export type EventKind = "folder" | "clipboard" | "app";
/** Which copied text starts a clipboard trigger. */
export type ClipFilter = "any" | "latin" | "arabic" | "link";

export interface ScheduleInput {
  title: string;
  prompt: string;
  model_id: string;
  working_dir: string | null;
  kind: ScheduleKind;
  every_minutes: number | null;
  at_time: string | null;
  /** 0 = Monday … 6 = Sunday */
  weekdays: number[] | null;
  /** Triggers: the folder or program watched. */
  watch?: string | null;
  /** Triggers: file patterns ("*.pdf, *.jpg"), or which copied text (ClipFilter). */
  watch_filter?: string | null;
  enabled: boolean;
}

export interface Schedule extends ScheduleInput {
  id: string;
  next_run_at: string | null;
  last_run_at: string | null;
  last_task_id: string | null;
  created_at: string;
  /** How the latest runs ended, newest first. */
  recent?: ScheduleRunStatus[];
}

/** A task status, or what happened instead of a task. */
export type ScheduleRunStatus = TaskStatus | "not_started" | "deleted";

/** One run of a schedule and how it went. */
export interface ScheduleRun {
  id: string;
  trigger: "schedule" | "manual" | EventKind;
  started_at: string;
  task_id: string | null;
  status: ScheduleRunStatus;
  finished_at: string | null;
  duration_seconds: number | null;
  /** The start of the task's last report, for a finished run. */
  summary: string | null;
  /** Why it failed, or why it never started. */
  error: string | null;
  cost_usd: number;
}

export interface McpServerInput {
  name: string;
  transport: "stdio" | "http";
  command: string | null;
  args: string[];
  url: string | null;
  /** Secret values. On update an empty value keeps the saved one; a key left out is removed. */
  env: Record<string, string>;
  headers: Record<string, string>;
  enabled: boolean;
  /** "oauth": the user signs in through the browser; tokens stay in the credential store. */
  auth: "none" | "oauth";
  /** Catalogue entry it was made from (lib/mcpCatalog.ts); null for a custom server. */
  preset: string | null;
}

export interface McpConnectResult {
  /** The page to open for an OAuth sign-in; absent when already connected. */
  authorize_url: string | null;
  connected: boolean;
  error: string | null;
}

export interface McpServer {
  id: string;
  name: string;
  transport: "stdio" | "http";
  command: string | null;
  args: string[];
  url: string | null;
  enabled: boolean;
  /** Names of the saved secrets — never their values. */
  secret_keys: string[];
  auth: "none" | "oauth";
  preset: string | null;
  /** OAuth servers: the browser step is done. */
  authorized: boolean;
  /** What its tools may do without asking; unset parts follow the global "mcp" permission. */
  permissions: McpPermissions;
  status: { connected: boolean; tools: string[]; tool_details?: McpToolInfo[]; error: string | null };
}

export interface McpPermissions {
  read?: PermissionMode | null;
  write?: PermissionMode | null;
  /** Per tool, by the server's own tool name; beats read/write. */
  tools: Record<string, PermissionMode>;
}

export interface McpToolInfo {
  name: string;
  title?: string | null;
  description: string;
  /** The server marks it as only reading (MCP `readOnlyHint`). */
  read_only: boolean;
}

export interface InitQuestion {
  id: string;
  label: string;
  kind: "text" | "choice" | "multi";
  options?: string[];
  placeholder?: string;
  required: boolean;
}

export type DesignStatus = "draft" | "ready" | "handed_off";

/** The roles of a visual identity's palette (core/identity.py). */
export type IdentityRole = "background" | "surface" | "ink" | "muted" | "line" | "primary" | "onPrimary" | "accent";

/** A visual identity the user builds before a design starts; the model uses exactly it. */
export interface IdentityData {
  name: string;
  style: string;
  theme: "light" | "dark" | "both";
  colors: Record<IdentityRole, string>;
  /** The dark palette, when the theme is both. */
  dark?: Record<IdentityRole, string>;
  fonts: { display: string; body: string; latin: string };
  radius: "sharp" | "soft" | "round";
  shadow: "none" | "soft" | "hard";
  density: "airy" | "balanced" | "compact";
  motion: "calm" | "medium" | "cinematic";
  logo: string;
  voice: string;
}

export interface DesignIdentity {
  id: string;
  name: string;
  data: IdentityData;
  workspace_id: string | null;
  updated_at: string;
}

/** A Google Font the builder offers: its class and whether it has Arabic. */
export interface FontEntry {
  name: string;
  class: "sans" | "serif" | "display" | "handwriting" | "mono";
  arabic: boolean;
}

export interface IdentityOptions {
  styles: { key: string; label: string; preset: Omit<IdentityData, "name" | "logo" | "voice"> }[];
  /** Every font, Arabic ones first; any of them fits any slot. */
  fonts: FontEntry[];
  /** The weights each font family really has. */
  weights: Record<string, string>;
  roles: IdentityRole[];
}

/** An identity the model proposed from designs the user likes, for the builder to open. */
export interface IdentityProposal {
  data: IdentityData;
  /** What it took from which reference, in the user's language. */
  why: string;
  references: { label: string; ok: boolean; error: string }[];
}

export interface DesignSummary {
  id: string;
  title: string;
  chat_id: string;
  model_id: string | null;
  working_dir: string | null;
  status: DesignStatus;
  has_preview: boolean;
  /** An app board (listed apart from sites). */
  board?: boolean;
  workspace_id?: string | null;
  created_at: string;
  updated_at: string;
}

/** One document of a design. A design usually has one; a model that answers with a second
 *  screen adds another, and the preview lets you switch between them. */
export interface DesignFile {
  name: string;
  html: string;
  /** Where it was written on disk, when the design has a folder. */
  path: string | null;
}

/** Something the design preview can open: a document from the conversation, or an HTML
 *  file sitting in the design's folder. */
export interface DesignDocument {
  name: string;
  source: "chat" | "folder";
  path: string | null;
  size: number | null;
}

/** One version of one design document — which reply wrote it, and how much it changed. */
/** One of the variants of a page, on an art direction of its own. */
export interface DesignVariant {
  key: string;
  name: string;
  document: string;
}

export interface DesignVersion {
  id: string;
  document: string;
  /** 1 for the document's first version, counting up. */
  number: number;
  message_id: string;
  created_at: string;
  lines: number;
  /** Lines added and removed since the document's previous version. */
  added: number;
  removed: number;
  /** The first line of what the model said with it. */
  summary: string;
}

export type DiffRun =
  | { kind: "same" | "add" | "del"; lines: string[]; start: number }
  | { kind: "skip"; count: number };

export interface DesignDiff {
  a: DesignVersion;
  b: DesignVersion;
  added: number;
  removed: number;
  runs: DiffRun[];
}

export interface Design {
  /** First message of the design chat; sent automatically while that chat is empty. */
  kickoff: string;
  id: string;
  title: string;
  brief: Record<string, string | string[]> | null;
  /** The identity the user built for this design. */
  identity?: IdentityData | null;
  spec: string | null;
  preview_html: string | null;
  /** Every document, oldest first; the preview opens on the one the model touched last. */
  files: DesignFile[];
  chat_id: string;
  model_id: string | null;
  working_dir: string | null;
  /** Where the latest preview was written on disk, when a folder is set. */
  saved_path: string | null;
  status: DesignStatus;
  /** Its chat is replying right now (the model is working on it). */
  working?: boolean;
  /** An app's screens, shown as a board of phone frames. */
  board?: boolean;
  /** Variants asked for and not chosen between yet, each a document of its own. */
  variants?: DesignVariant[];
  /** Whether the design can ask for variants (a site, not an app or a dashboard). */
  can_vary?: boolean;
  created_at: string;
  updated_at: string;
}

export interface HandoffResult {
  message: string;
  chat_id: string | null;
  task_id: string | null;
}

/** A slash command a skill adds to the composer. */
export interface SkillCommand {
  name: string;
  description: string;
  prompt: string;
}

export interface AgentSkill {
  name: string;
  description: string;
  source: "bundled" | "user";
  files: string[];
  commands: SkillCommand[];
}

/** One problem the skill check found; `line` is 1-based in SKILL.md when known. */
export interface SkillIssue {
  message: string;
  line: number | null;
}

/** What the agent made of a SKILL.md, before it's saved. Errors block saving. */
export interface SkillCheck {
  ok: boolean;
  name: string;
  description: string;
  commands: { name: string; description: string }[];
  errors: SkillIssue[];
  warnings: SkillIssue[];
  size: number;
}

/** A file inside a skill folder: SKILL.md, a reference .md, or commands/<name>.md. */
export interface SkillFile {
  path: string;
  size: number;
}

export interface SkillInstallResult {
  skills: AgentSkill[];
  /** Every "/command" the install brought. */
  commands: string[];
}
