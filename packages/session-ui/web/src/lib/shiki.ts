/**
 * A small shiki highlighter, loaded on first use: the languages session docs use and cognitune's two code
 * themes (One Light, One Dark Pro). Only these are bundled; the full shiki bundle added ~12 MB of chunks.
 * shortcut: a fence in another language shows as plain text; add it to LANGS when one turns up often.
 */
import type { HighlighterCore } from "shiki/core";

export const CODE_THEMES = { light: "one-light", dark: "one-dark-pro" } as const;

/** Fence names people write, mapped to the language ids below. */
export const FENCE_ALIAS: Record<string, string> = { sh: "bash", shell: "bash", zsh: "bash", console: "bash", yml: "yaml", ts: "typescript", js: "javascript", py: "python", md: "markdown", jsonc: "json", mjs: "javascript", cjs: "javascript", jsx: "tsx", mts: "typescript", tf: "hcl" };

const LANGS = {
  bash: () => import("@shikijs/langs/bash"), python: () => import("@shikijs/langs/python"), typescript: () => import("@shikijs/langs/typescript"),
  tsx: () => import("@shikijs/langs/tsx"), javascript: () => import("@shikijs/langs/javascript"), json: () => import("@shikijs/langs/json"),
  yaml: () => import("@shikijs/langs/yaml"), sql: () => import("@shikijs/langs/sql"), diff: () => import("@shikijs/langs/diff"),
  markdown: () => import("@shikijs/langs/markdown"), toml: () => import("@shikijs/langs/toml"), hcl: () => import("@shikijs/langs/hcl"),
};
export const hasLang = (l: string): l is keyof typeof LANGS => l in LANGS;

let core: Promise<HighlighterCore> | null = null;
export function highlighter(): Promise<HighlighterCore> {
  return (core ??= Promise.all([import("shiki/core"), import("shiki/engine/javascript")]).then(([{ createHighlighterCore }, { createJavaScriptRegexEngine }]) =>
    createHighlighterCore({
      themes: [import("@shikijs/themes/one-light"), import("@shikijs/themes/one-dark-pro")],
      langs: [],
      engine: createJavaScriptRegexEngine(),
    })).catch((e) => { core = null; throw e; })); // a failed chunk load retries next time
}

/** Code as shiki HTML (both themes as CSS variables), or null for a language not bundled. */
export async function codeToHtml(code: string, fence: string): Promise<string | null> {
  const lang = FENCE_ALIAS[fence] ?? fence;
  if (!hasLang(lang)) return null;
  const h = await highlighter();
  if (!h.getLoadedLanguages().includes(lang)) await h.loadLanguage((await LANGS[lang]()).default);
  return h.codeToHtml(code, { lang, themes: CODE_THEMES, defaultColor: false });
}

/** A whole file as one HTML string per line, coloured by its extension; null when it has no bundled language or is very long. */
export async function fileLines(text: string, path: string): Promise<string[] | null> {
  if (text.length > 300_000) return null;
  const html = await codeToHtml(text, path.slice(path.lastIndexOf(".") + 1).toLowerCase());
  const body = html && /<code>([\s\S]*)<\/code>/.exec(html)?.[1];
  return body ? body.split("\n") : null;
}
