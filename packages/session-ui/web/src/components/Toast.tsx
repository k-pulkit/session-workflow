import { CheckCircle2, XCircle } from "lucide-react";
import { useSyncExternalStore } from "react";

interface ToastItem { id: number; text: string; sub?: string; bad?: boolean }

let items: ToastItem[] = [];
let next = 1;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

/** Shows a short message in the bottom-right corner for a few seconds. */
export function toast(text: string, opts: { sub?: string; bad?: boolean } = {}) {
  const id = next++;
  items = [...items.slice(-2), { id, text, ...opts }];
  emit();
  setTimeout(() => {
    items = items.filter((t) => t.id !== id);
    emit();
  }, 3200);
}

/** Copies text to the clipboard and says so in a toast. */
export async function copyText(text: string, what = "Copied") {
  try {
    await navigator.clipboard.writeText(text);
    toast(what, { sub: text });
  } catch {
    // Clipboard needs a secure context or a user gesture; fall back to a hidden textarea.
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    toast(ok ? what : "Could not copy", { sub: text, bad: !ok });
  }
}

export function Toaster() {
  const list = useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => items);
  return (
    <div className="pointer-events-none fixed bottom-8 right-4 z-[60] flex w-[min(380px,calc(100vw-32px))] flex-col gap-2" aria-live="polite">
      {list.map((t) => (
        <div key={t.id} className="toast-in card pointer-events-auto flex items-start gap-2.5 px-3.5 py-2.5 shadow-lg">
          {t.bad ? <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-bad" /> : <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-good" />}
          <div className="min-w-0">
            <div className="text-body font-medium">{t.text}</div>
            {t.sub && <div className="mt-0.5 truncate font-mono text-small text-muted">{t.sub}</div>}
          </div>
        </div>
      ))}
    </div>
  );
}
