/**
 * What Rafiq remembers across chats. Every entry is visible here and can be switched off
 * or removed; the master switch stops both saving and recalling.
 */

import { memo, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { addMemory, clearMemories, deleteMemory, updateMemory } from "../../lib/api";
import { useCell } from "../../lib/cached";
import { memoriesCell } from "../../lib/lists";
import { useBatches } from "../../lib/batches";
import { notifyFailed } from "../../lib/toast";
import type { AppSettings, Memory } from "../../lib/types";
import { fieldDir } from "../../lib/bidi";
import { EmptyState, LoadFailed } from "../../components/ui";
import { PlusIcon } from "../../components/Icons";
import { SureButton } from "../../components/SureButton";
import { Section, Switch, ToggleRow } from "./controls";
import { t } from "../../i18n";
import { Skeleton } from "../../components/easy/skeleton";

type Persist = (next: AppSettings) => void;

interface RowActs {
  edit: (id: string | null) => void;
  toggle: (memory: Memory, enabled: boolean) => void;
  save: (memory: Memory, text: string) => void;
  remove: (id: string) => void;
}

const MemoryRow = memo(function MemoryRow({ memory: m, editing, acts }: { memory: Memory; editing: boolean; acts: RowActs }) {
  return (
    <li className="set-line set-memory" data-off={!m.enabled || undefined}>
      {editing ? (
        <MemoryEditor memory={m} acts={acts} />
      ) : (
        <button type="button" onClick={() => acts.edit(m.id)} title={t("عدّل")} className="set-words" dir="auto">
          {m.text}
        </button>
      )}
      <span className="set-note shrink-0">
        {m.kind === "preference" ? t("تفضيل") : m.kind === "project" ? t("مشروع") : t("معلومة")}
        {m.source_chat_id && (
          <>
            {" · "}
            <Link to={`/chat/${m.source_chat_id}`} className="hover:underline">
              {t("من محادثة")}
            </Link>
          </>
        )}
      </span>
      <div className="set-ctl">
        <SureButton className="tap" label={t("احذف")} onSure={() => acts.remove(m.id)} />
        <Switch checked={m.enabled} onChange={(v) => acts.toggle(m, v)} label={t("مفعّلة")} />
      </div>
    </li>
  );
});

/** Enter or leaving the field saves; Escape puts it back as it was. */
function MemoryEditor({ memory, acts }: { memory: Memory; acts: RowActs }) {
  const [text, setText] = useState(memory.text);
  const done = useRef(false);
  const finish = (save: boolean) => {
    if (done.current) return;
    done.current = true;
    if (save) acts.save(memory, text);
    else acts.edit(null);
  };
  return (
    <input
      autoFocus
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => finish(true)}
      onKeyDown={(e) => {
        if (e.key === "Enter") finish(true);
        if (e.key === "Escape") finish(false);
      }}
      aria-label={t("عدّل")}
      className="input min-w-0 flex-1"
      dir={fieldDir(text)}
    />
  );
}

export function MemorySettings({ settings, persist }: { settings: AppSettings; persist: Persist }) {
  const { data: memories, error, refresh } = useCell(memoriesCell);
  const { limit, end } = useBatches<HTMLLIElement>(memories?.length ?? 0);
  const [draft, setDraft] = useState("");
  const [editing, setEditing] = useState<string | null>(null);

  /** Shown at once; if the agent refuses, the list comes back as it is there, with the reason. */
  async function change(next: (list: Memory[]) => Memory[], send: () => Promise<unknown>, failed: string) {
    memoriesCell.set((list) => next(list ?? []));
    try {
      await send();
    } catch (e) {
      notifyFailed(failed, e);
      void refresh();
    }
  }

  async function add() {
    const text = draft.trim();
    if (!text) return;
    setDraft("");
    try {
      const saved = await addMemory(text);
      memoriesCell.set((list) => [saved, ...(list ?? []).filter((x) => x.id !== saved.id)]);
    } catch (e) {
      setDraft((now) => now || text); // what was typed isn't lost
      notifyFailed(t("ما قدرت أحفظها"), e);
    }
  }

  const actions: RowActs = {
    edit: setEditing,
    toggle: (m, enabled) => void change((list) => list.map((x) => (x.id === m.id ? { ...x, enabled } : x)), () => updateMemory(m.id, { enabled }), t("ما قدرت أحفظها")),
    save: (m, value) => {
      const text = value.trim();
      setEditing(null);
      if (!text || text === m.text) return;
      void change((list) => list.map((x) => (x.id === m.id ? { ...x, text } : x)), () => updateMemory(m.id, { text }), t("ما قدرت أحفظها"));
    },
    remove: (id) => void change((list) => list.filter((x) => x.id !== id), () => deleteMemory(id), t("ما قدرت أحذف")),
  };
  // One object for every row, so a row is drawn again only for its own changes.
  const latest = useRef(actions);
  useLayoutEffect(() => {
    latest.current = actions;
  });
  const acts = useMemo<RowActs>(
    () => ({
      edit: (id) => latest.current.edit(id),
      toggle: (m, on) => latest.current.toggle(m, on),
      save: (m, text) => latest.current.save(m, text),
      remove: (id) => latest.current.remove(id),
    }),
    [],
  );

  const enabled = settings.memory_enabled ?? true;

  return (
    <Section
      title={t("الذاكرة")}
      action={
        memories && memories.length > 0 ? (
          <SureButton className="tap" label={t("امسح كل الذاكرة")} ask={t("امسح كل الذاكرة")} onSure={() => void change(() => [], clearMemories, t("ما قدرت أحذف"))}>
            {t("امسح الكل")}
          </SureButton>
        ) : undefined
      }
    >
      <ToggleRow
        label={t("رفيق بيتذكّر بين المحادثات")}
        hint={t("لما تقول لرفيق «تذكّر إني…» بيحفظها هون، وبيشوفها بكل محادثة ومهمة جاية. كل حفظ بيمرّ من صلاحية «الذاكرة» فبتشوف شو رح ينحفظ قبل ما ينحفظ، وبتقدر تعدّل أو تحذف أي شي بأي وقت.")}
        checked={enabled}
        onChange={(memory_enabled) => persist({ ...settings, memory_enabled })}
      />

      <div className="set-field set-first">
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && void add()}
          className="input"
          placeholder={t("أضف شي بإيدك: «أفضّل الردود بالعربي الفصيح»")}
          aria-label={t("أضف")}
          dir={fieldDir(draft)}
        />
        <button type="button" className="tap tap-m tap-text tap-field" onClick={() => void add()} disabled={!draft.trim()}>
          <PlusIcon className="h-4 w-4" />
          {t("أضف")}
        </button>
      </div>

      {error && !memories ? (
        <LoadFailed text={t("ما قدرت أحمّل الذاكرة.")} error={error} onRetry={() => void refresh()} />
      ) : !memories ? (
        <Skeleton className="h-16 rounded-[10px]" />
      ) : memories.length === 0 ? (
        <EmptyState compact scene="thinking" text={t("ما في شي محفوظ بعد. بأي محادثة قله «تذكّر إنو…» وبيحفظها هون، وبيرجعلها بالمحادثات الجاية.")} />
      ) : (
        <ul className="set-lines">
          {memories.slice(0, limit).map((m) => (
            <MemoryRow key={m.id} memory={m} editing={editing === m.id} acts={acts} />
          ))}
          <li ref={end} aria-hidden />
        </ul>
      )}
    </Section>
  );
}
