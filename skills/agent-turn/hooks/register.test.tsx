import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

// An in-memory workspace beneath the mod: files, git and workflow_next.py.
const ROOT = '/w'
const SESS = `${ROOT}/.claude/sessions`

const PLAN = (mode = '') => `# Plan - demo
${mode}
## Phase 1 - Parse

- [x] Step 1 [build]: read files
- [~] Step 2 [build+hole]: parse widgets
- [ ] Step 3 [quick]: docs
`
const DESIGN = (status: string, code = true) => `# Design\n\n## Phase 1 / Step 2 [build+hole] - parse widgets\nRepo: app\nStatus: ${status}\n${code ? '\n### Code\n- `src/a.ts`: parse\n' : ''}`

type World = {
  files: Record<string, string>
  staged: string[]
  /** git evidence in the step repo: diff vs HEAD, untracked, files of commits since. */
  /** Texts handed to $.prompt.fill, in order. */
  filled: string[]
  /** Prompts submitted (a fill must never submit). */
  submitted: string[]
  /** The model-only context each submitted prompt carried. */
  contexts: (readonly string[])[]
  /** What every tool call answers as its text. */
  toolText?: string
  git: { changed: string[]; untracked: string[]; committed: string[]; dirs: string[]; since: string[]; head?: string; repoBranch?: string }
  toasts: string[]
  status: (string | undefined)[]
  placed: string[]
  /** The git branch of the cwd; undefined = not a git repo. */
  branch?: string
  /** `git rev-parse --show-toplevel` of the cwd; undefined = not a git repo. */
  top?: string
  /** What $.session.root() answers; undefined = the call fails (the mod falls back to e.cwd). */
  sessionRoot?: string
  /** While true, $.store.get throws (a failing refresh). */
  isStoreBroken: boolean
  /** While true, $.ui.status throws (a refresh failing late). */
  isStatusBroken?: boolean
  /** Every git argv run, in order. */
  argvs: string[][]
  /** Every agent_turn.py argv (after the script path), in order, and the cwd it ran in. */
  turnArgvs: string[][]
  /** Every tool spec handed to $.tool.register. */
  tools: { name: string; isDeferred?: unknown; inputSchema: Record<string, unknown> }[]
  turnCwds: (string | undefined)[]
  /** The session agent_turn.py settles on with no --session; undefined = it exits 2 with the candidates. */
  turnDefault?: string
  /** While true, agent_turn.py is not on disk. */
  hasNoTurnScript?: boolean
  /** Every path handed to $.fs.read, in order. */
  reads: string[]
  /** The sessions folder agent_turn.py writes under (default SESS). */
  turnRoot?: string
  store: Record<string, unknown>
  clock: ReturnType<typeof mock.clock>
}

type Opts = { branch?: string; store?: Record<string, unknown> }

function world(on: On, files: Record<string, string>, staged: string[] = [], opts: Opts = {}): World {
  const w = { files: { ...files }, staged, filled: [], submitted: [], contexts: [], git: { changed: [], untracked: [], committed: [], dirs: [], since: [] }, toasts: [], status: [], placed: [], argvs: [], turnArgvs: [], turnCwds: [], reads: [], tools: [], branch: opts.branch, isStoreBroken: false, store: { ...opts.store } } as unknown as World
  const dirs = (path: string) => {
    const pre = path.endsWith('/') ? path : `${path}/`
    const names = new Set<string>()
    for (const f of Object.keys(w.files)) if (f.startsWith(pre)) names.add(f.slice(pre.length).split('/')[0]!)
    return [...names]
  }
  const isDir = (p: string) => Object.keys(w.files).some(f => f.startsWith(`${p}/`))
  // The store by hand, so a test can make it fail.
  on('store.get', (_, e) => {
    if (w.isStoreBroken) throw new Error('store broken')
    return { value: w.store[e.key] }
  })
  on('store.set', (_, e) => ((w.store[e.key] = e.value), { value: undefined }))
  on('store.delete', (_, e) => (delete w.store[e.key], { value: undefined }))
  on('store.keys', () => ({ value: Object.keys(w.store) }))
  w.clock = mock.clock(on)
  mock.env(on, { HOME: '/home/u' })
  on('session.root', () => {
    if (w.sessionRoot === undefined) throw new Error('no root')
    return { value: w.sessionRoot }
  })
  on('fs.read', (_, e) => {
    w.reads.push(e.path)
    const t = w.files[e.path]
    if (t === undefined) throw new Error(`ENOENT ${e.path}`)
    return { value: t }
  })
  on('fs.exists', (_, e) => ({ value: e.path in w.files || isDir(e.path) || e.path.endsWith('workflow_next.py') || (e.path.endsWith('agent_turn.py') && !w.hasNoTurnScript) }))
  on('fs.stat', (_, e) => {
    // A folder's mtime moves when anything under it is added.
    if (isDir(e.path)) {
      const n = Object.keys(w.files).filter(f => f.startsWith(`${e.path}/`)).length
      return { value: { kind: 'dir', size: 0, mtimeMs: n, isLink: false } }
    }
    if (!(e.path in w.files)) throw new Error(`stat failed: ENOENT`)
    return { value: { kind: 'file', size: w.files[e.path]!.length, mtimeMs: w.files[e.path]!.length, isLink: false } }
  })
  on('fs.list', (_, e) => ({
    value: dirs(e.path).map(name => ({ name, kind: isDir(`${e.path}/${name}`) ? 'dir' : 'file', size: 0, mtimeMs: 0, isLink: false })),
  }))
  on('process.run', (_, e) => {
    const out = (stdout: string, exitCode = 0) => ({ value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
    const argv = e.argv
    if (argv[0] === 'find') return out(Object.keys(w.files).filter(f => f.startsWith(`${argv[1]}/`) && /\/\.claude\/sessions\/.+\/Plan\.md$/.test(f)).join('\n'))
    if (argv[0] === 'kill') return out('', (w.files[`${SESS}/.state/.dashboard.json`] ?? w.files[`${SESS}/.dashboard.json`])?.includes('"pid": 42') ? 0 : 1)
    if (argv[0] === 'git') w.argvs.push([...argv].map(String).concat(e.init?.timeoutMs ? [] : ["NO-TIMEOUT"]))
    if (argv[0] === 'git' && argv.includes('--show-toplevel')) return w.top ? out(`${w.top}\n`) : out('', 128)
    if (argv[0] === 'git' && argv.includes('rev-parse') && argv[2] !== ROOT && w.git.repoBranch) return out(`${w.git.repoBranch}\n`)
    if (argv[0] === 'git' && argv.includes('rev-parse')) return w.branch ? out(`${w.branch}\n`) : out('', 128)
    if (argv[0] === 'git' && argv.includes('--cached')) return out(w.staged.join('\n'))
    if (argv[0] === 'git' && argv.includes('diff')) return w.git.dirs.push(String(argv[2])), out(w.git.changed.map(p => `2\t1\t${p}`).join('\n'))
    if (argv[0] === 'git' && argv.includes('ls-files')) return out(w.git.untracked.join('\n'))
    if (argv[0] === 'git' && argv.includes('-1')) return out(w.git.head ?? '')
    if (argv[0] === 'git' && argv.includes('log')) {
      w.git.since.push(String(argv.find(a => String(a).startsWith('--since=')) ?? ''))
      return out(w.git.committed.join('\n'))
    }
    if (String(argv[1]).endsWith('agent_turn.py')) {
      // A small stand-in for tools/agent-turn/agent_turn.py: it writes turn.json and prints the session path first.
      const a = argv.slice(2).map(String)
      w.turnArgvs.push(a)
      w.turnCwds.push(e.init?.cwd)
      const val = (flag: string) => (a.includes(flag) ? a[a.indexOf(flag) + 1] : undefined)
      const name = val('--session') ?? w.turnDefault
      const fail = (stderr: string, exitCode = 2) => ({ value: { exitCode, stdout: '', stderr, isStdoutTruncated: false, isStderrTruncated: false } })
      if (!name) return fail('agent-turn: several sessions match\ncandidates (call again with --session <name>): demo, old')
      const dir = `${w.turnRoot ?? SESS}/${name}`
      if (!(`${dir}/Plan.md` in w.files)) return fail(`agent-turn: no session named '${name}'`)
      // agent_turn.py writes <sessions>/.state/<name>/turn.json and reads the old <session>/turn.json as a fallback.
      const tf = `${w.turnRoot ?? SESS}/.state/${name}/turn.json`
      const st = JSON.parse(w.files[tf] ?? w.files[`${dir}/turn.json`] ?? 'null') ?? { version: 1, conversation: val('--conversation') ?? 'unknown', session: name, step: null, stage: null, plan: [], wrap: null, interrupted: false }
      if (a[0] === 'note') {
        const noted = ((JSON.parse(val('--json') ?? '{}').notes ?? []) as { file: string }[]).map(n => n.file)
        return out(`agent-turn ${dir}\nnotes P1/S2: 1 (0 attention)\n${noted.length ? `noted: ${noted.join(', ')}\n` : ''}`)
      }
      if (st.version > 1) return fail('agent-turn: turn.json is from a newer version', 1)
      if (a[0] === 'plan') {
        const items = a.includes('--') ? a.slice(a.indexOf('--') + 1) : []
        if (items.length) Object.assign(st, { plan: items.map((text, i) => ({ text, state: i === 0 ? 'now' : 'todo' })), wrap: null, interrupted: false })
        else if (!st.plan.length) return fail('agent-turn: no plan from this conversation; give the full item list')
        if (a.includes('--advance')) {
          const i = st.plan.findIndex((p: { state: string }) => p.state === 'now')
          if (i >= 0) st.plan[i].state = 'done'
          if (st.plan[i + 1]) st.plan[i + 1].state = 'now'
        }
        st.step = val('--step') ?? st.step
        st.stage = val('--stage') ?? st.stage
      } else if (a[0] === 'interrupt') {
        // Like the real command: only this conversation's own state can be marked.
        if (!(tf in w.files || `${dir}/turn.json` in w.files) || (val('--conversation') ?? 'unknown') !== st.conversation) return fail('agent-turn: no turn state from this conversation to interrupt')
        st.interrupted = true
        st.at = 'interrupted-at'
      } else {
        const eq = (flag: string) => a.filter(x => x.startsWith(`${flag}=`)).map(x => x.slice(flag.length + 1))
        st.wrap = { recap: eq('--recap')[0], next: eq('--next'), tests: eq('--tests')[0] ?? null, at: 't' }
      }
      w.files[tf] = JSON.stringify(st)
      return out(`agent-turn ${dir}\n[${name}] ${st.step ?? '?'} ${st.stage ?? '?'}\n`)
    }
    if (String(argv[1]).endsWith('workflow_next.py')) {
      // A small stand-in for the rules CLI: enough stages for these tests.
      const i = JSON.parse(String(argv[2]))
      if (i.stage === 'SPEC') return out(JSON.stringify({ ok: true, stage: 'SPEC', required_now: ['design_questions(1-2)', 'code_plan', 'hole: x'], message: 'Answer the design questions.', valid_next_events: ['go'] }))
      if (i.stage === 'REVIEW') return out(JSON.stringify({ ok: true, stage: 'REVIEW', required_now: i.mode === 'loop' || i.mode === 'batch' ? [] : ['batch_summary'], message: 'Stage a batch and give its 3-line summary.', valid_next_events: ['batch_ready', 'commit'] }))
      // Like the real CLI: in mode pair at build/BUILD, open pair items ask for a move.
      if (i.stage === 'BUILD' && i.mode === 'pair' && i.open_pair_items > 0) return out(JSON.stringify({ ok: true, stage: 'BUILD', required_now: [`move (${i.open_pair_items} pair item${i.open_pair_items === 1 ? '' : 's'} open)`], message: 'Wait for the move.', valid_next_events: ['move_done', 'fail'] }))
      return out(JSON.stringify({ ok: true, stage: i.stage, required_now: [], message: 'Waiting on the hole.', valid_next_events: ['move_done', 'done', 'fail'] }))
    }
    return out('', 1)
  })
  on('ui.status', (_, e) => {
    if (w.isStatusBroken) throw new Error('status broken')
    w.status.push(e.text)
    return { value: undefined }
  })
  on('ui.toast', (_, e) => {
    w.toasts.push(e.text)
    return { value: undefined }
  })
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.place', (_, e) => {
    w.placed.push(e.id)
    return { value: { isPlaced: true, requestId: e.id } }
  })
  on('ui.panes', () => ({ value: [] }))
  on('command.register', () => ({ value: { command: 'agent-turn' } }))
  on('tool.register', (_, e) => (w.tools.push(e), { value: { tool: `mcp__agent-turn__${e.name}` } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('prompt.submit', (_, e) => (w.submitted.push(e.text), w.contexts.push(e.context ?? []), { text: e.text, context: e.context }))
  on('prompt.fill', (_, e) => (w.filled.push(e.text), { isFilled: true }))
  on('tool.call', () => ({ result: {}, text: w.toolText ?? '' }))
  on('prompt.context', (_, e) => ({ blocks: e.blocks }))
  return w
}

const files = (plan: string, design: string) => ({
  [`${SESS}/demo/Plan.md`]: plan,
  [`${SESS}/demo/Implementation.md`]: design,
  [`${ROOT}/app/src/a.ts`]: 'x',
})
const OLD = { [`${SESS}/old/Plan.md`]: '# Plan - old\n**Repos:** `tools/old`\n\n## Phase 1\n\n- [x] Step 1 [quick]: x\n' }
const NESTED = { [`${SESS}/feature/x/Plan.md`]: PLAN(), [`${SESS}/feature/x/Implementation.md`]: DESIGN('BUILD, tests running') }

const PLAN_TOOL = 'mcp__agent-turn__update_plan'
const WRAP_TOOL = 'mcp__agent-turn__wrap_up'

const cmd = (args: string) => ({ command: 'agent-turn', args, origin: { kind: 'composer' as const }, presentation: { isFullscreen: false, columns: 120 } })

const answer = (text: string) => ({ answer: text, durationMs: 1, isAborted: false, turnId: 't', reason: 'answer' as const })

test('SPEC: banner in the status line, a source edit refused in mode pair, and the box', async ($, on) => {
  const w = world(on, files(PLAN(), '# Design\n\n_Empty_'))
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  expect(w.status.at(-1)).toBe('[demo] P1/S2 build | PLAN ok > SPEC*(design_questions) > BUILD > REVIEW > CLOSE')

  await $.turn.start({ text: 'go on', turnId: 't' })
  const r = await $.tool.call({ tool: 'Edit', file_path: `${ROOT}/app/src/a.ts`, old_string: 'x', new_string: 'y' })
  expect(r.deny).toBe("agent-turn: Session demo: P1/S2 is still at SPEC; source edits wait for 'go'. Finish the SPEC and ask for \"go\"; if the user already said go, set the step's Status in Implementation.md past SPEC first.")
  // A file outside the step's repo is not held.
  expect((await $.tool.call({ tool: 'Write', file_path: '/tmp/scratch.txt', content: 'x' })).deny).toBeUndefined()
  // A subagent is not held (it runs after "go"), and a session file is not a source edit.
  expect((await $.tool.call({ tool: 'Edit', file_path: `${ROOT}/app/src/a.ts`, old_string: 'x', new_string: 'y', agentId: 'sub1' })).deny).toBeUndefined()
  expect((await $.tool.call({ tool: 'Write', file_path: `${SESS}/demo/Implementation.md`, content: 'x' })).deny).toBeUndefined()

  // With a surface the box is a placed row; the answer's own note is left alone.
  const done = await $.turn.complete(answer('Edited a.ts.'))
  expect(done.text).toBe('Edited a.ts.')
  expect(w.placed).toEqual(['box-t'])
  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({ plugin: 'agent-turn', surface, component: 'Placed', requestId: 'box-t', props: { id: 'box-t', plugin: 'agent-turn' } })
    // The refused edit did not happen; the scratch file and the session file did.
    expect((await ui.find({ type: 'Text', text: /^Changed/ }))?.text).toBe('Changed: /tmp/scratch.txt, .claude/sessions/demo/Implementation.md')
    expect((await ui.find({ type: 'Text', text: /^Next/ }))?.text).toBe('Next: design_questions - Answer the design questions.')
    await ui.unmount()
  }
})

test('headless (no surface): the box is the one-line turn.complete note', async ($, on) => {
  const w = world(on, files(PLAN(), '# Design'))
  await $.session.start({ cwd: ROOT, surface: null, isInteractive: false })
  // A session file: a source edit at SPEC is refused in mode pair, so it would not count.
  await $.tool.call({ tool: 'Write', file_path: `${SESS}/demo/Session.md`, content: 'x' })
  const done = await $.turn.complete(answer('ok'))
  expect(done.text).toBe(
    '[demo] P1/S2 build | PLAN ok > SPEC*(design_questions) > BUILD > REVIEW > CLOSE | Changed: .claude/sessions/demo/Session.md | Next: design_questions - Answer the design questions.',
  )
  expect(w.placed).toEqual([])
})

test('REVIEW: no trace reminder in the box and no toast on a bare commit', async ($, on) => {
  const w = world(on, files(PLAN(), DESIGN('REVIEW, batch 1 of 1')))
  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })
  expect(w.status.at(-1)).toContain('REVIEW*(batch_summary)')
  await $.turn.start({ text: 'stage it', turnId: 't' })
  await $.tool.call({ tool: 'Bash', command: 'npm test' })
  await $.turn.complete(answer('Staged the batch.'))
  const ui = await $.ui.mount({ plugin: 'agent-turn', surface: 'desktop', component: 'Placed', requestId: 'box-t', props: { id: 'box-t', plugin: 'agent-turn' } })
  expect((await ui.find({ type: 'Text', text: /^Tests/ }))?.text).toBe('Tests: npm test ran')
  expect(await ui.find({ type: 'Text', text: /trace/i })).toBeUndefined()
  await ui.unmount()
  await $.prompt.submit({ text: 'commit', wait: false, origin: { kind: 'composer' } })
  expect(w.toasts).toEqual([])
})

test('to-dos from TodoWrite draw in the pane on every surface', async ($, on) => {
  world(on, files(PLAN(), DESIGN('BUILD, hole not yet filled')))
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  await $.tool.call({
    tool: 'TodoWrite',
    todos: [
      { content: 'stub the hole', status: 'completed', activeForm: 'Stubbing' },
      { content: 'write tests', status: 'in_progress', activeForm: 'Writing' },
    ],
  })
  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({
      plugin: 'agent-turn', surface, component: 'Pane', requestId: 'agent-turn',
      props: { title: 'Session', isFocused: false, bodyColumns: 100, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} },
    })
    expect((await ui.find({ type: 'Text', text: /● BUILD/ }))?.text).toBe('✓ SPEC ─ ● BUILD ─ ○ REVIEW ─ ○ CLOSE · done')
    expect((await ui.find({ type: 'Text', text: /write tests/ }))?.text).toBe('● write tests')
    expect((await ui.find({ type: 'Text', text: /^Status/ }))?.text).toBe('Status BUILD, hole not yet filled')
    await ui.unmount()
  }
})

test('/agent-turn use, status and off', async ($, on) => {
  const w = world(on, { ...files(PLAN(), DESIGN('BUILD, hole not yet filled')), ...OLD })
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  let r = await $.command.run(cmd('use'))
  expect(r.text).toMatch(/^1\. (demo|old) — /)
  expect(r.text).toContain('old — tools/old · 1/1 done ·')
  expect(r.text).toContain('demo — P1/S2 in focus · 1/3 ·')
  r = await $.command.run(cmd('use old'))
  expect(r.text).toBe('Showing old in this conversation.')
  expect(w.status.at(-1)).toBe('[old] P1 done 1/1 | PLAN ok > pick a step')
  r = await $.command.run(cmd('use nope'))
  expect(r.text).toBe('No session matches "nope" under /w/.claude/sessions or the repos below it. /agent-turn use lists them all.')
  // A prefix that fits one session picks it; one that fits several lists them, numbered.
  r = await $.command.run(cmd('use dem'))
  expect(r.text).toBe('Showing demo in this conversation.')
  w.files[`${SESS}/dev/Plan.md`] = '# Plan - dev\n'
  r = await $.command.run(cmd('use d'))
  expect(r.text?.split('\n')[0]).toBe('2 sessions match "d":')
  expect(r.text).toMatch(/\d\. \* demo — /)
  expect(r.text).toMatch(/\d\. dev — /)
  expect(w.status.at(-1)).toContain('[demo]')
  r = await $.command.run(cmd('use demo'))
  r = await $.command.run(cmd('status'))
  expect(r.text?.split('\n')[0]).toContain('[demo] P1/S2 build |')
  r = await $.command.run(cmd('off'))
  expect(w.status.at(-1)).toBeUndefined()
  const done = await $.turn.complete(answer('hi'))
  expect(done.text).toBe('hi')
})

test('mode loop: no SPEC warning', async ($, on) => {
  const w = world(on, files(PLAN('**Mode:** loop'), '# Design'), ['a.ts'])
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Edit', file_path: `${ROOT}/app/src/a.ts`, old_string: 'x', new_string: 'y' })
  expect(w.toasts).toEqual([])
  expect(w.status.at(-1)).toContain('P1/S2 build · loop')
})

test('no session folder and nothing changed: no box, no status', async ($, on) => {
  const w = world(on, {})
  await $.session.start({ cwd: ROOT, surface: null, isInteractive: false })
  const done = await $.turn.complete(answer('hi'))
  expect(done.text).toBe('hi')
  expect(w.status.every(s => s === undefined)).toBe(true)
})

const pane = (surface: 'terminal' | 'desktop' | 'vscode' | 'mobile' = 'terminal') => ({
  plugin: 'agent-turn', surface, component: 'Pane' as const, requestId: 'agent-turn',
  props: { title: 'Session', isFocused: false, bodyColumns: 100, placement: 'dock' as const, scroll: { offset: 0, bodyRows: 30 }, view: {} },
})

test('git repo: a branch-named session nested as feature/x is found', async ($, on) => {
  const w = world(on, { [`${SESS}/feature/x/Plan.md`]: PLAN(), [`${SESS}/feature/x/Design.md`]: DESIGN('BUILD, hole not yet filled'), [`${SESS}/old/Plan.md`]: '# Plan\n' }, [], { branch: 'feature/x' })
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  expect(w.status.at(-1)).toBe('[feature/x] P1/S2 build | PLAN ok > SPEC ok > BUILD*(done) > REVIEW > CLOSE')
})

test('Implementation.md wins over an old Design.md; Design.md alone is the fallback (above)', async ($, on) => {
  const w = world(on, { [`${SESS}/demo/Plan.md`]: PLAN(), [`${SESS}/demo/Implementation.md`]: DESIGN('REVIEW, batch 1 of 1'), [`${SESS}/demo/Design.md`]: DESIGN('BUILD, hole not yet filled') })
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  expect(w.status.at(-1)).toContain('REVIEW*(')
})

test('/agent-turn use feature/x pins a nested session', async ($, on) => {
  const w = world(on, { ...files(PLAN(), '# Design'), [`${SESS}/feature/x/Plan.md`]: PLAN(), [`${SESS}/feature/x/Design.md`]: DESIGN('REVIEW, batch 1 of 1') })
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  const r = await $.command.run(cmd('use feature/x'))
  expect(r.text).toBe('Showing feature/x in this conversation.')
  expect(w.status.at(-1)).toContain('[feature/x] P1/S2 build')
})

test('git repo with no folder for the branch: no fallback, a hint in the status line; branch re-read on refresh', async ($, on) => {
  const w = world(on, files(PLAN(), DESIGN('BUILD, hole not yet filled')), [], { branch: 'feature/none' })
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  expect(w.status.at(-1)).toBe('no session for branch feature/none — /agent-turn use <name>')
  w.branch = 'demo'
  await $.command.run(cmd('status'))
  expect(w.status.at(-1)).toContain('[demo] P1/S2 build')
})

test('a pin to a session that is gone is cleared, with one toast', async ($, on) => {
  const w = world(on, { ...files(PLAN(), DESIGN('BUILD, hole not yet filled')), ...OLD })
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  await $.command.run(cmd('use old'))
  delete w.files[`${SESS}/old/Plan.md`]
  await $.command.run(cmd('status'))
  expect(w.toasts).toEqual(['agent-turn: pinned session old no longer exists; pin cleared.'])
  expect(w.status.at(-1)).toContain('[demo]')
  await $.command.run(cmd('status'))
  expect(w.toasts.length).toBe(1)
})

test('several sessions: no guess and a hint; reading a session file does not pick it, an agent-turn call does (spike cases 1 and 4)', async ($, on) => {
  // old has no [~]; demo has one. Neither is shown until the agent or the user names one.
  const w = world(on, { ...files(PLAN(), DESIGN('BUILD, tests running')), ...OLD })
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  const hint = '2 sessions here — pick one: /agent-turn use, or the Session pane'
  expect(w.status.at(-1)).toBe(hint)
  await $.tool.call({ tool: 'Read', file_path: `${SESS}/old/Plan.md` })
  await $.tool.call({ tool: 'Bash', command: `tail -3 ${SESS}/demo/Journal.md` })
  await $.tool.call({ tool: 'Edit', file_path: `${SESS}/old/Journal.md`, old_string: 'a', new_string: 'b' })
  expect(w.status.at(-1)).toBe(hint)
  // The shell fallback: the first output line of an agent-turn call names the session.
  w.files[`${SESS}/demo/turn.json`] = JSON.stringify({ version: 1, step: 'P1/S2', stage: 'BUILD', plan: [{ text: 'a', state: 'now' }], wrap: null })
  w.toolText = `agent-turn ${SESS}/demo\n[demo] P1/S2 BUILD`
  await $.tool.call({ tool: 'Bash', command: 'python3 ~/.claude/tools/agent-turn/agent_turn.py plan a --step P1/S2 --stage BUILD --session demo' })
  expect(w.status.at(-1)).toContain('[demo] P1/S2 build')
  expect((await $.command.run(cmd('status'))).text).toContain('● a')
  // A subagent's call, and a later read of another session, leave it alone.
  w.toolText = `agent-turn ${SESS}/old\n[old] ? ?`
  await $.tool.call({ tool: 'Bash', command: 'python3 agent_turn.py plan x --session old', agentId: 'a1' } as never)
  w.toolText = ''
  await $.tool.call({ tool: 'Read', file_path: `${SESS}/old/Plan.md` })
  expect(w.status.at(-1)).toContain('[demo] P1/S2 build')
  // A pick beats the agent's call.
  await $.command.run(cmd('use old'))
  await $.tool.call({ tool: PLAN_TOOL, items: ['b'], session: 'demo' } as never)
  expect(w.status.at(-1)).toBe('[old] P1 done 1/1 | PLAN ok > pick a step')
})

test('on branch feature/x, reading another session keeps feature/x shown (spike REPRO C)', async ($, on) => {
  const w = world(on, { ...files(PLAN(), '# Design'), ...NESTED, ...OLD }, [], { branch: 'feature/x' })
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  expect(w.status.at(-1)).toContain('[feature/x]')
  await $.tool.call({ tool: 'Read', file_path: `${SESS}/old/Journal.md` })
  await $.tool.call({ tool: 'Read', file_path: `${SESS}/demo/Plan.md` })
  expect(w.status.at(-1)).toContain('[feature/x]')
})

test('the pane lists the sessions as buttons; pressing one shows it', async ($, on) => {
  const w = world(on, { ...files(PLAN(), DESIGN('BUILD, hole not yet filled')), ...OLD })
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount(pane())
  expect(await ui.find({ type: 'Button', key: 'pick:old' })).toBeDefined()
  await ui.press({ key: 'pick:demo' })
  expect(w.status.at(-1)).toContain('[demo] P1/S2 build')
  // With a session shown the list folds behind "Switch session".
  await ui.press({ key: 'switch' })
  await ui.press({ key: 'pick:old' })
  expect(w.status.at(-1)).toBe('[old] P1 done 1/1 | PLAN ok > pick a step')
  await ui.unmount()
})

test('poll notices a new session folder', async ($, on) => {
  const w = world(on, { [`${ROOT}/app/src/a.ts`]: 'x' })
  const clock = w.clock
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  expect(w.status.filter(Boolean)).toEqual([])
  w.files[`${SESS}/demo/Plan.md`] = PLAN()
  w.files[`${SESS}/demo/Design.md`] = DESIGN('BUILD, hole not yet filled')
  await clock.advance(3100)
  expect(w.status.at(-1)).toContain('[demo] P1/S2 build')
})

test('a failing first refresh still registers the command and starts the poll; a failing poll is caught', async ($, on) => {
  const w = world(on, files(PLAN(), DESIGN('BUILD, hole not yet filled')))
  const clock = w.clock
  w.isStoreBroken = true
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  w.files[`${SESS}/demo/Implementation.md`] = DESIGN('REVIEW, batch 1 of 2')
  await clock.advance(3100) // poll throws inside refresh: must not escape
  w.isStoreBroken = false
  w.files[`${SESS}/demo/Implementation.md`] = DESIGN('REVIEW, batch 2 of 2')
  await clock.advance(3100)
  expect(w.status.at(-1)).toContain('REVIEW*(batch_summary)')
  const r = await $.command.run(cmd('status'))
  expect(r.text?.split('\n')[0]).toContain('[demo] P1/S2 build')
})

test('subagent work: its edits and test run show as one box line and tick the tests item; its to-dos stay out (spike REPRO D)', async ($, on) => {
  const w = world(on, { ...files(PLAN(), CHECK_DESIGN()), [`${SESS}/demo/Journal.md`]: '- [2026-12-06 10:00] code: Step 1 done\n' })
  await w.clock.set(new Date(2026, 11, 6, 11, 0).getTime())
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  expect((await $.command.run(cmd('status'))).text).toContain('  [ ] tests  1 case')
  await $.turn.start({ text: 'build it', turnId: 't' })
  await $.tool.call({ tool: 'TodoWrite', todos: [{ content: 'main item', status: 'in_progress', activeForm: 'M' }] })
  await $.tool.call({ tool: 'TodoWrite', agentId: 'sub1', todos: [{ content: 'sub item', status: 'pending', activeForm: 'S' }] })
  // TaskCreate is not in this build's tool table, hence the cast.
  await $.tool.call({ tool: 'TaskCreate', agentId: 'sub1', subject: 'sub task', description: 'x' } as never)
  await $.tool.call({ tool: 'Edit', agentId: 'sub1', file_path: `${ROOT}/app/src/a.ts`, old_string: 'x', new_string: 'y' })
  await $.tool.call({ tool: 'Edit', agentId: 'sub2', file_path: `${ROOT}/app/src/a.ts`, old_string: 'y', new_string: 'z' })
  await $.tool.call({ tool: 'Write', agentId: 'sub2', file_path: `${ROOT}/app/src/b.ts`, content: 'b' })
  w.toolText = 'Tests  5 passed (5)'
  await $.tool.call({ tool: 'Bash', agentId: 'sub1', command: 'npm test' })
  w.toolText = ''
  const ui = await $.ui.mount(pane())
  expect((await ui.find({ type: 'Text', text: /main item/ }))?.text).toBe('● main item')
  expect(await ui.find({ type: 'Text', text: /sub (item|task)/ })).toBeUndefined()
  await ui.unmount()
  await $.turn.complete(answer('done'))
  const box = await $.ui.mount(placedBox())
  // The main agent changed and ran nothing itself: no Changed or Tests line, one line for the subagents.
  expect(await box.find({ type: 'Text', text: /^Changed/ })).toBeUndefined()
  expect(await box.find({ type: 'Text', text: /^Tests/ })).toBeUndefined()
  expect((await box.find({ type: 'Text', text: /^by subagents/ }))?.text).toBe('by subagents: 2 files, npm test 5 passed')
  await box.unmount()
  expect((await $.command.run(cmd('status'))).text).toContain('  [x] tests  1 case')
  // The counts are per turn: the next turn starts at none.
  await $.turn.start({ text: 'more', turnId: 'u' })
  await $.turn.complete({ ...answer('nothing'), turnId: 'u' })
  expect(w.placed).toEqual(['box-t'])
})

const ended = (reason: 'aborted' | 'error' | 'refusal', turnId = 't') => ({ answer: '', durationMs: 1, isAborted: reason === 'aborted', turnId, reason })

test('interrupted turn: a refresh, a small box with the files so far and no buttons, and agent_turn.py interrupt (spike REPRO E)', async ($, on) => {
  const w = world(on, files(PLAN(), DESIGN('BUILD, tests running')))
  on('session.id', () => ({ value: 'conv-1' }))
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  // The turn before ended with a wrap-up: its buttons must not come back on the interrupted one.
  await $.turn.start({ text: 'go', turnId: 's' })
  await $.tool.call({ tool: PLAN_TOOL, items: ['write a.ts'], step: 'P1/S2', stage: 'BUILD' } as never)
  await $.tool.call({ tool: WRAP_TOOL, recap: 'Wrote it.', next: ['commit', 'explain'] } as never)
  await $.turn.complete({ ...answer('Wrote it.'), turnId: 's' })
  await $.turn.start({ text: 'fix b', turnId: 't' })
  await $.tool.call({ tool: PLAN_TOOL, items: ['fix b.ts', 'run tests'], step: 'P1/S2', stage: 'BUILD' } as never)
  await $.tool.call({ tool: 'Edit', file_path: `${ROOT}/app/src/a.ts`, old_string: 'x', new_string: 'y' })
  await $.tool.call({ tool: 'Edit', agentId: 'sub1', file_path: `${ROOT}/app/src/b.ts`, old_string: 'x', new_string: 'y' })
  w.files[`${SESS}/demo/Implementation.md`] = DESIGN('REVIEW, batch 1 of 1')
  const before = w.status.length
  await $.turn.complete(ended('aborted') as never)
  expect(w.status.length).toBeGreaterThan(before)
  expect(w.status.at(-1)).toContain('files say REVIEW')
  expect(w.turnArgvs.at(-1)).toEqual(['interrupt', '--session', 'demo', '--conversation', 'conv-1'])
  expect(JSON.parse(w.files[`${SESS}/.state/demo/turn.json`]!).interrupted).toBe(true)
  expect(w.placed).toEqual(['box-s', 'box-t'])
  const box = await $.ui.mount(placedBox())
  expect((await box.find({ type: 'Text', text: /^Interrupted/ }))?.text).toBe('Interrupted')
  expect((await box.find({ type: 'Text', text: /^Changed/ }))?.text).toBe('Changed: app/src/a.ts')
  expect((await box.find({ type: 'Text', text: /^by subagents/ }))?.text).toBe('by subagents: 1 file')
  expect(await box.find({ type: 'Button' })).toBeUndefined()
  await box.unmount()
  const text = (await $.command.run(cmd('status'))).text!
  expect(text).toContain('Interrupted 0/2')
  expect(text).not.toContain('Recap')
  // The pane offers the stage's own options, never the stale wrap-up's.
  const ui = await $.ui.mount(pane())
  expect((await ui.findAll({ type: 'Button' })).map(b => b.props.label)).not.toContain('explain')
  await ui.unmount()
})

test('interrupted turn: error and refusal draw the box too; headless it is the one-line note; nothing reported means no interrupt call', async ($, on) => {
  const w = world(on, files(PLAN(), DESIGN('BUILD, tests running')))
  await $.session.start({ cwd: ROOT, surface: null, isInteractive: false })
  await $.turn.start({ text: 'go', turnId: 't' })
  await heldEdit($)
  await $.tool.call({ tool: 'Edit', file_path: `${ROOT}/app/src/a.ts`, old_string: 'x', new_string: 'y' })
  let done = await $.turn.complete(ended('error') as never)
  expect(done.text).toBe('Interrupted (error) | Changed: app/src/a.ts')
  await $.turn.start({ text: 'go', turnId: 'u' })
  done = await $.turn.complete(ended('refusal', 'u') as never)
  expect(done.text).toBe('Interrupted (refusal)')
  expect(w.turnArgvs).toEqual([])
})

test('an aborted side-question turn does not mark the last turn interrupted', async ($, on) => {
  const w = world(on, files(PLAN(), DESIGN('BUILD, tests running')))
  on('session.id', () => ({ value: 'conv-1' }))
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  await $.turn.start({ text: 'go', turnId: 's' })
  await $.tool.call({ tool: PLAN_TOOL, items: ['write a.ts'], step: 'P1/S2', stage: 'BUILD' } as never)
  await $.turn.complete({ ...answer('Wrote it.'), turnId: 's' })
  await $.turn.start({ text: 'what is X?', turnId: 't' })
  await $.turn.complete(ended('aborted') as never)
  expect(w.turnArgvs.map(a => a[0])).not.toContain('interrupt')
  expect(JSON.parse(w.files[`${SESS}/.state/demo/turn.json`]!).interrupted).toBe(false)
})

test('an item-less first update_plan of a turn brings no stale wrap-up: no old buttons, no old recap', async ($, on) => {
  const w = world(on, files(PLAN(), DESIGN('BUILD, tests running')))
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  await $.turn.start({ text: 'go', turnId: 't' })
  await $.tool.call({ tool: PLAN_TOOL, items: ['a', 'b'], step: 'P1/S2', stage: 'BUILD' } as never)
  await $.tool.call({ tool: WRAP_TOOL, recap: 'Did a.', next: ['old one', 'old two'] } as never)
  await $.turn.complete(answer('Did a.'))
  await $.turn.start({ text: 'go on', turnId: 'u' })
  // turn.json still holds the last wrap-up: the command clears it only on a new item list.
  await $.tool.call({ tool: PLAN_TOOL, advance: true } as never)
  expect(JSON.parse(w.files[`${SESS}/.state/demo/turn.json`]!).wrap.next).toEqual(['old one', 'old two'])
  const text = (await $.command.run(cmd('status'))).text!
  expect(text).toContain('This turn 1/2')
  expect(text).not.toContain('Recap')
  await $.turn.complete({ ...answer('Did b.\n\nNext: fresh | other'), turnId: 'u' })
  const box = await $.ui.mount(placedBox('box-u'))
  expect((await box.findAll({ type: 'Button' })).map(b => b.props.label)).toEqual(['fresh', 'other'])
  await box.unmount()
  // With no Next line either, the stale options still do not come back.
  await $.turn.start({ text: 'again', turnId: 'v' })
  await $.tool.call({ tool: PLAN_TOOL, advance: true } as never)
  await $.turn.complete({ ...answer('Did it.'), turnId: 'v' })
  const ui = await $.ui.mount(pane())
  expect((await ui.findAll({ type: 'Button' })).map(b => b.props.label)).not.toContain('old one')
  await ui.unmount()
})

test('wrap-up buttons only for the session shown: a wrap_up on another session leaves the reply Next line in charge', async ($, on) => {
  const w = world(on, { ...files(PLAN(), DESIGN('BUILD, tests running')), ...OLD })
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  await $.command.run(cmd('use demo'))
  await $.turn.start({ text: 'go', turnId: 't' })
  await $.tool.call({ tool: WRAP_TOOL, recap: 'On old.', next: ['old option', 'old other'], session: 'old' } as never)
  expect(w.status.at(-1)).toContain('[demo]')
  await $.turn.complete(answer('Done.\n\nNext: mine | yours'))
  const box = await $.ui.mount(placedBox())
  expect((await box.findAll({ type: 'Button' })).map(b => b.props.label)).toEqual(['mine', 'yours'])
  await box.unmount()
})

test('refresh reads only the shown session\'s Journal.md, and the pane has no paired-step line', async ($, on) => {
  const w = world(on, {
    ...files(PLAN(), CHECK_DESIGN()), ...OLD,
    [`${SESS}/demo/Journal.md`]: '- [2026-11-01 10:00] code: Step 0 done; hole owned (code).\n',
    [`${SESS}/old/Journal.md`]: '- [2026-11-01 10:00] code: Step 0 done; hole owned (code).\n',
  })
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  await $.command.run(cmd('use demo'))
  expect([...new Set(w.reads.filter(p => p.endsWith('Journal.md')))]).toEqual([`${SESS}/demo/Journal.md`])
  const ui = await $.ui.mount(pane())
  expect(await ui.find({ type: 'Text', text: /Last paired step/ })).toBeUndefined()
  await ui.unmount()
  expect((await $.command.run(cmd('status'))).text).not.toContain('Last paired step')
})

test('agent_turn.py missing is not remembered: a call after it is installed works', async ($, on) => {
  const w = world(on, files(PLAN(), DESIGN('BUILD, tests running')))
  w.hasNoTurnScript = true
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  let r = await $.tool.call({ tool: PLAN_TOOL, items: ['a'] } as never)
  expect(r.isError).toBe(true)
  expect(r.text).toContain('agent_turn.py is not installed')
  w.hasNoTurnScript = false
  r = await $.tool.call({ tool: PLAN_TOOL, items: ['a'] } as never)
  expect(r.isError).not.toBe(true)
  expect((await $.command.run(cmd('status'))).text).toContain('This turn 0/1')
})

test('no SPEC warning on a "go" turn or once SPEC is answered', async ($, on) => {
  const w = world(on, files(PLAN(), '# Design\n\n_Empty_'))
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  await $.turn.start({ text: '  Go! ', turnId: 't' })
  await $.tool.call({ tool: 'Edit', file_path: `${ROOT}/app/src/a.ts`, old_string: 'x', new_string: 'y' })
  expect(w.toasts).toEqual([])
  w.files[`${SESS}/demo/Implementation.md`] = DESIGN('SPEC answered')
  await $.turn.complete(answer('ok'))
  await $.turn.start({ text: 'carry on', turnId: 't2' })
  await $.tool.call({ tool: 'Edit', file_path: `${ROOT}/app/src/a.ts`, old_string: 'y', new_string: 'z' })
  expect(w.toasts).toEqual([])
})

test('no ### Code past SPEC: a pane line and one toast per turn on a source edit; silent at pace loop', async ($, on) => {
  const w = world(on, files(PLAN(), DESIGN('BUILD, hole not yet filled', false)))
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount(pane())
  expect((await ui.find({ type: 'Text', text: /no Code section/ }))?.text).toContain('Implementation.md: no Code section')
  await ui.unmount()
  await $.turn.start({ text: 'build it', turnId: 't' })
  await $.tool.call({ tool: 'Edit', file_path: `${ROOT}/app/src/a.ts`, old_string: 'x', new_string: 'y' })
  await $.tool.call({ tool: 'Edit', file_path: `${ROOT}/app/src/a.ts`, old_string: 'y', new_string: 'z' })
  await $.tool.call({ tool: 'Write', file_path: `${SESS}/demo/Implementation.md`, content: 'x' })
  expect(w.toasts).toEqual(['Session demo: P1/S2: add the Code section to Implementation.md before building'])
})

test('no ### Code at pace loop: no toast', async ($, on) => {
  const w = world(on, files(PLAN('**Pace:** loop'), DESIGN('BUILD, hole not yet filled', false)))
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  await $.turn.start({ text: 'build it', turnId: 't' })
  await $.tool.call({ tool: 'Edit', file_path: `${ROOT}/app/src/a.ts`, old_string: 'x', new_string: 'y' })
  expect(w.toasts).toEqual([])
})

test('after a reload the to-dos come back from the stored view', async ($, on) => {
  world(on, files(PLAN(), DESIGN('BUILD, hole not yet filled')))
  // What the module stored before the reload; the module's own todos start empty.
  let isFirst = true
  on('state.get', { plugin: 'agent-turn', key: 'view' }, async ($, e, next) => {
    if (!isFirst) return next(e)
    isFirst = false
    const todos = [{ id: '1', content: 'kept across reload', status: 'in_progress' }]
    return { value: { value: { shape: 'view-1', value: { steps: [], todos } }, version: 1 } }
  })
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount(pane())
  expect((await ui.find({ type: 'Text', text: /kept across reload/ }))?.text).toBe('● kept across reload')
  await ui.unmount()
})

const DATE = { name: 'currentDate', text: 'Today is 2026-12-06.' }

test('context on start: a sessionState block after the core blocks; none when off or with no session', async ($, on) => {
  world(on, files(PLAN(), DESIGN('BUILD, hole not yet filled')))
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  let r = await $.prompt.context({ blocks: [DATE] })
  expect(r.blocks[0]).toEqual(DATE)
  expect(r.blocks.map(b => b.name)).toEqual(['currentDate', 'sessionState'])
  const text = r.blocks[1]!.text
  expect(text).toContain('[demo] P1/S2 build | PLAN ok > SPEC ok > BUILD*(done)')
  expect(text).toContain('Step: S2 build+hole parse widgets')
  expect(text).toContain('Next required: done - Waiting on the hole.')
  expect(text.length).toBeLessThanOrEqual(400)
  await $.command.run(cmd('off'))
  r = await $.prompt.context({ blocks: [DATE] })
  expect(r.blocks.map(b => b.name)).toEqual(['currentDate'])
})

test('after the context is rebuilt (a compaction) the next update_plan asks for the instructions again, once', async ($, on) => {
  const w = world(on, files(PLAN(), DESIGN('BUILD, hole not yet filled')))
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  const call = async () => { await $.tool.call({ tool: PLAN_TOOL, items: ['a'], step: 'P1/S2', stage: 'BUILD' } as never); return w.turnArgvs.at(-1)!.includes('--again') }
  await call()
  expect(await call()).toBe(false)
  await $.prompt.context({ blocks: [DATE] })
  expect(await call()).toBe(true)
  expect(await call()).toBe(false)
})

test('context on start: two sessions and no pick add nothing', async ($, on) => {
  world(on, { ...files(PLAN(), DESIGN('BUILD, hole not yet filled')), ...OLD })
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  const r = await $.prompt.context({ blocks: [DATE] })
  expect(r.blocks.map(b => b.name)).toEqual(['currentDate'])
})

const CHECK_DESIGN = (status = 'BUILD, no hole, tests running') => `# Design

## Phase 1 / Step 2 [build+hole] - parse widgets
Repo: app
Status: ${status}

### Code
- \`src/a.ts:3\` parse: changed
- \`src/new.ts\` new file
- \`src/done.ts::x\` committed earlier in the step
- \`src/open.ts\` not touched yet

Tests:
- a → b
`

test('step checklist: ticks from git in the Repo folder and the last test run; pane, box, status', async ($, on) => {
  const w = world(on, { ...files(PLAN(), CHECK_DESIGN()), [`${SESS}/demo/Journal.md`]: '- [2026-12-06 10:00] code: Step 1 done\n' })
  w.git.changed = ['src/a.ts']
  w.git.untracked = ['src/new.ts']
  w.git.committed = ['src/done.ts', '']
  await w.clock.set(new Date(2026, 11, 6, 11, 0).getTime())
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  expect(w.git.dirs.at(-1)).toBe(`${ROOT}/app`)
  expect(w.git.since.at(-1)).toBe(`--since=${new Date(2026, 11, 6, 10, 1).toISOString()}`)
  let r = await $.command.run(cmd('status'))
  expect(r.text).toContain('Checklist 3/5')
  expect(r.text).toContain('  [ ] src/open.ts  not touched yet')
  expect(r.text).toContain('  [ ] tests  1 case')

  await $.turn.start({ text: 'run the tests', turnId: 't' })
  await $.tool.call({ tool: 'Bash', command: 'npm test' })
  w.toolText = 'Tests  4 passed (4)'
  await $.tool.call({ tool: 'Bash', command: 'npx vitest run' })
  await $.turn.complete(answer('Ran them.'))
  const ui = await $.ui.mount({ plugin: 'agent-turn', surface: 'terminal', component: 'Placed', requestId: 'box-t', props: { id: 'box-t', plugin: 'agent-turn' } })
  expect((await ui.find({ type: 'Text', text: /^Checklist/ }))?.text).toBe('Checklist ██████░░ 4/5')
  await ui.unmount()
  r = await $.command.run(cmd('status'))
  expect(r.text).toContain('  [x] tests  1 case')
})

test('step checklist: a stored passing run ticks the tests item after a reload; an older one does not', async ($, on) => {
  const w = world(on, { ...files(PLAN(), CHECK_DESIGN()), [`${SESS}/demo/Journal.md`]: '- [2026-12-06 10:00] code: Step 1 done\n' })
  let at = new Date(2026, 11, 6, 10, 30).getTime()
  on('state.get', { plugin: 'agent-turn', key: 'lastTest' }, async () => ({
    value: { value: { shape: 'lastTest-1', value: { label: 'vitest', ok: true, summary: '4 passed', at } }, version: 1 },
  }))
  await w.clock.set(new Date(2026, 11, 6, 11, 0).getTime())
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  expect((await $.command.run(cmd('status'))).text).toContain('  [x] tests  1 case')
  at = new Date(2026, 11, 6, 9, 0).getTime()
  expect((await $.command.run(cmd('status'))).text).toContain('  [ ] tests  1 case')
})

const placedBox = (id = 'box-t', surface: 'terminal' | 'desktop' = 'terminal') =>
  ({ plugin: 'agent-turn', surface, component: 'Placed' as const, requestId: id, props: { id, plugin: 'agent-turn' } })

test('next buttons: a reply Next line draws buttons in the box (even with no files) and the pane; a press fills, never sends', async ($, on) => {
  const w = world(on, files(PLAN(), DESIGN('REVIEW, batch 1 of 1')))
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  await $.turn.start({ text: 'stage it', turnId: 't' })
  await $.turn.complete(answer('Staged.\n\nNext: commit | ask about a.ts'))
  expect(w.placed).toEqual(['box-t'])
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount(placedBox('box-t', surface))
    expect((await ui.find({ type: 'Button', key: 'next-1' }))).toBeDefined()
    await ui.press({ key: 'next-1' })
    await ui.unmount()
  }
  expect(w.filled).toEqual(['ask about a.ts', 'ask about a.ts'])
  expect(w.submitted).toEqual([])
  let ui = await $.ui.mount(pane())
  expect(await ui.find({ type: 'Button', key: 'next-0' })).toBeDefined()
  await ui.press({ key: 'next-0' })
  expect(w.filled.at(-1)).toBe('commit')
  await ui.unmount()
  // A new turn drops the reply's options: the pane falls back to the rules' events.
  await $.turn.start({ text: 'commit', turnId: 'u' })
  ui = await $.ui.mount(pane())
  await ui.press({ key: 'next-0' })
  expect(w.filled.at(-1)).toBe('show the batch')
  await ui.unmount()
})

test('next buttons: headless, the options join the one-line note', async ($, on) => {
  world(on, files(PLAN(), DESIGN('REVIEW, batch 1 of 1')))
  await $.session.start({ cwd: ROOT, surface: null, isInteractive: false })
  await $.turn.start({ text: 'x', turnId: 't' })
  const done = await $.turn.complete(answer('Ok.\nNext: commit | skip review'))
  expect(done.text).toBe('Options: commit · skip review')
})

test('next buttons: with no session resolved a Next line still draws its buttons, in the box and the pane (spike REPRO A)', async ($, on) => {
  const w = world(on, { ...files(PLAN(), DESIGN('REVIEW, batch 1 of 1')), ...OLD })
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  await $.turn.start({ text: 'x', turnId: 't' })
  await $.turn.complete(answer('Ok.\nNext: go | change Q1'))
  expect(w.placed).toEqual(['box-t'])
  for (const mounted of [placedBox('box-t', 'terminal'), pane()]) {
    const ui = await $.ui.mount(mounted)
    await ui.press({ key: 'next-1' })
    await ui.unmount()
  }
  expect(w.filled).toEqual(['change Q1', 'change Q1'])
  expect(w.submitted).toEqual([])
})

test('dashboard link: none when no dashboard serves the folder or its process is gone; the pane says how to start one', async ($, on) => {
  const w = world(on, { ...files(PLAN(), CHECK_DESIGN()), [`${SESS}/.dashboard.json`]: '{"url": "http://127.0.0.1:9001", "pid": 7}' })
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  const status = (await $.command.run(cmd('status'))).text
  expect(status).not.toContain('Open in dashboard')
  expect(status).toContain('Dashboard: session-ui --root /w')
  const ui = await $.ui.mount(pane('desktop'))
  expect(await ui.find({ type: 'Link' })).toBeUndefined()
  await ui.unmount()
  void w
})

test('rich pane: header with repo@branch, work tree, last commit, dashboard link, Next buttons after the Next row, on terminal and desktop', async ($, on) => {
  const w = world(on, { ...files(PLAN(), CHECK_DESIGN()), [`${SESS}/.state/.dashboard.json`]: '{"url": "http://localhost:9001", "pid": 42}' })
  w.git.repoBranch = 'main'
  w.git.changed = ['src/a.ts']
  w.git.untracked = ['src/new.ts']
  const now = new Date(2026, 11, 6, 11, 0).getTime()
  w.git.head = `abc1234 ${Math.round((now - 25 * 60e3) / 1000)}`
  await w.clock.set(now)
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount(pane(surface))
    expect((await ui.find({ type: 'Text', text: /^demo/ }))?.text).toBe('demo  pair ')
    expect((await ui.find({ type: 'Text', text: /^app@/ }))?.text).toBe('app@main')
    expect((await ui.find({ type: 'Text', text: /files/ }))?.text).toBe('2 files +2 −1 · abc1234 25m ago')
    expect((await ui.find({ type: 'Link', text: /Open in dashboard/ }))?.text).toBe('http://localhost:9001/s/demo/nowOpen in dashboard')
    expect((await ui.find({ type: 'Link', text: /Review$/ }))?.text).toBe('http://localhost:9001/s/demo/review?phase=1Review')
    expect(await ui.find({ type: 'Button', key: 'next-0' })).toBeDefined()
    await ui.unmount()
  }
  expect((await $.command.run(cmd('status'))).text).toContain('Open in dashboard (http://localhost:9001/s/demo/now)')
})

test('rich pane: an OFF-FLOW reply banner shows a row until a normal reply; the widget is 3 rows with no buttons', async ($, on) => {
  world(on, files(PLAN(), DESIGN('BUILD, hole not yet filled')))
  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'how do bookmarks work?', turnId: 't' })
  await $.turn.complete(answer('```\n[demo] P1/S2 build | OFF-FLOW: answering how Glue bookmarks work\n```\nThey track...'))
  let ui = await $.ui.mount(pane('desktop'))
  expect((await ui.find({ type: 'Text', text: /OFF-FLOW/ }))?.text).toBe(' OFF-FLOW  answering how Glue bookmarks work')
  await ui.unmount()
  const widget = { ...pane('desktop'), props: { ...pane('desktop').props, placement: 'widget' as const } }
  ui = await $.ui.mount(widget)
  expect(await ui.find({ type: 'Button' })).toBeUndefined()
  expect((await ui.find({ type: 'Text', text: /^OFF-FLOW/ }))).toBeDefined()
  await ui.unmount()
  await $.turn.start({ text: 'back to it', turnId: 'u' })
  await $.turn.complete(answer('```\n[demo] P1/S2 build | PLAN ok > SPEC ok > BUILD*(done)\n```\nOk.'))
  ui = await $.ui.mount(pane('desktop'))
  expect(await ui.find({ type: 'Text', text: /OFF-FLOW/ })).toBeUndefined()
  await ui.unmount()
})

test('step 6: git paths are repo-top relative, renames split, every git call has a timeout; absolute and workspace-root items tick', async ($, on) => {
  const design = '# Design\n\n## Phase 1 / Step 2 [build+hole] - parse widgets\nRepo: app\nStatus: BUILD, hole not yet filled\n\n### Code\n- `/w/app/src/a.ts`: abs\n- `app/package.json`: from the workspace root\n- `lib/package.json`: nested, untouched\n'
  const w = world(on, { ...files(PLAN(), design), [`${ROOT}/app/package.json`]: '{}' })
  w.git.changed = ['src/a.ts', 'package.json']
  await $.session.start({ cwd: ROOT, surface: null, isInteractive: false })
  expect(w.argvs.find(a => a.includes('diff'))).toContain('--no-renames')
  expect(w.argvs.find(a => a.includes('ls-files'))).toContain('--full-name')
  expect(w.argvs.filter(a => a.includes('NO-TIMEOUT'))).toEqual([])
  const r = await $.command.run(cmd('status'))
  expect(r.text).toContain('[x] /w/app/src/a.ts  abs')
  expect(r.text).toContain('[x] app/package.json  from the workspace root')
  expect(r.text).toContain('[ ] lib/package.json  nested, untouched')
})

// A multi-repo workspace above the repo the conversation was opened in.
const WS = '/ws'
const WSESS = `${WS}/.claude/sessions`
const REPO = `${WS}/frameworks/acme`
const wsPlan = (repos: string) => `# Plan - x\n${repos}\n**Pace:** light\n\n## Phase 1 - A\n\n- [x] Step 1 [build]: a\n- [ ] Step 2 [quick]: b\n`
const WSFILES = {
  [`${WSESS}/caster/Plan.md`]: wsPlan('**Repos:** `frameworks/acme` (branch `feature/c`, writable) — reference-only: `data/feeds`'),
  [`${WSESS}/multi/Plan.md`]: wsPlan('**Repos:**\n- `tvn/a` (branch `x`, writable)\n- `frameworks/acme` (branch `y`)'),
  [`${WSESS}/other/Plan.md`]: wsPlan('**Repos:** frameworks/acme-other (branch main) — reference-only: `frameworks/acme/packages/x`'),
  [`${REPO}/src/a.ts`]: 'x',
}

test('workspace above the repo: only sessions naming the repo; list, ls, use; update_plan names the session', async ($, on) => {
  const w = world(on, WSFILES, [], { branch: 'feature/c' })
  await $.session.start({ cwd: REPO, surface: 'terminal', isInteractive: true })
  expect(w.status.at(-1)).toBe('2 sessions here target frameworks/acme — pick one: /agent-turn use, or the Session pane')
  for (const verb of ['list', 'ls', 'use']) {
    const r = await $.command.run(cmd(verb))
    const rows = r.text!.split('\n').filter(l => /^\d\. /.test(l))
    expect(rows.length).toBe(2)
    expect(r.text).toContain('caster — frameworks/acme ·')
    expect(r.text).toContain('multi — tvn/a ·')
    expect(r.text).not.toContain('other —')
  }
  // A read of a workspace session file does not pick it; update_plan with the session does.
  await $.tool.call({ tool: 'Read', file_path: `${WSESS}/multi/Plan.md` })
  expect(w.status.at(-1)).toBe('2 sessions here target frameworks/acme — pick one: /agent-turn use, or the Session pane')
  w.turnRoot = WSESS
  expect((await $.tool.call({ tool: PLAN_TOOL, items: ['a'] } as never)).isError).toBe(true)
  await $.tool.call({ tool: PLAN_TOOL, items: ['a'], session: 'multi' } as never)
  expect(w.turnCwds.at(-1)).toBe(REPO)
  expect(w.status.at(-1)).toBe('[multi] P1 done 1/2 | PLAN ok > pick a step')
  let r = await $.command.run(cmd('use cast'))
  expect(r.text).toBe('Showing caster in this conversation.')
  expect(w.status.at(-1)).toContain('[caster]')
  // An explicit name outside the filter still works.
  r = await $.command.run(cmd('use other'))
  expect(r.text).toBe('Showing other in this conversation.')
  r = await $.command.run(cmd('use nope'))
  expect(r.text).toBe(`No session matches "nope" under ${WSESS} or the repos below it. /agent-turn use lists them all.`)
})

test('a session reported in a repo below the workspace is shown, though the workspace has its own sessions', async ($, on) => {
  const NS = `${WS}/experiments/r/.claude/sessions`
  const w = world(on, { ...WSFILES, [`${NS}/feature/p/Plan.md`]: PLAN(), [`${NS}/feature/p/Implementation.md`]: DESIGN('BUILD, tests running') })
  await $.session.start({ cwd: WS, surface: 'terminal', isInteractive: true })
  expect(w.status.at(-1)).not.toContain('[feature/p]')
  w.turnRoot = NS
  expect((await $.tool.call({ tool: PLAN_TOOL, items: ['a'], session: 'feature/p', step: 'P1/S2', stage: 'BUILD' } as never)).isError).not.toBe(true)
  expect(w.status.at(-1)).toContain('[feature/p] P1/S2')
})

test('opened at the workspace: list shows sessions in repos below, and use picks one by name', async ($, on) => {
  const NS = `${WS}/experiments/r/.claude/sessions`
  const w = world(on, { ...WSFILES, [`${NS}/feature/p/Plan.md`]: PLAN() })
  await $.session.start({ cwd: WS, surface: 'terminal', isInteractive: true })
  let r = await $.command.run(cmd('list'))
  expect(r.text).toContain('In repos below:\n- feature/p — experiments/r')
  r = await $.command.run(cmd('use p'))
  expect(r.text).toBe(`Showing feature/p (${NS}) in this conversation.`)
  expect(w.status.at(-1)).toContain('[feature/p]')
  // Back to a workspace session by name.
  r = await $.command.run(cmd('use other'))
  expect(r.text).toBe('Showing other in this conversation.')
  expect(w.status.at(-1)).toContain('[other]')
})

test('workspace above the repo: one session names it, so it is used; the step repo resolves from the workspace', async ($, on) => {
  const files = { ...WSFILES }
  delete files[`${WSESS}/multi/Plan.md`]
  files[`${WSESS}/caster/Plan.md`] = PLAN().replace('# Plan - demo\n', '# Plan - demo\n**Repos:** `frameworks/acme`\n')
  files[`${WSESS}/caster/Implementation.md`] = DESIGN('BUILD, hole not yet filled').replace('Repo: app', 'Repo: frameworks/acme')
  const w = world(on, files, [], { branch: 'feature/c' })
  w.top = REPO
  await $.session.start({ cwd: `${REPO}/src`, surface: 'terminal', isInteractive: true })
  expect(w.status.at(-1)).toBe('[caster] P1/S2 build | PLAN ok > SPEC ok > BUILD*(done) > REVIEW > CLOSE')
  expect(w.git.dirs).toContain(REPO)
})

test('workspace above the repo: a nested branch-named session is found even if its Plan.md names no repo', async ($, on) => {
  const w = world(on, { ...WSFILES, [`${WSESS}/feature/x/Plan.md`]: PLAN() }, [], { branch: 'feature/x' })
  await $.session.start({ cwd: REPO, surface: 'terminal', isInteractive: true })
  expect(w.status.at(-1)).toContain('[feature/x] P1/S2 build')
})

test('no sessions folder in the cwd or above it: quiet, and list says where it looked', async ($, on) => {
  const w = world(on, { '/ws2/repo/src/a.ts': 'x' }, [], { branch: 'main' })
  await $.session.start({ cwd: '/ws2/repo', surface: 'terminal', isInteractive: true })
  expect(w.status.every(s => s === undefined)).toBe(true)
  const r = await $.command.run(cmd('list'))
  expect(r.text).toBe('No session folders under /ws2/repo/.claude/sessions.')
})

test('workspace above the repo with no session naming it: quiet, list says so', async ($, on) => {
  const w = world(on, { [`${WSESS}/other/Plan.md`]: WSFILES[`${WSESS}/other/Plan.md`]! }, [], { branch: 'main' })
  await $.session.start({ cwd: REPO, surface: 'terminal', isInteractive: true })
  expect(w.status.every(s => s === undefined)).toBe(true)
  const r = await $.command.run(cmd('ls'))
  expect(r.text).toBe(`No session under ${WSESS} names frameworks/acme in its Plan.md Repos line.`)
})

test('anchor: the session root, not a folder a shell cd drifted to (e.cwd deep inside a repo)', async ($, on) => {
  const w = world(on, { ...files(PLAN(), DESIGN('BUILD, hole not yet filled')), [`${ROOT}/app/src/deep/x.ts`]: 'x' })
  w.sessionRoot = ROOT
  await $.session.start({ cwd: `${ROOT}/app/src/deep`, surface: 'terminal', isInteractive: true })
  expect(w.status.at(-1)).toBe('[demo] P1/S2 build | PLAN ok > SPEC ok > BUILD*(done) > REVIEW > CLOSE')
  const r = await $.command.run(cmd('list'))
  expect(r.text).toMatch(/^1\. \* demo — /)
})

test('open pair items in Implementation.md reach workflow_next.py: the banner waits on a move', async ($, on) => {
  const code = '# Design\n\n## Phase 1 / Step 2 [build] - parse widgets\nRepo: app\nStatus: BUILD, move 1\n\n### Code\n- `src/a.ts::parse` (pair): new\n- `src/b.ts::tidy` (pair, done): new\n- `src/c.ts` (agent): wiring\n'
  const w = world(on, files(PLAN(), code))
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  expect(w.status.at(-1)).toBe('[demo] P1/S2 build | PLAN ok > SPEC ok > BUILD*(move) > REVIEW > CLOSE')
})

test('anchor: a session root that is a repo inside the workspace looks up to the workspace; a /cd is followed', async ($, on) => {
  const w = world(on, { ...WSFILES, [`${REPO}/packages/next/a.py`]: 'x' }, [], { branch: 'feature/c' })
  w.sessionRoot = REPO
  await $.session.start({ cwd: `${REPO}/packages/next`, surface: 'terminal', isInteractive: true })
  expect(w.status.at(-1)).toBe('2 sessions here target frameworks/acme — pick one: /agent-turn use, or the Session pane')
  // A real /cd to the workspace moves the root: every session there is listed again.
  w.sessionRoot = WS
  const r = await $.command.run(cmd('list'))
  expect(r.text!.split('\n').filter(l => /^\d\. /.test(l)).length).toBe(3)
})

/** The innermost Text matching: a line is a Text of segment Texts, and find returns the outer one first. */
const leaf = async (ui: { findAll: (q: { type: string; text: string | RegExp }) => Promise<{ text: string; props: Record<string, unknown> }[]> }, text: string | RegExp) =>
  (await ui.findAll({ type: 'Text', text })).at(-1)

const paneAt = (surface: 'terminal' | 'desktop' | 'vscode' | 'mobile', bodyColumns: number, placement: 'dock' | 'inline' = 'dock') => ({
  ...pane(surface),
  props: { ...pane(surface).props, bodyColumns, placement },
})

test('pane look: every surface at 30, 60 and 100 columns draws; cards and colors from 40 columns, plain rows below', async ($, on) => {
  const w = world(on, { ...files(PLAN(), CHECK_DESIGN()), [`${SESS}/demo/Journal.md`]: '- [2026-11-01 10:00] code: Step 0 done; hole owned (code).\n' })
  w.git.changed = ['src/a.ts']
  await w.clock.set(new Date(2026, 11, 6, 11, 0).getTime())
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    for (const cols of [30, 60, 100]) {
      const ui = await $.ui.mount(paneAt(surface, cols))
      await expect(ui.drawn()).resolves.toBeDefined()
      const cards = (await ui.findAll({ type: 'Box' })).filter(b => b.props.borderStyle === 'round')
      const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text)
      if (cols < 40) {
        expect(cards).toHaveLength(0)
        expect(texts.some(t => /[█░]/.test(t))).toBe(false)
        expect(texts).toContain('P1/S2 build  SPEC ✓  BUILD ● …')
      } else {
        expect(cards).toHaveLength(1)
        expect((await leaf(ui, '✓ SPEC'))?.props.color).toBe('success')
        expect((await leaf(ui, '● BUILD'))?.props.color).toBe('suggestion')
        expect((await leaf(ui, '○ REVIEW'))?.props.dimColor).toBe(true)
        // The paired-step nag is gone from a fresh view (an old stored view still draws its line, below).
        expect(await leaf(ui, /^Last paired step/)).toBeUndefined()
        expect(await ui.find({ type: 'Button', key: 'next-0' })).toMatchObject({ props: { variant: 'primary' } })
      }
      await ui.unmount()
    }
  }
})

test('pane look: inline has no blank rows between sections; the widget stays 3 plain rows', async ($, on) => {
  world(on, files(PLAN(), DESIGN('BUILD, hole not yet filled')))
  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })
  let ui = await $.ui.mount(paneAt('terminal', 80, 'inline'))
  expect(((await ui.drawn()) as { props?: unknown }).props).toMatchObject({ gap: 0 })
  await ui.unmount()
  ui = await $.ui.mount(paneAt('terminal', 80))
  expect(((await ui.drawn()) as { props?: unknown }).props).toMatchObject({ gap: 1 })
  await ui.unmount()
  ui = await $.ui.mount({ ...pane('desktop'), props: { ...pane('desktop').props, placement: 'widget' as const } })
  const root = await ui.drawn()
  expect((root as { children: unknown[] }).children.filter(c => c && typeof c === 'object')).toHaveLength(3)
  expect((await ui.findAll({ type: 'Box' })).some(b => b.props.borderStyle)).toBe(false)
  await ui.unmount()
})

test('pane look: a view stored by an older version (strings only) draws after a reload without throwing', async ($, on) => {
  world(on, {})
  const old = {
    session: 'demo', header: 'demo · app@main · full', focused: true, stepper: 'P1/S2 build  SPEC ✓  BUILD ●  REVIEW ○  CLOSE ○',
    stepTitle: 'S2 build+hole parse widgets', status: 'BUILD', workTree: 'Working tree: clean', lastTest: 'Last test: vitest pass (1m ago)',
    phaseTitle: 'Phase 1', progress: '1/2', steps: [{ marker: 'focus', label: 'S2 y', isFocus: true }], todos: [], lastHole: 'Last paired step: 30 days ago - due (over 14 days)',
  }
  on('state.get', { plugin: 'agent-turn', key: 'view' }, async () => ({ value: { value: { shape: 'view-1', value: old }, version: 1 } }))
  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount(paneAt(surface, 60))
    expect((await ui.find({ type: 'Text', text: /^P1\/S2 build/ }))?.text).toBe(old.stepper)
    expect((await leaf(ui, /^Last paired step/))?.props.color).toBe('warning')
    await ui.unmount()
  }
})

test('placed box: a card with colored test runs and a checklist bar; plain lines with no border on a narrow screen', async ($, on) => {
  const w = world(on, { ...files(PLAN(), CHECK_DESIGN()), [`${SESS}/demo/Journal.md`]: '- [2026-12-06 10:00] code: Step 1 done\n' })
  await w.clock.set(new Date(2026, 11, 6, 11, 0).getTime())
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  await $.turn.start({ text: 'run', turnId: 't' })
  w.toolText = 'Tests  4 passed (4)'
  await $.tool.call({ tool: 'Bash', command: 'npx vitest run' })
  await $.turn.complete(answer('Ran.\nNext: commit | ask'))
  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    let ui = await $.ui.mount({ ...placedBox('box-t', 'terminal'), surface, viewport: { columns: 100, rows: 40 } })
    expect((await ui.findAll({ type: 'Box' })).some(b => b.props.borderStyle === 'round')).toBe(true)
    expect((await leaf(ui, /^vitest pass/))?.props.color).toBe('success')
    expect((await ui.find({ type: 'Text', text: /^Checklist/ }))?.text).toMatch(/^Checklist [█░]+ \d\/\d$/)
    expect(await ui.find({ type: 'Button', key: 'next-0' })).toMatchObject({ props: { variant: 'primary' } })
    await ui.unmount()
    ui = await $.ui.mount({ ...placedBox('box-t', 'terminal'), surface, viewport: { columns: 30, rows: 40 } })
    expect((await ui.findAll({ type: 'Box' })).some(b => b.props.borderStyle)).toBe(false)
    expect((await ui.findAll({ type: 'Text' })).some(t => /[█░]/.test(t.text))).toBe(false)
    expect(await ui.find({ type: 'Button', key: 'next-0' })).toBeDefined()
    await ui.unmount()
  }
})

// ------------------------------------------------------------ update_plan / wrap_up

test('the tools are registered in the prompt list from the start, with the design schemas', async ($, on) => {
  const w = world(on, files(PLAN(), DESIGN('BUILD, tests running')))
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  expect(w.tools.map(t => t.name)).toEqual(['update_plan', 'wrap_up', 'note'])
  expect(w.tools.every(t => t.isDeferred === false)).toBe(true)
  const props = (i: number) => Object.keys(w.tools[i]!.inputSchema.properties as object)
  expect(props(0)).toEqual(['items', 'now', 'done', 'advance', 'done_all', 'list', 'step', 'stage', 'event', 'more_batches', 'summary', 'tests', 'guide', 'help', 'session'])
  expect(props(1)).toEqual(['recap', 'next', 'tests', 'session'])
  expect(w.tools[1]!.inputSchema.required).toEqual(['recap', 'next'])
})

test('note runs agent_turn.py note with the payload as JSON and leaves turn.json alone; a subagent is refused', async ($, on) => {
  const w = world(on, files(PLAN(), DESIGN('BUILD, tests running')))
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  const notes = [{ file: 'app/src/a.ts', line: 3, text: 'why', weight: 'attention' }]
  const r = await $.tool.call({ tool: 'mcp__agent-turn__note', notes, brief: 'b', step: 'P1/S2' } as never)
  expect(r.isError).not.toBe(true)
  expect(JSON.stringify(r)).toContain('notes P1/S2')
  expect(w.turnArgvs.at(-1)).toEqual(['note', '--session', 'demo', '--json', JSON.stringify({ notes, brief: 'b' }), '--step', 'P1/S2'])
  expect(`${SESS}/.state/demo/turn.json` in w.files).toBe(false)
  expect((await $.tool.call({ tool: 'mcp__agent-turn__note', notes, agentId: 'a1' } as never)).isError).toBe(true)
})

test('update_plan runs agent_turn.py with the arguments and the resolved session, and the pane redraws; a later call advances', async ($, on) => {
  const w = world(on, files(PLAN(), DESIGN('BUILD, tests running')))
  on('session.id', () => ({ value: 'conv-1' }))
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  await $.turn.start({ text: 'go', turnId: 't' })
  const r = await $.tool.call({ tool: PLAN_TOOL, items: ['write the tool', '-v flag'], now: 1, done: [2], step: 'P1/S2', stage: 'BUILD', event: 'go' } as never)
  expect(r.isError).not.toBe(true)
  // The real engine takes a plain string result (see runTurnTool); the kit may not copy it to .text.
  expect(JSON.stringify(r)).not.toContain('agent-turn /') // the path line is the plugin's, not the model's (Phase 52)
  expect(w.turnArgvs.at(-1)).toEqual(['plan', '--session', 'demo', '--conversation', 'conv-1', '--now', '1', '--done', '2', '--step', 'P1/S2', '--stage', 'BUILD', '--event', 'go', '--', 'write the tool', '-v flag'])
  expect(w.turnCwds.at(-1)).toBe(ROOT)
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount(pane(surface))
    expect((await ui.find({ type: 'Text', text: /^This turn/ }))?.text).toBe('This turn 0/2')
    expect(await ui.find({ type: 'Text', text: /write the tool/ })).toBeDefined()
    await ui.unmount()
  }
  // The files agree with the agent: no chip, the banner from the files.
  expect(w.status.at(-1)).toBe('[demo] P1/S2 build | PLAN ok > SPEC ok > BUILD*(done) > REVIEW > CLOSE')
  await $.tool.call({ tool: PLAN_TOOL, advance: true } as never)
  expect(w.turnArgvs.at(-1)).toEqual(['plan', '--session', 'demo', '--conversation', 'conv-1', '--advance'])
  expect((await $.command.run(cmd('status'))).text).toContain('This turn 1/2')
})

test('drift chip: the agent is on another step or stage than the files; it goes when they agree (spike case 3)', async ($, on) => {
  const w = world(on, files(PLAN(), DESIGN('SPEC answered')))
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: PLAN_TOOL, items: ['a'], step: 'P2/S1', stage: 'BUILD' } as never)
  expect(w.status.at(-1)).toBe('[demo] P2/S1 BUILD | files say P1/S2')
  const ui = await $.ui.mount(pane())
  expect((await ui.find({ type: 'Text', text: /files say/ }))?.text).toContain('files say P1/S2')
  await ui.unmount()
  await $.tool.call({ tool: PLAN_TOOL, step: 'P1/S2', stage: 'BUILD' } as never)
  expect(w.status.at(-1)).toBe('[demo] P1/S2 BUILD | files say SPEC')
  await $.tool.call({ tool: PLAN_TOOL, stage: 'SPEC' } as never)
  expect(w.status.at(-1)).toBe('[demo] P1/S2 build | PLAN ok > SPEC*(design_questions) > BUILD > REVIEW > CLOSE')
})

test('no plan reported: a tool-using turn with no update_plan or wrap_up warns in the pane; the next report clears it; turn.json is not written', async ($, on) => {
  const w = world(on, files(PLAN(), DESIGN('BUILD, tests running')))
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  // A turn that only ran commands owes no plan (Phase 52); one that edited a file does.
  await $.turn.start({ text: 'look', turnId: 's' })
  await $.tool.call({ tool: 'Bash', command: 'ls' })
  await $.turn.complete(answer('Listed.'))
  const quiet = await $.ui.mount(pane())
  expect(await quiet.find({ type: 'Text', text: /reported no plan/ })).toBeUndefined()
  await quiet.unmount()
  await $.turn.start({ text: 'go on', turnId: 't' })
  await heldEdit($)
  await $.tool.call({ tool: 'Edit', file_path: `${ROOT}/app/src/a.ts`, old_string: 'x', new_string: 'y' } as never)
  await $.turn.complete(answer('Edited.'))
  expect(w.files[`${SESS}/.state/demo/turn.json`]).toBeUndefined()
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount(pane(surface))
    expect((await ui.find({ type: 'Text', text: /reported no plan/ }))?.text).toBe('this turn reported no plan')
    await ui.unmount()
  }
  await $.turn.start({ text: 'next', turnId: 'u' })
  await $.tool.call({ tool: PLAN_TOOL, items: ['a'] } as never)
  const ui = await $.ui.mount(pane())
  expect(await ui.find({ type: 'Text', text: /reported no plan/ })).toBeUndefined()
  await ui.unmount()
})

test('no update_plan yet: the first main-agent tool call of the turn gets one model-only reminder; a reported turn, a subagent or a later call gets none', async ($, on) => {
  world(on, files(PLAN(), DESIGN('BUILD, tests running')))
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  await $.turn.start({ text: 'go on', turnId: 't' })
  const edit = (extra = {}) => $.tool.call({ tool: 'Edit', file_path: `${ROOT}/app/src/a.ts`, old_string: 'x', new_string: 'y', ...extra } as never)
  expect((await $.tool.call({ tool: 'Bash', command: 'ls' })).context).toBeUndefined() // reads and commands owe no plan (Phase 52)
  expect((await edit({ agentId: 'a1' })).context).toBeUndefined()
  await heldEdit($)
  expect((await edit()).context).toEqual([NUDGE]) // the first file edit
  expect((await edit()).context).toBeUndefined() // once per turn
  await $.turn.start({ text: 'next', turnId: 'u' })
  await $.tool.call({ tool: PLAN_TOOL, items: ['a'] } as never)
  expect((await edit()).context).toBeUndefined() // reported first
})

/** The first edit of a conversation that never called update_plan is held, once. */
async function heldEdit($: { tool: { call(e: never): Promise<{ deny?: string }> } }) {
  const r = await $.tool.call({ tool: 'Edit', file_path: `${ROOT}/app/src/a.ts`, old_string: 'x', new_string: 'y' } as never)
  expect(r.deny).toContain('call update_plan first')
}

test('first edit: held once until update_plan was called; session files, other repos and subagents are not', async ($, on) => {
  world(on, files(PLAN(), DESIGN('BUILD, tests running')))
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  await $.turn.start({ text: 'go on', turnId: 't' })
  const edit = (file_path: string, extra = {}) => $.tool.call({ tool: 'Edit', file_path, old_string: 'x', new_string: 'y', ...extra } as never)
  expect((await edit(`${SESS}/demo/Plan.md`)).deny).toBeUndefined()
  expect((await edit(`${ROOT}/other/x.ts`)).deny).toBeUndefined()
  expect((await edit(`${ROOT}/app/src/a.ts`, { agentId: 'a1' })).deny).toBeUndefined()
  await heldEdit($)
  expect((await edit(`${ROOT}/app/src/a.ts`)).deny).toBeUndefined()
})

test('push: held until the user asks for it; their word lasts over a background notice, not over the next message', async ($, on) => {
  world(on, files(PLAN(), DESIGN('BUILD, tests running')))
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  const push = async (command = 'git add -A && git push -u origin x') => (await $.tool.call({ tool: 'Bash', command })).deny
  let n = 0
  const say = (text: string) => $.turn.start({ text, turnId: `p${n++}` })
  await say('fix it')
  expect(await push()).toContain("git push waits for the user's word")
  expect(await push('gh pr create --fill')).toContain('gh pr create')
  expect(await push('git push --dry-run')).toBeUndefined()
  expect(await push('git commit -m "git push later"')).toBeUndefined()
  await say('commit and push')
  expect(await push()).toBeUndefined()
  await say('<task-notification>done</task-notification>')
  expect(await push()).toBeUndefined()
  await say("looks good, don't push yet")
  expect(await push()).toBeDefined()
  await say('yes') // the answer to the question the hold made the agent ask
  expect(await push()).toBeUndefined()
})

test('cards are asked for in mode pair only', async ($, on) => {
  world(on, files(`**Mode:** batch\n${PLAN()}`, DESIGN('REVIEW')), ['9\t1\tsrc/a.ts'])
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  await $.turn.start({ text: 'commit', turnId: 't' })
  await $.tool.call({ tool: PLAN_TOOL, items: ['a'] } as never)
  expect((await $.tool.call({ tool: 'Edit', file_path: `${ROOT}/app/src/a.ts`, old_string: 'x', new_string: 'y' } as never)).context).toBeUndefined()
  expect((await $.tool.call({ tool: 'Bash', command: 'git commit -m x' })).deny).toBeUndefined()
})

const NUDGE = 'agent-turn: no update_plan yet this turn. Load the session skill that owns this stage with the Skill tool (session-plan, session-design, session-executor, session-debug, session-flow), then call update_plan (items, step, stage); call wrap_up before a reply that waits on the user.'
const NOTES = `${SESS}/demo/notes/P1-S2.json`
const REMIND = (f: string) => `agent-turn: no note on ${f} yet. Call the note tool on it (why, risks, guesses) before you move on.`

test('notes: no reminder at BUILD; notes come once per step at REVIEW', async ($, on) => {
  world(on, files(PLAN(), DESIGN('BUILD, tests running')))
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  await $.turn.start({ text: 'go on', turnId: 't' })
  await $.tool.call({ tool: PLAN_TOOL, items: ['a'] } as never)
  expect((await $.tool.call({ tool: 'Edit', file_path: `${ROOT}/app/src/a.ts`, old_string: 'x', new_string: 'y' } as never)).context).toBeUndefined()
})

test('notes: a code edit at REVIEW with no note gets one model-only reminder per file per turn', async ($, on) => {
  const w = world(on, { ...files(PLAN(), DESIGN('REVIEW, batch 1 of 1')), [NOTES]: JSON.stringify({ notes: [{ file: 'src/c.ts', line: 1, text: 't' }] }) })
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  await $.turn.start({ text: 'go on', turnId: 't' })
  await $.tool.call({ tool: PLAN_TOOL, items: ['a'] } as never)
  const edit = (f: string, extra = {}) => $.tool.call({ tool: 'Edit', file_path: `${ROOT}/app/${f}`, old_string: 'x', new_string: 'y', ...extra } as never)
  expect((await edit('src/a.ts')).context).toEqual([REMIND('src/a.ts')])
  expect((await edit('src/a.ts')).context).toBeUndefined() // once per file per turn
  expect((await edit('src/c.ts')).context).toBeUndefined() // the notes file has one
  expect((await edit('.claude/x.md')).context).toBeUndefined()
  expect((await edit('src/d.ts', { agentId: 'a1' })).context).toBeUndefined()
  expect((await edit('package-lock.json')).context).toBeUndefined() // a lock file needs no note
  expect((await $.tool.call({ tool: 'Write', file_path: `${ROOT}/other/x.ts`, content: 'x' })).context).toBeUndefined() // outside the step repo
  await $.tool.call({ tool: 'mcp__agent-turn__note', notes: [{ file: 'src/b.ts', line: 1, text: 't' }] } as never)
  expect((await edit('src/b.ts')).context).toBeUndefined() // noted this turn
  // A new turn reminds again; a waived step never does.
  await $.turn.start({ text: 'more', turnId: 'u' })
  await $.tool.call({ tool: PLAN_TOOL, items: ['b'] } as never)
  expect((await edit('src/a.ts')).context).toEqual([REMIND('src/a.ts')])
  w.files[NOTES] = JSON.stringify({ waived: 'user said skip notes', notes: [] })
  expect((await edit('src/e.ts')).context).toBeUndefined()
})

test('notes: a git commit at REVIEW with a staged unnoted file is refused; with the note, or for --help, it runs', async ($, on) => {
  const w = world(on, files(PLAN(), DESIGN('REVIEW, batch 1 of 1')), ['9\t1\tsrc/a.ts', '1\t0\tsrc/tiny.ts'])
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  await $.turn.start({ text: 'commit', turnId: 't' })
  const r = await $.tool.call({ tool: 'Bash', command: 'git add -A && git commit -m "x"' })
  expect(r.deny).toBe('agent-turn: these staged files have no note: src/a.ts. Call the note tool on them, or ask the user; if they say "skip notes", call note with waive.')
  expect(w.argvs.at(-1)).toEqual(['git', '-C', `${ROOT}/app`, 'diff', '--cached', '--numstat', '-z', '--no-renames', '--diff-filter=d'])
  expect((await $.tool.call({ tool: 'Bash', command: 'git commit --help' })).deny).toBeUndefined()
  expect((await $.tool.call({ tool: 'Bash', command: 'git commit -m x', agentId: 'a1' } as never)).deny).toBeUndefined()
  // A cd names the repo; a partial commit or a heredoc message is let through.
  await $.tool.call({ tool: 'Bash', command: `cd ${ROOT}/other && git commit -m x` })
  expect(w.argvs.find(a => a.includes('--cached') && a[2] === `${ROOT}/other`)).toBeDefined()
  expect((await $.tool.call({ tool: 'Bash', command: 'git commit src/tiny.ts -m x' })).deny).toBeUndefined()
  expect((await $.tool.call({ tool: 'Bash', command: "cat > m.txt <<'EOF'\ngit commit\nEOF" })).deny).toBeUndefined()
  w.files[NOTES] = JSON.stringify({ notes: [{ file: 'src/a.ts', line: 1, text: 't' }] })
  expect((await $.tool.call({ tool: 'Bash', command: 'git -C app commit -m x' })).deny).toBeUndefined()
})

test('notes: the end-of-turn warning reaches the model with the next prompt, once', async ($, on) => {
  const w = world(on, files(PLAN(), DESIGN('BUILD, tests running')))
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  await $.turn.start({ text: 'go on', turnId: 't' })
  await heldEdit($)
  await $.tool.call({ tool: 'Edit', file_path: `${ROOT}/app/src/a.ts`, old_string: 'x', new_string: 'y' } as never)
  await $.turn.complete(answer('Edited.'))
  await $.prompt.submit({ text: 'next', wait: false, origin: { kind: 'composer' } })
  await $.prompt.submit({ text: 'again', wait: false, origin: { kind: 'composer' } })
  expect(w.contexts).toEqual([['agent-turn: the last turn reported no plan. Call update_plan when work starts and wrap_up before a reply that waits on the user.'], []])
  // The notes warning counts only files no note covers, and none on a waived step.
  const notesTurn = async (notes: object) => {
    w.files[NOTES] = JSON.stringify(notes)
    await $.turn.start({ text: 'build', turnId: 'v' })
    await $.tool.call({ tool: PLAN_TOOL, items: ['a'], step: 'P1/S2', stage: 'BUILD' } as never)
    await $.tool.call({ tool: 'Edit', file_path: `${ROOT}/app/src/a.ts`, old_string: 'x', new_string: 'y' })
    await $.turn.complete(answer('Edited.'))
    await $.prompt.submit({ text: 'go on', wait: false, origin: { kind: 'composer' } })
    return w.contexts.at(-1)
  }
  expect(await notesTurn({ notes: [] })).toEqual(['agent-turn: the last turn changed 1 file and left no notes. Call the note tool on those files (why, risks, guesses).'])
  expect(await notesTurn({ notes: [{ file: 'src/a.ts' }] })).toEqual([])
  expect(await notesTurn({ waived: 'user said skip notes', notes: [] })).toEqual([])
})

test('review answers: none on the first read, then every new one once (any step, skipped left out), oldest first', async ($, on) => {
  const w = world(on, files(PLAN(), DESIGN('REVIEW, batch 1 of 1')))
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  const A2 = `${SESS}/demo/notes/P1-S2.answers.json`
  const A1 = `${SESS}/demo/notes/P1-S1.answers.json`
  w.files[A2] = JSON.stringify({ 'abc1234:1': { q: 'Old?', a: 'old', at: '2026-12-10T10:00:00Z' } })
  const submit = async () => (await $.prompt.submit({ text: 'x', wait: false, origin: { kind: 'composer' } }), w.contexts.at(-1))
  expect(await submit()).toEqual([]) // answered before this conversation: never passed
  w.files[A2] = JSON.stringify({
    'abc1234:1': { q: 'Old?', a: 'old', at: '2026-12-10T10:00:00Z' },
    'def5678:1': { q: 'Why is cwd used?', a: 'the repo top', at: '2026-12-10T12:00:00Z' },
    staged: { q: 'Skipped?', a: '', at: '2026-12-10T12:30:00Z' },
  })
  w.files[A1] = JSON.stringify({ 'aaa1111:1': { q: 'Older step?', a: 'yes', at: '2026-12-10T11:00:00Z' } })
  const say = (step: string, batch: string, q: string, a: string) => `agent-turn: the user answered the review question for ${step} ${batch}: Q: ${q} A: ${a}. If the answer is wrong, correct it in one or two plain sentences; if right, say nothing about it.`
  expect(await submit()).toEqual([say('P1/S1', 'aaa1111:1', 'Older step?', 'yes'), say('P1/S2', 'def5678:1', 'Why is cwd used?', 'the repo top')])
  expect(await submit()).toEqual([])
  w.files[A1] = '{bad'
  expect(await submit()).toEqual([])
})

test('no plan reported: no warning for a turn with no tools, or one that called update_plan (MCP or the shell fallback)', async ($, on) => {
  const w = world(on, files(PLAN(), DESIGN('BUILD, tests running')))
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  const noWarning = async () => {
    const ui = await $.ui.mount(pane())
    expect(await ui.find({ type: 'Text', text: /reported no plan/ })).toBeUndefined()
    await ui.unmount()
  }
  await $.turn.start({ text: 'what is X?', turnId: 't' })
  await $.turn.complete(answer('X is...'))
  await noWarning()
  await $.turn.start({ text: 'go', turnId: 'u' })
  await $.tool.call({ tool: PLAN_TOOL, items: ['a'] } as never)
  await $.tool.call({ tool: 'Bash', command: 'ls' })
  await $.turn.complete({ ...answer('Done.'), turnId: 'u' })
  await noWarning()
  await $.turn.start({ text: 'go on', turnId: 'v' })
  w.toolText = `agent-turn ${SESS}/demo\nplan: 1 item`
  await $.tool.call({ tool: 'Bash', command: 'python3 tools/agent-turn/agent_turn.py plan --advance' })
  await $.turn.complete({ ...answer('Advanced.'), turnId: 'v' })
  await noWarning()
})

test('wrap_up: the recap in the pane, its options win over the reply Next line; the next turn shows the plan as previous', async ($, on) => {
  const w = world(on, files(PLAN(), DESIGN('REVIEW, batch 1 of 1')))
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  await $.turn.start({ text: 'stage it', turnId: 't' })
  await $.tool.call({ tool: PLAN_TOOL, items: ['stage the batch'], step: 'P1/S2', stage: 'REVIEW' } as never)
  await $.tool.call({ tool: WRAP_TOOL, recap: 'Staged a.ts.', next: ['commit', 'explain a.ts'], tests: '5 passed' } as never)
  expect(w.turnArgvs.at(-1)).toEqual(['wrap', '--session', 'demo', '--recap=Staged a.ts.', '--next=commit', '--next=explain a.ts', '--tests=5 passed'])
  await $.turn.complete(answer('Staged.\n\nNext: something else | other'))
  let ui = await $.ui.mount(placedBox('box-t', 'terminal'))
  await ui.press({ key: 'next-1' })
  await ui.unmount()
  expect(w.filled).toEqual(['explain a.ts'])
  let text = (await $.command.run(cmd('status'))).text!
  expect(text).toContain('Recap Staged a.ts.')
  expect(text).toContain('Tests 5 passed')
  // The next turn: dimmed as "Previous turn" until its first update_plan; with no wrap_up the reply's Next line is used.
  await $.turn.start({ text: 'commit', turnId: 'u' })
  const shown = await $.ui.mount(pane())
  expect((await shown.find({ type: 'Text', text: /^Previous turn/ }))?.text).toBe('Previous turn 0/1')
  await shown.unmount()
  await $.turn.complete({ ...answer('Done.\nNext: next step | stop'), turnId: 'u' })
  ui = await $.ui.mount(placedBox('box-u', 'terminal'))
  await ui.press({ key: 'next-0' })
  await ui.unmount()
  expect(w.filled.at(-1)).toBe('next step')
  await $.turn.start({ text: 'next step', turnId: 'v' })
  await $.tool.call({ tool: PLAN_TOOL, items: ['close the step'] } as never)
  text = (await $.command.run(cmd('status'))).text!
  expect(text).toContain('This turn 0/1')
  expect(text).not.toContain('Recap')
})

test('a nested session name is passed and shown whole (spike REPRO B)', async ($, on) => {
  const w = world(on, { ...files(PLAN(), '# Design'), ...NESTED, ...OLD }, [], { branch: 'main' })
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  expect(w.status.at(-1)).toBe('no session for branch main — /agent-turn use <name>')
  await $.tool.call({ tool: 'Read', file_path: `${SESS}/feature/x/Plan.md` })
  expect(w.status.at(-1)).toBe('no session for branch main — /agent-turn use <name>')
  await $.tool.call({ tool: PLAN_TOOL, items: ['a'], session: 'feature/x' } as never)
  expect(w.turnArgvs.at(-1)!.slice(0, 3)).toEqual(['plan', '--session', 'feature/x'])
  expect(`${SESS}/.state/feature/x/turn.json` in w.files).toBe(true)
  expect(w.status.at(-1)).toContain('[feature/x]')
})

test('a failed call is a tool error with the command text and changes nothing; a subagent call is refused; a newer turn.json is kept', async ($, on) => {
  const w = world(on, { ...files(PLAN(), DESIGN('BUILD, tests running')), ...OLD })
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  const before = w.status.at(-1)
  let r = await $.tool.call({ tool: PLAN_TOOL, items: ['a'] } as never)
  expect(r.isError).toBe(true)
  expect(r.text).toContain('candidates (call again with --session <name>): demo, old')
  expect(w.status.at(-1)).toBe(before)
  const n = w.turnArgvs.length
  r = await $.tool.call({ tool: WRAP_TOOL, recap: 'x', next: ['a'], session: 'demo', agentId: 'a1' } as never)
  expect(r.isError).toBe(true)
  expect(w.turnArgvs.length).toBe(n)
  w.files[`${SESS}/.state/demo/turn.json`] = JSON.stringify({ version: 2, plan: [] })
  r = await $.tool.call({ tool: PLAN_TOOL, items: ['a'], session: 'demo' } as never)
  expect(r.isError).toBe(true)
  expect(w.files[`${SESS}/.state/demo/turn.json`]).toBe(JSON.stringify({ version: 2, plan: [] }))
})

test('after a reload the turn state comes back from $.state; turn.json is not needed', async ($, on) => {
  const w = world(on, files(PLAN(), DESIGN('BUILD, tests running')))
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: PLAN_TOOL, items: ['a', 'b'], step: 'P1/S2', stage: 'BUILD' } as never)
  delete w.files[`${SESS}/.state/demo/turn.json`]
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  expect((await $.command.run(cmd('status'))).text).toContain('This turn 0/2')
})

test('after a reload turn.json is read again only when this conversation wrote it later', async ($, on) => {
  const w = world(on, files(PLAN(), DESIGN('BUILD, tests running')))
  on('session.id', () => ({ value: 'conv-1' }))
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: PLAN_TOOL, items: ['a', 'b'], step: 'P1/S2', stage: 'BUILD' } as never)
  const later = (conversation: string, at: string, items: string[]) =>
    JSON.stringify({ version: 1, at, conversation, session: 'demo', step: 'P1/S2', stage: 'BUILD', rules: null, plan: items.map(text => ({ text, state: 'todo' })), wrap: null, interrupted: false })
  // Another chat wrote the file since: this conversation keeps its own state.
  w.files[`${SESS}/.state/demo/turn.json`] = later('conv-2', 't2', ['x'])
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  expect((await $.command.run(cmd('status'))).text).toContain('This turn 0/2')
  // This conversation wrote it later (the shell fallback while the plugin was down): taken.
  w.files[`${SESS}/.state/demo/turn.json`] = later('conv-1', 't3', ['x', 'y', 'z'])
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  expect((await $.command.run(cmd('status'))).text).toContain('This turn 0/3')
})

test('update_plan at a stage whose skill was not loaded gets one warning line; a loaded skill or a subagent call changes that as it should', async ($, on) => {
  world(on, files(PLAN(), DESIGN('BUILD, tests running')))
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  await $.turn.start({ text: 'go', turnId: 't' })
  const plan = (stage: string) => $.tool.call({ tool: PLAN_TOOL, items: ['a'], step: 'P1/S2', stage } as never).then(r => JSON.stringify(r))
  expect(await plan('BUILD')).toContain('BUILD is owned by session-executor, which was not loaded')
  expect(await plan('BUILD')).not.toContain('was not loaded') // once per stage
  await $.tool.call({ tool: 'Skill', skill: 'session-design', agentId: 'a1' } as never) // a subagent's load does not count
  expect(await plan('SPEC')).toContain('SPEC is owned by session-design')
  await $.tool.call({ tool: 'Skill', skill: 'session-debug' } as never)
  expect(await plan('DEBUG')).not.toContain('was not loaded')
  expect(await plan('PLAN')).not.toContain('was not loaded') // planning: session-plan, no warning
})

test('update_plan offers stage PLAN for planning work', async ($, on) => {
  const w = world(on, files(PLAN(), DESIGN('BUILD, tests running')))
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  const stage = (w.tools[0]!.inputSchema.properties as Record<string, { enum?: string[] }>).stage!
  expect(stage.enum).toEqual(['PLAN', 'SPEC', 'BUILD', 'REVIEW', 'DEBUG', 'CLOSE'])
})

test('app list: the Claude app\'s update_plan is copied to agent_turn.py; agent-turn items are then dropped; a subagent is not copied', async ($, on) => {
  const w = world(on, files(PLAN(), DESIGN('BUILD, tests running')))
  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'go', turnId: 't' })
  const items = [{ content: 'write it', status: 'in_progress' }, { content: 'test it', status: 'pending' }]
  await $.tool.call({ tool: 'mcp__ccd_turn__update_plan', items, agentId: 'a1' } as never)
  expect(w.turnArgvs.length).toBe(0)
  // A call with no list change copies nothing and keeps agent-turn's items (phase review).
  await $.tool.call({ tool: 'mcp__ccd_turn__update_plan', intro: 'x' } as never)
  expect(w.turnArgvs.length).toBe(0)
  await $.tool.call({ tool: PLAN_TOOL, items: ['own'] } as never)
  expect(w.turnArgvs.at(-1)).toEqual(['plan', '--session', 'demo', '--', 'own'])
  await $.tool.call({ tool: 'mcp__ccd_turn__update_plan', items, intro: 'x', scope: 'first_task' } as never)
  expect(w.turnArgvs.at(-1)).toEqual(['plan', '--session', 'demo', '--marks', '>.', '--', 'write it', 'test it'])
  const r = await $.tool.call({ tool: PLAN_TOOL, items: ['other'], advance: true, step: 'P1/S2', stage: 'BUILD', event: 'go' } as never)
  expect(w.turnArgvs.at(-1)).toEqual(['plan', '--session', 'demo', '--step', 'P1/S2', '--stage', 'BUILD', '--event', 'go'])
  expect(JSON.stringify(r)).toContain("the app's task list is used here")
  const quiet = await $.tool.call({ tool: PLAN_TOOL, done: [], event: 'done' } as never)
  expect(JSON.stringify(quiet)).not.toContain('were dropped') // an empty list field drops nothing
  await $.tool.call({ tool: 'mcp__ccd_turn__wrap_up', recap: 'Built.', actions: [{ label: 'Push' }] } as never)
  expect(w.turnArgvs.at(-1)).toEqual(['wrap', '--session', 'demo', '--recap=Built.', '--next=Push'])
})
