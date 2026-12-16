import { SlidersHorizontal } from "lucide-react";
// Layout and the Theme row follow cognitune 0.7.3, web/src/pages/Settings.tsx (Field, Segmented rows in one card).
// Dropped there: model access, storage, jobs, language servers (cognitune-only). Reading size replaces its
// reading-font row.
import { useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { SettingKey, Settings } from "@shared/settings";
import { get, post } from "@/lib/api";
import { Link } from "react-router-dom";
import { Button, Segmented } from "@/components/ui";
import { READ_DEFAULT, useReadingSize } from "@/lib/reading";
import { useTheme, type ThemePref } from "@/lib/theme";

const SIZES = [14, 15, 16, 18];

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="grid gap-2 py-4 sm:grid-cols-[12rem_1fr] sm:gap-6">
      <div>
        <div className="text-body font-medium">{label}</div>
        {hint && <div className="mt-0.5 text-small text-muted">{hint}</div>}
      </div>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

interface SettingsView { path: string; exists: boolean; settings: Settings; defaults: Settings; unknown: Record<string, unknown> }

// The workflow keys the page edits; ui.* have their own rows above, dashboard.port takes effect on the next start.
const NUMBERS: { key: SettingKey; label: string; hint: string }[] = [
  { key: "notes.cap", label: "Notes per batch", hint: "The most new notes the agent may leave before the next commit." },
  { key: "turn.keep", label: "Turns kept", hint: "Past turns kept per session in turn.json." },
  { key: "state.archiveDays", label: "Archive days", hint: "Days an archived state file is kept; 0 keeps it forever." },
  { key: "dashboard.port", label: "Dashboard port", hint: "Used when session-ui starts without --port." },
];

async function putSettings(patch: Partial<Record<SettingKey, unknown>>): Promise<SettingsView> {
  const r = await fetch("/api/settings", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(patch) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((data as { error?: string }).error || `${r.status}`);
  return data as SettingsView;
}

/** A number box that saves on Enter or when it loses focus; a refused value shows the server's reason. */
function NumberSetting({ value, fallback, onSave }: { value: number; fallback: number; onSave: (v: number | string | null) => void }) {
  const [text, setText] = useState<string | null>(null);
  const save = () => {
    if (text === null) return;
    const n = Number(text);
    onSave(text.trim() === "" ? null : Number.isFinite(n) ? n : text); // NaN turns into null in JSON, a reset
    setText(null);
  };
  return (
    <div className="flex items-center gap-3">
      <input
        className="w-28 rounded border border-line bg-bg px-2 py-1 font-mono text-body"
        inputMode="numeric"
        value={text ?? String(value)}
        onChange={(e) => setText(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => e.key === "Enter" && save()}
      />
      {value !== fallback && <span className="text-small text-muted">default {fallback}</span>}
    </div>
  );
}

function WorkflowCard() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["settings"], queryFn: () => get<SettingsView>("/api/settings") });
  const m = useMutation({ mutationFn: putSettings, onSuccess: (v) => qc.setQueryData(["settings"], v) });
  const v = q.data;
  if (!v) return null;
  return (
    <>
      <h2 className="text-section font-semibold">Workflow</h2>
      <p className="mt-1 text-body text-muted">
        Saved in <code className="font-mono">{v.path}</code>{v.exists ? "" : " (not written yet: all defaults)"}. Read by session-ui, agent-turn and the Python tools. Clear a box to go back to the default.
      </p>
      {m.error && <p className="mt-2 text-body text-bad" role="alert">{(m.error as Error).message}</p>}
      <div className="mt-4 card divide-y divide-line px-5" data-settings-workflow>
        <Field label="Notes required" hint="Mode pair only: a commit at review waits for the agent's notes on every changed file.">
          <Segmented<number>
            value={v.settings["notes.required"] ? 1 : 0}
            onChange={(x) => m.mutate({ "notes.required": x === 1 })}
            options={[{ value: 1, label: "Yes" }, { value: 0, label: "No" }]}
          />
        </Field>
        <Field label="Hold a push" hint="The agent cannot push or open a pull request unless your last message asked for it.">
          <Segmented<number>
            value={v.settings["push.guard"] ? 1 : 0}
            onChange={(x) => m.mutate({ "push.guard": x === 1 })}
            options={[{ value: 1, label: "Yes" }, { value: 0, label: "No" }]}
          />
        </Field>
        {NUMBERS.map((n) => (
          <Field key={n.key} label={n.label} hint={n.hint}>
            <NumberSetting value={v.settings[n.key] as number} fallback={v.defaults[n.key] as number} onSave={(x) => m.mutate({ [n.key]: x })} />
          </Field>
        ))}
        {Object.keys(v.unknown).length > 0 && (
          <Field label="Unknown keys" hint="In the file but not known to this version; kept as they are.">
            <ul className="font-mono text-small text-muted">{Object.entries(v.unknown).map(([k, x]) => <li key={k}>{k}: {JSON.stringify(x)}</li>)}</ul>
          </Field>
        )}
      </div>
    </>
  );
}

interface StorageItem { path: string; kind: string; session: string; size: number; mtime: number; archived: boolean }
interface StorageList { root: string; total: number; items: StorageItem[] }

const kb = (n: number) => (n < 1024 ? `${n} B` : `${(n / 1024).toFixed(1)} KB`);
const KIND: Record<string, string> = { turn: "agent turn", read: "read ticks", dashboard: "dashboard address", other: "other" };

/**
 * Runtime state under <sessions>/.state/ (design/state.md "Caps and clearing"), after cognitune's Settings
 * StorageCard: archive selected, restore, clean up now. Session records are never listed here.
 */
function StorageCard() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["storage"], queryFn: () => get<StorageList>("/api/storage") });
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [said, setSaid] = useState("");
  const act = useMutation({
    mutationFn: ([url, body]: [string, unknown]) => post<{ archived?: number | string[]; restored?: number; removed?: string[] }>(url, body),
    onSuccess: (r) => {
      setPicked(new Set());
      const n = (v: unknown) => (Array.isArray(v) ? v.length : typeof v === "number" ? v : 0);
      setSaid(r.restored !== undefined ? `Restored ${n(r.restored)}.` : `Archived ${n(r.archived)}${r.removed ? `, removed ${n(r.removed)} old` : ""}.`);
      void qc.invalidateQueries({ queryKey: ["storage"] });
    },
  });
  const v = q.data;
  if (!v) return null;
  const live = v.items.filter((i) => !i.archived);
  const archived = v.items.filter((i) => i.archived);
  const toggle = (p: string) => setPicked((o) => {
    const n = new Set(o);
    if (n.has(p)) n.delete(p); else n.add(p);
    return n;
  });
  const row = (i: StorageItem, box: boolean) => (
    <li key={i.path} className="flex items-center gap-3 py-1.5 text-body">
      {box ? <input type="checkbox" aria-label={`Select ${i.path}`} checked={picked.has(i.path)} onChange={() => toggle(i.path)} /> : null}
      <span className="w-32 shrink-0 text-muted">{KIND[i.kind] ?? i.kind}</span>
      <span className="min-w-0 flex-1 truncate font-mono" title={i.path}>{i.session || "workspace"}</span>
      <span className="w-16 shrink-0 text-right text-muted">{kb(i.size)}</span>
      <span className="w-24 shrink-0 text-right text-muted">{new Date(i.mtime).toLocaleDateString()}</span>
      {!box && <Button size="sm" onClick={() => act.mutate(["/api/storage/restore", { paths: [i.path] }])}>Restore</Button>}
    </li>
  );
  return (
    <>
      <h2 className="mt-10 text-section font-semibold">Storage</h2>
      <p className="mt-1 text-body text-muted">
        Runtime state in <code className="font-mono">{v.root}</code>: {kb(v.total)}. Clearing moves files to the archive; Clean up now removes only archive entries older than the Archive days setting.
      </p>
      <div className="mt-4 card px-5 py-3" data-settings-storage>
        <div className="flex items-center gap-2">
          <Button size="sm" disabled={!picked.size} onClick={() => act.mutate(["/api/storage/archive", { paths: [...picked] }])}>Archive selected</Button>
          <Button size="sm" onClick={() => act.mutate(["/api/storage/clean", {}])}>Clean up now</Button>
          {said && <span className="text-small text-muted" role="status">{said}</span>}
          {act.error && <span className="text-small text-bad" role="alert">{(act.error as Error).message}</span>}
        </div>
        <ul className="mt-2 divide-y divide-line">{live.length ? live.map((i) => row(i, true)) : <li className="py-2 text-body text-muted">No state files.</li>}</ul>
        {archived.length > 0 && (
          <>
            <div className="mt-3 text-label font-semibold uppercase tracking-wide text-muted">Archived</div>
            <ul className="divide-y divide-line">{archived.map((i) => row(i, false))}</ul>
          </>
        )}
      </div>
    </>
  );
}

/** Theme and reading size, then the workflow settings; all in ~/.session-workflow/settings.json. */
export function SettingsPage() {
  const { pref, setPref } = useTheme();
  const { size, setSize } = useReadingSize();
  return (
    <div className="h-full overflow-auto">
      <div className="page pt-10">
        <h1 className="page-title"><span className="page-icon"><SlidersHorizontal /></span>Settings</h1>
        <p className="page-sub">The same in every browser. Session files are never changed here.</p>
        <div className="mt-6 grid items-start gap-x-8 xl:grid-cols-2">
        <div className="min-w-0">
        <div className="divide-y divide-line card px-5">
          <Field label="Theme" hint="System follows your OS setting.">
            <Segmented<ThemePref>
              value={pref}
              onChange={setPref}
              options={[{ value: "system", label: "System" }, { value: "light", label: "Light" }, { value: "dark", label: "Dark" }]}
            />
          </Field>
          <Field label="Reading size" hint="Text size of plans, designs and other markdown. The Files page's A- and A+ change it too.">
            <div className="flex flex-wrap items-center gap-4">
              <Segmented<number>
                value={SIZES.includes(size) ? size : -1}
                onChange={setSize}
                options={SIZES.map((v) => ({ value: v, label: v === READ_DEFAULT ? `${v} px (default)` : `${v} px` }))}
              />
              <span className="prose-g text-muted" data-testid="reading-sample">Read the plan, then say go.</span>
            </div>
          </Field>
          <Field label="Zoom" hint="Scales the whole app.">
            <span className="text-body text-muted">Ctrl+= and Ctrl+- (Ctrl+0 resets), or the buttons in the status bar.</span>
          </Field>
        </div>
        <StorageCard />
        <h2 className="mt-10 text-section font-semibold">Checks</h2>
        <p className="mt-1 text-body text-muted">
          Every session's files checked against the workflow rules, with a ready prompt for each fix: <Link className="text-accent hover:underline" to="/alignment">open the checks</Link>. A session with issues also shows a count on its Now tab.
        </p>
        </div>
        <div className="min-w-0 max-xl:mt-10"><WorkflowCard /></div>
        </div>
      </div>
    </div>
  );
}
