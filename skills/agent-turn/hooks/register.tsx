// agent-turn: the session workflow's turn panel. The agent says what it is doing
// through two tools, `update_plan` and `wrap_up`; both run tools/agent-turn/agent_turn.py
// (one code path with every other agent, same turn.json) and the pane redraws from the
// result. The banner, stepper and checklist still come from the session files.
import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import {
  applyTodoCall, appPlanArgs, appWrapArgs, APP_PLAN_TOOL, APP_WRAP_TOOL, archivedOf, bandLine, dashboardOf, dashboardUrl, fallbackOptions, headerOf, lastTestLine, offFlowOf, parseNextLine, widgetRows, workTreeLine, checklistCount, checklistOf, contextText, planRepo, stepStartOf, boxLines, codeGateWarning, editGateWarning, editedFile,
  choiceLine, choiceOf, focusOf, matchChoices, hasFocusMarker, onBranch, isGoPrompt, lookupDirs, resolvePath, sessionPathOf, pickSession, relUnder, statusText, targetsRepo, testLabel,
  testOutcome, viewOf, wfInput, boxLook, lastTestOf, paneLook, whereOf, workTreeOf,
  agentTurnSession, driftBanner, driftOf, outwardOf, pushAsked, staleTurn, noPlanOf, NO_PLAN, codeFactsOf, parseTurn, shownStage, carryText, answerText, unseenAnswers, gitCommitOf, isNoted, notesFileOf, notedOfOutput, NO_NOTE, unnotedStaged, NO_TURN, interruptedLines, reloadTurn, subagentLine, withoutWrap, skillName, skillWarning } from './core'
import type { Candidate, CheckItem, CodeItem, Focus, LastTest, Line, Row, SessionChoice, Mode, TestRun, Todo, Tone, TurnState, TurnView, Wf } from './core'
import { parsePlan } from './vendor/plan.js'

const PLUGIN = 'agent-turn'
const PANE = 'agent-turn'
const COMMAND = 'agent-turn'
const PLAN_TOOL = 'mcp__agent-turn__update_plan'
const WRAP_TOOL = 'mcp__agent-turn__wrap_up'
const NOTE_TOOL = 'mcp__agent-turn__note'
const PLAN_NUDGE = 'agent-turn: no update_plan yet this turn. Load the session skill that owns this stage with the Skill tool (session-plan, session-design, session-executor, session-debug, session-flow), then call update_plan (items, step, stage); call wrap_up before a reply that waits on the user.'
const SUBAGENT = 'agent-turn: only the main agent reports the turn.'
const FAILED = 'agent-turn: the plugin failed to record the turn; go on with the work.'
const CONTEXT_BLOCK = 'sessionState'
const EMPTY: TurnView = { steps: [], todos: [] }
// Bump the tag when a TurnView field changes meaning (new optional fields need no bump): a reload keeps old state.
const view = atom({ plugin: 'agent-turn', key: 'view' } as const, EMPTY, { shape: 'view-1' })
// Per conversation, not per cwd: in a multi-repo workspace every tab shares the
// cwd, so a pin or a guess kept per cwd showed another tab's session.
// The session picked with /agent-turn use or the pane's picker.
const pinAtom = atom({ plugin: 'agent-turn', key: 'pin' } as const, '')
// The sessions folder of the session the agent last reported, when it is not the cwd's (a repo below the workspace).
const followedRootAtom = atom({ plugin: 'agent-turn', key: 'followedRoot' } as const, '')
// The session of the main agent's last agent-turn call (the tools, or the shell fallback).
// Reading or editing a session's files never sets it.
const followedAtom = atom({ plugin: 'agent-turn', key: 'followed' } as const, '')
// The pane's session picker is open.
const pickingAtom = atom({ plugin: 'agent-turn', key: 'picking' } as const, false)
const isOffAtom = atom({ plugin: 'agent-turn', key: 'isOff' } as const, false)
// End-of-turn boxes by placed-row id; only the last few are kept.
const boxes = atom({ plugin: 'agent-turn', key: 'boxes' } as const, {}, { shape: 'boxes-1' })
// The last reply's `Next:` options, cleared when the next main-agent turn starts.
const replyNextAtom = atom({ plugin: 'agent-turn', key: 'replyNext' } as const, [] as string[])
// The buttons of each end-of-turn box, by placed-row id (kept like `boxes`).
const boxNext = atom({ plugin: 'agent-turn', key: 'boxNext' } as const, {} as Record<string, string[]>, { shape: 'boxNext-1' })
// What the last reply's banner named as OFF-FLOW ('' when it had none).
const offFlowAtom = atom({ plugin: 'agent-turn', key: 'offFlow' } as const, '')
// The last finished turn used tools but reported no plan ('' otherwise); cleared by the next report.
const noPlanAtom = atom({ plugin: 'agent-turn', key: 'noPlan' } as const, '')
// The same warning for the model, attached once to the next prompt, then cleared.
const noPlanCarryAtom = atom({ plugin: 'agent-turn', key: 'noPlanCarry' } as const, '')
// The `at` of the newest review answer already passed to the model ('' = none yet).
const answerShownAtom = atom({ plugin: 'agent-turn', key: 'answerShown' } as const, '')
// The last test run of this conversation (the main agent's or a subagent's): ticks the checklist's tests item.
// In $.state, so a reload keeps it; label '' means none yet.
const lastTestAtom = atom({ plugin: 'agent-turn', key: 'lastTest' } as const, { label: '', at: 0 } as LastTest, { shape: 'lastTest-1' })

// What the agent last reported (update_plan / wrap_up), per conversation; a reload keeps it.
const turnAtom = atom({ plugin: 'agent-turn', key: 'turn' } as const, NO_TURN, { shape: 'turn-1' })

type Engine = EngineInterface

// Module state: register and session.start run again on a reload and rebuild it.
// `cwd` is the session's project root ($.session.root()), not the shell's folder: a Bash
// `cd` moves the shell (and a reload's e.cwd) but not the session; a real /cd moves both.
let cwd = ''
// Where the sessions live: the cwd's own `.claude/sessions`, or, when it has none, the
// nearest workspace above it (`repoRel` = the cwd repo's path from there; '' otherwise).
let wsDir = ''
let repoRel = ''
let sessionsDir = ''
// The cwd repo's top folder, read once per cwd (null: not a git repo).
let repoTop: { cwd: string; top: string | null } | undefined
let branch: string | undefined
let isOff = false
let session: string | undefined
let sessionDir = ''
// The step repo folder of the session shown ('' until a refresh finds one).
let stepDir = ''
let focus: Focus | undefined
let mode: Mode = 'pair'
let wf: Wf | undefined
let todos: Todo[] = []
// The session whose turn.json got the Claude app's own list (a copy that succeeded): there agent-turn's
// update_plan carries only the stage (Phase 53, D1). Unset: agent-turn's items are kept.
let appList: string | undefined
// What agent-turn's update_plan keeps once the app's list is in use.
const STAGE_ONLY = ['step', 'stage', 'event', 'more_batches', 'guide', 'summary', 'tests', 'list', 'help', 'session']
let watchKey = ''
let wfScript: string | null | undefined
// Kept only once found: a script installed later is picked up by the next call.
let turnScript: string | undefined
let hasSurface = false
// This turn's evidence: the main agent's edits and test runs, the subagents' apart, and
// whether a wrap-up was reported (turn.json keeps the last turn's until the next item list),
// and whether the main agent used a tool and reported anything (the "no plan" warning).
const newTurn = (isGo = false) => ({ files: [] as string[], tests: [] as TestRun[], subFiles: [] as string[], subTests: [] as TestRun[], warned: new Set<string>(), isGo, hasWrap: false, usedTool: false, reported: false, noted: false, notedFiles: new Set<string>(), reminded: new Set<string>(), planReminded: false })
let turn = newTurn()
// Session skills the main agent loaded with the Skill tool in this conversation, and the stages warned about.
let skillsLoaded = new Set<string>()
let skillWarned = new Set<string>()
// Whether the user's last message asked for a push; undefined until one was seen (then nothing is held).
let canPush: boolean | undefined
// A push was held since the user's last message: their next "yes" is about it, also when the question was only in the text.
let heldPush = false
// The first edit of a conversation that never called update_plan is held once.
let heldFirstEdit = false
// Set when the context was rebuilt (start, /clear, a compaction): the next update_plan gives the stage's instructions again.
let sayAgain = false
const resetSkills = () => { skillsLoaded = new Set(); skillWarned = new Set() }

function keepLast(b: Record<string, string[]>, n: number): Record<string, string[]> {
  const keys = Object.keys(b)
  return keys.length <= n ? b : Object.fromEntries(keys.slice(-n).map(k => [k, b[k]!]))
}

async function readOr($: Engine, path: string): Promise<string | undefined> {
  return $.fs.read(path).then(t => String(t), () => undefined)
}

async function mtime($: Engine, path: string): Promise<number> {
  return $.fs.stat(path).then(s => s.mtimeMs, () => 0)
}

/**
 * The step design file: Implementation.md, or the old name Design.md (renamed 2026-12-02) when
 * the session has no Implementation.md yet.
 */
async function readStepFile($: Engine, dir: string): Promise<string | undefined> {
  return (await readOr($, `${dir}/Implementation.md`)) ?? (await readOr($, `${dir}/Design.md`))
}

/** `notes.required` from ~/.session-workflow/settings.json (design/state.md); only an explicit false turns it off. */
const notesRequired = ($: Engine) => isSettingOn($, 'notes.required')
async function isSettingOn($: Engine, key: string): Promise<boolean> {
  const home = (await $.env.get('SESSION_WORKFLOW_HOME').catch(() => undefined)) || `${await $.env.get('HOME').catch(() => '')}/.session-workflow`
  try {
    return (JSON.parse((await readOr($, `${home}/settings.json`)) ?? '{}') as Record<string, unknown>)[key] !== false
  } catch {
    return true
  }
}

/** The step repo as the notes file names it: relative to the workspace root, "." when it is the root. */
function stepRepoRel(sessionDir: string, dir: string): string | undefined {
  const ws = sessionDir.replace(/\/\.claude\/sessions\/.*$/, '')
  if (ws === sessionDir) return undefined
  return dir === ws ? '.' : dir.startsWith(`${ws}/`) ? dir.slice(ws.length + 1) : undefined
}

/** Newest mtime of the step design file under either name. */
async function stepFileMtime($: Engine, dir: string): Promise<number> {
  return Math.max(await mtime($, `${dir}/Implementation.md`), await mtime($, `${dir}/Design.md`))
}

const ownRoot = () => `${cwd}/.claude/sessions`
const sessionsRoot = () => sessionsDir || ownRoot()
const isDir = ($: Engine, p: string) => $.fs.exists(p).catch(() => false)

/** $.session.root(), or '' when it fails (or an older engine lacks it): the caller keeps its anchor. */
async function projectRoot($: Engine): Promise<string> {
  try {
    return (await $.session.root()) || ''
  } catch {
    return ''
  }
}

async function readRepoTop($: Engine): Promise<string | null> {
  if (repoTop?.cwd === cwd) return repoTop.top
  const r = await $.process.run(['git', '-C', cwd, 'rev-parse', '--show-toplevel'], { timeoutMs: 5000 }).catch(() => undefined)
  const top = r && r.exitCode === 0 ? r.stdout.trim() || null : null
  repoTop = { cwd, top }
  return top
}

/**
 * The sessions folder: the cwd's own `.claude/sessions/`; else the nearest parent
 * (below $HOME) that has one, a multi-repo workspace whose sessions name this repo
 * in Plan.md's `**Repos:**` line (AGENTS.md "Resolving the session").
 */
async function resolveRoot($: Engine) {
  await resolveOwnRoot($)
  // A session the agent reported in another sessions folder wins, while that folder exists.
  const followed = await read($, followedRootAtom)
  if (followed && followed !== sessionsDir && (await isDir($, followed))) {
    sessionsDir = followed
    wsDir = followed.replace(/\/\.claude\/sessions$/, '')
    repoRel = ''
  }
}

async function resolveOwnRoot($: Engine) {
  // Follow a real /cd or worktree move; keep the last anchor when the call fails.
  cwd = (await projectRoot($)) || cwd
  wsDir = cwd
  repoRel = ''
  sessionsDir = ownRoot()
  if (await isDir($, ownRoot())) return
  const home = await $.env.get('HOME').catch(() => undefined)
  for (const d of lookupDirs(cwd, home).slice(1)) {
    if (!(await isDir($, `${d}/.claude/sessions`))) continue
    const top = await readRepoTop($)
    const rel = (top ? relUnder(top, d) : undefined) ?? relUnder(cwd, d)
    if (!rel) return
    wsDir = d
    repoRel = rel
    sessionsDir = `${d}/.claude/sessions`
    return
  }
}

/**
 * What poll compares: the sessions folder (a new session folder), the branch's
 * own Plan.md (a nested `feature/x` folder appearing), and the session's files.
 */
async function watchKeyOf($: Engine): Promise<string> {
  const keys = [await mtime($, sessionsRoot())]
  // A sessions folder made in the cwd later wins over the workspace's.
  if (repoRel) keys.push(await mtime($, ownRoot()))
  if (branch) keys.push(await mtime($, `${sessionsRoot()}/${branch}/Plan.md`))
  if (sessionDir) keys.push(await mtime($, `${sessionDir}/Plan.md`), await stepFileMtime($, sessionDir))
  return keys.join(':')
}

async function readBranch($: Engine): Promise<string | undefined> {
  const head = await $.process.run(['git', '-C', cwd, 'rev-parse', '--abbrev-ref', 'HEAD'], { timeoutMs: 5000 }).catch(() => undefined)
  return head && head.exitCode === 0 ? head.stdout.trim() || undefined : undefined
}
/** A script of tools/agent-turn: beside the plugin (repo checkout and install both sit two up from tools/), else the installed one. */
async function findTool($: Engine, name: string): Promise<string | null> {
  const home = await $.env.get('HOME').catch(() => undefined)
  const tries = [`${$.plugin.root}/../../tools/agent-turn/${name}`]
  if (home) tries.push(`${home}/.claude/tools/agent-turn/${name}`)
  for (const p of tries) if (await $.fs.exists(p).catch(() => false)) return p
  return null
}

async function findWfScript($: Engine): Promise<string | null> {
  return wfScript !== undefined ? wfScript : (wfScript = await findTool($, 'workflow_next.py'))
}

const strs = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : typeof v === 'string' && v ? [v] : [])
const nums = (v: unknown): string[] => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]).map(Number).filter(Number.isInteger).map(String)

/** The agent_turn.py arguments of an update_plan or wrap_up call, after the subcommand (same names as the command's flags). */
function turnArgs(tool: string, a: Record<string, unknown>): string[] {
  if (tool === WRAP_TOOL) {
    const next = strs(a.next)
    // --flag=value keeps a value that starts with "-" from being read as a flag.
    return [`--recap=${String(a.recap ?? '')}`, ...next.map(n => `--next=${n}`), ...(typeof a.tests === 'string' && a.tests ? [`--tests=${a.tests}`] : [])]
  }
  const flag = (name: string, v: unknown) => (typeof v === 'string' && v ? [name, v] : [])
  return [
    ...nums(a.now).slice(0, 1).flatMap(n => ['--now', n]),
    ...nums(a.done).flatMap(n => ['--done', n]),
    ...(a.advance === true ? ['--advance'] : []),
    ...(a.done_all === true ? ['--done-all'] : []),
    ...(a.list === true ? ['--list'] : []),
    ...(a.more_batches === true ? ['--more-batches'] : []),
    ...flag('--step', a.step),
    ...flag('--stage', a.stage),
    ...flag('--event', a.event),
    ...flag('--guide', a.guide),
    ...flag('--summary', a.summary),
    ...flag('--tests', a.tests),
    ...flag('--topic', a.help),
    // Last, after `--`: an item may start with a dash.
    ...(strs(a.items).length ? ['--', ...strs(a.items)] : []),
  ]
}

// The last liveness check of a dashboard process, so a redraw does not spawn `kill -0` each time.
let dashSeen: { key: string; url?: string } | undefined
/** The base address of a running session-ui that serves this sessions folder, from its `.dashboard.json`. */
async function liveDashboard($: Engine): Promise<string | undefined> {
  const p = `${sessionsRoot()}/.state/.dashboard.json`
  // The old place, for a dashboard started before the move to .state/.
  const d = dashboardOf((await readOr($, p)) ?? (await readOr($, `${sessionsRoot()}/.dashboard.json`)))
  if (!d) return undefined
  const key = `${p}:${d.url}:${d.pid}:${Math.floor(Date.now() / 30_000)}`
  if (dashSeen?.key === key) return dashSeen.url
  // A dashboard that crashed leaves its file: signal 0 checks the process is still there.
  const r = await $.process.run(['kill', '-0', String(d.pid)], { timeoutMs: 2000 }).catch(() => undefined)
  dashSeen = { key, url: r?.exitCode === 0 ? d.url : undefined }
  return dashSeen.url
}

/** A session's turn.json text: `<sessions>/.state/<name>/turn.json`, else the old `<session>/turn.json` (design/state.md). */
async function readTurnText($: Engine, root: string, name: string): Promise<string | undefined> {
  return (await readOr($, `${root}/.state/${name}/turn.json`)) ?? readOr($, `${root}/${name}/turn.json`)
}

/** Takes the state a call just wrote: `<dir>/turn.json` into $.state, its session shown (below a pick), the pane opened. */
async function adoptTurn($: Engine, said: { name: string; dir: string; root: string }) {
  await update($, followedRootAtom, () => said.root)
  await resolveRoot($)
  const parsed = parseTurn(await readTurnText($, said.root, said.name), said.name, await $.session.id().catch(() => undefined))
  // An item-less update_plan leaves the last turn's wrap-up in turn.json: it is not this turn's.
  const t = parsed && !turn.hasWrap ? withoutWrap(parsed) : parsed
  if (t) await update($, turnAtom, () => t)
  await update($, followedAtom, () => said.name)
  turn.reported = true
  await update($, noPlanAtom, () => '')
  if (isOff) return
  await refresh($)
  if (hasSurface) void $.ui.open({ id: PANE, title: 'Session' }).catch(() => undefined)
}

/**
 * Serves update_plan and wrap_up: runs agent_turn.py (the rules and the turn.json write), then
 * redraws. A failure is the call's error text, never a throw: the agent's work goes on.
 */
async function runTurnTool($: Engine, tool: string, a: Record<string, unknown>, raw?: string[]) {
  // In the Claude app the app's list wins: agent-turn's update_plan then carries only the stage.
  const target = typeof a.session === 'string' && a.session ? a.session : session
  const stageOnly = !raw && tool === PLAN_TOOL && !!appList && appList === target
  const given = (v: unknown) => !(v === undefined || v === null || v === false || v === 0 || (Array.isArray(v) && !v.length))
  const dropped = stageOnly && ['items', 'now', 'done', 'advance', 'done_all'].some(k => given(a[k]))
  if (stageOnly) a = Object.fromEntries(Object.entries(a).filter(([k]) => STAGE_ONLY.includes(k)))
  turnScript ||= (await findTool($, 'agent_turn.py')) ?? undefined
  if (!turnScript) return { deny: 'agent-turn: tools/agent-turn/agent_turn.py is not installed (run scripts/install.py); go on with the work.' }
  const name = typeof a.session === 'string' && a.session ? a.session : session
  const conversation = await $.session.id().catch(() => undefined)
  const argv = ['python3', turnScript, tool === WRAP_TOOL ? 'wrap' : 'plan', ...(name ? ['--session', name] : []), ...(conversation ? ['--conversation', conversation] : []), ...(sayAgain && !raw && tool !== WRAP_TOOL ? ['--again'] : []), ...(raw ?? turnArgs(tool, a))]
  const r = await $.process.run(argv, { cwd, timeoutMs: 10000 }).catch((err: unknown) => ({ exitCode: 1, stdout: '', stderr: String(err) }))
  if (r.exitCode !== 0) return { deny: (r.stderr || r.stdout).trim() || `agent-turn: exit ${r.exitCode}` }
  if (!raw && tool !== WRAP_TOOL) sayAgain = false
  // The first line is `agent-turn <absolute session path>`; resolveRoot keeps sessionsRoot current.
  await resolveRoot($)
  if (tool === WRAP_TOOL) turn.hasWrap = true
  const said = agentTurnSession(r.stdout, sessionsRoot())
  if (said) await adoptTurn($, said)
  // The model gets the answer without the session path line (read above); it adds nothing for it.
  const text = r.stdout.trim().split('\n').filter((l, i) => !(i === 0 && l.startsWith('agent-turn /'))).join('\n').trim()
  // update_plan at a stage whose skill was never loaded: one line for the model, once per stage.
  const warn = tool === WRAP_TOOL ? undefined : skillWarning(typeof a.stage === 'string' ? a.stage : undefined, skillsLoaded, skillWarned)
  // The engine takes the tool's output as a plain string (an object fails its output check).
  const note = dropped ? "agent-turn: the app's task list is used here; items, now, done and advance were dropped (send step, stage and event)." : undefined
  return { result: [text, warn, note].filter(Boolean).join('\n') }
}

/** Serves `note`: runs `agent_turn.py note` (writes `<session>/notes/<step>.json`, never turn.json). */
async function runNoteTool($: Engine, a: Record<string, unknown>) {
  turnScript ||= (await findTool($, 'agent_turn.py')) ?? undefined
  if (!turnScript) return { deny: 'agent-turn: tools/agent-turn/agent_turn.py is not installed (run scripts/install.py); go on with the work.' }
  const name = typeof a.session === 'string' && a.session ? a.session : session
  const payload = Object.fromEntries(['notes', 'remove', 'brief', 'order', 'route', 'waive', 'check'].filter(k => k in a).map(k => [k, a[k]]))
  const argv = ['python3', turnScript, 'note', ...(name ? ['--session', name] : []), '--json', JSON.stringify(payload),
    ...(typeof a.step === 'string' && a.step ? ['--step', a.step] : [])]
  const r = await $.process.run(argv, { cwd, timeoutMs: 10000 }).catch((err: unknown) => ({ exitCode: 1, stdout: '', stderr: String(err) }))
  if (r.exitCode !== 0) return { deny: (r.stderr || r.stdout).trim() || `agent-turn: exit ${r.exitCode}` }
  // Only a call that stored a note counts: one whose notes were all refused does not.
  if (/^noted: /m.test(r.stdout)) turn.noted = true
  for (const f of notedOfOutput(r.stdout)) turn.notedFiles.add(f)
  const warned = await read($, noPlanAtom)
  if (warned && warned !== NO_PLAN) await update($, noPlanAtom, () => '')
  await refresh($).catch(() => undefined) // the Code section's note counts
  return { result: r.stdout.trim() }
}

/**
 * Marks this conversation's turn state as interrupted: `agent_turn.py interrupt` for the session it
 * reported on (the dashboard reads turn.json), then the same in $.state. Nothing reported: nothing to mark.
 */
async function markInterrupted($: Engine) {
  const said = await read($, turnAtom)
  if (!said.session || said.previous) return  // nothing reported this turn: the last turn's session is not ours to mark
  turnScript ||= (await findTool($, 'agent_turn.py')) ?? undefined
  if (!turnScript) return
  const conversation = await $.session.id().catch(() => undefined)
  const argv = ['python3', turnScript, 'interrupt', '--session', said.session, ...(conversation ? ['--conversation', conversation] : [])]
  const r = await $.process.run(argv, { cwd, timeoutMs: 10000 }).catch(() => undefined)
  if (r?.exitCode !== 0) return
  // The command stamped a new `at`: keep it, so a reload does not take turn.json for a newer state.
  const at = parseTurn(await readTurnText($, sessionsRoot(), said.session), said.session, conversation)?.at
  await update($, turnAtom, t => ({ ...t, interrupted: true, ...(at ? { at } : {}) }))
}

/** On a reload $.state has the turn; turn.json replaces it only when this conversation wrote it later (the shell fallback). */
async function rereadTurn($: Engine) {
  const stored = await read($, turnAtom)
  const name = stored.session || session
  if (!name) return
  const text = await readTurnText($, sessionsRoot(), name)
  if (text === undefined) return
  const t = reloadTurn(text, name, await $.session.id().catch(() => undefined), stored)
  if (!t) return
  await update($, turnAtom, () => t)
  await refresh($)
}

async function runWf($: Engine, f: Focus): Promise<Wf | undefined> {
  const script = await findWfScript($)
  if (!script) return undefined
  try {
    const r = await $.process.run(['python3', script, JSON.stringify(wfInput(f, mode))], { timeoutMs: 5000 })
    return JSON.parse(r.stdout) as Wf
  } catch {
    return undefined
  }
}

/**
 * The step's repo folder: Implementation.md's `Repo:` (else Plan.md's first repo) under the
 * workspace (the cwd, or the workspace above the repo), else the cwd.
 */
async function stepRepoDir($: Engine, repo: string | undefined): Promise<string> {
  if (!repo) return cwd
  const dir = repo.startsWith('/') ? repo : `${wsDir || cwd}/${repo.replace(/\/+$/, '')}`
  return (await $.fs.exists(dir).catch(() => false)) ? dir : cwd
}

async function gitLines($: Engine, argv: string[]): Promise<string[]> {
  const r = await $.process.run(argv, { timeoutMs: 5000 }).catch(() => undefined)
  return r && r.exitCode === 0 ? r.stdout.split('\n').map(l => l.trim()).filter(Boolean) : []
}

type RepoFacts = { numstat: string; untracked: string[]; commit?: { sha: string; at: number }; branch?: string }

/** The step repo's working tree, last commit and branch: one git call each, nothing when it is no repo. */
async function repoFacts($: Engine, dir: string): Promise<RepoFacts> {
  const run = (args: string[]) => $.process.run(['git', '-C', dir, ...args], { timeoutMs: 5000 }).catch(() => undefined)
  // Every path repo-top relative (diff and log are; ls-files needs --full-name), and a rename
  // as its two paths (`--no-renames`), not `src/{a.ts => b.ts}`.
  const diff = await run(['diff', '--no-renames', '--numstat', 'HEAD'])
  const untracked = await gitLines($, ['git', '-C', dir, 'ls-files', '--others', '--exclude-standard', '--full-name'])
  const head = (await gitLines($, ['git', '-C', dir, 'log', '-1', '--format=%h %ct']))[0]?.split(' ')
  const b = dir === cwd ? branch : (await gitLines($, ['git', '-C', dir, 'rev-parse', '--abbrev-ref', 'HEAD']))[0]
  return {
    numstat: diff && diff.exitCode === 0 ? diff.stdout : '',
    untracked,
    ...(head?.[0] && head[1] ? { commit: { sha: head[0], at: Number(head[1]) * 1000 } } : {}),
    ...(b ? { branch: b } : {}),
  }
}

/**
 * The step checklist: the focus entry's `### Code` items, ticked from the step repo's
 * changed and untracked files, the files of commits on HEAD since the step started,
 * and the last test run.
 */
async function checklistFor($: Engine, items: readonly CodeItem[], dir: string, facts: RepoFacts, journal: string, repo?: string): Promise<CheckItem[]> {
  const start = stepStartOf(journal)
  // An item written as an absolute path or from the workspace root (`<repo>/src/a.ts`) is made repo-relative.
  const prefixes = [`${dir}/`, ...(repo && !repo.startsWith('/') ? [`${repo.replace(/\/+$/, '')}/`] : [])]
  const rel = (p?: string) => (p ? prefixes.reduce((q, pre) => (q.startsWith(pre) ? q.slice(pre.length) : q), p) : p)
  const changed = [
    ...facts.numstat.split('\n').map(l => l.split('\t')[2]?.trim() ?? '').filter(Boolean),
    ...facts.untracked,
    ...(start === undefined ? [] : await gitLines($, ['git', '-C', dir, 'log', '--no-renames', `--since=${new Date(start).toISOString()}`, '--name-only', '--format=', 'HEAD'])),
  ]
  const last = await read($, lastTestAtom)
  return checklistOf(items.map(i => (i.path ? { ...i, path: rel(i.path) } : i)), changed, last.label ? last : undefined, start)
}

async function setView($: Engine, v: TurnView) {
  await update($, view, () => v)
}

/** The notes file of the step in focus ('' with none). */
const noteFileOf = () =>
  focus && focus.step.phase != null && focus.step.step ? `${sessionDir}/notes/${`P${focus.step.phase}-S${focus.step.step}`.toUpperCase()}.json` : ''

/**
 * The review answers not yet passed to the model, from every `notes/*.answers.json` of the session (small files),
 * and the new `shown` stamp to store once they are passed.
 */
async function newAnswers($: Engine) {
  if (!session || !sessionDir) return undefined
  const dir = `${sessionDir}/notes`
  const files = []
  for (const d of await $.fs.list(dir).catch(() => [])) {
    const m = d.kind === 'file' ? /^(P\w+)-(S\w+)\.answers\.json$/.exec(d.name) : null
    if (m) files.push({ step: `${m[1]}/${m[2]}`, json: await readOr($, `${dir}/${d.name}`) })
  }
  const shown = await read($, answerShownAtom)
  const r = unseenAnswers(files, shown)
  return r.shown === shown ? undefined : r
}

/**
 * The step's notes file when the notes rule applies (a build step in focus, notes required, not
 * waived, mode pair: in batch and loop cards are a choice), else undefined. The caller checks the stage.
 */
async function notesRule($: Engine): Promise<{ files: string[]; repo: string } | undefined> {
  const file = noteFileOf()
  if (isOff || !session || !file || focus?.wfType !== 'build' || mode !== 'pair' || !(await notesRequired($))) return undefined
  const data = notesFileOf(await readOr($, file))
  return data.waived ? undefined : data
}

/**
 * Whether an edited file still needs a note: inside the step repo, not a lock, built or session
 * file, and named neither by the notes file nor by a note stored this turn. Notes name files from
 * the notes file's repo (`repo`, from the workspace), else from the step repo.
 */
function needsNote(path: string, data: { files: string[]; repo: string }): boolean {
  if (!stepDir || relUnder(path, stepDir) === undefined) return false
  const ws = sessionDir.replace(/\/\.claude\/sessions\/.*$/, '')
  const base = data.repo && ws !== sessionDir ? (data.repo === '.' ? ws : `${ws}/${data.repo}`) : stepDir
  const rel = relUnder(path, base)
  return rel !== undefined && !NO_NOTE.test(rel) && !isNoted(rel, [...turn.notedFiles, ...data.files])
}

/**
 * The staged files of a REVIEW-stage `git commit` that lack a note, or [] (also on any failure:
 * the check fails open). The repo is the command's `-C`, else the notes file's, else the step repo.
 */
async function unnotedCommit($: Engine, c: { dir?: string }): Promise<string[]> {
  try {
    if (!focus || shownStage(wf, focus) !== 'REVIEW') return []
    const data = await notesRule($)
    if (!data) return []
    // A folder the command names, else the step repo (a non-repo makes git fail: the commit runs).
    const dir = c.dir ? (c.dir.startsWith('/') ? c.dir : `${cwd}/${c.dir}`) : stepDir
    if (!dir) return []
    const r = await $.process.run(['git', '-C', dir, 'diff', '--cached', '--numstat', '-z', '--no-renames', '--diff-filter=d'], { timeoutMs: 5000 })
    return r.exitCode === 0 ? unnotedStaged(r.stdout, data.files) : []
  } catch {
    return []
  }
}

/** Re-reads the session files and redraws status line, pane and band. */
async function refresh($: Engine) {
  if (isOff || !cwd) return
  await resolveRoot($)
  const root = sessionsRoot()
  branch = await readBranch($)
  const pinned = (await read($, pinAtom)) || undefined
  const followed = (await read($, followedAtom)) || undefined
  const cands: Candidate[] = []
  const plans = new Map<string, string>()
  // isListed: from the folder listing, so in a workspace above the repo it must name this repo.
  const add = async (name: string, isListed = false) => {
    if (plans.has(name)) return
    const text = await readOr($, `${root}/${name}/Plan.md`)
    if (text === undefined) return
    if (isListed && repoRel && !targetsRepo(text, repoRel)) return
    plans.set(name, text)
    const m = Math.max(await mtime($, `${root}/${name}/Plan.md`), await stepFileMtime($, `${root}/${name}`))
    cands.push({ name, hasFocus: hasFocusMarker(text), mtimeMs: m, isOnBranch: onBranch(text, branch) })
  }
  // A branch-named session may be nested (feature/x), which the one-level
  // listing below never sees: check the pinned and branch folders directly.
  for (const name of [pinned, followed, branch]) if (name) await add(name)
  for (const d of await $.fs.list(root).catch(() => [])) {
    if (d.kind !== 'dir' || d.name.startsWith('.') || d.name === 'archive') continue
    await add(d.name, true)
  }
  if (pinned && !plans.has(pinned)) {
    await update($, pinAtom, () => '')
    $.ui.toast(`agent-turn: pinned session ${pinned} no longer exists; pin cleared.`, { timeoutMs: 8000 })
  }
  session = pickSession(cands, {
    pinned: plans.has(pinned ?? '') ? pinned : undefined,
    followed: plans.has(followed ?? '') ? followed : undefined,
    branch,
    isRepoFiltered: repoRel !== '',
  })
  const now = Date.now()
  const choices: SessionChoice[] = [...cands]
    .sort((a, b) => b.mtimeMs - a.mtimeMs)
    .map(c => choiceOf(c.name, parsePlan(plans.get(c.name) ?? ''), plans.get(c.name) ?? '', c.mtimeMs, now, session))
  if (!session) {
    focus = undefined
    wf = undefined
    sessionDir = ''
    // Several folders and nothing in this conversation picks one: ask, never guess.
    const hint = !cands.length
      ? undefined
      : repoRel
        ? `${cands.length} sessions here target ${repoRel} — pick one: /agent-turn use, or the Session pane`
        : branch
          ? `no session for branch ${branch} — /agent-turn use <name>`
          : `${cands.length} sessions here — pick one: /agent-turn use, or the Session pane`
    $.ui.status(hint)
    const options = await read($, replyNextAtom)
    await setView($, { ...EMPTY, todos, choices, note: hint ?? emptyNote(), ...(options.length ? { nextOptions: options, nextFromReply: true } : {}) })
    watchKey = await watchKeyOf($)
    return
  }
  sessionDir = `${root}/${session}`
  const design = await readStepFile($, sessionDir)
  const plan = parsePlan(plans.get(session) ?? '', design)
  mode = plan.mode
  focus = focusOf(plan)
  wf = focus ? await runWf($, focus) : undefined
  watchKey = await watchKeyOf($)
  // Only read PlanDone.md when Plan.md has nothing left, to keep the poll cheap.
  const open = plan.phases.some(ph => ph.steps.some(s => s.marker === 'todo' || s.marker === 'focus'))
  const doneText = open ? undefined : await readOr($, `${sessionDir}/PlanDone.md`)
  const archived = doneText ? archivedOf(parsePlan(doneText)) : undefined
  const repo = focus?.step.design?.repo ?? planRepo(plans.get(session) ?? '')
  const dir = await stepRepoDir($, repo)
  stepDir = dir
  const facts = await repoFacts($, dir)
  const at = await $.clock.now()
  const items = focus?.step.design?.codeItems
  // Only this session's journal, and only for the checklist (when the step started).
  const checklist = items?.length ? await checklistFor($, items, dir, facts, (await readOr($, `${sessionDir}/Journal.md`)) ?? '', repo) : undefined
  const stored = await read($, lastTestAtom)
  const lastTest = lastTestLine(stored, at)
  const test = lastTestOf(stored, at)
  const workTree = workTreeLine(facts.numstat, facts.untracked, facts.commit, at)
  const tree = workTreeOf(facts.numstat, facts.untracked, facts.commit, at)
  const where = whereOf(repo && dir !== cwd ? repo : undefined, facts.branch)
  const offFlow = await read($, offFlowAtom)
  const noPlan = await read($, noPlanAtom)
  const reply = await read($, replyNextAtom)
  const nextOptions = reply.length ? reply : fallbackOptions(wf, focus)
  // What the agent said, when it is about the session shown; it beats the files where they differ.
  const said = await read($, turnAtom)
  const turn = said.session === session && !staleTurn(said, !!focus) ? said : undefined
  const dash = await liveDashboard($)
  // The Code section: a build step in BUILD or REVIEW, its changed files and the agent's notes on them.
  const stage = focus ? shownStage(wf, focus) : undefined
  const noteFile = noteFileOf()
  const codeFacts = noteFile && focus?.wfType === 'build' && (stage === 'BUILD' || stage === 'REVIEW')
    ? codeFactsOf(facts.numstat, facts.untracked, await readOr($, noteFile), stepRepoRel(sessionDir, dir))
    : undefined
  const code = codeFacts && dash ? { ...codeFacts, review: `${dash.replace(/\/+$/, '')}/s/${encodeURIComponent(session)}/review?phase=${focus!.step.phase}` } : codeFacts
  const drift = driftOf(turn, focus ? { stepId: `P${focus.step.phase ?? '?'}/S${focus.step.step ?? '?'}`, stage: shownStage(wf, focus) } : {})
  const v = {
    ...viewOf(session, plan, focus, wf, todos, archived), choices,
    header: headerOf(session, plan.mode, repo && dir !== cwd ? repo : undefined, facts.branch),
    ...(dash ? { dashboard: dashboardUrl(session, dash) } : { dashboardHint: `Dashboard: session-ui --root ${sessionsRoot().replace(/\/\.claude\/sessions$/, '')}` }),
    ...(checklist ? { checklist } : {}),
    ...(workTree ? { workTree } : {}),
    ...(tree ? { tree } : {}),
    ...(lastTest ? { lastTest } : {}),
    ...(test ? { test } : {}),
    ...(where ? { where } : {}),
    ...(offFlow ? { offFlow } : {}),
    ...(noPlan ? { noPlan } : {}),
    ...(code ? { code } : {}),
    ...(nextOptions.length ? { nextOptions, nextFromReply: reply.length > 0 } : {}),
    ...(turn ? { turn } : {}),
    ...(turn && drift ? { drift, banner: driftBanner(session, turn, plan.mode, drift) } : {}),
  }
  $.ui.status(v.banner)
  await setView($, v)
}


/** What to say when no session folder fits. */
const emptyNote = () =>
  repoRel ? `No session under ${sessionsRoot()} names ${repoRel} in its Plan.md Repos line.` : `No session folders under ${sessionsRoot()}.`

/** Shows `name` in this conversation and closes the picker. */
/**
 * Sessions in repos below the opened folder that have their own `.claude/sessions`
 * (opened at `repos/`, the session in `repos/experiments/x/.claude/sessions/y`).
 * Run only from the command, not on every refresh: it walks the tree.
 */
async function sessionsBelow($: Engine): Promise<{ root: string; name: string }[]> {
  const top = wsDir || cwd
  const r = await $.process.run(
    ['find', top, '-mindepth', '2', '-maxdepth', '7', '(', '-name', 'node_modules', '-o', '-name', '.git', '-o', '-name', 'archive', '-o', '-path', '*/.claude/worktrees', ')', '-prune', '-o', '-path', '*/.claude/sessions/*/Plan.md', '-print'],
    { timeoutMs: 8000 },
  ).catch(() => undefined)
  const own = `${top}/.claude/sessions/`
  return (r?.stdout ?? '').split('\n').filter(p => p && !p.startsWith(own)).flatMap(p => {
    const at = p.lastIndexOf('/.claude/sessions/')
    return [{ root: p.slice(0, at + '/.claude/sessions'.length), name: p.slice(at + '/.claude/sessions/'.length, -'/Plan.md'.length) }]
  })
}

async function pick($: Engine, name: string, root?: string) {
  // A session in another sessions folder: follow that folder ('' goes back to the cwd's own).
  if (root !== undefined) await update($, followedRootAtom, () => root)
  await update($, pinAtom, () => name)
  await update($, pickingAtom, () => false)
  await refresh($)
}

/** Fills the prompt box with a Next option; the person still sends it. */
function fillPrompt($: Engine, text: string) {
  return $.prompt.fill({ text }).catch(() => undefined)
}

type Els = ReturnType<Engine['ui']['resolve']>

/** A row of Next buttons; each press puts its option in the prompt box. The first is the primary one. */
function nextButtons($: Engine, Box: Els['Box'], Button: Els['Button'], Text: Els['Text'], opts: readonly string[], label = true) {
  return (
    <Box flexDirection="row" flexWrap="wrap" gap={1}>
      {label && <Text dimColor>Next:</Text>}
      {opts.map((o, i) => (
        <Button key={`next-${i}`} label={o} variant={i === 0 ? 'primary' : undefined} onPress={() => fillPrompt($, o)} />
      ))}
    </Box>
  )
}

/** Theme color names (ThemeKey) for each tone: the theme picks the shade, light or dark. */
const TONE_COLOR: Partial<Record<Tone, string>> = { accent: 'suggestion', success: 'success', error: 'error', warning: 'warning' }

/** One line of segments as one Text, each segment a nested Text in its tone. */
function drawLine(Text: Els['Text'], line: Line) {
  return (
    <Text wrap="truncate">
      {line.map(seg => {
        const color = seg.tone ? TONE_COLOR[seg.tone] : undefined
        return (
          <Text
            color={color}
            inverse={seg.chip ? true : undefined}
            bold={seg.tone === 'bold' || seg.tone === 'title' || seg.chip ? true : undefined}
            dimColor={seg.tone === 'dim' ? true : undefined}
            mono={seg.mono}
          >
            {seg.text}
          </Text>
        )
      })}
    </Text>
  )
}

/** The plain pane rows (narrow widths): one Text per row, a link row with its Link. */
function drawRows($: Engine, els: Els, rows: readonly Row[], opts: readonly string[]) {
  const { Box, Button, Link, Text } = els
  return rows.flatMap(r => [
    r.link ? (
      <Box flexDirection="row">
        <Text dimColor>{r.text}</Text>
        <Link href={r.link.href}>{r.link.label}</Link>
      </Box>
    ) : (
      <Text bold={r.tone === 'bold'} dimColor={r.tone === 'dim'} color={r.tone === 'accent' ? 'suggestion' : undefined} wrap="truncate">
        {r.text}
      </Text>
    ),
    ...(r.buttons && opts.length ? [nextButtons($, Box, Button, Text, opts)] : []),
  ])
}

async function poll($: Engine) {
  if (isOff || !cwd) return
  if ((await watchKeyOf($)) !== watchKey) await refresh($)
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    resetSkills()
    cwd = (await projectRoot($)) || e.cwd
    hasSurface = e.surface !== null
    // Each step may fail alone: the command and the poll must still be set up.
    try {
      isOff = (await $.store.get('off')) === true
      await update($, isOffAtom, () => isOff)
      // A reload starts the module's todos over; the stored view kept them.
      todos = [...((await read($, view)).todos ?? [])]
    } catch {
      // keep the defaults
    }
    await $.command
      .register({
        name: COMMAND,
        description: 'Agent turn panel: status | list | use <session> | cd <path> | off | on | pane',
        argumentHint: 'status | list | use <session> | off | on | pane',
      })
      .catch(() => undefined)
    // In the prompt's tool list from the start: the shared rules tell the agent to call both every turn.
    await $.tool
      .register({
        name: 'update_plan',
        description:
          "Report this turn's task list for the session workflow pane. Call it when work starts (items, step, stage) and when an item finishes (advance: true, or done_all: true). Only the main agent calls it. A failed call never stops the work. In the Claude app (where mcp__ccd_turn__update_plan exists) that list is copied here: send only step, stage and event.",
        isDeferred: false,
        inputSchema: {
          type: 'object',
          properties: {
            items: { type: 'array', items: { type: 'string' }, description: "The turn's task list, short lines. Give it on the first call of a turn; leave it out on later calls." },
            now: { type: 'integer', description: 'Item N (1-based) is the current one; default 1.' },
            done: { type: 'array', items: { type: 'integer' }, description: 'Items (1-based) that are done.' },
            advance: { type: 'boolean', description: 'Tick the current item and start the next.' },
            done_all: { type: 'boolean', description: 'Tick every item.' },
            list: { type: 'boolean', description: 'Also print the task list (the answer is one line without it).' },
            step: { type: 'string', description: 'The step you are on, for example P2/S3. Give it on the first call of a turn.' },
            stage: { type: 'string', enum: ['PLAN', 'SPEC', 'BUILD', 'REVIEW', 'DEBUG', 'CLOSE'], description: 'Its stage. Give it on the first call of a turn. PLAN, with no step, while planning.' },
            event: { type: 'string', description: 'What just happened, for the stage rules (go, task_done, move_done, undo, done, fail, batch_ready, approved, commit, closed).' },
            more_batches: { type: 'boolean', description: 'With event commit: another batch is still to review, so the step stays at REVIEW.' },
            summary: { type: 'string', description: 'With event done: what the step built, one sentence. The tool writes the journal line from it.' },
            tests: { type: 'string', description: 'With event done: the test result, such as "12/12 tests".' },
            guide: { type: 'string', description: 'With event batch_ready, when the session has cognitune guides on: the guide link, or "skip" when the user said "skip guide".' },
            help: { type: 'string', description: 'Get the instructions for a topic again, or one this stage did not give (plan, spec, build, review, close, decisions, journal, ...). An unknown name lists them.' },
            session: { type: 'string', description: 'The session name, whole (feature/rate-limit). Needed only when the folder does not settle on one.' },
          },
        },
      })
      .catch(() => undefined)
    await $.tool
      .register({
        name: 'wrap_up',
        description: 'End a turn that waits on the user: one recap line and the 2-5 short options the user would type next (they become buttons). Call it before the reply. Only the main agent calls it.',
        isDeferred: false,
        inputSchema: {
          type: 'object',
          properties: {
            recap: { type: 'string', description: 'One line: what this turn did.' },
            next: { type: 'array', items: { type: 'string' }, description: 'What the user can say next, 2-5 short options.' },
            tests: { type: 'string', description: 'The test result, as text (optional).' },
            session: { type: 'string', description: 'The session name, whole. Needed only when the folder does not settle on one.' },
          },
          required: ['recap', 'next'],
        },
      })
      .catch(() => undefined)
    await $.tool
      .register({
        name: 'note',
        description:
          'Leave short cards: on code you wrote (why a line is there, a risk, a guess, something left out), and, with in: session, on a heading of Plan.md, design/ or Implementation.md (why a step, a design choice, the user\'s decision). Follow the session-notes skill for when and how many. Before batch_ready, also give brief and order. Only the main agent calls it.',
        isDeferred: false,
        inputSchema: {
          type: 'object',
          properties: {
            notes: {
              type: 'array',
              description: 'New or rewritten notes.',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string', description: 'Give it to rewrite an existing note; leave it out for a new one.' },
                  in: { type: 'string', enum: ['repo', 'session'], description: 'repo (default): a code file. session: a markdown file in the session folder.' },
                  file: { type: 'string', description: 'Repo-relative path of a file you wrote or changed; with in: session, the path from the session folder (Plan.md, design/load.md).' },
                  heading: { type: 'string', description: 'in: session only: the heading the card sits under, instead of line.' },
                  line: { type: 'integer', description: 'The line the note is about (1-based, the file as it is now).' },
                  kind: { type: 'string', enum: ['why', 'decision', 'core', 'risk', 'data', 'yours', 'note'], description: 'What the card is; replaces weight.' },
                  who: { type: 'string', description: 'The skill writing it (session-plan, session-design, session-executor), or user for the user\'s decision.' },
                  title: { type: 'string', description: '3-8 words, shown when the note is folded.' },
                  weight: { type: 'string', enum: ['minor', 'core', 'attention'], description: 'minor: safe to skim; core: the main logic; attention: a risk, a guess or something left out.' },
                  flags: { type: 'array', items: { type: 'string', enum: ['behavior', 'api', 'data', 'error', 'test', 'perf', 'security', 'todo'] }, description: 'Up to 2.' },
                  text: { type: 'string', description: '1-3 sentences: why, not what.' },
                  links: { type: 'array', items: { type: 'string' }, description: 'Ids of notes this one leads to.' },
                },
                required: ['file', 'text'],
              },
            },
            remove: { type: 'array', items: { type: 'string' }, description: 'Ids of notes to drop (a stale note you will not rewrite).' },
            brief: { type: 'string', description: '3-5 sentences: what this step does. Give it at REVIEW.' },
            order: { type: 'array', items: { type: 'object', properties: { file: { type: 'string' }, why: { type: 'string' } }, required: ['file'] }, description: 'The step\'s files in the order to read them, each with a few words on why. Give it at REVIEW.' },
            waive: { type: 'string', description: 'Only when the user said "skip notes": why. batch_ready then needs no notes for this step.' },
            check: { type: 'string', description: 'One trace question about the key behavior of the batch under review now, for the Review tick. Give it at REVIEW.' },
            step: { type: 'string', description: 'The step, for example P5/S1; default: the step in focus in Plan.md.' },
            session: { type: 'string', description: 'The session name, whole. Needed only when the folder does not settle on one.' },
          },
        },
      })
      .catch(() => undefined)
    await refresh($).catch(() => undefined)
    await rereadTurn($).catch(() => undefined)
    // No fs watcher in the mod API: poll the mtimes (see watchKeyOf).
    $.clock.every(3000, () => {
      poll($).catch(() => undefined)
    })
    if (session && !isOff && hasSurface) void $.ui.open({ id: PANE, title: 'Session' }).catch(() => undefined)
    return next(e)
  })

  // Context on start: a few lines of session state in the conversation's first
  // message. The engine asks once per conversation and again after a compaction
  // or /clear, and sends a plugin block once, so it costs no extra request and
  // leaves the system prompt (and its cache) alone.
  on('prompt.context', async ($, e, next) => {
    const r = await next(e)
    // A new conversation, /clear or a compaction: the skills' text is gone from the context.
    resetSkills()
    sayAgain = true
    if (isOff || !cwd) return r
    await refresh($)
    const t = new Date(await $.clock.now())
    const text = contextText(await read($, view), 400, `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`)
    if (!text) return r
    return { ...r, blocks: [...r.blocks.filter(b => b.name !== CONTEXT_BLOCK), { name: CONTEXT_BLOCK, text }] }
  }).catch(($, e, next) => next(e))

  // The last turn's warning (shown to the user in the box) goes to the model with the next prompt, once.
  on('prompt.submit', async ($, e, next) => {
    const warning = e.command || isOff ? '' : await read($, noPlanCarryAtom)
    const fresh = e.command || isOff ? undefined : await newAnswers($).catch(() => undefined)
    if (fresh) await update($, answerShownAtom, () => fresh.shown)
    const answers = fresh?.answers ?? []
    if (!warning && !answers.length) return next(e)
    if (warning) await update($, noPlanCarryAtom, () => '')
    return next({ ...e, context: [...(e.context ?? []), ...(warning ? [carryText(warning)] : []), ...answers.map(answerText)] })
  }).catch(($, e, next) => next(e))

  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) {
      turn = newTurn(isGoPrompt(e.text))
      const said = await read($, turnAtom)
      const asked = pushAsked(e.text ?? '', [said.wrap?.recap ?? '', ...(said.wrap?.next ?? []), ...(await read($, replyNextAtom)), heldPush ? 'push' : ''].join(' '))
      if (asked !== undefined) [canPush, heldPush] = [asked, false]
      if (said.session && !said.previous) {
        // Without its wrap-up: turn.complete must never take the last turn's buttons.
        const old: TurnState = { ...withoutWrap(said), previous: true }
        await update($, turnAtom, () => old)
        await update($, view, v => (v.turn ? { ...v, turn: old } : v))
      }
      // The last reply's options answered that reply; this turn will bring its own.
      if ((await read($, replyNextAtom)).length) {
        await update($, replyNextAtom, () => [])
        await update($, view, v => ({ ...v, nextOptions: fallbackOptions(wf, focus), nextFromReply: false }))
      }
    }
    return next(e)
  })

  // A subagent's call is refused: one writer per conversation (design "Command").
  on('tool.run', { tool: 'mcp__agent-turn__update_plan' }, async ($, e) =>
    e.agentId !== undefined ? { deny: SUBAGENT } : runTurnTool($, PLAN_TOOL, e as unknown as Record<string, unknown>),
  ).catch(() => ({ deny: FAILED }))
  on('tool.run', { tool: 'mcp__agent-turn__wrap_up' }, async ($, e) =>
    e.agentId !== undefined ? { deny: SUBAGENT } : runTurnTool($, WRAP_TOOL, e as unknown as Record<string, unknown>),
  ).catch(() => ({ deny: FAILED }))

  on('tool.run', { tool: NOTE_TOOL }, async ($, e) =>
    e.agentId !== undefined ? { deny: SUBAGENT } : runNoteTool($, e as unknown as Record<string, unknown>),
  ).catch(() => ({ deny: FAILED }))

  on('tool.call', async ($, e, next) => {
    const tool = String(e.tool)
    const input = e as unknown as Record<string, unknown>
    const path = editedFile(tool, input)
    if (path && !isOff) {
      // Mode pair: a source edit before the user's "go" is refused (main agent only; subagents run after "go").
      // Only the step's own source: another repo, a scratch file or an approved off-flow edit goes on.
      const inStep = !!stepDir && relUnder(path, stepDir) !== undefined
      const held = e.agentId === undefined && inStep ? editGateWarning(path, session, focus, mode, turn.isGo) : undefined
      if (held) return { deny: `agent-turn: ${held}. Finish the SPEC and ask for "go"; if the user already said go, set the step's Status in Implementation.md past SPEC first.` }
      // The stage's instructions come with update_plan: the first edit of a conversation that never called it waits for it, once.
      if (e.agentId === undefined && inStep && focus && session && !heldFirstEdit && !turn.reported && !/(^|\/)\.claude\//.test(path) && !(await read($, turnAtom)).session) {
        heldFirstEdit = true
        return { deny: 'agent-turn: call update_plan first (items, step, stage): its answer holds the instructions for this stage. This edit is held only once.' }
      }
      // Warn only: the edit goes on.
      for (const warn of [codeGateWarning(path, session, focus, mode)]) {
        if (warn && !turn.warned.has(warn)) {
          turn.warned.add(warn)
          $.ui.toast(warn, { timeoutMs: 8000 })
        }
      }
    }
    // A push, pull request or release waits for the user's word (setting push.guard).
    const outward = tool === 'Bash' && !isOff && session && canPush === false ? outwardOf(String(input.command ?? '')) : undefined
    if (outward && (await isSettingOn($, 'push.guard'))) {
      heldPush = true
      return { deny: `agent-turn: ${outward} waits for the user's word, and their last message did not ask for it. Finish the local work, then ask in one line ("push?"). Setting push.guard turns this off.` }
    }
    // A commit at REVIEW with staged code that has no note is refused (agent_turn.py's batch_ready rule).
    const commit = tool === 'Bash' && e.agentId === undefined && !isOff ? gitCommitOf(String(input.command ?? '')) : undefined
    const unnoted = commit ? await unnotedCommit($, commit) : []
    if (unnoted.length) {
      return { deny: `agent-turn: these staged files have no note: ${unnoted.join(', ')}. Call the note tool on them, or ask the user; if they say "skip notes", call note with waive.` }
    }
    const ran = await next(e)
    if (ran.deny !== undefined) return ran
    // A subagent's edits and test runs are counted apart (the box's "by subagents" line); its
    // to-dos and agent-turn calls are its own and stay out.
    const isSub = e.agentId !== undefined
    if (!isSub) turn.usedTool = true
    if (!isSub && tool === 'Skill' && ran.isError !== true && typeof input.skill === 'string') skillsLoaded.add(skillName(input.skill))
    const failed = ran.isError === true
    if (path && !failed) (isSub ? turn.subFiles : turn.files).push(path)
    // The shell fallback (`python3 .../agent_turn.py plan ...`): the output's first line names the session.
    if (!isSub && tool === 'Bash' && !failed && /agent[-_]turn/.test(String(input.command ?? ''))) {
      const said = agentTurnSession(ran.text ?? '', sessionsRoot())
      if (/agent[-_]turn(?:\.py)?\s+note\b/.test(String(input.command))) {
        // A note is not a plan report: count it as noted (when one was stored), adopt nothing.
        if (/^noted: /m.test(ran.text ?? '')) turn.noted = true
        for (const f of notedOfOutput(ran.text ?? '')) turn.notedFiles.add(f)
      } else {
        if (said && /agent[-_]turn(?:\.py)?\s+wrap\b/.test(String(input.command))) turn.hasWrap = true
        if (said) await adoptTurn($, said)
      }
    }
    // The Claude app's own list and box are copied into turn.json, so the agent keeps one list (Phase 53).
    if (!isSub && !failed && !isOff && (tool === APP_PLAN_TOOL || tool === APP_WRAP_TOOL)) {
      const raw = tool === APP_PLAN_TOOL ? appPlanArgs(input) : appWrapArgs(input)
      const copied = raw && session ? await runTurnTool($, tool === APP_PLAN_TOOL ? PLAN_TOOL : WRAP_TOOL, {}, raw).catch(() => undefined) : undefined
      // Only a copy that landed switches agent-turn to stage-only calls: otherwise its items are the only list.
      if (tool === APP_PLAN_TOOL && copied && !('deny' in copied)) appList = session
    }
    const next_ = isSub ? undefined : applyTodoCall(todos, tool, input, ran.text ?? '')
    if (next_ && !failed) {
      todos = next_
      await update($, view, v => ({ ...v, todos }))
    }
    if (tool === 'Bash' && typeof input.command === 'string') {
      const label = testLabel(input.command)
      if (label) {
        const run = { label, ...testOutcome(ran.text ?? '', failed) }
        ;(isSub ? turn.subTests : turn.tests).push(run)
        // A subagent's passing run ticks the checklist's tests item like the main agent's.
        const at = await $.clock.now()
        await update($, lastTestAtom, () => ({ ...run, at }))
      }
    }
    const extra: string[] = []
    // A code edit at REVIEW with no note on its file yet: one reminder per file per turn, for the model only.
    // Not at BUILD: notes are written once per step at REVIEW, so a reminder per edit only adds round trips.
    if (path && !isSub && !failed && !turn.reminded.has(path) && focus && shownStage(wf, focus) === 'REVIEW') {
      const data = await notesRule($)
      if (data && needsNote(path, data)) {
        turn.reminded.add(path)
        const rel = relUnder(path, stepDir || cwd) ?? path
        extra.push(`agent-turn: no note on ${rel} yet. Call the note tool on it (why, risks, guesses) before you move on.`)
      }
    }
    // No update_plan or wrap_up yet this turn: one model-only reminder, after the turn's first file edit
    // (Phase 52, D3). Reads, commands and talk owe no plan; an edit is also never the plan call racing beside it.
    if (!isSub && session && path && !failed && !turn.reported && !turn.planReminded) {
      turn.planReminded = true
      extra.push(PLAN_NUDGE)
    }
    return extra.length ? { ...ran, context: [...(ran.context ?? []), ...extra] } : ran
  }).catch(($, e, next) => next(e)) // warn-only: a failure here must not block the call

  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    if (e.agentId !== undefined || isOff) return done
    const subagents = subagentLine(turn.subFiles, turn.subTests)
    // A placed row draws the box on several lines; the turn.complete note is one
    // line only, so it is the fallback where no surface draws placed rows (-p).
    const show = async (lines: string[], options: readonly string[]) => {
      const id = `box-${e.turnId}`.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64)
      await update($, boxes, b => keepLast({ ...b, [id]: lines }, 30))
      if (options.length) await update($, boxNext, b => keepLast({ ...b, [id]: [...options] }, 30))
      const placed = hasSurface ? await $.ui.place({ id }).catch(() => undefined) : undefined
      if (placed?.isPlaced) return done
      const other = done.text && done.text !== e.answer ? `${done.text} | ` : ''
      return { ...done, text: `${other}${lines.join(' | ')}` }
    }
    if (e.reason !== 'answer') {
      // Aborted, error or refusal: no reply and no wrap-up, so no buttons; say what changed so far.
      await markInterrupted($).catch(() => undefined)
      await update($, noPlanAtom, () => '') // an earlier turn's warning does not belong to this one
      await update($, noPlanCarryAtom, () => '')
      await refresh($).catch(() => undefined)
      return show(interruptedLines({ reason: e.reason, files: turn.files, subagents, cwd }), [])
    }
    // wrap_up's options win, when it was called this turn for the session shown; the reply's
    // last `Next:` line is the fallback (models forget).
    const said = await read($, turnAtom)
    const wrapped = turn.hasWrap && !said.previous && (!session || said.session === session) && said.wrap?.next.length ? said.wrap.next : undefined
    const reply = wrapped ?? parseNextLine(e.answer) ?? []
    await update($, replyNextAtom, () => reply)
    await update($, offFlowAtom, () => offFlowOf(e.answer) ?? '')
    // The notes rule is for build steps only (workflow_next); quick and spike steps sit in BUILD too.
    // Only files no note covers count, and a waived step or notes.required false warns of none.
    const notes = await notesRule($)
    const uncovered = notes ? turn.files.filter(f => needsNote(f, notes)) : []
    const warning = noPlanOf({ ...turn, files: uncovered, edited: turn.files, noted: false }, notes ? focus?.stage : undefined) ?? ''
    await update($, noPlanAtom, () => warning)
    await update($, noPlanCarryAtom, () => warning)
    await refresh($)
    const v = await read($, view)
    const lines = boxLines({
      // Where a surface shows the status line, the box must not repeat the banner.
      banner: session && !hasSurface ? v.banner : undefined,
      next: session ? v.next : undefined,
      checklist: session && v.checklist?.length ? checklistCount(v.checklist) : undefined,
      // Buttons draw with or without a session.
      options: reply,
      headless: !hasSurface,
      files: turn.files,
      tests: turn.tests,
      subagents,
      cwd,
    })
    // A finished to-do list goes once its turn is over.
    if (todos.length && todos.every(t => t.status === 'completed')) {
      todos = []
      await update($, view, w => ({ ...w, todos }))
    }
    if (!lines) return done
    return show(lines, v.nextOptions?.length ? v.nextOptions : reply)
  })

  on('ui.render', { component: 'Placed' }, async ($, e, next) => {
    const lines = (await read($, boxes))[e.props.id]
    if (e.props.plugin !== PLUGIN || !lines) return next(e)
    const opts = (await read($, boxNext))[e.props.id] ?? []
    const els = $.ui.resolve(e)
    const { Box, Button, Text } = els
    // Same language as the pane, compact: one card, no gaps; plain lines on a narrow screen.
    const look = boxLook(lines, e.viewport?.columns)
    const body = [...look.lines.map(l => drawLine(Text, l)), ...(opts.length > 0 ? [nextButtons($, Box, Button, Text, opts)] : [])]
    return look.card ? (
      <Box flexDirection="column" borderStyle="round" borderColor="subtle" paddingX={1}>
        {body}
      </Box>
    ) : (
      <Box flexDirection="column">{body}</Box>
    )
  })

  on('command.run', { command: COMMAND }, async ($, e) => {
    const [verb = 'status', ...rest] = e.args.trim().split(/\s+/).filter(Boolean)
    if (verb === 'off') {
      isOff = true
      await $.store.set('off', true)
      await update($, isOffAtom, () => true)
      $.ui.status(undefined)
      return { text: 'agent-turn is off: no status line, box, band or edit warnings.' }
    }
    if (verb === 'on') {
      isOff = false
      await $.store.set('off', false)
      await update($, isOffAtom, () => false)
      await refresh($)
      return { text: `agent-turn is on${session ? ` for ${session}` : ''}.` }
    }
    // `list` and `ls` are `use` with no name: the numbered list and the picker.
    if (verb === 'use' || verb === 'list' || verb === 'ls') {
      const arg = verb === 'use' ? rest.join(' ') : ''
      if (!arg) {
        // No name: list the sessions with what tells them apart, and open the picker.
        await refresh($)
        const v = await read($, view)
        const below = (await sessionsBelow($)).filter(b => b.root !== sessionsRoot())
        if (!v.choices?.length && !below.length) return { text: emptyNote() }
        await update($, pickingAtom, () => true)
        if (hasSurface) void $.ui.open({ id: PANE, title: 'Session' }).catch(() => undefined)
        const rows = (v.choices ?? []).map((c, i) => `${i + 1}. ${c.isCurrent ? '* ' : ''}${choiceLine(c)}`)
        const top = wsDir || cwd
        const belowRows = below.length
          ? ['', 'In repos below:', ...below.map(b => `- ${b.name} — ${b.root.slice(top.length + 1, -'/.claude/sessions'.length)}`)]
          : []
        return { text: [...rows, ...belowRows, '', 'Pick one: /agent-turn use <number or name> (or press it in the Session pane); /agent-turn use none clears the pick.'].join('\n') }
      }
      if (arg === 'none') {
        await update($, pinAtom, () => '')
        await refresh($)
        return { text: `Pick cleared; now showing ${session ?? 'no session'}.` }
      }
      await refresh($)
      const choices = (await read($, view)).choices ?? []
      let name = arg
      if (/^\d+$/.test(arg)) name = choices[Number(arg) - 1]?.name ?? arg
      else {
        const hits = matchChoices(choices, arg)
        if (hits.length === 1) name = choices[hits[0]!]!.name
        else if (hits.length > 1) {
          // Several fit: list them with their numbers so `use <n>` picks one.
          const rows = hits.map(i => `${i + 1}. ${choices[i]!.isCurrent ? '* ' : ''}${choiceLine(choices[i]!)}`)
          return { text: [`${hits.length} sessions match "${arg}":`, ...rows, '', 'Pick one: /agent-turn use <number or name>.'].join('\n') }
        }
      }
      if (!(await $.fs.exists(`${sessionsRoot()}/${name}/Plan.md`).catch(() => false))) {
        // Not in the folder shown now: the cwd's own sessions folder, then repos below it.
        await update($, followedRootAtom, () => '')
        await resolveOwnRoot($)
        if (await $.fs.exists(`${sessionsRoot()}/${name}/Plan.md`).catch(() => false)) {
          await pick($, name, '')
          return { text: `Showing ${name} in this conversation.` }
        }
        const hits = (await sessionsBelow($)).filter(b => b.name === name || b.name.endsWith(`/${name}`))
        if (hits.length === 1) {
          await pick($, hits[0]!.name, hits[0]!.root)
          return { text: `Showing ${hits[0]!.name} (${hits[0]!.root}) in this conversation.` }
        }
        await refresh($)
        return { text: hits.length > 1
          ? `Several sessions named "${arg}": ${hits.map(h => h.root).join(', ')}.`
          : `No session matches "${arg}" under ${sessionsRoot()} or the repos below it. /agent-turn use lists them all.` }
      }
      await pick($, name)
      return { text: `Showing ${name} in this conversation.` }
    }
    if (verb === 'cd') {
      // Point the panel at another sessions folder: a repo or workspace, its .claude/sessions, or one session folder.
      const arg = rest.join(' ')
      if (!arg) {
        await update($, followedRootAtom, () => '')
        await update($, pinAtom, () => '')
        await refresh($)
        return { text: `Back to this folder: ${sessionsRoot()}${session ? `, showing ${session}` : ''}.` }
      }
      const home = await $.env.get('HOME').catch(() => undefined)
      const path = resolvePath(arg, cwd, home)
      if (!(await isDir($, path))) return { text: `No folder ${path}.` }
      let root: string | undefined
      let name: string | undefined
      const inside = sessionPathOf(path)
      if (inside && (await isDir($, inside.root))) {
        root = inside.root
        // A folder under sessions/ that holds a Plan.md is a session; a parent of nested ones (`feature/`) is not.
        if (inside.name && (await $.fs.exists(`${path}/Plan.md`).catch(() => false))) name = inside.name
      } else {
        for (const d of [path, ...lookupDirs(path, home).slice(1)]) {
          if (await isDir($, `${d}/.claude/sessions`)) { root = `${d}/.claude/sessions`; break }
        }
      }
      if (!root) return { text: `No .claude/sessions in ${path} or the folders above it.` }
      await pick($, name ?? '', root)
      return { text: `Following ${root}${session ? `, showing ${session}` : ' (no session picked: /agent-turn use lists them)'}.` }
    }
    if (verb === 'pane') {
      const r = await $.ui.open({ id: PANE, title: 'Session' })
      return { text: r.isPlaced ? 'Session pane opened.' : `Pane not placed here (${r.reason}); the band above the prompt shows the banner.` }
    }
    await refresh($)
    return { text: statusText(await read($, view)) }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const els = $.ui.resolve(e)
    const { Box, Button, Link, Text } = els
    if (await read($, isOffAtom)) return <Text dimColor>agent-turn is off (/agent-turn on).</Text>
    const v = await read($, view)
    const isWidget = e.props.placement === 'widget'
    const columns = Number.isFinite(e.props.bodyColumns) ? e.props.bodyColumns : 60
    const choices = isWidget ? [] : v.choices ?? []
    // The picker is open with no session shown, or after "Switch session".
    const picking = choices.length > 0 && (!v.session || (await read($, pickingAtom)))
    const width = Math.max(20, columns - 4)
    const opts = !isWidget ? v.nextOptions ?? [] : []
    // A desktop widget is a glance: three plain rows, nothing to press.
    const look = isWidget ? ({ plain: true, rows: widgetRows(v) } as const) : paneLook(v, columns, e.props.placement)
    const body = look.plain
      ? drawRows($, els, look.rows, opts)
      : look.sections.map(sec => {
          const lines = sec.lines.map((l, i) =>
            sec.link && i === sec.lines.length - 1 ? (
              <Box flexDirection="row">
                {l.length > 0 && drawLine(Text, l)}
                <Link href={sec.link.href}>{sec.link.label}</Link>
              </Box>
            ) : (
              drawLine(Text, l)
            ),
          )
          const buttons = sec.buttons && opts.length ? [nextButtons($, Box, Button, Text, opts, false)] : []
          return sec.card ? (
            <Box flexDirection="column" borderStyle="round" borderColor="subtle" paddingX={1}>
              {lines}
            </Box>
          ) : (
            <Box flexDirection="column">
              {lines}
              {buttons}
            </Box>
          )
        })
    return (
      <Box flexDirection="column" gap={look.plain ? 0 : look.gap}>
        {body}
        {picking && (
          <Box flexDirection="column">
            <Text bold>Pick the session for this conversation</Text>
            {choices.map(c => (
              <Button key={`pick:${c.name}`} plain onPress={() => pick($, c.name)}>
                <Text color={c.isCurrent ? 'suggestion' : undefined}>{c.isCurrent ? '● ' : '○ '}</Text>
                {c.name} <Text dimColor>{choiceLine(c).slice(c.name.length + 3, c.name.length + 3 + width)}</Text>
              </Button>
            ))}
          </Box>
        )}
        {choices.length > 1 && v.session && (
          <Button key="switch" dimColor onPress={() => update($, pickingAtom, p => !p)}>
            {picking ? 'Close the session list' : 'Switch session'}
          </Button>
        )}
      </Box>
    )
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey || (await read($, isOffAtom))) return next(e)
    // The band is the fallback for surfaces or widths where the pane is not drawn.
    const panes = await $.ui.panes().catch(() => [])
    if (panes.some(p => p.id === PANE && p.isPlaced && p.isShown)) return next(e)
    const line = bandLine(await read($, view))
    if (!line) return next(e)
    const { Box, Text } = $.ui.resolve(e)
    return (
      <Box>
        <Text dimColor wrap="truncate">{line}</Text>
      </Box>
    )
  })
}
