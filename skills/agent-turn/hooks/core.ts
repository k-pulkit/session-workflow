// Pure logic of the agent-turn mod: no `$`, so every piece is unit tested.
// register.tsx does the I/O (files, git, workflow_next.py) and calls these.
import { allSteps, missingCodeSection, phaseProgress, taskProgress } from './vendor/plan.js'
import type { CodeItem, Marker, Mode, PlanModel, Step, StepType } from './vendor/plan.js'

export type { CodeItem, Mode, PlanModel, Step, StepType }

/** The stages workflow_next.py knows; DEBUG is shown as BUILD in the banner. */
export type Stage = 'SPEC' | 'BUILD' | 'REVIEW' | 'DEBUG' | 'CLOSE'
export type WfType = 'build' | 'quick' | 'spike'

/** workflow_next.py's output. */
export type Wf = {
  ok: boolean
  stage: string
  required_now: string[]
  message: string
  valid_next_events: string[]
}

/** The in-focus step as the rules CLI needs it. */
export type Focus = {
  step: Step
  type: StepType
  wfType: WfType
  hasLogic: boolean
  /** Stage passed to workflow_next.py. */
  stage: Stage
  /** Event passed to workflow_next.py ('commit' turns "last batch committed" into CLOSE). */
  event: string
  status?: string
  /** Another build step of the phase is done: in mode batch the user's go for the phase was given. */
  phaseStarted?: boolean
}

const STATUS = /^(SPEC|BUILD|REVIEW|CLOSE|DEBUG)\b[,:\s]*(.*)$/i
// A BUILD status that means session-debug is running. "cause found" is the way
// back to BUILD, so only debugging, diagnosing or a cause not yet found count.
const DEBUGGING = /\b(debug\w*|diagnos\w*)\b|\bcause\s+not\s+(yet\s+)?found\b/i

/** Reads the step in focus and its stage from the plan (Implementation.md already joined). */
export function focusOf(plan: PlanModel): Focus | undefined {
  const step = plan.focus
  if (!step || step.marker === 'done' || step.marker === 'dropped') return undefined
  const type: StepType = step.type ?? 'build'
  const wfType: WfType = type === 'quick' || type === 'spike' ? type : 'build'
  const status = step.design?.status
  const m = STATUS.exec((status ?? '').trim())
  const word = m?.[1]?.toUpperCase()
  const rest = m?.[2] ?? ''
  const phaseStarted = plan.phases.some(p => p.steps.includes(step) && p.steps.some(x => x !== step && x.marker === 'done' && (x.type === 'build' || x.type === 'build+hole')))
  const base = { step, type, wfType, hasLogic: type === 'build+hole', status, ...(phaseStarted ? { phaseStarted } : {}) }
  const closing = word === 'CLOSE' || (word === 'REVIEW' && /last batch committed/i.test(rest))
  if (wfType !== 'build') {
    // quick/spike have BUILD and CLOSE only.
    if (closing) return { ...base, stage: 'BUILD', event: wfType === 'quick' ? 'done' : 'timebox_up' }
    return { ...base, stage: 'BUILD', event: 'enter' }
  }
  if (!word) return { ...base, stage: 'SPEC', event: 'enter' }
  if (closing) return { ...base, stage: 'REVIEW', event: 'commit' }
  if (word === 'DEBUG' || (word === 'BUILD' && DEBUGGING.test(rest))) return { ...base, stage: 'DEBUG', event: 'enter' }
  return { ...base, stage: word as Stage, event: 'enter' }
}

/** The JSON workflow_next.py takes for this focus. */
export function wfInput(f: Focus, mode: Mode): Record<string, unknown> {
  const input: Record<string, unknown> = { type: f.wfType, stage: f.stage, event: f.event, mode }
  // workflow_next.py reads open_pair_items in mode pair at build/BUILD only.
  if (mode === 'pair' && f.wfType === 'build' && f.stage === 'BUILD') input.open_pair_items = f.step.design?.openPairItems ?? 0
  if (input.open_pair_items && f.step.design?.designNext) input.design_next = f.step.design.designNext
  // The approved design is written: SPEC waits on the user's go.
  if (f.wfType === 'build' && f.stage === 'SPEC' && f.step.design?.hasCode) input.spec_written = true
  if (f.wfType === 'build' && f.stage === 'SPEC' && f.phaseStarted) input.phase_started = true
  const open = f.step.tasks.filter(t => t.marker === 'focus' || t.marker === 'todo')
  if (open.length) input.open_tasks = [...open.filter(t => t.marker === 'focus'), ...open.filter(t => t.marker === 'todo')].map(t => t.id)
  return input
}

/** The banner's stage: DEBUG is a detour inside BUILD. */
export function shownStage(wf: Wf | undefined, f: Focus): Exclude<Stage, 'DEBUG'> {
  const s = (wf?.ok ? wf.stage : f.stage) as Stage
  return s === 'DEBUG' ? 'BUILD' : s
}

const firstWord = (s: string) => s.split(/[\s:(]/)[0] ?? s

/** What is outstanding at the current stage, as the banner's `*(...)` shows it. */
export function outstanding(wf: Wf | undefined, f: Focus, mode: Mode): string {
  if (!wf || !wf.ok) return '?'
  if (wf.stage === 'DEBUG') return 'cause_found'
  if (wf.stage === 'BUILD') {
    // Pair items still open: workflow_next.py asks for a move; else the step waits on "done".
    if (f.wfType === 'build') return wf.required_now[0] ? firstWord(wf.required_now[0]) : 'done'
    return wf.valid_next_events[0] ?? '?'
  }
  const req = wf.required_now[0]
  if (req) return firstWord(req)
  // In mode batch and loop REVIEW has nothing required: show the next event (commit).
  const ev = wf.valid_next_events
  return ev.includes('commit') ? 'commit' : ev[0] ?? '?'
}

const ORDER = ['PLAN', 'SPEC', 'BUILD', 'REVIEW', 'CLOSE'] as const

/** `PLAN ok > SPEC ok > BUILD*(done) > REVIEW > CLOSE`, `-` for stages the type skips. */
export function stageSummary(wfType: WfType, stage: Exclude<Stage, 'DEBUG'>, out: string): string {
  const skip = wfType === 'build' ? new Set<string>() : new Set(['SPEC', 'REVIEW'])
  const at = ORDER.indexOf(stage)
  return ORDER.map((s, i) => {
    if (skip.has(s)) return `${s}-`
    if (i < at) return `${s} ok`
    if (i === at) return `${s}*(${out})`
    return s
  }).join(' > ')
}

/** The numbered phase to show: the focus step's, else the first with work left, else the last. */
export function currentPhase(plan: PlanModel) {
  const numbered = plan.phases.filter(p => p.number !== null)
  const fp = plan.focus?.phase
  return (
    numbered.find(p => p.number === fp) ??
    numbered.find(p => p.steps.some(s => s.marker === 'todo' || s.marker === 'focus')) ??
    numbered[numbered.length - 1]
  )
}

/** The progress banner, as AGENTS.md "Progress banner" defines it. */
export type Archived = { done: number; total: number }

/** Done and live (not dropped) step counts of a parsed PlanDone.md. */
export function archivedOf(done: PlanModel): Archived {
  const live = allSteps(done).filter(s => s.marker !== 'dropped')
  return { done: live.filter(s => s.marker === 'done').length, total: live.length }
}

export function bannerOf(session: string, plan: PlanModel, f: Focus | undefined, wf: Wf | undefined, archived?: Archived): string {
  if (!f) {
    const live = allSteps(plan).filter(s => s.marker !== 'dropped')
    // Every phase moved to PlanDone.md: say the plan is done, not "P? 0/0".
    if (live.length === 0) {
      return archived && archived.total
        ? `[${session}] all done ${archived.done}/${archived.total} | PLAN ok > plan the next phase`
        : `[${session}] no steps yet | PLAN > plan the steps`
    }
    const done = live.filter(s => s.marker === 'done').length
    const p = currentPhase(plan)?.number
    return `[${session}] P${p ?? '?'} done ${done}/${live.length} | PLAN ok > pick a step`
  }
  const mode = plan.mode !== 'pair' ? ` · ${plan.mode}` : ''
  const where = `P${f.step.phase ?? '?'}/S${f.step.step ?? '?'}`
  const t = taskProgress(f.step)
  const task = t.total ? ` task ${t.now?.id ?? 'all'} (${t.done}/${t.total})` : ''
  // The banner names the step type (build/quick/spike); build+hole is a build.
  return `[${session}] ${where}${task} ${f.wfType}${mode} | ${stageSummary(f.wfType, shownStage(wf, f), outstanding(wf, f, plan.mode))}`
}

// ---------------------------------------------------------------- sessions

export type Candidate = { name: string; hasFocus: boolean; mtimeMs: number; isOnBranch?: boolean }

/**
 * Picked in this conversation first, then the session folder this conversation
 * last read or wrote, then a folder named after the git branch, then the only
 * folder there is. With several and none of those, nothing is picked: AGENTS.md
 * asks the user then, and in a multi-repo workspace every conversation shares
 * the cwd, so guessing (say, the newest `[~]`) shows another tab's session.
 * Names may be nested (`feature/x`).
 */
export function pickSession(
  cands: readonly Candidate[],
  opts: { pinned?: string; followed?: string; branch?: string; isRepoFiltered?: boolean } = {},
): string | undefined {
  const has = (n?: string) => (n ? cands.find(c => c.name === n) : undefined)
  const hit = has(opts.pinned) ?? has(opts.followed) ?? has(opts.branch)
  if (hit) return hit.name
  // A session named after its feature on a shared branch: `**Repos:** . (branch main)`.
  const on = cands.filter(c => c.isOnBranch)
  if (!opts.isRepoFiltered && on.length === 1) return on[0]!.name
  // In a workspace above the repo the candidates already target this repo: one is the answer, branch or not.
  return (!opts.branch || opts.isRepoFiltered) && cands.length === 1 ? cands[0]!.name : undefined
}

// ------------------------------------------------------------- workspace

/**
 * The folders to look in for `.claude/sessions/`, nearest first: the cwd, then
 * each parent, stopping before $HOME (its `.claude/` is the global config) and
 * before the filesystem root.
 */
export function lookupDirs(cwd: string, home?: string): string[] {
  const stop = home ? home.replace(/\/+$/, '') : undefined
  const out: string[] = []
  for (let d = cwd.replace(/\/+$/, '') || '/'; d && d !== '/' && d !== stop; d = d.slice(0, d.lastIndexOf('/'))) out.push(d)
  return out
}

/**
 * The absolute path `/agent-turn cd <arg>` names: `~` is $HOME, a relative path is
 * taken from `cwd`; `.` and `..` parts are folded away.
 */
export function resolvePath(arg: string, cwd: string, home?: string): string {
  const raw = arg === '~' || arg.startsWith('~/') ? `${home ?? ''}${arg.slice(1)}` : arg.startsWith('/') ? arg : `${cwd}/${arg}`
  const out: string[] = []
  for (const part of raw.split('/')) {
    if (!part || part === '.') continue
    if (part === '..') out.pop()
    else out.push(part)
  }
  return `/${out.join('/')}`
}

/** Where `path` points in session terms: inside a session folder (root + name), or just a folder. */
export function sessionPathOf(path: string): { root: string; name?: string } | undefined {
  const at = path.indexOf('/.claude/sessions')
  if (at < 0) return undefined
  const root = path.slice(0, at + '/.claude/sessions'.length)
  const name = path.slice(root.length + 1) || undefined
  return { root, name }
}

/** `dir` relative to `base` (no slashes at either end), or undefined when it is not inside it. */
export function relUnder(dir: string, base: string): string | undefined {
  const b = base.replace(/\/+$/, '')
  const d = dir.replace(/\/+$/, '')
  return d.startsWith(`${b}/`) ? d.slice(b.length + 1) : undefined
}

/** Plan.md's `**Repos:**` / `**Repo:**` header line and the bullet lines right under it. */
export function repoHeader(text: string): string {
  const lines = text.split(/\r?\n/)
  const i = lines.findIndex(l => /^\s*\*\*Repos?:\*\*/i.test(l))
  if (i < 0) return ''
  const out = [lines[i]!]
  for (let j = i + 1; j < lines.length && /^\s*[-*+]\s/.test(lines[j]!); j++) out.push(lines[j]!)
  return out.join('\n')
}

/** True when Plan.md's `**Repos:**` line says `(branch <branch>)`. Same rule as agent_turn.py on_branch. */
export function onBranch(text: string, branch: string | undefined): boolean {
  const line = /^\*\*Repos?:\*\*(.*)$/m.exec(text)
  return !!branch && !!line && new RegExp(`\\bbranch\\s+\`?${escapeRe(branch)}\`?(?=[\\s,;)]|$)`).test(line[1]!)
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * True when Plan.md's repo header names `repo` (a workspace-relative path such as
 * `frameworks/acme-frameworks`) as a whole path token: `frameworks/acme-frameworks/packages/x`
 * or `old/frameworks/acme-frameworks` do not count.
 */
export function targetsRepo(text: string, repo: string): boolean {
  const r = repo.replace(/^\/+|\/+$/g, '')
  if (!r) return false
  return new RegExp(`(?:^|[\\s\`'"(,;:])${escapeRe(r)}(?=$|[\\s\`'"),;:]|\\.(?:\\s|$))`, 'm').test(repoHeader(text))
}

/**
 * The session a shell `agent-turn` call wrote to: its first output line is
 * `agent-turn <absolute session path>`. The name is the whole path under the sessions folder in
 * use (`feature/rate-limit`, never cut to `feature`); a path elsewhere does not count.
 * Reading or editing a session's files never names it: only this line (or the tools) does.
 */
export function agentTurnSession(output: string, sessionsRoot: string): { name: string; dir: string; root: string } | undefined {
  const dir = /^agent-turn (\/\S.*)$/.exec((output ?? '').split(/\r?\n/)[0]!.trim())?.[1]?.replace(/\/+$/, '')
  if (!dir) return undefined
  const base = sessionsRoot.replace(/\/+$/, '')
  const name = relUnder(dir, base)
  if (name) return { name, dir, root: base }
  // A session outside the watched folder (a repo below the workspace): its own sessions folder.
  const i = dir.lastIndexOf('/.claude/sessions/')
  if (i < 0) return undefined
  const root = dir.slice(0, i + '/.claude/sessions'.length)
  return { name: dir.slice(root.length + 1), dir, root }
}

// ------------------------------------------------------- the agent's turn state

export type TurnItem = { text: string; state: 'done' | 'now' | 'todo' }

/** What the agent said through update_plan / wrap_up: `<sessions>/.state/<session>/turn.json`, kept in $.state per conversation. */
export type TurnState = {
  /** '' = none yet. */
  session: string
  step?: string
  stage?: string
  plan: TurnItem[]
  wrap?: { recap: string; next: string[]; tests?: string }
  interrupted?: boolean
  at?: string
  /** Set when the next turn starts: drawn dimmed until that turn's first update_plan. */
  previous?: boolean
}

export const NO_TURN: TurnState = { session: '', plan: [] }

/**
 * The turn of `conversation` in a parsed turn.json: its `turns` entry, else the top level when that
 * conversation wrote it last (a file from before `turns`); with no conversation, the top level.
 */
function ownTurn(j: Record<string, unknown>, conversation: string | undefined): Record<string, unknown> | undefined {
  if (conversation === undefined) return j
  const own = (j.turns as Record<string, unknown> | undefined)?.[conversation]
  if (typeof own === 'object' && own !== null) return { version: j.version, ...(own as Record<string, unknown>) }
  return j.conversation === conversation ? j : undefined
}

/**
 * A turn.json text as a TurnState (the given conversation's turn when one is given); undefined when
 * unreadable, from a newer version, or holding no turn of that conversation.
 */
export function parseTurn(text: string | undefined, session: string, conversation?: string): TurnState | undefined {
  try {
    const top = JSON.parse(text ?? '') as Record<string, unknown>
    const j = typeof top === 'object' && top !== null && typeof top.version === 'number' && top.version <= 1 ? ownTurn(top, conversation) : undefined
    if (!j || typeof j.version !== 'number' || j.version > 1 || !Array.isArray(j.plan)) return undefined
    const plan: TurnItem[] = (j.plan as Record<string, unknown>[]).map(i => ({ text: String(i?.text ?? ''), state: i?.state === 'done' ? 'done' : i?.state === 'now' ? 'now' : 'todo' }))
    const w = j.wrap as Record<string, unknown> | null | undefined
    const tests = str(w?.tests)
    return {
      session,
      plan,
      ...(str(j.step) ? { step: str(j.step) } : {}),
      ...(str(j.stage) ? { stage: str(j.stage) } : {}),
      ...(w ? { wrap: { recap: String(w.recap ?? ''), next: Array.isArray(w.next) ? w.next.map(String).slice(0, MAX_OPTIONS) : [], ...(tests ? { tests } : {}) } } : {}),
      ...(j.interrupted === true ? { interrupted: true } : {}),
      ...(str(j.at) ? { at: str(j.at) } : {}),
    }
  } catch {
    return undefined
  }
}

/** The state without its wrap-up: a wrap-up answers one turn only, so a later turn never shows it or takes its buttons. */
export function withoutWrap(t: TurnState): TurnState {
  const { wrap: _wrap, ...rest } = t
  return rest
}

/**
 * On a reload: the turn.json state when this conversation wrote it and it is newer than the
 * stored one (another `at`); undefined keeps the stored state.
 */
export function reloadTurn(text: string | undefined, session: string, conversation: string | undefined, stored: TurnState): TurnState | undefined {
  if (!conversation) return undefined
  const t = parseTurn(text, session, conversation)
  return t && !(stored.session === session && stored.at === t.at) ? t : undefined
}

/**
 * `files say P1/S5` when the step or stage the agent reported differs from Plan.md's `[~]` step
 * or the Implementation.md status; undefined when they agree or the agent reported neither.
 */
export function driftOf(t: TurnState | undefined, files: { stepId?: string; stage?: string }): string | undefined {
  if (!t?.step && !t?.stage) return undefined
  // After CLOSE no step is in focus, and a step with no phase number has no comparable id.
  if (!files.stepId || files.stepId.includes('?')) return t.stage === 'CLOSE' || files.stepId ? undefined : 'files say no step in focus'
  if (t.step && t.step !== files.stepId) return `files say ${files.stepId ?? 'no step in focus'}`
  const stage = t.stage === 'DEBUG' ? 'BUILD' : t.stage
  return stage && files.stage && stage !== files.stage ? `files say ${files.stage}` : undefined
}

/**
 * A leftover turn: no step is in focus in the files, yet the turn names a step past SPEC. Only at
 * SPEC does the agent report a step before Plan.md marks it `[~]`; any later stage with nothing in
 * focus means the step closed after the agent last reported, so the files win.
 */
export const staleTurn = (t: TurnState | undefined, hasFocus: boolean): boolean =>
  !hasFocus && !!t?.step && t.stage !== 'SPEC'

/** The banner while the files lag: the agent's step and stage, then what the files say. */
export const driftBanner = (session: string, t: TurnState, mode: Mode, drift: string) =>
  `[${session}] ${[t.step, t.stage].filter(Boolean).join(' ')}${mode !== 'pair' ? ` · ${mode}` : ''} | ${drift}`

/** One row of the session picker: enough to tell twelve folders apart. */
export type SessionChoice = { name: string; repo?: string; progress: string; age: string; isCurrent: boolean }

/** The first repo path on Plan.md's `**Repos:**` line, or on the bullet under it. */
export function planRepo(text: string): string | undefined {
  const lines = text.split(/\r?\n/)
  const i = lines.findIndex(l => /^\s*\*\*Repos?:\*\*/i.test(l))
  if (i < 0) return undefined
  const first = (l: string | undefined) => {
    const rest = (l ?? '').replace(/^\s*(?:[-*+]\s+)?(?:\*\*Repos?:\*\*)?\s*/i, '')
    return /^`([^`]+)`/.exec(rest)?.[1] ?? /^([\w.@-]+\/[\w./@-]+)/.exec(rest)?.[1]
  }
  return first(lines[i]) ?? (/^\s*[-*+]\s/.test(lines[i + 1] ?? '') ? first(lines[i + 1]) : undefined)
}

function ago(ms: number): string {
  const m = Math.max(0, Math.round(ms / 60e3))
  if (m < 60) return `${m}m`
  const h = Math.round(m / 60)
  return h < 48 ? `${h}h` : `${Math.round(h / 24)}d`
}

export function choiceOf(name: string, plan: PlanModel, text: string, mtimeMs: number, now: number, current: string | undefined): SessionChoice {
  const live = allSteps(plan).filter(s => s.marker !== 'dropped')
  const done = live.filter(s => s.marker === 'done').length
  const f = live.find(s => s.marker === 'focus')
  const progress = f
    ? `P${f.phase ?? '?'}/S${f.step ?? '?'} in focus · ${done}/${live.length}`
    : live.length ? `${done}/${live.length} done` : 'no open steps'
  return { name, repo: planRepo(text), progress, age: ago(now - mtimeMs), isCurrent: name === current }
}

/**
 * Which picker rows `/agent-turn use <text>` means, as indexes into `choices`:
 * the exact name (any case), else the names starting with it, else the names
 * containing it. Several hits are listed for the user to choose from.
 */
export function matchChoices(choices: readonly SessionChoice[], text: string): number[] {
  const t = text.trim().toLowerCase()
  if (!t) return []
  const idx = (f: (n: string) => boolean) => choices.flatMap((c, i) => (f(c.name.toLowerCase()) ? [i] : []))
  const exact = idx(n => n === t)
  if (exact.length) return exact
  const prefix = idx(n => n.startsWith(t))
  return prefix.length ? prefix : idx(n => n.includes(t))
}

/** `name — repo · progress · age ago`, one picker row as text. */
export const choiceLine = (c: SessionChoice) => `${c.name} — ${[c.repo, c.progress, `${c.age} ago`].filter(Boolean).join(' · ')}`

/** True when the Plan.md text has a `[~]` step (a cheap check before a full parse). */
export const hasFocusMarker = (text: string) => /^\s*[-*+]\s+\[~\]/m.test(text)

// ------------------------------------------------------------------ to-dos

export type TodoStatus = 'pending' | 'in_progress' | 'completed'
export type Todo = { id: string; content: string; status: TodoStatus }

const asStatus = (s: unknown): TodoStatus =>
  s === 'in_progress' || s === 'completed' ? s : 'pending'
const str = (v: unknown) => (typeof v === 'string' ? v : undefined)

/**
 * Folds one of the model's own to-do tool calls into the list. TodoWrite sends
 * the whole list; TaskCreate/TaskUpdate change one item. Returns undefined for
 * any other tool, so the caller can tell "not a to-do call" from "no change".
 */
export function applyTodoCall(
  list: readonly Todo[],
  tool: string,
  input: Record<string, unknown>,
  resultText = '',
): Todo[] | undefined {
  if (tool === 'TodoWrite') {
    const todos = Array.isArray(input.todos) ? input.todos : []
    return todos.map((t: Record<string, unknown>, i) => ({
      id: String(i + 1),
      content: str(t?.content) ?? str(t?.activeForm) ?? '',
      status: asStatus(t?.status),
    }))
  }
  if (tool === 'TaskCreate') {
    const id = /#(\d+)/.exec(resultText)?.[1] ?? /\b(\d+)\b/.exec(resultText)?.[1] ?? String(list.length + 1)
    const content = str(input.subject) ?? str(input.content) ?? str(input.description) ?? ''
    return [...list.filter(t => t.id !== id), { id, content, status: 'pending' }]
  }
  if (tool === 'TaskUpdate') {
    const id = String(input.taskId ?? input.id ?? '')
    if (input.status === 'deleted') return list.filter(t => t.id !== id)
    return list.map(t =>
      t.id !== id
        ? t
        : {
            ...t,
            content: str(input.subject) ?? t.content,
            status: input.status === undefined ? t.status : asStatus(input.status),
          },
    )
  }
  return undefined
}

// ------------------------------------------------------------ edits, tests

const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])

/** The file an edit tool call writes, or undefined for other tools. */
export function editedFile(tool: string, input: Record<string, unknown>): string | undefined {
  if (!EDIT_TOOLS.has(tool)) return undefined
  return str(input.file_path) ?? str(input.notebook_path)
}

/** Session files, settings and skills live under a `.claude/` folder; source and tests do not. */
export const isUnderClaudeDir = (path: string) => /(^|[\\/])\.claude([\\/]|$)/.test(path)

export type TestRun = { label: string; ok: boolean | undefined; summary?: string }

// Each pattern is matched at the start of one command segment, after the
// prefixes below are stripped, so `npm install -D vitest` or `cat test_x.py`
// is not a test run.
const RUNNERS: [RegExp, string][] = [
  [/^claude\s+plugin\s+test\b/, 'claude plugin test'],
  [/^(npm|pnpm|yarn|bun)\s+(run\s+)?test\b/, '$1 test'],
  [/^(vitest|jest|pytest|unittest|tox)\b/, '$1'],
  [/^(go|cargo|deno)\s+test\b/, '$1 test'],
  [/^node\s+--test\b/, 'node --test'],
  [/^(mvn|gradle|\.\/gradlew)\s+test\b|^make\s+(test|check)\b/, '$&'],
  [/^python3?\s+([\w./-]*test_[\w-]+\.py)\b/, '$1'],
]
// Env assignments and launchers that run the next word as the command.
const PREFIX = /^(?:[A-Za-z_]\w*=\S*\s+|npx\s+(?:-y\s+|--yes\s+)?|uv\s+run\s+|python3?\s+-m\s+)/

/** A short label when the Bash command runs a test suite, else undefined. */
export function testLabel(command: string): string | undefined {
  for (const raw of command.split(/&&|\|\||;|\||\n/)) {
    let seg = raw.trim()
    for (let p = PREFIX.exec(seg); p; p = PREFIX.exec(seg)) seg = seg.slice(p[0].length)
    for (const [re, label] of RUNNERS) {
      const m = re.exec(seg)
      if (m) return label.replace(/\$(\d|&)/g, (_, g) => (g === '&' ? m[0] : m[Number(g)] ?? '')).trim()
    }
  }
  return undefined
}

/** Pass/fail and a count line from a test run's output, as far as the text shows. */
export function testOutcome(text: string, isError: boolean): Pick<TestRun, 'ok' | 'summary'> {
  const t = text ?? ''
  const failed = /(\d+)\s+(?:failed|fail)\b/i.exec(t)
  const passed = /(\d+)\s+(?:passed|pass)\b/i.exec(t)
  const parts = [passed && `${passed[1]} passed`, failed && Number(failed[1]) > 0 && `${failed[1]} failed`].filter(Boolean)
  const summary = parts.length ? parts.join(', ') : /\bRan (\d+) tests?\b/.exec(t)?.[0]
  const exit = /^Exit code (\d+)/m.exec(t)
  let ok: boolean | undefined
  if (isError || (exit && exit[1] !== '0') || (failed && Number(failed[1]) > 0) || /^FAILED\b/m.test(t)) ok = false
  else if (passed || /^OK\b/m.test(t) || exit?.[1] === '0') ok = true
  return summary ? { ok, summary } : { ok }
}

// ------------------------------------------------------------- edit gate

const GO = /^\s*["'`]?go[.!]*["'`]?\s*$/i

/** True for a prompt that is just "go" (any case, optional punctuation). */
export const isGoPrompt = (text: string) => GO.test(text)

/**
 * True while SPEC is still open: no Implementation.md entry yet, or a `SPEC ...` status
 * that is not "answered". "SPEC answered" and unknown statuses do not count,
 * because session-executor edits right after "go" and rewrites Status later.
 */
const isSpecOpen = (f: Focus) =>
  f.stage === 'SPEC' && (f.status === undefined || (/^SPEC\b/i.test(f.status.trim()) && !/answered/i.test(f.status)))

/** The warn-only toast for a source edit while the in-focus build step is still at SPEC. */
export function editGateWarning(
  path: string,
  session: string | undefined,
  f: Focus | undefined,
  mode: Mode,
  isGoTurn = false,
): string | undefined {
  if (!session || !f || isGoTurn || isUnderClaudeDir(path) || f.wfType !== 'build' || mode !== 'pair' || !isSpecOpen(f)) return undefined
  const where = `P${f.step.phase ?? '?'}/S${f.step.step ?? '?'}`
  return `Session ${session}: ${where} is still at SPEC; source edits wait for 'go'`
}

/** True when the in-focus build step's Implementation.md entry is past SPEC but has no `### Code` section. */
export const codeSectionMissing = (f: Focus | undefined): boolean =>
  f !== undefined && f.wfType === 'build' && missingCodeSection(f.type, f.status, f.step.design?.hasCode)

/** The warn-only toast for a source edit while the in-focus build step's entry lacks `### Code`. */
export function codeGateWarning(path: string, session: string | undefined, f: Focus | undefined, mode: Mode): string | undefined {
  if (!session || !f || isUnderClaudeDir(path) || mode !== 'pair' || !codeSectionMissing(f)) return undefined
  const where = `P${f.step.phase ?? '?'}/S${f.step.step ?? '?'}`
  return `Session ${session}: ${where}: add the Code section to Implementation.md before building`
}

// --------------------------------------------------------- end-of-turn box

export type BoxInput = {
  banner?: string
  next?: string
  /** The step checklist's count, `3/6`. */
  checklist?: string
  /** The reply's own Next options: they make a box on a turn with nothing else. */
  options?: readonly string[]
  /** No surface draws the box: list the options as text (`Options: a · b`). */
  headless?: boolean
  files: readonly string[]
  tests: readonly TestRun[]
  /** What subagents did this turn ({@link subagentLine}). */
  subagents?: string
  cwd?: string
}

const rel = (p: string, cwd?: string) => (cwd && p.startsWith(cwd + '/') ? p.slice(cwd.length + 1) : p)
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

/** `Changed: a.ts, b.ts (+2 more)`: the turn's files, each once, under `cwd` where they are. */
function changedLine(files: readonly string[], cwd?: string): string {
  const names = [...new Set(files)].map(p => rel(p, cwd))
  const more = names.length > 4 ? ` (+${names.length - 4} more)` : ''
  return `Changed: ${names.slice(0, 4).join(', ')}${more}`
}

/**
 * `by subagents: 3 files, npm test 5 passed`: the files subagents edited this turn (each once)
 * and their last test run; undefined when they did neither.
 */
export function subagentLine(files: readonly string[], tests: readonly TestRun[]): string | undefined {
  const n = new Set(files).size
  const last = tests.at(-1)
  const parts = [
    ...(n ? [`${n} file${n === 1 ? '' : 's'}`] : []),
    ...(last ? [`${last.label} ${last.ok === false ? 'FAILED' : (last.summary ?? (last.ok ? 'passed' : 'ran'))}${last.ok === false && last.summary ? ` (${last.summary})` : ''}`] : []),
  ]
  return parts.length ? `by subagents: ${parts.join(', ')}` : undefined
}

/** The small box of a turn that ended with no answer (reason aborted, error or refusal): what changed so far. */
export function interruptedLines(b: { reason: string; files: readonly string[]; subagents?: string; cwd?: string }): string[] {
  return [
    b.reason === 'aborted' || !b.reason ? 'Interrupted' : `Interrupted (${b.reason})`,
    ...(b.files.length ? [changedLine(b.files, b.cwd)] : []),
    ...(b.subagents ? [b.subagents] : []),
  ]
}

/** The 2-5 lines of the box under the answer; undefined on a turn with nothing to say. */
export function boxLines(b: BoxInput): string[] | undefined {
  // The status line already shows the banner; a box that would only repeat it is noise.
  const hasOptions = (b.options?.length ?? 0) > 0
  if (b.files.length === 0 && b.tests.length === 0 && !b.subagents) return hasOptions ? (b.headless ? [optionsLine(b.options!)] : []) : undefined
  const lines: string[] = []
  if (b.banner) lines.push(b.banner)
  if (b.files.length) lines.push(changedLine(b.files, b.cwd))
  if (b.tests.length) {
    const runs = b.tests.slice(-3).map(t => {
      const word = t.ok === undefined ? 'ran' : t.ok ? 'pass' : 'FAIL'
      return `${t.label} ${word}${t.summary ? ` (${t.summary})` : ''}`
    })
    lines.push(`Tests: ${runs.join(' · ')}`)
  }
  if (b.subagents) lines.push(b.subagents)
  if (b.checklist) lines.push(`Checklist ${b.checklist}`)
  if (b.next) lines.push(cut(`Next: ${b.next}`, 160))
  if (hasOptions && b.headless) lines.push(optionsLine(b.options!))
  return lines
}

const optionsLine = (o: readonly string[]) => `Options: ${o.join(' · ')}`

/** The box as one text; `sep` is ' | ' where only one line can be shown. */
export function boxText(b: BoxInput, sep = '\n'): string | undefined {
  return boxLines(b)?.join(sep)
}

/** `<outstanding> - <message>` for the box's Next line. */
export function nextLine(wf: Wf | undefined, f: Focus | undefined, mode: Mode): string | undefined {
  if (!f) return 'pick a step (session-plan marks it [~])'
  if (!wf) return undefined
  return `${outstanding(wf, f, mode)} - ${wf.message}`
}

// ---------------------------------------------------------------- the pane

export type PaneStep = { marker: Marker; label: string; isFocus: boolean }

/** Everything the pane, the band and `/agent-turn status` draw. Plain data, kept in $.state. */
export type TurnView = {
  session?: string
  banner?: string
  phaseTitle?: string
  progress?: string
  steps: PaneStep[]
  status?: string
  /** "Implementation.md: no Code section" when the in-focus build step is past SPEC without one. */
  codeNote?: string
  /** The in-focus step's feature-design link, `design/state.md#outcomes`. */
  design?: string
  next?: string
  /** A step is in focus; with none, "Next" only repeats the banner's "pick a step". */
  focused?: boolean
  todos: Todo[]
  note?: string
  /** Every session under the cwd, newest first: the pane's picker. */
  choices?: SessionChoice[]
  /** "Last paired step: 13 days ago", across every session's Journal.md under the cwd. */
  lastHole?: string
  /** The focus step's label, `S2 build+hole parse widgets`. */
  stepTitle?: string
  /** The focus step's `### Code` items, ticked from git and the last test run. */
  checklist?: CheckItem[]
  /** Next-step buttons: the last reply's `Next:` options, else from workflow_next. */
  nextOptions?: string[]
  /** True when `nextOptions` came from the model's reply. */
  nextFromReply?: boolean
  /** `session · repo@branch · mode`. */
  header?: string
  /** `P1/S2 build  SPEC ✓  BUILD ●  REVIEW ○  CLOSE ○` while a step is in focus. */
  stepper?: string
  /** `Working tree: 3 files, +12 −4 · last commit abc1234 (25m ago)`. */
  workTree?: string
  /** `Last test: vitest pass (4 passed, 2m ago)`. */
  lastTest?: string
  /** What the last reply's banner named as OFF-FLOW. */
  offFlow?: string
  /** The session-ui dashboard link: only while a dashboard serving this sessions folder runs. */
  dashboard?: string
  /** With no dashboard running: how to start one. */
  dashboardHint?: string
  // Structured copies of the strings above for the drawn pane (added 2026-12-06). All optional:
  // a view stored by an older version lacks them and the pane falls back to the strings.
  /** The session's mode: the header's chip. */
  mode?: Mode
  /** `repo@branch` of the step repo. */
  where?: string
  /** The stepper's stages while a step is in focus. */
  stages?: StageCell[]
  /** What the current stage waits on, as the banner's `*(...)` shows it. */
  outstanding?: string
  /** `P1/S2` and the step type of the step in focus. */
  stepId?: string
  stepType?: string
  /** The step in focus's title alone. */
  stepName?: string
  /** The working tree and last commit as numbers. */
  tree?: TreeFacts
  /** The last test run as facts. */
  test?: TestFacts
  /** The last paired step is older than PAIR_DUE_DAYS (or there is none). */
  holeDue?: boolean
  /** What the agent reported for this session (update_plan / wrap_up). */
  turn?: TurnState
  /** `files say P1/S5`: the agent's step or stage differs from the files. */
  drift?: string
  /** {@link NO_PLAN} after a turn that used tools but reported nothing; gone at the next report. */
  noPlan?: string
  /** The step's changed files and the agent's notes on them (design/dashboard.md "Code done"), in BUILD or REVIEW. */
  code?: CodeFacts
}

export type CodeFile = { path: string; add: number; del: number; notes: number }
export type CodeFacts = { files: CodeFile[]; attention: number; brief?: string; review?: string }

/** The pane shows at most this many files of the Code section, then "+N more". */
export const CODE_FILES_MAX = 5

/**
 * The step's files for the Code section: changed in the work tree (numstat, untracked) or named by the
 * step's notes (committed already), each with its note count; files with no notes first, then by path.
 */
export function codeFactsOf(numstat: string, untracked: readonly string[], notesJson: string | undefined, stepRepo?: string): CodeFacts | undefined {
  let data: { notes?: unknown; brief?: unknown; order?: unknown; repo?: unknown } = {}
  try {
    data = notesJson ? JSON.parse(notesJson) : {}
  } catch {
    data = {}
  }
  // Notes on files in another repo would match a same-named path here; leave them out.
  // data.repo is the git top of the noted files ("" = unknown, "." = the workspace); the step folder may sit below it.
  const r = typeof data.repo === 'string' ? data.repo : ''
  const otherRepo = stepRepo !== undefined && r !== '' && r !== '.' && stepRepo !== r && !stepRepo.startsWith(`${r}/`)
  const notes = (otherRepo || !Array.isArray(data.notes) ? [] : data.notes)// Cards on session files (Plan.md, design/) are not code notes.
    .filter((n): n is { file: string; weight?: string } => !!n && typeof (n as { file?: unknown }).file === 'string' && (n as { in?: unknown }).in !== 'session')
  const files = new Map<string, CodeFile>()
  const add = (path: string, a = 0, d = 0) => {
    if (!path || path.includes('.claude/')) return
    const f = files.get(path) ?? { path, add: 0, del: 0, notes: 0 }
    files.set(path, { ...f, add: f.add + a, del: f.del + d })
  }
  for (const row of numstat.split('\n')) {
    const [a, d, path] = row.split('\t')
    if (path) add(path.trim(), Number(a) || 0, Number(d) || 0)
  }
  for (const u of untracked) add(u)
  for (const n of notes) {
    add(n.file)
    const f = files.get(n.file)
    if (f) f.notes++
  }
  if (!files.size) return undefined
  const brief = typeof data.brief === 'string' && data.brief ? data.brief.split(/(?<=\.)\s/)[0] : undefined
  return {
    files: [...files.values()].sort((x, y) => Number(x.notes > 0) - Number(y.notes > 0) || x.path.localeCompare(y.path)),
    attention: notes.filter(n => n.weight === 'attention').length,
    ...(brief ? { brief } : {}),
  }
}

/** The Code section's lines: a head, a line per file (at most {@link CODE_FILES_MAX}), the brief. */
export function codeLines(c: CodeFacts): Line[] {
  const noted = c.files.filter(f => f.notes).length
  const lines: Line[] = [[{ text: 'Code ', tone: 'bold' }, { text: `${c.files.length} file${c.files.length === 1 ? '' : 's'} · ${noted} with notes`, tone: 'dim' }]]
  for (const f of c.files.slice(0, CODE_FILES_MAX)) {
    lines.push([
      { text: f.path },
      ...(f.add || f.del ? [{ text: ' ' }, { text: `+${f.add}`, tone: 'success' as const }, { text: ' ' }, { text: `−${f.del}`, tone: 'error' as const }] : []),
      f.notes ? { text: ` · ${f.notes} note${f.notes === 1 ? '' : 's'}`, tone: 'dim' as const } : { text: ' · no notes', tone: 'warning' as const },
    ])
  }
  if (c.files.length > CODE_FILES_MAX) lines.push([{ text: `+${c.files.length - CODE_FILES_MAX} more`, tone: 'dim' }])
  if (c.brief) lines.push([{ text: c.brief, tone: 'dim' }])
  if (c.attention) lines.push([{ text: `${c.attention} attention note${c.attention === 1 ? '' : 's'} — read ${c.attention === 1 ? 'it' : 'these'} first`, tone: 'warning' }])
  return lines
}

export const NO_PLAN = 'this turn reported no plan'

/** The warning for a finished turn: files changed, but neither update_plan nor wrap_up (MCP or shell) called.
 * A turn that only read, ran commands or talked owes no plan (Phase 52, D3). `files` drives the notes warning only. */
export const noPlanOf = (t: { usedTool: boolean; reported: boolean; files?: string[]; noted?: boolean; edited?: string[] }, stage?: string) => {
  // `edited`: every file the turn changed (default `files`); `files` may be narrowed to those still needing a note.
  if (t.usedTool && !t.reported && (t.edited ?? t.files ?? []).length) return NO_PLAN
  // In BUILD or REVIEW, code the agent changed should carry notes (design/notes.md "Rules the tools enforce").
  const code = new Set((t.files ?? []).filter(f => !f.includes('/.claude/')))
  if ((stage === 'BUILD' || stage === 'REVIEW') && code.size && !t.noted) {
    return `this turn changed ${code.size} file${code.size === 1 ? '' : 's'} and left no notes`
  }
  return undefined
}

/** What the next turn's model reads about the last turn's {@link noPlanOf} warning (the user saw it in the box). */
export const carryText = (warning: string) =>
  `agent-turn: the last turn ${warning.replace(/^this turn /, '')}. ${warning === NO_PLAN
    ? 'Call update_plan when work starts and wrap_up before a reply that waits on the user.'
    : 'Call the note tool on those files (why, risks, guesses).'}`

export type ReviewAnswer = { step: string; batch: string; q: string; a: string; at: string }

/** The most answers passed to the model at once (the newest kept). */
export const MAX_ANSWERS = 5

/**
 * The review answers (from the dashboard's Review tick, `notes/P..-S...answers.json`) stamped after `shown`, oldest
 * first, skipped ones left out, at most {@link MAX_ANSWERS}; and the new `shown`. On the first read (`shown` '')
 * nothing is passed: what is on disk then was answered before this conversation, and `shown` becomes its newest
 * stamp ('0' with none, so every later answer counts). A bad file gives no answers.
 */
export function unseenAnswers(files: { step: string; json: string | undefined }[], shown: string): { answers: ReviewAnswer[]; shown: string } {
  const all: ReviewAnswer[] = []
  for (const f of files) {
    let d: unknown
    try {
      d = f.json ? JSON.parse(f.json) : {}
    } catch {
      continue
    }
    for (const [batch, v] of Object.entries(d && typeof d === 'object' ? d : {})) {
      const x = v as { q?: unknown; a?: unknown; at?: unknown } | null
      if (x && typeof x.q === 'string' && typeof x.a === 'string' && typeof x.at === 'string') all.push({ step: f.step, batch, q: x.q, a: x.a, at: x.at })
    }
  }
  const max = all.reduce((m, x) => (x.at > m ? x.at : m), shown)
  if (!shown) return { answers: [], shown: max || '0' }
  const answers = all.filter(x => x.at > shown && x.a !== '').sort((x, y) => (x.at < y.at ? -1 : x.at > y.at ? 1 : 0)).slice(-MAX_ANSWERS)
  return { answers, shown: max }
}

/** What the next turn's model reads about the user's answer to a review question. */
export const answerText = (r: ReviewAnswer) =>
  `agent-turn: the user answered the review question for ${r.step} ${r.batch}: Q: ${r.q} A: ${r.a}. If the answer is wrong, correct it in one or two plain sentences; if right, say nothing about it.`

// ------------------------------------------------------------ notes rule (agent_turn.py notes_missing)

/** A staged file with fewer changed lines needs no note (agent_turn.py MIN_NOTE_LINES). */
export const MIN_NOTE_LINES = 5
// Lock files, built or vendored code and session files need no note (agent_turn.py NO_NOTE).
export const NO_NOTE = /(^|\/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|uv\.lock|poetry\.lock|Cargo\.lock|[^/]*\.min\.(js|css))$|(^|\/)(dist|build|node_modules|vendor)\/|(^|\/)\.claude\//

export type NotesFile = { files: string[]; waived: boolean; repo: string }

/** The noted files, the waiver and the repo (from the workspace) of a notes file; empty on a bad or missing file. */
export function notesFileOf(json: string | undefined): NotesFile {
  let d: { notes?: unknown; waived?: unknown; repo?: unknown } = {}
  try {
    d = json ? JSON.parse(json) : {}
  } catch {
    d = {}
  }
  const files = (Array.isArray(d.notes) ? d.notes : []).filter(n => (n as { in?: unknown } | null)?.in !== 'session').map(n => (n as { file?: unknown } | null)?.file).filter((f): f is string => typeof f === 'string' && f !== '')
  return { files, waived: !!d.waived, repo: typeof d.repo === 'string' ? d.repo : '' }
}

/** Whether the repo-relative `rel` is one of the repo-relative `noted` paths (a leading `./` ignored). */
export const isNoted = (rel: string, noted: Iterable<string>) => [...noted].some(f => f.replace(/^\.\//, '') === rel.replace(/^\.\//, ''))

/** Staged files (`git diff --cached --numstat -z`) with 5+ changed lines that need a note and have none. */
export function unnotedStaged(numstat: string, noted: readonly string[]): string[] {
  return numstat.split(/[\0\n]/).flatMap(row => {
    const [a = '', d = '', name = ''] = row.split('\t')
    const size = (Number(a) || 0) + (Number(d) || 0)
    return name && size >= MIN_NOTE_LINES && !NO_NOTE.test(name) && !isNoted(name, noted) ? [name] : []
  })
}

// `git commit` options whose value is the next word (a short cluster ending in one of m F C c t takes one too).
const COMMIT_VALUE_OPTS = new Set(['--author', '--date', '--fixup', '--squash', '--cleanup', '--trailer', '--reuse-message', '--reedit-message', '--template', '--message', '--file'])

/**
 * A Bash command that commits the whole index with `git commit`: `{ dir }` with the folder it runs
 * in (from `cd` segments before it and `-C`; relative ones stay relative), `{}` when the command
 * names no folder. Undefined for any other command and whenever the commit is not a plain whole-index
 * commit or its folder is unclear (a pathspec, `--only`, `--dry-run`, `--help`, a quoted or `~` folder):
 * the caller then lets it run. Quoted text and heredocs are never read as commands.
 */
export function gitCommitOf(command: string): { dir?: string } | undefined {
  const Q = '\u0000Q'
  const text = command.split('<<')[0]!.replace(/'[^']*'|"(?:[^"\\]|\\.)*"/g, Q)
  const join = (base: string | undefined, d: string) => (d.startsWith('/') || base === undefined ? d : `${base}/${d}`)
  const unclear = (d: string) => d.includes(Q) || /^[~-]|\$/.test(d)
  let dir: string | undefined
  let isUnclear = false
  for (const raw of text.split(/&&|\|\||;|\||\n/)) {
    let seg = raw.trim()
    for (let p = PREFIX.exec(seg); p; p = PREFIX.exec(seg)) seg = seg.slice(p[0].length)
    const cd = /^cd(?:\s+(\S+))?\s*$/.exec(seg)
    if (cd) {
      if (!cd[1] || unclear(cd[1])) isUnclear = true
      else dir = join(dir, cd[1])
      continue
    }
    const m = /^git((?:\s+(?:-C|-c)\s+\S+|\s+--?[\w-]+(?:=\S+)?)*)\s+commit(?:\s+(.*))?$/.exec(seg)
    if (!m) continue
    const c = /\s-C\s+(\S+)/.exec(m[1]!)
    if (isUnclear || (c && unclear(c[1]!))) return undefined
    const args = (m[2] ?? '').split(/\s+/).filter(Boolean)
    for (let i = 0; i < args.length; i++) {
      const a = args[i]!
      if (['--', '-o', '--only', '--dry-run', '--help', '-h'].includes(a) || a.startsWith('--pathspec-from-file')) return undefined
      if (COMMIT_VALUE_OPTS.has(a) || /^-[a-zA-Z]*[mFCct]$/.test(a)) i++
      else if (!a.startsWith('-')) return undefined // a bare (or quoted) path: a partial commit
    }
    return c ? { dir: join(dir, c[1]!) } : dir !== undefined ? { dir } : {}
  }
  return undefined
}

// Commands that send work out of this computer (hook.py OUTWARD; keep the two the same).
const OUTWARD = /^(?:(?:\S*\/)?git(?:\s+(?:-C|-c)\s+\S+|\s+--?[\w-]+(?:=\S+)?)*\s+push\b(?!.*(?:\s--dry-run|\s-n\b))|gh\s+pr\s+(?:create|merge)\b|gh\s+release\s+create\b|glab\s+mr\s+(?:create|merge)\b)/
// What may stand before a command: shell words, and programs that run the rest of the line.
const WRAPPER = /^(?:[({!]\s*|(?:then|do|else|elif|if|while|until|command|exec|sudo|nohup|time|env|xargs|timeout\s+\S+)\s+)/
const HEREDOC = /(?<!<)<<(?!<)-?\s*(['"]?)(\w+)\1([^\n]*)\n[\s\S]*?(?:(?<=\n)[ \t]*\2(?=[ \t]*(?:\n|\)|$))|$)/g
const SHELL_C = /\b(?:ba|z|da)?sh\s+-\w*c\s+(?:'([^']*)'|"((?:[^"\\]|\\.)*)")/g
const PUSH_WORD = '(?:push\\w*|prs?|mrs?|pull requests?|merge requests?|merge|ship\\w*|releas\\w*|publish\\w*)'
const HAS_PUSH = new RegExp(`\\b${PUSH_WORD}\\b`, 'i')
const NOT_FORGET = /\b(?:don'?t|don’t|do not|never)\s+(?:forget|hesitate)\b/gi
// "don't push" anywhere holds it, whatever else the message says: a question is cheaper than an unwanted push.
const DONT_PUSH = new RegExp(`\\b(?:don'?t|don’t|do not|never|not)\\b[^.,:;!?\\n]{0,30}?\\b${PUSH_WORD}\\b`, 'i')
// "no PR", "without merging", "I'll push", "push it myself", "push later": not a request.
const NO_PUSH = new RegExp(
  `\\b(?:no|without)\\b[^.,:;!?\\n]{0,30}?\\b${PUSH_WORD}\\b|\\bI(?:['’]?ll| will| can)\\b[^.,:;!?\\n]{0,20}?\\b${PUSH_WORD}\\b` +
    `|\\b${PUSH_WORD}(?:\\s+\\w+)?\\s+(?:myself|later)\\b`,
  'gi',
)
const YES = /^\s*["'`]?(?:y|yes|yep|yeah|ok|okay|sure|go|go ahead|do it|please do)\b[\s\S]{0,20}$/i
const NOT_THE_USER = /^\s*<(?:task-notification|side-sessions-event|system)/i

/** "git push", "gh pr create", ... when a Bash command sends work out; else undefined. Quoted text never counts, except what `bash -c` runs. */
export function outwardOf(command: string): string | undefined {
  const bare = command.replace(HEREDOC, '$3\n')
  for (const m of bare.matchAll(SHELL_C)) {
    const inner = outwardOf(m[1] ?? m[2] ?? '')
    if (inner) return inner
  }
  const text = bare.replace(/'[^']*'|"(?:[^"\\]|\\.)*"/g, '\u0000Q').replace(/(^|\s)#[^\n]*/g, '$1')
  const before = (seg: string) => PREFIX.exec(seg) ?? WRAPPER.exec(seg)
  for (const raw of text.split(/&&|\|\||;|\||\n|(?<![>&])&(?![>&])/)) {
    let seg = raw.trim()
    for (let p = before(seg); p; p = before(seg)) seg = seg.slice(p[0].length)
    if (OUTWARD.test(seg)) return /^g(?:h|lab)\s/.test(seg) ? seg.split(/\s+/).slice(0, 3).join(' ') : 'git push'
  }
  return undefined
}

/**
 * Whether the user's message asks for a push, or says yes to an offer (the last wrap-up's recap and
 * options) that named one. Undefined when the message is not the user's: their last word then stands.
 */
export function pushAsked(prompt: string, offered = ''): boolean | undefined {
  if (!prompt.trim() || NOT_THE_USER.test(prompt)) return undefined
  const said = prompt.replace(NOT_FORGET, ' ')
  if (DONT_PUSH.test(said)) return false
  const text = said.replace(NO_PUSH, ' ')
  if (HAS_PUSH.test(text) || prompt.includes('<ci-monitor-event')) return true
  return text === prompt && YES.test(prompt) && HAS_PUSH.test(offered)
}

/** The files a `note` call stored, from agent_turn.py's `noted: a, b` line (refused notes are not on it). */
export const notedOfOutput = (stdout: string) => (/^noted: (.*)$/m.exec(stdout)?.[1] ?? '').split(', ').filter(Boolean)

const BOX: Record<Marker, string> = { todo: '[ ]', focus: '[~]', done: '[x]', dropped: '[-]' }

/** Builds the view from a parsed plan. */
export function viewOf(
  session: string,
  plan: PlanModel,
  f: Focus | undefined,
  wf: Wf | undefined,
  todos: readonly Todo[],
  archived?: Archived,
): TurnView {
  const phase = currentPhase(plan)
  const prog = phase ? phaseProgress(phase) : undefined
  return {
    session,
    banner: bannerOf(session, plan, f, wf, archived),
    header: headerOf(session, plan.mode),
    mode: plan.mode,
    ...(f
      ? {
          stepper: stepperOf(f, wf),
          stages: stagesOf(f, wf),
          outstanding: outstanding(wf, f, plan.mode),
          stepId: `P${f.step.phase ?? '?'}/S${f.step.step ?? '?'}`,
          stepType: f.step.type ?? f.type,
          stepName: f.step.title,
        }
      : {}),
    focused: f !== undefined,
    phaseTitle: phase ? `Phase ${phase.number}${phase.title ? ` - ${phase.title}` : ''}` : undefined,
    progress: prog ? `${prog.done}/${prog.total}` : undefined,
    steps: (phase?.steps ?? []).map(s => ({
      marker: s.marker,
      label: stepLabel(s),
      isFocus: f?.step === s,
    })),
    status: f?.status ?? (f ? 'no Implementation.md entry yet' : undefined),
    ...(codeSectionMissing(f) ? { codeNote: 'Implementation.md: no Code section' } : {}),
    ...designOf(f?.step),
    ...(f ? { stepTitle: stepLabel(f.step) } : {}),
    next: nextLine(wf, f, plan.mode),
    todos: [...todos],
  }
}

const stepLabel = (s: Step) => `S${s.step ?? '?'} ${s.type ?? ''} ${s.title}`.replace(/\s+/g, ' ').trim()

/** `{ design: 'design/state.md#outcomes' }` when the step has a `design:` link, else nothing. */
function designOf(s: Step | undefined): { design?: string } {
  const d = s?.designLink
  return d ? { design: `${d.path}${d.anchor ? `#${d.anchor}` : ''}` } : {}
}

/**
 * One pane row. `buttons`: the Next buttons are drawn right after it. `link`: a
 * hyperlink drawn after the text (`text` is what comes before it).
 */
export type Row = { text: string; tone?: 'dim' | 'bold' | 'accent'; buttons?: true; link?: { href: string; label: string } }

const TODO_BOX: Record<TodoStatus, string> = { pending: '[ ]', in_progress: '[~]', completed: '[x]' }
const FOLD: Partial<Record<Marker, string>> = { done: '✓', dropped: '–' }

/** The pane's rows, each cut to the pane's width (a link row keeps room for its label). */
export function paneRows(v: TurnView, width = 60): Row[] {
  const w = Math.max(20, width)
  const rows: Row[] = []
  if (!v.session) {
    rows.push({ text: v.note ?? 'No session here (.claude/sessions/ in the project root or a folder above it).', tone: 'dim' })
    if (v.nextOptions?.length) rows.push({ text: 'Next:', buttons: true })
  } else {
    rows.push({ text: v.header ?? v.session, tone: 'bold' })
    if (v.offFlow) rows.push({ text: `OFF-FLOW: ${v.offFlow}`, tone: 'accent' })
    if (v.drift) rows.push({ text: `${[v.turn?.step, v.turn?.stage].filter(Boolean).join(' ')} · ${v.drift}`, tone: 'accent' })
    if (v.noPlan) rows.push({ text: v.noPlan, tone: 'accent' })
    for (const l of turnLines(v.turn)) rows.push({ text: lineText(l), tone: l[0]?.tone === 'dim' ? 'dim' : l[0]?.tone === 'bold' ? 'bold' : undefined })
    rows.push(v.focused && v.stepper ? { text: v.stepper } : { text: v.banner ?? `[${v.session}]` })
    if (v.focused) {
      if (v.stepTitle) rows.push({ text: `${v.stepTitle}${v.design ? ` · design: ${v.design}` : ''}`, tone: 'accent' })
      if (v.status) rows.push({ text: `Status: ${v.status}`, tone: 'dim' })
      if (v.codeNote) rows.push({ text: v.codeNote, tone: 'accent' })
      if (v.checklist?.length) {
        rows.push({ text: `Checklist ${checklistCount(v.checklist)}` })
        for (const c of v.checklist) rows.push({ text: `  ${c.done ? '[x]' : '[ ]'} ${c.label}`, tone: c.done ? 'dim' : undefined })
      }
    }
    if (v.workTree) rows.push({ text: v.workTree, tone: 'dim' })
    if (v.code) {
      const bare = v.code.files.filter(f => !f.notes).length
      rows.push({ text: `code: ${v.code.files.length} files${bare ? `, ${bare} with no notes` : ''}${v.code.attention ? `, ${v.code.attention} attention` : ''}`, tone: bare || v.code.attention ? 'accent' : 'dim' })
    }
    if (v.lastTest) rows.push({ text: v.lastTest, tone: 'dim' })
    if ((v.focused && v.next) || v.nextOptions?.length) rows.push({ text: v.focused && v.next ? `Next: ${v.next}` : 'Next:', buttons: true })
    if (v.phaseTitle) {
      const folded = v.steps.filter(s => FOLD[s.marker]).map(s => `${FOLD[s.marker]} ${s.label.split(' ')[0]}`)
      const fold = folded.length ? `  (folded: ${folded.join(' ')})` : ''
      rows.push({ text: `${v.phaseTitle}${v.progress ? ` · ${v.progress} done` : ''}${fold}` })
      for (const s of v.steps) if (!FOLD[s.marker]) rows.push({ text: `  ${BOX[s.marker]} ${s.label}`, tone: s.isFocus ? 'accent' : undefined })
    }
    if (v.lastHole || v.dashboard || v.dashboardHint) {
      const text = v.dashboard ? (v.lastHole ? `${v.lastHole} · ` : '') : [v.lastHole, v.dashboardHint].filter(Boolean).join(' · ')
      rows.push(v.dashboard ? { text, tone: 'dim', link: { href: v.dashboard, label: 'Open in dashboard' } } : { text, tone: 'dim' })
    }
  }
  if (v.todos.length) {
    const done = v.todos.filter(t => t.status === 'completed').length
    rows.push({ text: `To-dos ${done}/${v.todos.length}`, tone: 'bold' })
    for (const t of v.todos) rows.push({ text: `${TODO_BOX[t.status]} ${t.content}`, tone: t.status === 'completed' ? 'dim' : t.status === 'in_progress' ? 'accent' : undefined })
  }
  return rows.map(r => ({ ...r, text: cut(r.text, r.link ? Math.max(0, w - r.link.label.length) : w) }))
}

/** The Desktop widget: a glance of at most 3 rows (banner, step, checklist or to-do in progress). */
export function widgetRows(v: TurnView): Row[] {
  if (!v.session) return paneRows(v).slice(0, 1)
  const rows: Row[] = [{ text: v.banner ?? `[${v.session}]`, tone: 'bold' }]
  if (v.offFlow) rows.push({ text: `OFF-FLOW: ${v.offFlow}`, tone: 'accent' })
  if (v.focused && (v.stepTitle || v.status)) rows.push({ text: v.stepTitle ?? `Status: ${v.status}`, tone: 'accent' })
  const doing = v.todos.find(t => t.status === 'in_progress')
  if (v.focused && v.checklist?.length) rows.push({ text: `Checklist ${checklistCount(v.checklist)}` })
  else if (doing) rows.push({ text: `[~] ${doing.content}` })
  return rows.slice(0, 3)
}

// ------------------------------------------------------------ the pane's look
// The drawn pane: sections of colored segments. register.tsx maps each tone to a theme
// color (so it fits any light or dark theme) and draws the cards; every layout choice
// (glyphs, bars, cuts, which sections show at a width) is made here.

/** A segment's meaning; register.tsx maps it to a theme color, bold or dim. */
export type Tone = 'accent' | 'success' | 'error' | 'warning' | 'dim' | 'bold' | 'title'
/** A run of text in one tone. `chip`: drawn as a small inverse label (its text carries its padding). `mono`: a bar, kept on the monospaced face. */
export type Seg = { text: string; tone?: Tone; chip?: true; mono?: true }
/** One drawn row. */
export type Line = Seg[]
export type SectionKind = 'header' | 'turn' | 'stepper' | 'step' | 'evidence' | 'code' | 'next' | 'phase' | 'footer' | 'todos' | 'note'
/**
 * One block of the pane. `card`: drawn in a rounded border. `buttons`: the Next buttons
 * follow its lines. `link`: drawn after its last line (that line is the text before it).
 */
export type Section = { kind: SectionKind; lines: Line[]; card?: true; buttons?: true; link?: { href: string; label: string } }
/** Plain rows under {@link PLAIN_BELOW} columns, else sections; `gap` rows between sections. */
export type PaneLook = { plain: true; rows: Row[] } | { plain: false; sections: Section[]; gap: number }

/** Under this many columns the pane drops cards, bars and chips for plain rows. */
export const PLAIN_BELOW = 40
/** Cells a rounded card takes from the width: two borders and one padding cell a side. */
export const CARD_CHROME = 4
/** Cells of a progress bar. */
export const BAR_CELLS = 8

/** The mode chip's tone: loop runs unattended, so it reads as a warning. */
export const MODE_TONE: Record<Mode, Tone> = { pair: 'accent', batch: 'success', loop: 'warning' }
const STAGE_TONE: Record<StageMark, Tone | undefined> = { done: 'success', current: 'accent', todo: 'dim', skip: 'dim' }
const STEP_GLYPH: Record<Marker, string> = { todo: '○', focus: '●', done: '✓', dropped: '–' }
const TODO_GLYPH: Record<TodoStatus, string> = { pending: '○', in_progress: '●', completed: '✓' }

/**
 * `████░░░░` as its filled and empty parts. Rounded, but never full before the end
 * nor empty after a start; `total` 0 or less is all empty.
 */
export function bar(done: number, total: number, cells = BAR_CELLS): { filled: string; empty: string } {
  const n = Math.max(1, cells)
  let k = total > 0 ? Math.round((Math.min(Math.max(done, 0), total) / total) * n) : 0
  if (total > 0 && done > 0 && done < total) k = Math.min(n - 1, Math.max(1, k))
  return { filled: '█'.repeat(k), empty: '░'.repeat(n - k) }
}

/** A bar and its count as segments: filled in success, empty dim, `3/6` dim. */
export function barSegs(done: number, total: number, cells = BAR_CELLS): Seg[] {
  const b = bar(done, total, cells)
  return [
    ...(b.filled ? [{ text: b.filled, tone: 'success' as const, mono: true as const }] : []),
    ...(b.empty ? [{ text: b.empty, tone: 'dim' as const, mono: true as const }] : []),
    { text: ` ${done}/${total}`, tone: 'dim' },
  ]
}

/** `3/6` as numbers; undefined for anything else. */
const ratio = (s?: string) => {
  const m = /^(\d+)\/(\d+)$/.exec(s ?? '')
  return m ? { done: Number(m[1]), total: Number(m[2]) } : undefined
}

/** Cuts a line to `max` cells, the last kept segment ending in `…`. */
export function fitLine(line: Line, max: number): Line {
  const out: Line = []
  let used = 0
  for (const seg of line) {
    const room = max - used
    if (room <= 0) break
    if (seg.text.length <= room) {
      out.push(seg)
      used += seg.text.length
      continue
    }
    out.push({ ...seg, text: room > 1 ? `${seg.text.slice(0, room - 1)}…` : '…' })
    break
  }
  return out
}

/**
 * The agent's task list with ticks, then the wrap-up recap and test result. Dimmed under a
 * `Previous turn` title once the next turn has started; `Interrupted` when the turn was cut.
 */
export function turnLines(t: TurnState | undefined): Line[] {
  if (!t || (!t.plan.length && !t.wrap)) return []
  const old = t.previous === true
  const done = t.plan.filter(i => i.state === 'done').length
  const title = old ? 'Previous turn' : t.interrupted ? 'Interrupted' : 'This turn'
  const lines: Line[] = [[{ text: title, tone: old ? 'dim' : 'bold' }, ...(t.plan.length ? [{ text: ` ${done}/${t.plan.length}`, tone: 'dim' as const }] : [])]]
  for (const i of t.plan) {
    const glyph = i.state === 'done' ? '✓' : i.state === 'now' ? '●' : '○'
    const tone: Tone | undefined = old || i.state === 'done' ? 'dim' : i.state === 'now' ? 'accent' : undefined
    lines.push([{ text: `${glyph} `, tone: old ? 'dim' : i.state === 'done' ? 'success' : tone ?? 'dim' }, { text: i.text, ...(tone ? { tone } : {}) }])
  }
  if (t.wrap?.recap) lines.push([{ text: 'Recap ', tone: 'dim' }, { text: t.wrap.recap, ...(old ? { tone: 'dim' as const } : {}) }])
  if (t.wrap?.tests) lines.push([{ text: `Tests ${t.wrap.tests}`, tone: 'dim' }])
  return lines
}

/** The text a line shows. */
export const lineText = (l: Line) => l.map(s => s.text).join('')

/** The header's `repo@branch`: the view's own, else the middle of an older view's header string. */
function whereIn(v: TurnView): string | undefined {
  if (v.where) return v.where
  const parts = (v.header ?? '').split(' · ')
  return parts.length === 3 ? parts[1] : undefined
}

/** The stepper: `✓ SPEC ─ ● BUILD ─ ○ REVIEW ─ ○ CLOSE`, then the outstanding item (own line when it does not fit). */
export function stepperLines(stages: readonly StageCell[], out: string | undefined, width: number): Line[] {
  const line: Line = []
  stages.forEach((c, i) => {
    if (i) line.push({ text: ' ─ ', tone: 'dim' })
    line.push({ text: `${STAGE_GLYPH[c.mark]} ${c.name}`, tone: STAGE_TONE[c.mark] })
  })
  if (!out || out === '?') return [line]
  const tail: Seg[] = [{ text: ' · ', tone: 'dim' }, { text: out, tone: 'accent' }]
  return lineText(line).length + 3 + out.length <= width ? [[...line, ...tail]] : [line, [{ text: '  waits on ', tone: 'dim' }, { text: out, tone: 'accent' }]]
}

/** A checklist item: `✓ src/a.ts  parse`, the path in the default color, the note dim. */
function checkLine(c: CheckItem): Line {
  const glyph: Seg = c.done ? { text: '✓ ', tone: 'success' } : { text: '○ ', tone: 'dim' }
  const head = c.path && c.label.startsWith(c.path) ? c.path : c.kind === 'tests' ? c.label.split(/\s{2,}/)[0]! : c.label
  const note = c.label.slice(head.length)
  return [glyph, { text: head }, ...(note ? [{ text: note, tone: 'dim' as const }] : [])]
}

/** The evidence row's two lines: `7 files +312 −88 · abc1234 25m ago`, `✓ vitest pass · 4 passed · 2m ago`. */
export function evidenceLines(v: TurnView): Line[] {
  const lines: Line[] = []
  const t = v.tree
  if (t) {
    const tree: Line = t.files
      ? [{ text: `${t.files} file${t.files === 1 ? '' : 's'} ` }, { text: `+${t.add}`, tone: 'success' }, { text: ' ' }, { text: `−${t.del}`, tone: 'error' }]
      : [{ text: 'clean', tone: 'dim' }]
    lines.push([...tree, ...(t.sha ? [{ text: ` · ${t.sha} ${t.age} ago`, tone: 'dim' as const }] : [])])
  } else if (v.workTree) lines.push([{ text: v.workTree, tone: 'dim' }])
  const r = v.test
  if (r) {
    const head: Seg =
      r.ok === undefined ? { text: `${r.label} ran`, tone: 'dim' } : r.ok ? { text: `✓ ${r.label} pass`, tone: 'success' } : { text: `✗ ${r.label} FAIL`, tone: 'error' }
    lines.push([head, { text: ` · ${[r.summary, `${r.age} ago`].filter(Boolean).join(' · ')}`, tone: 'dim' }])
  } else if (v.lastTest) lines.push([{ text: v.lastTest, tone: 'dim' }])
  return lines
}

/**
 * The drawn pane at `width` columns: under {@link PLAIN_BELOW}, the plain {@link paneRows};
 * else header, stepper, step card, evidence, Next, phase, footer and to-dos as sections,
 * every line cut to the width (a card's to the width less {@link CARD_CHROME}).
 * `placement` `inline` draws no blank row between sections (the inline slot is small).
 */
export function paneLook(v: TurnView, width = 60, placement?: string): PaneLook {
  if (width < PLAIN_BELOW) return { plain: true, rows: paneRows(v, width) }
  const w = width
  const inner = Math.max(10, w - CARD_CHROME)
  const sections: Section[] = []
  const todos = v.todos ?? []
  if (!v.session) {
    sections.push({ kind: 'note', lines: [[{ text: v.note ?? 'No session here (.claude/sessions/ in the project root or a folder above it).', tone: 'dim' }]] })
    if (v.nextOptions?.length) sections.push({ kind: 'next', lines: [[{ text: 'Next', tone: 'accent' }]], buttons: true })
  } else {
    // Header: name, mode chip, repo@branch; OFF-FLOW as a warning chip.
    const header: Line[] = [[{ text: v.session, tone: 'title' }, ...(v.mode ? [{ text: ' ' }, { text: ` ${v.mode} `, tone: MODE_TONE[v.mode] ?? 'accent', chip: true as const }] : [])]]
    const where = whereIn(v)
    if (where) header.push([{ text: where, tone: 'dim' }])
    if (v.offFlow) header.push([{ text: ' OFF-FLOW ', tone: 'warning', chip: true }, { text: ` ${v.offFlow}`, tone: 'warning' }])
    if (v.drift) header.push([{ text: [v.turn?.step, v.turn?.stage].filter(Boolean).join(' '), tone: 'accent' }, { text: ' ' }, { text: ` ${v.drift} `, tone: 'warning', chip: true }])
    if (v.noPlan) header.push([{ text: v.noPlan, tone: 'warning' }])
    sections.push({ kind: 'header', lines: header })
    const said = turnLines(v.turn)
    if (said.length) sections.push({ kind: 'turn', lines: said })
    // Stepper, or the banner with no step in focus (or an older view with no stages).
    sections.push({
      kind: 'stepper',
      lines: v.focused && v.stages?.length ? stepperLines(v.stages, v.outstanding, w) : [[{ text: v.focused && v.stepper ? v.stepper : v.banner ?? `[${v.session}]` }]],
    })
    if (v.focused) {
      const card: Line[] = []
      if (v.stepId) {
        card.push([{ text: v.stepId, tone: 'accent' }, ...(v.stepType ? [{ text: ` ${v.stepType}`, tone: 'dim' as const }] : [])])
        if (v.stepName) card.push([{ text: v.stepName, tone: 'bold' }])
      } else if (v.stepTitle) card.push([{ text: v.stepTitle, tone: 'bold' }])
      if (v.design) card.push([{ text: `design: ${v.design}`, tone: 'dim' }])
      if (v.status) card.push([{ text: 'Status ', tone: 'dim' }, { text: v.status }])
      if (v.codeNote) card.push([{ text: v.codeNote, tone: 'warning' }])
      if (v.checklist?.length) {
        const done = v.checklist.filter(c => c.done).length
        card.push([{ text: 'Checklist ', tone: 'dim' }, ...barSegs(done, v.checklist.length)])
        for (const c of v.checklist) card.push(checkLine(c))
      }
      if (card.length) sections.push({ kind: 'step', lines: card, card: true })
    }
    const ev = evidenceLines(v)
    if (ev.length) sections.push({ kind: 'evidence', lines: ev })
    if (v.code) {
      const lines = codeLines(v.code)
      // The link follows the last line: the attention line when there is one, else a blank line.
      sections.push({ kind: 'code', lines: v.code.review && !v.code.attention ? [...lines, []] : lines, ...(v.code.review ? { link: { href: v.code.review, label: 'Review' } } : {}) })
    }
    if ((v.focused && v.next) || v.nextOptions?.length) {
      sections.push({ kind: 'next', lines: [[{ text: 'Next', tone: 'accent' }, ...(v.focused && v.next ? [{ text: `  ${v.next}` }] : [])]], buttons: true })
    }
    if (v.phaseTitle) {
      const steps = v.steps ?? []
      const prog = ratio(v.progress)
      const lines: Line[] = [[{ text: v.phaseTitle, tone: 'bold' }, ...(prog ? [{ text: '  ' }, ...barSegs(prog.done, prog.total)] : [])]]
      for (const s of steps) {
        if (s.marker === 'done' || s.marker === 'dropped') continue
        const focus = s.isFocus || s.marker === 'focus'
        lines.push([{ text: `${STEP_GLYPH[s.marker]} `, tone: focus ? 'accent' : 'dim' }, { text: s.label, ...(focus ? { tone: 'accent' as const } : {}) }])
      }
      const done = steps.filter(s => s.marker === 'done').length
      const dropped = steps.filter(s => s.marker === 'dropped').length
      const folded = [done ? `✓ ${done} done` : '', dropped ? `– ${dropped} dropped` : ''].filter(Boolean).join(' · ')
      if (folded) lines.push([{ text: folded, tone: 'dim' }])
      sections.push({ kind: 'phase', lines })
    }
    if (v.lastHole || v.dashboard || v.dashboardHint) {
      const due = v.holeDue ?? / - due \(/.test(v.lastHole ?? '')
      const hole: Seg[] = v.lastHole ? [{ text: v.lastHole, tone: due ? 'warning' : 'dim' }] : []
      const hint: Line[] = !v.dashboard && v.dashboardHint ? [[{ text: v.dashboardHint, tone: 'dim' }]] : []
      const lines: Line[] = v.dashboard ? [...(hole.length ? [hole] : []), []] : [...(hole.length || !hint.length ? [hole] : []), ...hint]
      sections.push({ kind: 'footer', lines, ...(v.dashboard ? { link: { href: v.dashboard, label: 'Open in dashboard' } } : {}) })
    }
  }
  if (todos.length) {
    const done = todos.filter(t => t.status === 'completed').length
    const lines: Line[] = [[{ text: 'To-dos ', tone: 'bold' }, ...barSegs(done, todos.length)]]
    for (const t of todos) {
      const tone: Tone | undefined = t.status === 'completed' ? 'dim' : t.status === 'in_progress' ? 'accent' : undefined
      lines.push([{ text: `${TODO_GLYPH[t.status] ?? '○'} `, tone: t.status === 'completed' ? 'success' : tone ?? 'dim' }, { text: t.content, ...(tone ? { tone } : {}) }])
    }
    sections.push({ kind: 'todos', lines })
  }
  const fit = (s: Section): Section => {
    const max = s.card ? inner : w
    return { ...s, lines: s.lines.map((l, i) => fitLine(l, s.link && i === s.lines.length - 1 ? Math.max(0, max - s.link.label.length) : max)) }
  }
  return { plain: false, sections: sections.map(fit), gap: placement === 'inline' ? 0 : 1 }
}

/** One end-of-turn box line in segments: labels dim, pass and FAIL colored, the checklist with a bar. */
export function boxLineSegs(line: string, i: number): Line {
  if (i === 0 && line.startsWith('[')) return [{ text: line, tone: 'bold' }]
  const label = /^(Changed|Tests|Next|Options|by subagents): /.exec(line)
  if (label) {
    const head: Seg = { text: label[0], tone: label[1] === 'Next' ? 'accent' : 'dim' }
    const rest = line.slice(label[0].length)
    if (label[1] !== 'Tests') return [head, { text: rest }]
    // Each run: `vitest pass (4 passed)` in success, `FAIL` in error, `ran` default.
    const runs = rest.split(' · ')
    return [head, ...runs.flatMap((r, k): Seg[] => [
      ...(k ? [{ text: ' · ', tone: 'dim' as const }] : []),
      { text: r, ...(/ FAIL\b/.test(r) ? { tone: 'error' as const } : / pass\b/.test(r) ? { tone: 'success' as const } : {}) },
    ])]
  }
  const check = /^Checklist (\d+)\/(\d+)$/.exec(line)
  if (check) return [{ text: 'Checklist ', tone: 'dim' }, ...barSegs(Number(check[1]), Number(check[2]))]
  if (/^Interrupted\b/.test(line)) return [{ text: line, tone: 'warning' }]
  return [{ text: line }]
}

/** The end-of-turn box: plain lines under {@link PLAIN_BELOW} columns (no border, no bar), else colored lines in a card. */
export function boxLook(lines: readonly string[], width?: number): { card: boolean; lines: Line[] } {
  const isPlain = width !== undefined && width < PLAIN_BELOW
  if (isPlain) return { card: false, lines: lines.map((l, i) => [{ text: cut(l, Math.max(10, width)), ...(i === 0 && l.startsWith('[') ? { tone: 'bold' as const } : { tone: 'dim' as const }) }]) }
  const max = width === undefined ? undefined : Math.max(10, width - CARD_CHROME)
  return { card: true, lines: lines.map((l, i) => (max === undefined ? boxLineSegs(l, i) : fitLine(boxLineSegs(l, i), max))) }
}

const STEPPER: readonly Exclude<Stage, 'DEBUG'>[] = ['SPEC', 'BUILD', 'REVIEW', 'CLOSE']

/** Where a stage stands in the stepper. */
export type StageMark = 'done' | 'current' | 'todo' | 'skip'
export type StageCell = { name: Exclude<Stage, 'DEBUG'>; mark: StageMark }

/** The four build-loop stages and where each stands; SPEC and REVIEW are `skip` for quick and spike. */
export function stagesOf(f: Focus, wf: Wf | undefined): StageCell[] {
  const at = STEPPER.indexOf(shownStage(wf, f) as Exclude<Stage, 'DEBUG'>)
  const skip = f.wfType === 'build' ? [] : ['SPEC', 'REVIEW']
  return STEPPER.map((name, i) => ({ name, mark: skip.includes(name) ? 'skip' : i < at ? 'done' : i === at ? 'current' : 'todo' }))
}

/** The stepper glyph of each mark. */
export const STAGE_GLYPH: Record<StageMark, string> = { done: '✓', current: '●', todo: '○', skip: '–' }

/** `P1/S2 build  SPEC ✓  BUILD ●  REVIEW ○  CLOSE ○`; `–` for stages the type skips. */
export function stepperOf(f: Focus, wf: Wf | undefined): string {
  const marks = stagesOf(f, wf).map(c => `${c.name} ${STAGE_GLYPH[c.mark]}`)
  return `P${f.step.phase ?? '?'}/S${f.step.step ?? '?'} ${f.wfType}  ${marks.join('  ')}`
}

/** `repo@branch`, or whichever of the two is known. */
export const whereOf = (repo?: string, branch?: string) => (repo && branch ? `${repo}@${branch}` : repo ?? branch)

/** `session · repo@branch · mode`; the repo and branch parts only when known. */
export function headerOf(session: string, mode: Mode, repo?: string, branch?: string): string {
  return [session, whereOf(repo, branch), mode].filter(Boolean).join(' · ')
}

/**
 * `Working tree: 3 files, +12 −4 · last commit abc1234 (25m ago)` from `git diff --numstat HEAD`,
 * the untracked files and the last commit (`at` in epoch ms). Undefined with neither.
 */
export function workTreeLine(numstat: string, untracked: readonly string[], commit: { sha: string; at: number } | undefined, now: number): string | undefined {
  const t = workTreeOf(numstat, untracked, commit, now)
  if (!t) return undefined
  const tree = t.files ? `${t.files} file${t.files === 1 ? '' : 's'}, +${t.add} −${t.del}` : 'clean'
  return `Working tree: ${tree}${t.sha ? ` · last commit ${t.sha} (${t.age} ago)` : ''}`
}

/** The working tree as numbers, for the pane's colored evidence row. */
export type TreeFacts = { files: number; add: number; del: number; sha?: string; age?: string }

/** {@link workTreeLine}'s facts: changed and untracked files, lines added and removed, last commit. */
export function workTreeOf(numstat: string, untracked: readonly string[], commit: { sha: string; at: number } | undefined, now: number): TreeFacts | undefined {
  const files = new Set<string>()
  let add = 0
  let del = 0
  for (const l of numstat.split('\n')) {
    const m = /^(\d+|-)\t(\d+|-)\t(.+)$/.exec(l.trim())
    if (!m) continue
    files.add(m[3]!)
    add += m[1] === '-' ? 0 : Number(m[1])
    del += m[2] === '-' ? 0 : Number(m[2])
  }
  for (const u of untracked) files.add(u)
  if (!files.size && !commit) return undefined
  return { files: files.size, add, del, ...(commit ? { sha: commit.sha, age: ago(now - commit.at) } : {}) }
}

/** The last test run with its age, for the pane's colored evidence row. */
export type TestFacts = { label: string; ok?: boolean; summary?: string; age: string }

/** {@link lastTestLine}'s facts; undefined before any run. */
export function lastTestOf(t: LastTest | undefined, now: number): TestFacts | undefined {
  if (!t?.label) return undefined
  return { label: t.label, ...(t.ok === undefined ? {} : { ok: t.ok }), ...(t.summary ? { summary: t.summary } : {}), age: ago(now - t.at) }
}

/** `Last test: vitest pass (4 passed, 2m ago)`; undefined before any run. */
export function lastTestLine(t: LastTest | undefined, now: number): string | undefined {
  const f = lastTestOf(t, now)
  if (!f) return undefined
  const word = f.ok === undefined ? 'ran' : f.ok ? 'pass' : 'FAIL'
  return `Last test: ${f.label} ${word} (${[f.summary, `${f.age} ago`].filter(Boolean).join(', ')})`
}

/**
 * The OFF-FLOW text of a reply's banner (`[s] P2/S1 build | OFF-FLOW: what`). The banner comes
 * first, so only the first non-empty line outside fence markers counts: an example quoted later does not.
 */
export function offFlowOf(answer: string): string | undefined {
  const lines = (answer ?? '').split(/\r?\n/).map(l => l.trim()).filter(l => l && !/^(```|~~~)/.test(l)).slice(0, 1)
  for (const l of lines) {
    const m = /^\[[^\]]+\][^|]*\|\s*OFF-FLOW\s*:?\s*(.*)$/.exec(l)
    if (m) return m[1]!.trim() || 'off-flow'
  }
  return undefined
}

/** The session-ui dashboard's Now tab for a session, at `base` (the address a running dashboard wrote). */
export const dashboardUrl = (session: string, base = 'http://localhost:8765') => `${base.replace(/\/+$/, '')}/s/${encodeURIComponent(session)}/now`

/** `.dashboard.json`, which a running session-ui writes into the sessions folder it serves; undefined when missing or bad. */
export function dashboardOf(text: string | undefined): { url: string; pid: number } | undefined {
  try {
    const d = JSON.parse(text ?? '') as { url?: unknown; pid?: unknown }
    return typeof d?.url === 'string' && /^https?:\/\/[^\s]+$/.test(d.url) && Number.isInteger(d.pid) ? { url: d.url, pid: d.pid as number } : undefined
  } catch {
    return undefined
  }
}

/** One line for the band above the prompt when no pane is placed. */
export function bandLine(v: TurnView): string | undefined {
  // No banner here: the status line shows it, and repeating it was a reported duplicate.
  const doing = v.todos.find(t => t.status === 'in_progress')
  const done = v.todos.filter(t => t.status === 'completed').length
  const parts: string[] = []
  if (v.todos.length) parts.push(`To-dos ${done}/${v.todos.length}${doing ? `: ${doing.content}` : ''}`)
  if (v.session && v.focused && v.next) parts.push(`Next: ${v.next}`)
  return parts.length ? cut(parts.join(' · '), 200) : undefined
}

/** `/agent-turn status` text: the banner and the pane's rows. */
export function statusText(v: TurnView): string {
  const rows = paneRows(v, 120).map(r => (r.link ? `${r.text}${r.link.label} (${r.link.href})` : r.text))
  // The pane leaves the banner to the status line; the command's text starts with it.
  if (v.session && v.focused && v.banner) rows.unshift(v.banner)
  if (!v.session && v.choices?.length) {
    rows.push('', ...v.choices.map((c, i) => `${i + 1}. ${choiceLine(c)}`), '', 'Pick one: /agent-turn use <number or name>, or press it in the Session pane.')
  }
  return rows.join('\n')
}

// ------------------------------------------------------- context on start

const CONTEXT_HEAD = 'Session state (agent-turn mod, read from the session files; re-read them before acting):'

/**
 * The few lines the model gets at the start of a conversation and after a
 * compaction (`prompt.context`): banner, step and design link, next required
 * item. At most 6 lines and `max` characters; undefined without a session.
 */
/**
 * `at` (local HH:MM) names when the block was built: the engine sends it once per conversation (and after a
 * compaction), so a later read can tell an old snapshot from the files as they are now.
 */
export function contextText(v: TurnView, max = 400, at?: string): string | undefined {
  if (!v.session) return undefined
  const body: string[] = [v.banner ?? `[${v.session}]`]
  if (v.focused && v.stepTitle) body.push(`Step: ${v.stepTitle}${v.design ? ` · design: ${v.design}` : ''}`)
  const open = (v.focused ? v.checklist ?? [] : []).filter(c => !c.done).map(c => c.path ?? c.kind)
  if (open.length) body.push(`Open: ${open.slice(0, 3).join(', ')}${open.length > 3 ? ` (+${open.length - 3})` : ''}`)
  if (v.next) body.push(`Next required: ${v.next}`)
  // The banner is kept whole (its stage is at the end); the other lines share what is left, each at least 40.
  const banner = cut(body[0]!, 160)
  const rest = body.slice(1, 5)
  const head = at ? CONTEXT_HEAD.replace('Session state', `Session state as of ${at}`) : CONTEXT_HEAD
  const room = max - head.length - banner.length - body.length
  const each = Math.max(40, Math.floor(room / Math.max(1, rest.length)))
  const lines = [head, banner, ...rest.map(l => cut(l, each))]
  return cut(lines.join('\n'), max)
}

// ---------------------------------------------------------- step checklist

/** One checklist row: a `### Code` item and whether the evidence ticks it. */
export type CheckItem = { kind: 'file' | 'tests'; label: string; path?: string; done: boolean }

/** The last test run of this conversation (kept in $.state), `at` in epoch ms. */
export type LastTest = { label: string; ok?: boolean; summary?: string; at: number }

const norm = (p: string) => p.replace(/^\.\//, '')

/**
 * True when a changed path (relative to the step repo) is the item's path: equal,
 * or one ends with `/` plus the other (an item written from another root). An
 * item ending in `/` is a folder and matches anything under it.
 */
export function pathMatches(item: string, changed: string): boolean {
  const p = norm(item)
  const c = norm(changed)
  if (!p || !c) return false
  if (p.endsWith('/')) return c.startsWith(p) || c.includes(`/${p}`)
  // A bare file name (`package.json`) is at the repo top: it never ticks a nested item of that name.
  return c === p || c.endsWith(`/${p}`) || (c.includes('/') && p.endsWith(`/${c}`))
}

/** Ticks the items: a file item from the changed paths, the tests item from a pass after `startMs`. */
export function checklistOf(items: readonly CodeItem[], changed: readonly string[], last?: LastTest, startMs?: number): CheckItem[] {
  return items.map(i => {
    if (i.kind === 'tests') {
      const done = last?.ok === true && (startMs === undefined || last.at >= startMs)
      return { kind: 'tests', label: i.label, done }
    }
    return { kind: 'file', label: i.label, path: i.path, done: changed.some(c => pathMatches(i.path ?? '', c)) }
  })
}

/** `3/6`: ticked over all. */
export const checklistCount = (c: readonly CheckItem[]) => `${c.filter(i => i.done).length}/${c.length}`

const JOURNAL_BOUNDARY = /^\s*[-*]\s*\[(\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d)\]\s*(?:code|spike|plan)\b/

/**
 * When the step in focus started, in epoch ms: one minute after the newest Journal.md
 * line of kind code, spike or plan (the previous step's close or the plan change; its
 * commit came in that same minute, before the line). Undefined with no such line.
 */
export function stepStartOf(journal: string): number | undefined {
  let at: number | undefined
  for (const l of journal.split(/\r?\n/)) {
    const m = JOURNAL_BOUNDARY.exec(l)
    if (!m) continue
    const t = new Date(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]! + 1).getTime()
    if (at === undefined || t > at) at = t
  }
  return at
}

// ------------------------------------------------------- next-step buttons

const NEXT_LINE = /^\s*(?:\*\*)?Next(?:\*\*)?\s*:(?:\*\*)?\s*(.*)$/i
const MAX_OPTIONS = 5
const OPTION_CHARS = 60

/**
 * The options of a reply's final `Next: a | b | c` line (its last non-empty line):
 * trimmed, trailing `.` `,` `;` and wrapping backticks dropped, empties left out, each cut to 60 characters,
 * at most 5. Undefined when the last line is not a Next line or names nothing.
 */
export function parseNextLine(answer: string): string[] | undefined {
  const last = (answer ?? '').split(/\r?\n/).map(l => l.trim()).filter(Boolean).at(-1)
  const m = last ? NEXT_LINE.exec(last) : null
  if (!m) return undefined
  const opts = m[1]!
    .split('|')
    .map(o => o.trim().replace(/[.,;]+$/, '').trim().replace(/^`([^`]*)`$/, '$1').trim())
    .filter(Boolean)
    .slice(0, MAX_OPTIONS)
    .map(o => cut(o, OPTION_CHARS))
  return opts.length ? opts : undefined
}

// What the user types for each event workflow_next.py offers; fail is the agent's.
const EVENT_WORDS: Record<string, string> = {
  go: 'go',
  move_done: 'move',
  undo: 'undo',
  batch_ready: 'show the batch',
  commit: 'commit',
  cause_found: 'cause found',
  done: 'done',
  timebox_up: 'timebox up',
}

/** Buttons when the reply has no Next line: the valid next events in plain words. */
export function fallbackOptions(wf: Wf | undefined, f: Focus | undefined): string[] {
  if (!f || !wf?.ok) return []
  // "move" only while a move is outstanding (workflow_next.py lists move_done at BUILD either way).
  const moving = /^move\b/.test(wf.required_now[0] ?? '')
  // "undo" likewise: it only makes sense while moves are being made.
  const out = wf.valid_next_events.filter(e => (e !== 'move_done' && e !== 'undo') || moving).map(e => EVENT_WORDS[e]).filter((w): w is string => Boolean(w))
  if (f.wfType === 'build' && wf.stage === 'BUILD') out.push('skip review')
  return [...new Set(out)]
}

// ---------------------------------------------------------- skill check

/** The session skill that owns each stage (session-core, "The skills"). */
export const STAGE_SKILL: Record<string, string> = {
  SPEC: 'session-design', BUILD: 'session-executor', REVIEW: 'session-executor', CLOSE: 'session-executor', DEBUG: 'session-debug',
}

/** A Skill tool call's name without a plugin prefix: "x:session-executor" is session-executor. */
export const skillName = (s: string) => s.slice(s.lastIndexOf(':') + 1).trim()

/**
 * One warning when `stage`'s owning skill was not loaded in this conversation, once per stage
 * (`warned` remembers). Warn only: the mod cannot tell whether a loaded skill was followed.
 */
export function skillWarning(stage: string | undefined, loaded: Set<string>, warned: Set<string>): string | undefined {
  const st = (stage ?? '').toUpperCase()
  const owner = STAGE_SKILL[st]
  if (!owner || loaded.has(owner) || warned.has(st)) return undefined
  warned.add(st)
  return `agent-turn: ${st} is owned by ${owner}, which was not loaded in this conversation. Load it with the Skill tool and follow it.`
}

/** The Claude app's own task-list tool, and its end-of-turn box (Phase 53: one list in the app). */
export const APP_PLAN_TOOL = 'mcp__ccd_turn__update_plan'
export const APP_WRAP_TOOL = 'mcp__ccd_turn__wrap_up'

/** `agent_turn.py plan` arguments for one call of the app's update_plan, or undefined when it carries no list change.
 * A whole list goes as `--marks` (each item exactly: a pending item before the current one stays pending);
 * `done` + `start` as `--done` + `--start` (only those items change). */
export function appPlanArgs(a: Record<string, unknown>): string[] | undefined {
  const items = Array.isArray(a.items) ? (a.items as unknown[]).filter((i): i is { content: unknown; status?: unknown } => !!i && typeof i === 'object' && 'content' in i) : []
  if (items.length) {
    const marks = items.map(i => (i.status === 'completed' ? 'x' : i.status === 'in_progress' ? '>' : '.')).join('')
    return ['--marks', marks, '--', ...items.map(i => String(i.content))]
  }
  const ints = (v: unknown) => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]).map(Number).filter(Number.isInteger)
  const args = [
    ...(a.advance === true ? ['--advance'] : []),
    ...ints(a.done).flatMap(n => ['--done', String(n)]),
    ...ints(a.start).slice(0, 1).flatMap(n => ['--start', String(n)]),
  ]
  return args.length ? args : undefined
}

/** `agent_turn.py wrap` arguments for the app's wrap_up: the recap, and each button's label (or app action) as a Next option. */
export function appWrapArgs(a: Record<string, unknown>): string[] {
  const actions = Array.isArray(a.actions) ? (a.actions as Record<string, unknown>[]) : []
  const next = actions.map(x => (x && typeof x.label === 'string' && x.label ? x.label : x && typeof x.action === 'string' ? x.action : '')).filter(Boolean)
  return [`--recap=${String(a.recap ?? '')}`, ...next.map(n => `--next=${n}`)]
}
