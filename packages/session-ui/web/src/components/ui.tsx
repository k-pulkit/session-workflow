// Button, Badge, Tabs, JobProgress and PageHead are copied from cognitune 0.7.3, web/src/components/ui.tsx.
// Changed there: Badge keeps session-ui's `title` and `Tone`; JobProgress takes its steps as a prop (cognitune's
// table of model-job kinds is dropped). The rest of this file is session-ui's own.
import clsx from "clsx";
import { AlertTriangle, Loader2, X } from "lucide-react";
import type { ButtonHTMLAttributes, ReactNode } from "react";

type Variant = "primary" | "secondary" | "ghost" | "danger";

export function Button({
  variant = "secondary", size = "md", icon, className, children, loading, ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: "sm" | "md" | "lg"; icon?: ReactNode; loading?: boolean }) {
  return (
    <button
      {...rest}
      disabled={rest.disabled || loading}
      className={clsx(
        "inline-flex select-none items-center justify-center gap-2 whitespace-nowrap rounded-md font-medium transition [&>svg]:h-3.5 [&>svg]:w-3.5",
        "disabled:cursor-not-allowed disabled:opacity-50",
        "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent",
        size === "sm" && "h-[26px] px-2.5 text-control",
        size === "md" && "h-[26px] px-3 text-body",
        size === "lg" && "h-8 px-4 text-sm",
        variant === "primary" && "bg-accent text-accent-ink hover:brightness-110",
        variant === "secondary" && "border border-line bg-panel text-ink hover:border-accent/50 hover:text-accent",
        variant === "ghost" && "text-muted hover:bg-raised hover:text-ink",
        variant === "danger" && "border border-bad/30 bg-bad/10 text-bad hover:bg-bad/15",
        className,
      )}
    >
      {loading ? <Loader2 className="animate-spin" /> : icon}
      {children}
    </button>
  );
}

export type Tone = "muted" | "accent" | "good" | "warn" | "bad";

export function Badge({ tone = "muted", children, className, title }: { tone?: Tone; children: ReactNode; className?: string; title?: string }) {
  return (
    <span
      title={title}
      className={clsx(
        "inline-flex items-center gap-1 rounded-[5px] px-1.5 py-0.5 text-label font-medium",
        tone === "muted" && "bg-raised text-muted",
        tone === "accent" && "bg-accent/12 text-accent",
        tone === "good" && "bg-good/12 text-good",
        tone === "warn" && "bg-warn/15 text-warn",
        tone === "bad" && "bg-bad/12 text-bad",
        className,
      )}
    >
      {children}
    </span>
  );
}

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={clsx("h-4 w-4 animate-spin text-muted", className)} />;
}

/** Cognitune's empty state: an icon tile, a bold title, one line and an action. `compact` fits a side pane. */
export function Empty({ icon, title, children, action, compact }: { icon?: ReactNode; title: string; children?: ReactNode; action?: ReactNode; compact?: boolean }) {
  return (
    <div className={clsx("flex flex-col items-center justify-center text-center", compact ? "px-4 py-8" : "px-6 py-14")} data-empty>
      {icon && <div className={clsx("grid place-items-center bg-accent/10 text-accent [&>svg]:h-5 [&>svg]:w-5", compact ? "mb-3 h-10 w-10 rounded-xl" : "mb-4 h-12 w-12 rounded-2xl")}>{icon}</div>}
      <h3 className={clsx("font-semibold tracking-tight", compact ? "text-section" : "text-section")}>{title}</h3>
      {children && <div className={clsx("mt-1.5 max-w-md text-muted", compact ? "text-control leading-relaxed" : "text-sm")}>{children}</div>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function ErrorNote({ error, onClose }: { error: string; onClose?: () => void }) {
  return (
    <div className="flex items-start gap-2 rounded-md border border-bad/30 bg-bad/8 px-3 py-2 text-sm text-bad">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
      <div className="min-w-0 flex-1 whitespace-pre-wrap break-words">{error}</div>
      {onClose && (
        <button onClick={onClose} className="opacity-60 hover:opacity-100" aria-label="Close">
          <X className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}

/** Thin progress bar (done / total). */
export function Progress({ done, total, className }: { done: number; total: number; className?: string }) {
  const pct = total ? Math.round((100 * done) / total) : 0;
  return (
    <div className={clsx("h-2 overflow-hidden rounded-full bg-line", className)} title={`${done}/${total}`} role="progressbar" aria-valuenow={done} aria-valuemax={total} data-bar>
      <div className="h-full bg-accent transition-[width] duration-500 ease-out" style={{ width: `${pct}%` }} />
    </div>
  );
}

/** Progress card for a running job. The steps are a guide to the wait, not real stages. */
export function JobProgress({ steps = ["Working"], elapsed, note }: { steps?: string[]; elapsed: number; note?: ReactNode }) {
  const at = Math.min(steps.length - 1, Math.floor(elapsed / 12));
  return (
    <div className="shimmer card p-4">
      <div className="flex items-center gap-3">
        <Spinner className="text-accent" />
        <div className="text-sm font-medium">{steps[at]}...</div>
        <div className="ml-auto font-mono text-xs text-muted">{elapsed}s</div>
      </div>
      <div className="mt-3 flex gap-1.5">
        {steps.map((s, i) => (
          <div key={s} className={clsx("h-1.5 flex-1 rounded-full transition-colors", i <= at ? "bg-accent" : "bg-line")} />
        ))}
      </div>
      {note && <p className="mt-2 text-xs text-muted">{note}</p>}
    </div>
  );
}

export function Tabs<T extends string>({
  value, onChange, tabs, className, wrap = false,
}: {
  value: T; onChange: (v: T) => void; tabs: { value: T; label: ReactNode; icon?: ReactNode; count?: number }[]; className?: string;
  /** Stretch the tabs across the full width, wrapping onto a second row when they do not fit (no sideways scroll). */
  wrap?: boolean;
}) {
  return (
    <div className={clsx("flex border-b border-line bg-side", wrap ? "flex-wrap" : "overflow-x-auto", className)}>
      {tabs.map((t) => (
        <button
          key={t.value}
          onClick={() => onChange(t.value)}
          className={clsx(
            "relative flex h-[35px] shrink-0 items-center gap-1.5 whitespace-nowrap border-r border-line px-3 text-body transition",
            wrap && "grow justify-center last:border-r-0",
            t.value === value ? "bg-bg text-ink" : "text-muted hover:text-ink",
          )}
        >
          {t.icon}
          {t.label}
          {t.count !== undefined && t.count > 0 && <span className="rounded-sm bg-raised px-1.5 text-label text-muted">{t.count}</span>}
          {t.value === value && <span className="absolute inset-x-0 top-0 h-px bg-accent" />}
        </button>
      ))}
    </div>
  );
}

/** Small page header used by the activity pages. */
export function PageHead({ back, badges, title, sub, actions }: { back?: ReactNode; badges?: ReactNode; title: ReactNode; sub?: ReactNode; actions?: ReactNode }) {
  return (
    <div>
      {back}
      {badges && <div className="mt-3 flex flex-wrap items-center gap-2">{badges}</div>}
      <div className="mt-2 flex items-start gap-3">
        <h1 className="min-w-0 flex-1 text-title font-semibold leading-tight tracking-tight">{title}</h1>
        {actions && <div className="flex shrink-0 gap-2">{actions}</div>}
      </div>
      {sub && <div className="mt-1 text-sm text-muted">{sub}</div>}
    </div>
  );
}

/** A centred dialog over a dimmed page (cognitune's Modal). Escape or a click outside closes it. */
export function Modal({ title, onClose, children, footer, wide, bare }: {
  title?: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean;
  /** No header and no padding: the child draws everything (the palette). */
  bare?: boolean;
}) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 p-4 pt-[12vh] backdrop-blur-[2px]"
      onMouseDown={onClose}
      onKeyDown={(e) => e.key === "Escape" && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        className={clsx("card flex max-h-[76vh] w-full flex-col overflow-hidden shadow-2xl", wide ? "max-w-2xl" : "max-w-lg")}
        onMouseDown={(e) => e.stopPropagation()}
      >
        {!bare && (
          <div className="flex items-center border-b border-line px-4 py-2.5">
            <h2 className="text-sm font-semibold">{title}</h2>
            <button className="ml-auto rounded-md p-1 text-muted hover:bg-raised hover:text-ink" onClick={onClose} aria-label="Close">
              <X className="h-4 w-4" />
            </button>
          </div>
        )}
        <div className={clsx("min-h-0 flex-1 overflow-auto", !bare && "px-5 py-4")}>{children}</div>
        {footer && <div className="flex items-center justify-end gap-2 border-t border-line px-5 py-3">{footer}</div>}
      </div>
    </div>
  );
}

/** Grey placeholder blocks shown while a page loads, shaped like the content to come. */
export function Skeleton({ className }: { className?: string }) {
  return <div className={clsx("shimmer rounded-md bg-raised", className)} />;
}

/** A page-shaped loading state: a title bar and a few card rows. */
export function PageSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="page" aria-busy="true" aria-label="Loading">
      <Skeleton className="h-6 w-56" />
      <Skeleton className="mt-3 h-4 w-80" />
      <div className="mt-8 space-y-3">
        {Array.from({ length: rows }, (_, i) => <Skeleton key={i} className="h-16 w-full" />)}
      </div>
    </div>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="kbd">{children}</kbd>;
}

/** A section heading inside a page: title, optional count and right-side actions. */
export function SectionHead({ title, count, sub, actions, icon }: { title: ReactNode; count?: ReactNode; sub?: ReactNode; actions?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="mb-3 flex items-end gap-3">
      <div className="min-w-0 flex-1">
        <h2 className="flex items-center gap-2 text-section font-semibold tracking-tight">
          {icon && <span className="text-muted [&>svg]:h-4 [&>svg]:w-4">{icon}</span>}
          {title}
          {count !== undefined && <span className="rounded-sm bg-raised px-1.5 py-px text-label font-medium text-muted">{count}</span>}
        </h2>
        {sub && <div className="mt-0.5 text-body text-muted">{sub}</div>}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  );
}

/** A labelled number for a summary row: "7 / 12 tasks done". */
export function Stat({ label, value, sub, tone, icon }: { label: string; value: ReactNode; sub?: ReactNode; tone?: Tone; icon?: ReactNode }) {
  return (
    <div className="card flex items-start gap-3 p-4">
      {icon && (
        <div className={clsx(
          "grid h-9 w-9 shrink-0 place-items-center rounded-md [&>svg]:h-[18px] [&>svg]:w-[18px]",
          tone === "good" ? "bg-good/12 text-good" : tone === "warn" ? "bg-warn/15 text-warn" : tone === "bad" ? "bg-bad/12 text-bad" : "bg-accent/10 text-accent",
        )}>{icon}</div>
      )}
      <div className="min-w-0">
        <div className="text-small font-medium uppercase tracking-wide text-muted">{label}</div>
        <div className="mt-0.5 text-title font-semibold leading-tight tabular-nums">{value}</div>
        {sub && <div className="mt-0.5 truncate text-small text-muted">{sub}</div>}
      </div>
    </div>
  );
}

/** Segmented bar: several coloured parts of one total (done / in focus / to do). */
export function Meter({ parts, className }: { parts: { n: number; cls: string; label: string }[]; className?: string }) {
  const total = parts.reduce((s, p) => s + p.n, 0);
  return (
    <div className={clsx("flex h-2 overflow-hidden rounded-full bg-line", className)} title={parts.map((p) => `${p.label}: ${p.n}`).join(" · ")}>
      {total > 0 && parts.map((p) => p.n > 0 && <div key={p.label} className={clsx(p.cls, "transition-[width] duration-500 ease-out")} style={{ width: `${(100 * p.n) / total}%` }} />)}
    </div>
  );
}

/** A small flat tag for ids and names (requirement ids, repos, file names). */
export function Chip({ children, tone = "muted", mono, title, onClick, className }: {
  children: ReactNode; tone?: Tone; mono?: boolean; title?: string; onClick?: () => void; className?: string;
}) {
  const cls = clsx(
    "inline-flex h-[20px] shrink-0 items-center gap-1 whitespace-nowrap rounded-[5px] px-1.5 text-label font-medium transition",
    mono && "font-mono text-label",
    tone === "muted" && "bg-raised text-muted",
    tone === "accent" && "bg-accent/12 text-accent",
    tone === "good" && "bg-good/12 text-good",
    tone === "warn" && "bg-warn/15 text-warn",
    tone === "bad" && "bg-bad/12 text-bad",
    onClick && "cursor-pointer hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50",
    className,
  );
  // A chip sits inside clickable rows: its own click must not also toggle the row.
  return onClick ? <button type="button" title={title} onClick={(e) => (e.stopPropagation(), onClick())} className={cls}>{children}</button> : <span title={title} className={cls}>{children}</span>;
}

/** A small set of mutually exclusive choices (cognitune's Segmented). */
export function Segmented<T extends string | number>({ value, onChange, options }: {
  value: T; onChange: (v: T) => void; options: { value: T; label: ReactNode; title?: string }[];
}) {
  return (
    // The shared segmented nav (index.css .seg): the chosen option raised, keyed on aria-pressed.
    <div className="seg" role="radiogroup">
      {options.map((o) => (
        <button
          key={String(o.value)}
          role="radio"
          aria-checked={o.value === value}
          aria-pressed={o.value === value}
          title={o.title}
          onClick={() => onChange(o.value)}
          className="seg-item"
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
