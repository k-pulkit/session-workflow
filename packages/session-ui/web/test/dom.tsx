// Small DOM test kit for the web tests (jsdom): mount a tree, wait for a condition, and answer the
// page's fetch calls from the real server app on a temp workspace (test/helpers.ts).
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { makeRoot } from "../../test/helpers";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Node 22+ has its own (empty, file-less) localStorage global, which hides jsdom's: put jsdom's back.
// Node 25 defines it without methods (no --localstorage-file), so test for getItem, not presence.
const jsdomWindow = (globalThis as { jsdom?: { window: Window } }).jsdom?.window;
if (jsdomWindow && typeof globalThis.localStorage?.getItem !== "function") {
  Object.defineProperty(globalThis, "localStorage", { value: jsdomWindow.localStorage, configurable: true });
  Object.defineProperty(globalThis, "sessionStorage", { value: jsdomWindow.sessionStorage, configurable: true });
}

/** jsdom lacks these; the app calls them. */
export function stubBrowser() {
  window.matchMedia ??= ((q: string) => ({
    matches: false, media: q, onchange: null,
    addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
  Element.prototype.scrollIntoView ??= function () {};
}

/** Route the page's fetch("/api/...") to a fresh server app; returns the workspace. */
export function serveFrom(files: Record<string, string> = {}) {
  const ws = makeRoot(files);
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    return ws.app.request(url.replace(/^https?:\/\/[^/]+/, ""), init);
  }) as typeof fetch;
  return ws;
}

export interface Mounted { el: HTMLElement; root: Root; unmount: () => void }

export async function mount(node: ReactNode): Promise<Mounted> {
  const el = document.createElement("div");
  el.id = "root";
  document.body.appendChild(el);
  const root = createRoot(el);
  await act(async () => root.render(node));
  return {
    el,
    root,
    unmount: () => {
      act(() => root.unmount());
      el.remove();
    },
  };
}

/** Polls `check` (inside act, so effects and fetches settle) until it returns a truthy value. */
export async function waitFor<T>(check: () => T, what: string, ms = 3000): Promise<NonNullable<T>> {
  const end = Date.now() + ms;
  for (;;) {
    const v = check();
    if (v) return v as NonNullable<T>;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await act(async () => new Promise((r) => setTimeout(r, 20)));
  }
}

export function pointer(type: string, target: EventTarget, clientX: number) {
  // jsdom has no PointerEvent; a MouseEvent with the pointer type name reaches the same listeners.
  act(() => {
    target.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX }));
  });
}
