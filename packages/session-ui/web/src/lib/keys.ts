/**
 * The session pages' Alt shortcuts (Option on a Mac). Alt and a letter opens a page; a second letter within
 * 1.5 s opens a part of it ("Alt n c" = Now, its cards), with Alt still held or not. Letting go of Alt and
 * pressing it again starts over, so Alt+N then Alt+P is Now, then Plan.
 */
export interface Place { sub: string; search?: string; hash?: string; pane?: boolean }

/** Page letters, each one in its tab's name. `g` then the same letter works too. */
export const PAGE_KEYS: Record<string, string> = { n: "now", t: "turn", c: "cards", r: "requirements", p: "plan", d: "design", i: "implementation", j: "journal", f: "file", u: "overview", k: "alignment" };

/** The second letter, per page. Now's tabs take the short names StepDoc knows. */
export const PART_KEYS: Record<string, Record<string, Omit<Place, "sub" | "pane"> & { sub?: string }>> = {
  now: {
    c: { search: "tab=cards" }, f: { search: "tab=files" },
    i: { search: "tab=implementation" }, d: { search: "tab=design" }, p: { search: "tab=plan" },
  },
  turn: { c: { sub: "cards" }, f: { hash: "files" } },
  plan: { o: {}, d: { search: "done=1" } },
  implementation: { o: {}, d: { search: "done=1" } },
};

/** Alt and this letter opens or closes the side pane on any page. */
export const PANE_KEY = "s";

export const CHORD_MS = 1500;

interface KeyLike { type: string; code: string; key: string; altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }

/** Reads key events one by one and says where to go; null for an event that is not ours. */
export function keyReader() {
  let page: string | null = null; // waiting for a part letter of this page
  let g = false;
  let at = 0;
  let held = false; // Alt not let go since the page letter
  return (e: KeyLike, now: number): Place | "wait" | null => {
    if (e.type === "keyup") {
      if (e.key === "Alt") held = false;
      return null;
    }
    if (e.ctrlKey || e.metaKey || e.shiftKey) return null; // AltGr reports Ctrl+Alt: it types, so it is not ours
    // Option+letter types "ˆ" or a dead key on a Mac: read the key's place, not its character.
    const letter = /^Key([A-Z])$/.exec(e.code)?.[1]?.toLowerCase() ?? (/^[a-z]$/i.test(e.key) ? e.key.toLowerCase() : "");
    if (!letter) {
      if (e.key !== "Alt") { page = null; g = false; }
      return null;
    }
    const live = now - at < CHORD_MS;
    const from = live ? page : null;
    const part = from && (!e.altKey || held) ? PART_KEYS[from]?.[letter] : undefined;
    const afterG = live && g && !e.altKey;
    page = null;
    g = false;
    if (part) return { sub: from!, ...part };
    if (!e.altKey && !afterG) {
      if (letter !== "g") return null;
      g = true;
      at = now;
      return "wait";
    }
    const sub = PAGE_KEYS[letter];
    if (sub) {
      page = PART_KEYS[sub] ? sub : null;
      at = now;
      held = e.altKey;
      return { sub };
    }
    return e.altKey && letter === PANE_KEY ? { sub: "", pane: true } : null;
  };
}
