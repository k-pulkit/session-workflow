import type { SettingKey } from "@shared/settings";

/**
 * Theme, zoom and reading size live in ~/.session-workflow/settings.json (design/state.md), so they match in every
 * browser. localStorage stays only as the first-paint cache: start-up copies the file's values into it, and each
 * change is written to both.
 */
const CACHE: Partial<Record<SettingKey, string>> = { "ui.theme": "session-ui.theme", "ui.zoom": "session-ui.zoom", "ui.reading": "session-ui.fs", "ui.diff": "session-ui.diff" };

/** Copies the file's ui values into the cache before the first render. Never blocks the app for long. */
export async function syncUiSettings(timeoutMs = 800): Promise<void> {
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeoutMs);
    const r = await fetch("/api/settings", { signal: ctl.signal });
    clearTimeout(t);
    if (!r.ok) return;
    const { settings, set, broken } = (await r.json()) as { settings: Record<string, unknown>; set: string[]; broken: boolean };
    for (const [k, key] of Object.entries(CACHE) as [SettingKey, string][]) {
      if (set.includes(k)) localStorage.setItem(key, String(settings[k]));
      else if (!broken && localStorage.getItem(key) !== null) {
        // The file lacks it but this browser has one (from before the move): move it into the file.
        const raw = localStorage.getItem(key)!;
        saveSetting(k, k === "ui.theme" || k === "ui.diff" ? raw : Number(raw));
      }
    }
  } catch {
    /* no server or blocked storage: the cache (or the defaults) stands */
  }
}

/** Writes one setting to the file; a failure keeps the change for this browser only. */
export function saveSetting(key: SettingKey, value: string | number | boolean | null): void {
  if (typeof fetch !== "function") return;
  void fetch("/api/settings", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ [key]: value }) }).catch(() => undefined);
}
