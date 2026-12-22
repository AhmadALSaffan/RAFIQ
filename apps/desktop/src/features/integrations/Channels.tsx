/** Team channels — Slack, Teams, Discord incoming webhooks — and what goes to each. */

import { useEffect, useState } from "react";
import { addChannel, editChannel, listChannels, removeChannel, testChannel } from "../../lib/api";
import type { ChannelEvent, ChannelKind, NotifyChannel } from "../../lib/types";
import { Button, ErrorText, Field, Reveal, LoadFailed } from "../../components/ui";
import { PlusIcon, SpinnerIcon } from "../../components/Icons";
import { SureButton } from "../../components/SureButton";
import { Row, Section } from "../settings/controls";
import { BrandMark } from "../../components/BrandMark";
import { notify, notifyFailed } from "../../lib/toast";
import { t } from "../../i18n";

const KIND_NAME: Record<ChannelKind, string> = { slack: "Slack", teams: "Microsoft Teams", discord: "Discord" };
const KIND_HELP: Record<ChannelKind, string> = {
  slack: t("Slack ← Apps ← Incoming Webhooks ← Add to Slack، واختار القناة"),
  teams: t("Teams ← القناة ← Workflows ← «Post to a channel when a webhook request is received»"),
  discord: t("Discord ← إعدادات القناة ← Integrations ← Webhooks ← New Webhook"),
};
export const EVENT_LABEL: Record<ChannelEvent, string> = {
  assigned: t("مهمة انسندت"),
  mention: t("منشن"),
  review: t("طلب مراجعة"),
  comment: t("تعليق"),
  status: t("تغيير حالة"),
  task_done: t("تاسك خلص"),
  report: t("ملخصات وتقارير"),
};
const EVENTS = Object.keys(EVENT_LABEL) as ChannelEvent[];

export function Channels() {
  const [channels, setChannels] = useState<NotifyChannel[]>([]);
  const [adding, setAdding] = useState(false);

  const [error, setError] = useState<Error | null>(null);
  const load = () => {
    setError(null);
    listChannels().then(setChannels).catch(setError);
  };
  useEffect(load, []);

  return (
    <Section
      title={t("قنوات الفريق")}
      action={
        !adding && (
          <button type="button" className="tap tap-text tap-field" onClick={() => setAdding(true)}>
            <PlusIcon className="h-4 w-4" />
            {t("قناة")}
          </button>
        )
      }
    >
      <p className="set-note !pt-0">{t("رفيق بيبعت التنبيهات والملخصات لـ Slack أو Teams أو Discord — والموديل كمان فيه يبعت (بموافقتك).")}</p>
      <Reveal open={adding}>
        <ChannelForm
          onDone={(c) => {
            setChannels((prev) => [...prev, c]);
            setAdding(false);
          }}
          onCancel={() => setAdding(false)}
        />
      </Reveal>
      {error && <LoadFailed text={t("ما قدرت أحمّل القنوات.")} error={error} onRetry={load} />}
      {channels.map((channel) => (
        <ChannelRow
          key={channel.id}
          channel={channel}
          onChange={(next) => setChannels((prev) => prev.map((c) => (c.id === next.id ? next : c)))}
          onRemove={() => setChannels((prev) => prev.filter((c) => c.id !== channel.id))}
        />
      ))}
    </Section>
  );
}

function EventPicker({ value, onChange }: { value: ChannelEvent[]; onChange: (v: ChannelEvent[]) => void }) {
  return (
    <div className="answers">
      {EVENTS.map((event) => {
        const on = value.includes(event);
        return (
          <button
            key={event}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(on ? value.filter((e) => e !== event) : [...value, event])}
            className="answer"
          >
            {EVENT_LABEL[event]}
          </button>
        );
      })}
    </div>
  );
}

function ChannelForm({ onDone, onCancel }: { onDone: (c: NotifyChannel) => void; onCancel: () => void }) {
  const [kind, setKind] = useState<ChannelKind>("slack");
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [events, setEvents] = useState<ChannelEvent[]>(["mention", "review", "task_done"]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      onDone(await addChannel({ kind, name: name.trim() || KIND_NAME[kind], url: url.trim(), events }));
    } catch (err) {
      setError(err instanceof Error ? err.message : t("ما انحفظت"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save} className="flex flex-col gap-3 py-1">
      <div className="answers">
        {(Object.keys(KIND_NAME) as ChannelKind[]).map((k) => (
          <button
            key={k}
            type="button"
            onClick={() => setKind(k)}
            aria-pressed={kind === k}
            className="answer flex items-center gap-2"
          >
            <BrandMark provider={k} className="h-3.5 w-3.5" />
            {KIND_NAME[k]}
          </button>
        ))}
      </div>
      <Field label={t("رابط الـ webhook")} hint={KIND_HELP[kind]}>
        <input className="input font-mono" dir="ltr" type="password" value={url} onChange={(e) => setUrl(e.target.value)} autoComplete="off" />
      </Field>
      <Field label={t("الاسم")}>
        <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder={`#${t("الفريق")}`} />
      </Field>
      <div>
        <p className="mb-1.5 text-xs" style={{ color: "var(--color-ink-muted)" }}>{t("شو يوصل لهون")}</p>
        <EventPicker value={events} onChange={setEvents} />
      </div>
      <p className="text-xs" style={{ color: "var(--color-ink-muted)" }}>{t("الرابط بينحفظ بخزنة ويندوز — أي حدا معه الرابط بيقدر يكتب بالقناة.")}</p>
      <ErrorText message={error} />
      <div className="flex gap-2">
        <Button type="submit" disabled={saving || !url.trim()}>
          {saving && <SpinnerIcon className="h-4 w-4" />}
          {t("احفظ")}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          {t("إلغاء")}
        </Button>
      </div>
    </form>
  );
}

function ChannelRow({ channel, onChange, onRemove }: { channel: NotifyChannel; onChange: (c: NotifyChannel) => void; onRemove: () => void }) {
  const [testing, setTesting] = useState(false);

  async function setEvents(events: ChannelEvent[]) {
    onChange(await editChannel(channel.id, { kind: channel.kind, name: channel.name, events }));
  }

  return (
    <Row
      label={
        <span className="flex items-center gap-2.5">
          <BrandMark provider={channel.kind} className="h-[18px] w-[18px] shrink-0" />
          <bdi className="truncate">{channel.name}</bdi>
        </span>
      }
      hint={KIND_NAME[channel.kind]}
      below={
        <div className="pt-1.5">
          <EventPicker value={channel.events} onChange={(events) => void setEvents(events)} />
        </div>
      }
    >
      <button
        type="button"
        className="tap tap-text"
        disabled={testing}
        onClick={async () => {
          setTesting(true);
          try {
            await testChannel(channel.id);
            notify({ type: "success", title: t("انبعتت رسالة تجربة لـ {0}", { 0: channel.name }) });
          } catch (err) {
            notify({ type: "error", title: err instanceof Error ? err.message : t("ما زبط") });
          } finally {
            setTesting(false);
          }
        }}
      >
        {testing && <SpinnerIcon className="h-3.5 w-3.5" />}
        {t("جرّب")}
      </button>
      <SureButton
        className="tap"
        label={t("احذف القناة")}
        onSure={() =>
          void removeChannel(channel.id)
            .then(onRemove)
            .catch((e) => notifyFailed(t("ما قدرت أحذفها"), e))
        }
      />
    </Row>
  );
}
