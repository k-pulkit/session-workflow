import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { badSetting, DEFAULT_SETTINGS, withDefaults, type Settings } from "../shared/settings.js";
import { BadRequest } from "./paths.js";
import { writeAtomic } from "./writes.js";

/** `~/.session-workflow/`; SESSION_WORKFLOW_HOME moves it (tests). */
export function settingsHome(): string {
  return process.env.SESSION_WORKFLOW_HOME || join(homedir(), ".session-workflow");
}

export const settingsPath = () => join(settingsHome(), "settings.json");

/** The file's object; `broken` when it exists but is not a JSON object (reads as defaults, saves refused). */
function storedFile(): { data: Record<string, unknown>; broken: boolean } {
  let text: string;
  try {
    text = readFileSync(settingsPath(), "utf8");
  } catch {
    return { data: {}, broken: false }; // no file yet
  }
  try {
    const v: unknown = JSON.parse(text);
    if (v && typeof v === "object" && !Array.isArray(v)) return { data: v as Record<string, unknown>, broken: false };
  } catch {
    /* fall through */
  }
  return { data: {}, broken: true };
}

const stored = () => storedFile().data;

export interface SettingsView {
  path: string;
  exists: boolean;
  settings: Settings;
  defaults: typeof DEFAULT_SETTINGS;
  /** Keys the file has that this version does not know: kept on save, shown on the Settings page. */
  unknown: Record<string, unknown>;
  /** Known keys the file sets itself (the rest are defaults): the browser copies only these. */
  set: string[];
  /** The file exists but is not a JSON object: saves are refused so a hand edit is not lost. */
  broken: boolean;
}

export function readSettings(): Settings {
  return withDefaults(stored());
}

export function settingsView(): SettingsView {
  const { data: s, broken } = storedFile();
  const unknown = Object.fromEntries(Object.entries(s).filter(([k]) => !Object.hasOwn(DEFAULT_SETTINGS, k)));
  const set = Object.keys(s).filter((k) => Object.hasOwn(DEFAULT_SETTINGS, k) && !badSetting(k, s[k]));
  return { path: settingsPath(), exists: existsSync(settingsPath()), settings: withDefaults(s), defaults: DEFAULT_SETTINGS, unknown, set, broken };
}

/** Merges `patch` into the file. A bad value refuses the whole patch; null resets a key to its default. */
export function saveSettings(patch: unknown): SettingsView {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) throw new BadRequest("settings must be an object");
  const file = storedFile();
  if (file.broken) throw new BadRequest(`${settingsPath()} is not valid JSON; fix or move it, then save again`);
  const next = { ...file.data };
  for (const [k, v] of Object.entries(patch)) {
    if (!Object.hasOwn(DEFAULT_SETTINGS, k)) throw new BadRequest(`unknown setting: ${k}`);
    if (v === null) {
      delete next[k];
      continue;
    }
    const bad = badSetting(k, v);
    if (bad) throw new BadRequest(bad);
    next[k] = v;
  }
  mkdirSync(settingsHome(), { recursive: true });
  writeAtomic(settingsPath(), `${JSON.stringify(next, null, 2)}\n`);
  return settingsView();
}
