// One settings file per person, ~/.session-workflow/settings.json (design/state.md "Settings"), flat dotted keys.
// The defaults live in code, like cognitune's DEFAULT_SETTINGS; tools/agent-turn/agent_turn.py keeps the same table.

export const DEFAULT_SETTINGS = {
  "notes.cap": 20,
  "notes.required": true,
  "push.guard": true,
  "turn.keep": 5,
  "state.archiveDays": 30,
  "ui.theme": "system",
  "ui.zoom": 1,
  "ui.reading": 16,
  "ui.diff": "split",
  "dashboard.port": 8765,
} as const;

export type SettingKey = keyof typeof DEFAULT_SETTINGS;
export type Settings = { -readonly [K in SettingKey]: (typeof DEFAULT_SETTINGS)[K] extends boolean ? boolean : (typeof DEFAULT_SETTINGS)[K] extends number ? number : string };

const INT_RANGE: Partial<Record<SettingKey, [number, number]>> = {
  "notes.cap": [1, 200],
  "turn.keep": [1, 50],
  "state.archiveDays": [0, 3650],
  "ui.reading": [14, 22],
  "dashboard.port": [1, 65535],
};

/** Why `value` is not allowed for `key`, or undefined when it is. Unknown keys are not checked (kept as they are). */
export function badSetting(key: string, value: unknown): string | undefined {
  if (!Object.hasOwn(DEFAULT_SETTINGS, key)) return undefined;
  const k = key as SettingKey;
  const range = INT_RANGE[k];
  if (range) return Number.isInteger(value) && (value as number) >= range[0] && (value as number) <= range[1] ? undefined : `${k} must be a whole number from ${range[0]} to ${range[1]}`;
  if (k === "notes.required" || k === "push.guard") return typeof value === "boolean" ? undefined : `${k} must be true or false`;
  if (k === "ui.theme") return value === "system" || value === "light" || value === "dark" ? undefined : `${k} must be system, light or dark`;
  if (k === "ui.diff") return value === "split" || value === "unified" ? undefined : `${k} must be split or unified`;
  if (k === "ui.zoom") return typeof value === "number" && value >= 0.5 && value <= 2 ? undefined : `${k} must be a number from 0.5 to 2`;
  return undefined;
}

/** Defaults with the file's valid values on top; a bad stored value falls back to its default. */
export function withDefaults(stored: Record<string, unknown>): Settings {
  const out = { ...DEFAULT_SETTINGS } as Record<string, unknown>;
  for (const k of Object.keys(DEFAULT_SETTINGS)) if (Object.hasOwn(stored, k) && !badSetting(k, stored[k])) out[k] = stored[k];
  return out as Settings;
}
