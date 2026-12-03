// Run: node --test tests/   Spec: docs/specs/spec-item-plan.md §4 (task loop), docs/specs/spec-task-loop.md (stages, roles, gates, fix loop)
// Loads workflows/task-loop.js as text and runs its body with a stubbed `agent` that records every call
// and returns scripted results; no real agent starts. Item state reaches the script as the CLI start state
// (`anthill backlog work <KEY> --start --json`): given as args.state, or relayed by a scripted `preflight` agent.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'

const SRC = readFileSync(new URL('../workflows/task-loop.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
  .replace(/^export const meta = ([\s\S]*?\n}\n)/m, 'const meta = $1')
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor
const body = new AsyncFunction('agent', 'parallel', 'pipeline', 'phase', 'log', 'args', SRC)
const DOC = readFileSync(new URL('../docs/specs/spec-task-loop.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const CHANGELOG = readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const README = readFileSync(new URL('../README.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n')

const KEY = 'ANT-11'
const HANDLE = `task-loop:${KEY}`
const FRAME = 'You are one stage of the Anthill task loop'

// ---------------------------------------------------------------- start-state builder (F-IP-C30, C31)

const SLOT_KEYS = ['instructions', 'requirements', 'research', 'context', 'spec', 'api', 'tests', 'test-report']
const ALL_RECIPES = ['unit', 'http', 'unity-play', 'ui-flow']
const PLACE0 = { mode: '', ok: true, reason: '', branch: '', checkout: '', repo: '' }

// o: filled (slot names), report (none|pass|fail|error|unknown), plan {research,spec,test}, acceptance, stage,
//    acceptanceLines (copied only when given), claimed, before, problems, root, placement {...}, recipes, exists, pathBound
function st(o = {}) {
  const slots = {}
  for (const k of SLOT_KEYS) slots[k] = { filled: false, kind: 'empty', path: '' }
  for (const k of o.filled ?? ['spec', 'context']) slots[k] = { filled: true, kind: 'file', path: `.anthill/backlog/work/${KEY}/${k}.md` }
  const report = o.report ?? 'none'
  slots['test-report'] = report === 'none'
    ? { filled: false, kind: 'empty', path: '', result: 'none' }
    : { filled: true, kind: 'file', path: `.anthill/backlog/work/${KEY}/test-report.md`, result: report }
  return {
    id: KEY, status: 'in-progress', stage: o.stage ?? '', 'claimed-by': HANDLE, verify: '',
    dir: `.anthill/backlog/work/${KEY}`, root: o.root ?? 'E:/r', exists: true,
    slots, problems: o.problems ?? [],
    plan: { research: 'none', spec: 'brief', test: ['build'], ...(o.plan || {}) },
    acceptance: o.acceptance ?? true,
    ...(o.acceptanceLines !== undefined ? { acceptanceLines: o.acceptanceLines } : {}),
    start: {
      claimed: o.claimed ?? true, 'claimed-by-before': o.before ?? '',
      placement: { ...PLACE0, ...(o.placement || {}) },
      bindings: { exists: o.exists ?? true, recipes: o.recipes ?? ALL_RECIPES, 'path-bound': o.pathBound ?? [] },
    },
  }
}
const tested = (o = {}) => st({ ...o, plan: { test: ['unit'], ...(o.plan || {}) } })
// context slot empty: the explore stage runs (F-IP-S01)
const testedE = (o = {}) => tested({ filled: ['spec'], ...o })
const deliverOnly = (o = {}) => tested({ filled: ['context', 'spec', 'api', 'tests', 'test-report'], report: 'pass', ...o })
const bare = (o = {}) => st({ filled: [], plan: { research: '', spec: '', test: [] }, acceptance: false, ...o })
const pre = s => ({ exitCode: 0, stdout: JSON.stringify(s) })

const ok = (extra = {}) => ({ status: 'done', reason: '', summary: 's', ...extra })
const gate = (exitCode = 0) => ({ command: 'build', exitCode, tail: '' })
const ESC = { question: 'q', context: 'c', options: [{ option: 'a', tradeoff: 't' }], recommendation: 'a' }
const PASS = { result: 'pass', summary: 'all green', runs: [{ recipe: 'unit', command: 'RUN-CMD-XYZ', exitCode: 0, passed: 3, failed: 0 }] }
const FAIL = { result: 'fail', summary: 'FAILED-TEST-NAME boom', runs: [{ recipe: 'unit', command: 'RUN-CMD-XYZ', exitCode: 1, passed: 2, failed: 1 }] }
const REVIEW_PASS = { verdict: 'pass', findings: [], summary: '' }
// the lead's plan-stage return (spec-item-plan.md §4.4)
const lead = (o = {}) => ({
  status: 'ok', reason: '', research: 'none', spec: 'brief', test: ['build'],
  decided: [], wroteAcceptance: false, wroteBriefSpec: false, ...o,
})

const defaults = {
  plan: () => lead(),
  research: () => ok(),
  explore: () => ok(),
  spec: () => ok(),
  'review-research': () => REVIEW_PASS,
  'review-spec': () => REVIEW_PASS,
  implement: () => ok({ buildGate: gate(), commits: ['impl1'], branch: '' }),
  'write-tests': () => ok({ compileGate: gate(), files: ['t.spec'], commits: ['tests1'] }),
  'run-tests': () => PASS,
  classify: () => ({ cause: 'product-bug', rationale: 'why', instructions: 'fix it' }),
}

// handlers[stage]: a value, a function(call), or an array consumed per call (last entry repeats).
// handlers.state sets args.state (value or function); without args.state and without a preflight handler a default state is given.
async function run(args, handlers = {}) {
  const calls = []
  const counts = {}
  const h0 = { ...handlers }
  const a = { ...args }
  if ('state' in h0) {
    const s = h0.state
    delete h0.state
    a.state = typeof s === 'function' ? s() : s
  } else if (!('state' in a) && !('preflight' in h0)) {
    a.state = st()
  }
  const agent = async (prompt, opts) => {
    const stage = String(opts.label).split(' ')[0]
    const call = { prompt, opts, stage, n: (counts[stage] = (counts[stage] || 0) + 1) }
    calls.push(call)
    let h = stage in h0 ? h0[stage] : defaults[stage]
    if (Array.isArray(h)) h = h[Math.min(call.n, h.length) - 1]
    return typeof h === 'function' ? h(call) : h
  }
  const result = await body(agent, null, null, () => {}, () => {}, a)
  return { r: result, calls, stages: calls.map(c => c.stage) }
}
const withKey = o => ({ key: KEY, ...o })
const stageCmd = s => [['anthill', 'backlog', 'stage', KEY, s, '--by', HANDLE]]
const blockCmd = reason => [['anthill', 'backlog', 'block', KEY, reason]]
const callOf = (calls, stage, n = 1) => calls.filter(c => c.stage === stage)[n - 1]

// ---------------------------------------------------------------- 1. launch arguments (F-IP-L01..L03, I01)

test('1.1 bad args end the run at once without agents or commands (F-IP-L02)', async () => {
  const bad = [
    {}, { key: '' }, { key: KEY, preset: 'nope' }, { key: KEY, until: 'later' },
    { key: KEY, gates: { spec: 'maybe' } }, { key: KEY, gates: { research: 'x' } },
    { key: KEY, specDepth: 'full' }, { key: KEY, research: 'needed' },
    { key: KEY, state: 'nope' }, { key: KEY, state: 5 }, { key: KEY, state: true },
  ]
  for (const a of bad) {
    const { r, calls } = await run(a, { state: a.state })
    assert.equal(r.outcome, 'blocked', JSON.stringify(a))
    assert.match(r.reason, /^bad args/, JSON.stringify(a))
    assert.equal(r.heldClaim, false)
    assert.deepEqual(r.controllerCommands, [])
    assert.equal(r.agents, 0)
    assert.equal(calls.length, 0)
  }
})

test('1.2 specDepth and research as launch keys name the plan field in the reason (F-IP-L02, F-IP-I01)', async () => {
  for (const k of ['specDepth', 'research']) {
    const { r } = await run({ key: KEY, [k]: 'full' })
    assert.match(r.reason, /^bad args/, k)
    assert.ok(r.reason.includes(k), k)
  }
})

test('1.3 { key } alone is a complete launch (F-IP-L03)', async () => {
  const { r } = await run({ key: KEY })
  assert.equal(r.outcome, 'delivered')
  assert.equal(r.preset, 'build')
})

test('1.4 a state that is not an object is bad args', async () => {
  for (const state of ['x', 5, true, ['a']]) {
    const { r, calls } = await run({ key: KEY, state }, { state })
    assert.equal(r.outcome, 'blocked', JSON.stringify(state))
    assert.match(r.reason, /^bad args/)
    assert.equal(calls.length, 0)
  }
})

test('1.5 presets are shorthand for until and gates (F-IP-L01): build runs to delivery with no review stop', async () => {
  const { r, stages } = await run(withKey(), { state: () => st({ filled: ['spec'], plan: { research: 'needed' } }) })
  assert.equal(r.preset, 'build')
  assert.deepEqual(stages, ['explore', 'research', 'implement'])
  assert.equal(r.outcome, 'delivered')
})

test('1.6 spec preset: until spec, escalate gates: full spec by the spec-writer, then a review stop on spec.md', async () => {
  const { r, stages, calls } = await run(withKey({ preset: 'spec' }), { state: () => st({ filled: [], plan: { spec: 'full' } }) })
  assert.deepEqual(stages, ['explore', 'spec'])
  assert.equal(callOf(calls, 'spec').opts.agentType, 'anthill-claude:loop-thinker')
  assert.equal(callOf(calls, 'spec').opts.model, 'opus')
  assert.equal(r.outcome, 'review')
  assert.equal(r.stage, 'spec-review')
  assert.match(r.reviewFile, /spec\.md$/)
  assert.deepEqual(r.controllerCommands, stageCmd('spec-review'))
})

test('1.7 research preset: research needed runs and stops at research-review', async () => {
  const { r, stages } = await run(withKey({ preset: 'research' }), { state: () => st({ filled: ['context'], plan: { research: 'needed' } }) })
  assert.deepEqual(stages, ['research'])
  assert.equal(r.outcome, 'review')
  assert.equal(r.stage, 'research-review')
  assert.match(r.reviewFile, /research\.md$/)
  assert.deepEqual(r.controllerCommands, stageCmd('research-review'))
})

test('1.8 full preset: agent gates review the research and the spec', async () => {
  const x = await run(withKey({ preset: 'full' }), { state: () => st({ filled: ['context'], plan: { research: 'needed', spec: 'full' } }) })
  assert.deepEqual(x.stages, ['research', 'review-research', 'spec', 'review-spec', 'implement'])
  assert.equal(x.r.outcome, 'delivered')
  const y = await run(withKey({ preset: 'full' }), { state: () => st({ filled: ['context'], plan: { research: 'none', spec: 'full' } }) })
  assert.deepEqual(y.stages, ['spec', 'review-spec', 'implement'])
})

test('1.9 explicit until and gates override the preset defaults', async () => {
  let x = await run(withKey({ until: 'spec' }), { state: () => st({ filled: [], plan: { spec: 'full' } }) })
  assert.equal(x.r.outcome, 'review')
  assert.equal(x.r.stage, 'spec-review')
  x = await run(withKey({ until: 'implement' }))
  assert.equal(x.r.outcome, 'review')
  assert.equal(x.r.stage, 'implement')
  assert.match(x.r.reviewFile, /api\.md$/)
  assert.deepEqual(x.r.controllerCommands, stageCmd('implement'))
  assert.ok(callOf(x.calls, 'implement').prompt.includes('EVIDENCE: no'))
  x = await run(withKey({ gates: { spec: 'escalate' } }), { state: () => st({ filled: [], plan: { spec: 'full' } }) })
  assert.equal(x.r.stage, 'spec-review')
})

// ---------------------------------------------------------------- 2. preflight (F-IP-P01..P05)

test('2.1 with args.state the script runs no preflight agent (F-IP-P01)', async () => {
  const { stages, r } = await run(withKey())
  assert.ok(!stages.includes('preflight'))
  assert.ok(!r.stagesRun.includes('preflight'))
})

test('2.2 without args.state one preflight agent runs first, with the exact command line (F-IP-P02)', async () => {
  const { calls, r } = await run(withKey(), { preflight: () => pre(st()) })
  assert.equal(calls[0].stage, 'preflight')
  assert.equal(calls.filter(c => c.stage === 'preflight').length, 1)
  assert.ok(calls[0].prompt.includes(`anthill backlog work ${KEY} --start --placement current --json`))
  assert.equal(r.outcome, 'delivered')
  assert.equal(r.stagesRun[0], 'preflight')
})

test('2.3 the preflight role is loop-thinker, haiku, low, with an { exitCode, stdout } schema', async () => {
  const { calls } = await run(withKey(), { preflight: () => pre(st()) })
  const c = calls[0]
  assert.equal(c.opts.agentType, 'anthill-claude:loop-thinker')
  assert.equal(c.opts.model, 'haiku')
  assert.equal(c.opts.effort, 'low')
  assert.ok(c.opts.label.endsWith(` ${KEY}`))
  const s = c.opts.schema
  assert.equal(s.properties.exitCode.type, 'integer')
  assert.equal(s.properties.stdout.type, 'string')
  assert.ok(s.required.includes('exitCode') && s.required.includes('stdout'))
})

test('2.4 the script parses stdout with JSON.parse and takes item state from it (F-IP-I05)', async () => {
  const { r, stages } = await run(withKey(), { preflight: () => pre(testedE()) })
  assert.deepEqual(stages, ['preflight', 'explore', 'implement', 'write-tests', 'run-tests'])
  assert.equal(r.path, 'tested')
})

test('2.5 placement flags are built from args.placement (F-IP-P03)', async () => {
  const cmd = async placement => (await run(withKey(placement ? { placement } : {}), { preflight: () => pre(st()) })).calls[0].prompt
  let p = await cmd(undefined)
  assert.match(p, /--start --placement current --json/)
  assert.doesNotMatch(p, /--checkout/)
  p = await cmd({ mode: 'current' })
  assert.match(p, /--placement current/)
  assert.doesNotMatch(p, /--checkout/)
  p = await cmd({ mode: 'current', checkout: 'E:/r/code' })
  assert.match(p, /--placement current/)
  assert.match(p, /--checkout '?E:\/r\/code'?/)
  p = await cmd({ mode: 'branch', name: 'task-loop-ANT-11' })
  assert.match(p, /--placement branch --branch '?task-loop-ANT-11'?/)
  p = await cmd({ mode: 'branch', name: 'task-loop-ANT-11', checkout: 'E:/r/code' })
  assert.match(p, /--placement branch --branch '?task-loop-ANT-11'?/)
  assert.match(p, /--checkout '?E:\/r\/code'?/)
  p = await cmd({ mode: 'worktree', name: 'task-loop-ANT-11', path: 'E:/r/.anthill/worktrees/task-loop-ANT-11' })
  assert.match(p, /--placement worktree --branch '?task-loop-ANT-11'?/)
  assert.match(p, /--worktree '?E:\/r\/\.anthill\/worktrees\/task-loop-ANT-11'?/)
})

test('2.6 a run whose until is research or spec passes no placement flag (F-IP-P03)', async () => {
  for (const until of ['research', 'spec']) {
    const { calls } = await run(withKey({ until, placement: { mode: 'branch', name: 'b1', checkout: 'E:/r/code' } }), { preflight: () => pre(st({ filled: ['context'], plan: { research: 'needed', spec: 'full' } })) })
    assert.doesNotMatch(calls[0].prompt, /--placement|--branch|--checkout|--worktree/, until)
  }
})

test('2.21 an omitted or null placement on an implement-reaching run preflights with --placement current (ANT-49)', async () => {
  for (const a of [withKey(), withKey({ placement: null })]) {
    const { calls } = await run(a, { preflight: () => pre(st()) })
    assert.ok(calls[0].prompt.includes(`anthill backlog work ${KEY} --start --placement current --json`))
  }
})

test('2.22 placement { mode: current, checkout } preflights with --placement current --checkout (ANT-49)', async () => {
  const { calls } = await run(withKey({ placement: { mode: 'current', checkout: 'E:/r/code' } }), { preflight: () => pre(st()) })
  assert.match(calls[0].prompt, /--start --placement current --checkout '?E:\/r\/code'? --json/)
})

test('2.23 an omitted placement with until research or spec passes no placement flag (ANT-49)', async () => {
  for (const until of ['research', 'spec']) {
    const { calls } = await run(withKey({ until }), { preflight: () => pre(st({ filled: ['context'], plan: { research: 'needed', spec: 'full' } })) })
    assert.doesNotMatch(calls[0].prompt, /--placement|--branch|--checkout|--worktree/, until)
    assert.ok(calls[0].prompt.includes(`anthill backlog work ${KEY} --start --json`), until)
  }
})

test('2.24 an omitted placement with start mode branch is not blocked by the mismatch rule (ANT-49)', async () => {
  const { r, calls } = await run(withKey(), { preflight: () => pre(st({ placement: { mode: 'branch', branch: 'task-loop-ANT-11' } })) })
  assert.match(calls[0].prompt, /--placement current/)
  assert.notEqual(r.outcome, 'blocked')
  assert.doesNotMatch(String(r.reason || ''), /placement mismatch/)
})

test('2.7 preflight agent died: blocked, heldClaim false, no controller command (F-IP-P04)', async () => {
  const { r, stages } = await run(withKey(), { preflight: null })
  assert.deepEqual(stages, ['preflight'])
  assert.equal(r.outcome, 'blocked')
  assert.match(r.reason, /^preflight: /)
  assert.equal(r.heldClaim, false)
  assert.deepEqual(r.controllerCommands, [])
})

test('2.8 preflight exit code not 0: blocked, no claim held', async () => {
  const { r, stages } = await run(withKey(), { preflight: { exitCode: 4, stdout: '' } })
  assert.deepEqual(stages, ['preflight'])
  assert.match(r.reason, /^preflight: /)
  assert.match(r.reason, /4/)
  assert.equal(r.heldClaim, false)
  assert.deepEqual(r.controllerCommands, [])
})

test('2.9 stdout that is not JSON: reason preflight: stdout is not JSON', async () => {
  const { r } = await run(withKey(), { preflight: { exitCode: 0, stdout: 'ANT-11 started (not json)' } })
  assert.equal(r.outcome, 'blocked')
  assert.equal(r.reason, 'preflight: stdout is not JSON')
  assert.equal(r.heldClaim, false)
  assert.deepEqual(r.controllerCommands, [])
})

test('2.10 a start state of the wrong shape is blocked, one key missing at a time (F-IP-P04)', async () => {
  const drops = [s => delete s.id, s => delete s.slots, s => delete s.plan, s => delete s.acceptance, s => delete s.start,
    s => delete s.start.claimed, s => delete s.start.placement, s => delete s.start.bindings, s => delete s.slots.spec]
  for (const drop of drops) {
    const s = st()
    drop(s)
    const { r, calls } = await run(withKey(), { preflight: pre(s) })
    assert.equal(r.outcome, 'blocked', String(drop))
    assert.match(r.reason, /^preflight: /, String(drop))
    assert.equal(r.heldClaim, false, String(drop))
    assert.deepEqual(r.controllerCommands, [], String(drop))
    assert.deepEqual(calls.map(c => c.stage), ['preflight'], String(drop))
  }
})

test('2.11 the same shape rule applies to args.state', async () => {
  const s = st()
  delete s.plan
  const { r, calls } = await run(withKey(), { state: s })
  assert.equal(r.outcome, 'blocked')
  assert.match(r.reason, /^preflight: /)
  assert.equal(r.heldClaim, false)
  assert.equal(calls.length, 0)
})

test('2.12 start.claimed false: blocked, reason preflight: not claimed, no claim held', async () => {
  const { r } = await run(withKey(), { state: st({ claimed: false }) })
  assert.equal(r.outcome, 'blocked')
  assert.equal(r.reason, 'preflight: not claimed')
  assert.equal(r.heldClaim, false)
  assert.deepEqual(r.controllerCommands, [])
})

test('2.13 problems non-empty: blocked with the first problem and a block command', async () => {
  const { r, calls } = await run(withKey(), { state: st({ problems: ['spec slot: broken', 'second'] }) })
  assert.equal(r.outcome, 'blocked')
  assert.equal(r.reason, 'work directory: spec slot: broken')
  assert.equal(r.heldClaim, true)
  assert.deepEqual(r.controllerCommands, blockCmd(r.reason))
  assert.equal(calls.length, 0)
})

test('2.14 no bindings file: blocked with a block command', async () => {
  const { r } = await run(withKey(), { state: st({ exists: false }) })
  assert.equal(r.outcome, 'blocked')
  assert.equal(r.reason, 'no .anthill/task-loop/bindings.md')
  assert.equal(r.heldClaim, true)
  assert.deepEqual(r.controllerCommands, blockCmd(r.reason))
})

test('2.15 placement.ok false blocks when the run reaches implement, with the placement reason', async () => {
  const reason = 'placement mismatch: expected want-this, found main'
  const s = () => st({ placement: { mode: 'branch', ok: false, reason, branch: 'want-this' } })
  const { r, stages } = await run(withKey({ placement: { mode: 'branch', name: 'want-this' } }), { state: s })
  assert.equal(r.outcome, 'blocked')
  assert.equal(r.reason, reason)
  assert.deepEqual(r.controllerCommands, blockCmd(reason))
  assert.ok(!stages.includes('implement'))
})

test('2.16 placement problems block only when the run reaches implement', async () => {
  const s = () => st({ filled: ['context'], plan: { spec: 'full' }, placement: { mode: 'branch', ok: false, reason: 'placement mismatch: x', branch: 'b' } })
  const { r } = await run(withKey({ until: 'spec' }), { state: s })
  assert.equal(r.outcome, 'review')
  assert.equal(r.stage, 'spec-review')
})

test('2.17 a placement argument whose mode differs from the start state blocks (F-IP-P04)', async () => {
  const { r, stages } = await run(withKey({ placement: { mode: 'branch', name: 'b1' } }), { state: st({ placement: { mode: 'current', branch: 'b1' } }) })
  assert.equal(r.outcome, 'blocked')
  assert.equal(r.reason, 'placement mismatch: start state has mode current, launch has branch')
  assert.deepEqual(r.controllerCommands, blockCmd(r.reason))
  assert.ok(!stages.includes('implement'))
})

test('2.18 without a placement argument a start state mode is not a mismatch', async () => {
  const { r } = await run(withKey(), { state: st({ placement: { mode: 'branch', branch: 'b1' } }) })
  assert.equal(r.outcome, 'delivered')
})

test('2.19 worktree placement with an empty root blocks: preflight: worktree placement: root not reported', async () => {
  const W = { mode: 'worktree', name: 'task-loop-ANT-11', path: 'E:/r/.anthill/worktrees/task-loop-ANT-11' }
  const s = () => st({ root: '', placement: { mode: 'worktree', branch: W.name, checkout: W.path, repo: 'E:/r/code' } })
  const { r, calls } = await run(withKey({ placement: W }), { state: s })
  assert.equal(r.outcome, 'blocked')
  assert.equal(r.reason, 'preflight: worktree placement: root not reported')
  assert.equal(calls.length, 0)
})

test('2.20 the handle and the recorded claimant come from the start state (F-IP-P05)', async () => {
  let x = await run(withKey(), { state: st({ before: 'supervisor:worker-cli' }) })
  assert.equal(x.r.takenOverFrom, 'supervisor:worker-cli')
  x = await run(withKey(), { state: st({ before: HANDLE }) })
  assert.ok(!x.r.takenOverFrom)
  x = await run(withKey(), { state: st({ before: '' }) })
  assert.ok(!x.r.takenOverFrom)
  for (const c of x.r.controllerCommands) assert.ok(!c.includes('supervisor:worker-cli'))
  assert.ok(x.r.controllerCommands.some(c => c.includes(HANDLE)))
})

// ---------------------------------------------------------------- 3. stage order and skip rules (F-IP-S01..S07, §4.7)

test('3.1 explore runs when the context slot is empty and not otherwise (F-IP-S01)', async () => {
  let x = await run(withKey(), { state: st({ filled: ['spec'] }) })
  assert.ok(x.stages.includes('explore'))
  x = await run(withKey(), { state: st({ filled: ['spec', 'context'] }) })
  assert.ok(!x.stages.includes('explore'))
})

test('3.2 plan stage skipped when every question is resolved and acceptance exists (F-IP-S02)', async () => {
  const { stages } = await run(withKey(), { state: st() })
  assert.ok(!stages.includes('plan'))
})

test('3.3 plan stage runs when exactly one plan field is undecided, after explore', async () => {
  for (const [k, v] of [['research', ''], ['spec', ''], ['test', []]]) {
    const filled = k === 'spec' ? [] : ['spec']
    const { stages } = await run(withKey(), {
      state: st({ filled, plan: { [k]: v } }),
      plan: lead({ spec: 'brief', wroteBriefSpec: true, decided: [k] }),
    })
    assert.ok(stages.includes('plan'), k)
    assert.ok(stages.indexOf('explore') < stages.indexOf('plan'), k)
    assert.ok(stages.indexOf('plan') < stages.indexOf('implement'), k)
  }
})

test('3.4 plan stage runs when acceptance is missing', async () => {
  const { stages, r } = await run(withKey(), { state: st({ acceptance: false }), plan: lead({ wroteAcceptance: true }) })
  assert.ok(stages.includes('plan'))
  assert.equal(r.outcome, 'delivered')
})

test('3.5 a filled slot resolves its question without a decided field (research, spec)', async () => {
  const { stages } = await run(withKey(), { state: st({ filled: ['context', 'spec', 'research'], plan: { research: '', spec: '' } }) })
  assert.ok(!stages.includes('plan'))
  assert.ok(!stages.includes('research'))
  assert.ok(!stages.includes('spec'))
})

test('3.6 a plan field holding a path is decided: no plan stage, no research, no spec run', async () => {
  const { stages } = await run(withKey(), { state: () => { const s = st({ filled: ['context'], plan: { research: 'docs/r.md', spec: 'docs/s.md' } }); for (const k of ['research', 'spec']) s.slots[k] = { filled: true, kind: 'attached', path: `docs/${k}.md` }; return s } })
  assert.deepEqual(stages, ['implement'])
})

test('3.7 the lead role: loop-thinker, sonnet, medium; prompt starts with the frame and names its stage command', async () => {
  const { calls } = await run(withKey(), { state: st({ plan: { research: '' } }), plan: lead({ decided: ['research'] }) })
  const c = callOf(calls, 'plan')
  assert.equal(c.opts.agentType, 'anthill-claude:loop-thinker')
  assert.equal(c.opts.model, 'sonnet')
  assert.equal(c.opts.effort, 'medium')
  assert.ok(c.prompt.startsWith(FRAME))
  assert.ok(c.opts.label.endsWith(` ${KEY}`))
  assert.match(c.prompt, new RegExp(`backlog stage ${KEY} plan --by ${HANDLE}`))
})

test('3.8 the plan prompt names the undecided fields, only those', async () => {
  const { calls } = await run(withKey(), { state: st({ plan: { research: '', spec: 'full', test: ['unit'] }, filled: ['spec'] }), plan: lead({ decided: ['research'] }) })
  const p = callOf(calls, 'plan').prompt
  assert.match(p, /undecided/i)
  assert.match(p, /research/)
})

test('3.9 plan schema: status, reason, research, spec, test, decided, wroteAcceptance, wroteBriefSpec', async () => {
  const { calls } = await run(withKey(), { state: st({ plan: { research: '' } }), plan: lead({ decided: ['research'] }) })
  const s = callOf(calls, 'plan').opts.schema
  for (const k of ['status', 'reason', 'research', 'spec', 'test', 'decided', 'wroteAcceptance', 'wroteBriefSpec']) assert.ok(k in s.properties, k)
  assert.deepEqual([...s.properties.status.enum].sort(), ['blocked', 'escalate', 'ok'])
  assert.equal(s.properties.test.type, 'array')
  assert.equal(s.properties.decided.type, 'array')
})

test('3.10 the lead decision is obeyed: research needed from the lead runs the research stage; none skips it', async () => {
  let x = await run(withKey(), { state: st({ filled: ['context', 'spec'], plan: { research: '' } }), plan: lead({ research: 'needed', decided: ['research'] }) })
  assert.deepEqual(x.stages, ['plan', 'research'])
  assert.equal(x.r.outcome, 'review')
  assert.equal(x.r.stage, 'research-review')
  x = await run(withKey({ gates: { research: 'none' } }), { state: st({ filled: ['context', 'spec'], plan: { research: '' } }), plan: lead({ research: 'needed', decided: ['research'] }) })
  assert.deepEqual(x.stages, ['plan', 'research', 'implement'])
  x = await run(withKey(), { state: st({ filled: ['context', 'spec'], plan: { research: '' } }), plan: lead({ research: 'none', decided: ['research'] }) })
  assert.deepEqual(x.stages, ['plan', 'implement'])
})

test('3.11 the lead test decision picks the path (F-IP-I06)', async () => {
  const { r, stages } = await run(withKey(), { state: st({ plan: { test: [] } }), plan: lead({ test: ['unit'], decided: ['test'] }) })
  assert.equal(r.path, 'tested')
  assert.ok(stages.includes('write-tests') && stages.includes('run-tests'))
})

test('3.12 a decided plan field is never overwritten from the lead return (F-IP-I02)', async () => {
  const { r, stages } = await run(withKey(), {
    state: st({ plan: { research: 'none', test: [] } }),
    plan: lead({ research: 'needed', test: ['build'], decided: ['test'] }),
  })
  assert.ok(!stages.includes('research'))
  assert.equal(r.plan.research, 'none')
  assert.deepEqual(r.plan.decidedByRun, ['test'])
})

test('3.13 the return carries plan { research, spec, test, decidedByRun } (F-IP-S07)', async () => {
  let x = await run(withKey(), { state: st({ plan: { research: 'none', spec: 'brief', test: ['unit'] } }) })
  assert.deepEqual(x.r.plan, { research: 'none', spec: 'brief', test: ['unit'], decidedByRun: [] })
  x = await run(withKey(), { state: bare(), plan: lead({ research: 'none', spec: 'brief', test: ['build'], decided: ['research', 'spec', 'test'], wroteAcceptance: true, wroteBriefSpec: true }) })
  assert.deepEqual(x.r.plan, { research: 'none', spec: 'brief', test: ['build'], decidedByRun: ['research', 'spec', 'test'] })
})

test('3.14 the plan return is present on blocked runs too', async () => {
  const { r } = await run(withKey(), { state: st({ problems: ['p'] }) })
  assert.ok('plan' in r)
})

test('3.15 lead blocked: the run ends blocked with plan: <reason>, claim held', async () => {
  const { r, stages } = await run(withKey(), { state: st({ acceptance: false }), plan: lead({ status: 'blocked', reason: 'not actionable: no change named' }) })
  assert.equal(r.outcome, 'blocked')
  assert.equal(r.reason, 'plan: not actionable: no change named')
  assert.equal(r.heldClaim, true)
  assert.deepEqual(r.controllerCommands, blockCmd(r.reason))
  assert.ok(!stages.includes('implement'))
})

test('3.16 lead escalate: the run ends escalated with the lead escalation', async () => {
  const { r } = await run(withKey(), { state: st({ plan: { research: '' } }), plan: lead({ status: 'escalate', escalation: ESC }) })
  assert.equal(r.outcome, 'escalate')
  assert.equal(r.stage, 'escalated')
  assert.deepEqual(r.escalation, ESC)
  assert.deepEqual(r.controllerCommands, stageCmd('escalated'))
})

test('3.17 lead died: blocked with plan: agent died', async () => {
  const { r } = await run(withKey(), { state: st({ plan: { research: '' } }), plan: null })
  assert.equal(r.outcome, 'blocked')
  assert.equal(r.reason, 'plan: agent died')
  assert.equal(r.heldClaim, true)
  assert.deepEqual(r.controllerCommands, blockCmd(r.reason))
})

test('3.18 a field the lead left undecided blocks: plan: <field> still undecided', async () => {
  const { r } = await run(withKey(), { state: st({ plan: { test: [] } }), plan: lead({ test: [], decided: [] }) })
  assert.equal(r.outcome, 'blocked')
  assert.equal(r.reason, 'plan: test still undecided')
  assert.deepEqual(r.controllerCommands, blockCmd(r.reason))
})

test('3.19 the lead contract: no --force, no --clear, not actionable, plan verb, four plan-entry labels', async () => {
  const { calls } = await run(withKey(), { state: st({ plan: { research: '' } }), plan: lead({ decided: ['research'] }) })
  const p = callOf(calls, 'plan').prompt
  assert.match(p, /anthill backlog plan/)
  assert.match(p, /--force/)
  assert.match(p, /--clear/)
  assert.match(p, /not actionable/)
  for (const l of ['Approach:', 'Look at:', 'Validation:', 'Open questions:']) assert.ok(p.includes(l), l)
  assert.match(p, /plan-entry\.md/)
})

test('3.20 the lead contract drafts acceptance only when missing: acceptance-draft.md', async () => {
  const withAcc = await run(withKey(), { state: st({ plan: { research: '' } }), plan: lead({ decided: ['research'] }) })
  const without = await run(withKey(), { state: st({ plan: { research: '' }, acceptance: false }), plan: lead({ decided: ['research'], wroteAcceptance: true }) })
  assert.match(callOf(without.calls, 'plan').prompt, /acceptance-draft\.md/)
  assert.match(callOf(without.calls, 'plan').prompt, /missing/i)
  assert.doesNotMatch(callOf(withAcc.calls, 'plan').prompt, /Acceptance is missing/i)
})

// brief spec inside the plan call (§4.4) and as its own call (F-IP-S05)

test('3.21 brief spec in the plan call: asked conditionally when the spec slot is empty and research is not needed', async () => {
  const { calls, stages } = await run(withKey(), {
    state: st({ filled: ['context'], plan: { research: '', spec: '', test: ['build'] } }),
    plan: lead({ research: 'none', spec: 'brief', decided: ['research', 'spec'], wroteBriefSpec: true }),
  })
  assert.match(callOf(calls, 'plan').prompt, /write the brief spec if you decide/i)
  assert.deepEqual(stages, ['plan', 'implement'])
})

test('3.22 the brief spec is not part of the plan call when research is already needed, or until is research', async () => {
  let x = await run(withKey(), { state: st({ filled: ['context'], plan: { research: 'needed', spec: '', test: [] } }), plan: lead({ research: 'needed', spec: 'full', test: ['build'], decided: ['spec', 'test'] }) })
  assert.doesNotMatch(callOf(x.calls, 'plan').prompt, /write the brief spec if you decide/i)
  x = await run(withKey({ until: 'research' }), { state: st({ filled: ['context'], plan: { research: '', spec: '', test: [] } }), plan: lead({ research: 'needed', spec: 'full', test: ['build'], decided: ['research', 'spec', 'test'] }) })
  assert.doesNotMatch(callOf(x.calls, 'plan').prompt, /write the brief spec if you decide/i)
})

test('3.23 a brief spec the lead did not write in the plan call gets one separate lead call', async () => {
  const { stages, calls } = await run(withKey(), {
    state: st({ filled: ['context'], plan: { research: '', spec: '' } }),
    plan: lead({ research: 'none', spec: 'brief', decided: ['research', 'spec'], wroteBriefSpec: false }),
  })
  assert.deepEqual(stages, ['plan', 'spec', 'implement'])
  assert.equal(callOf(calls, 'spec').opts.agentType, 'anthill-claude:loop-thinker')
  assert.equal(callOf(calls, 'spec').opts.model, 'sonnet')
})

test('3.24 decided brief with an empty spec slot: the spec stage is the lead; decided full: the spec-writer', async () => {
  let x = await run(withKey(), { state: st({ filled: ['context'], plan: { spec: 'brief' } }) })
  assert.deepEqual(x.stages, ['spec', 'implement'])
  assert.equal(callOf(x.calls, 'spec').opts.model, 'sonnet')
  x = await run(withKey(), { state: st({ filled: ['context'], plan: { spec: 'full' } }) })
  assert.deepEqual(x.stages, ['spec', 'implement'])
  assert.equal(callOf(x.calls, 'spec').opts.model, 'opus')
})

test('3.25 a lead that decides full (research present or requirements filled) leads to the spec-writer', async () => {
  const { calls } = await run(withKey(), {
    state: st({ filled: ['context', 'requirements'], plan: { research: 'none', spec: '' } }),
    plan: lead({ spec: 'full', decided: ['spec'] }),
  })
  assert.equal(callOf(calls, 'spec').opts.model, 'opus')
})

test('3.26 a filled spec slot is used as is for brief and full', async () => {
  for (const spec of ['brief', 'full']) {
    const { stages } = await run(withKey(), { state: st({ plan: { spec } }) })
    assert.ok(!stages.includes('spec'), spec)
  }
})

test('3.27 research stage: runs when needed and the slot is empty; not when the slot is filled (F-IP-S04)', async () => {
  let x = await run(withKey(), { state: st({ plan: { research: 'needed' } }) })
  assert.ok(x.stages.includes('research'))
  assert.ok(x.stages.indexOf('research') < x.stages.indexOf('implement'))
  assert.equal(callOf(x.calls, 'research').opts.model, 'opus')
  assert.equal(callOf(x.calls, 'research').opts.agentType, 'anthill-claude:loop-researcher')
  x = await run(withKey(), { state: st({ filled: ['context', 'spec', 'research'], plan: { research: 'needed' } }) })
  assert.ok(!x.stages.includes('research'))
})

test('3.28 until research with research none ends blocked (F-IP-S04)', async () => {
  const { r, stages } = await run(withKey({ until: 'research' }), { state: st({ filled: ['context'], plan: { research: 'none' } }) })
  assert.equal(r.outcome, 'blocked')
  assert.equal(r.reason, "until research: the item's plan says research none")
  assert.deepEqual(r.controllerCommands, blockCmd(r.reason))
  assert.ok(!stages.includes('implement'))
})

test('3.29 a tested mode without a recipe blocks before any later stage (F-IP-S03)', async () => {
  const { r, stages } = await run(withKey(), { state: st({ plan: { test: ['http', 'unit'] }, recipes: ['unit'] }) })
  assert.equal(r.outcome, 'blocked')
  assert.equal(r.reason, 'no test recipe for mode http')
  assert.deepEqual(r.controllerCommands, blockCmd(r.reason))
  assert.ok(!stages.includes('implement'))
})

test('3.30 the recipe check follows the lead decision (F-IP-S03)', async () => {
  const { r, stages } = await run(withKey(), { state: st({ plan: { test: [] }, recipes: ['unit'] }), plan: lead({ test: ['ui-flow'], decided: ['test'] }) })
  assert.equal(r.outcome, 'blocked')
  assert.equal(r.reason, 'no test recipe for mode ui-flow')
  assert.ok(!stages.includes('implement'))
})

test('3.31 untested modes need no recipe', async () => {
  for (const m of ['none', 'build', 'manual']) {
    const { r } = await run(withKey(), { state: st({ plan: { test: [m] }, recipes: [] }) })
    assert.equal(r.outcome, 'delivered', m)
  }
})

const W = { mode: 'worktree', name: 'task-loop-ANT-11', path: 'E:/r/.anthill/worktrees/task-loop-ANT-11' }
const wtState = (o = {}) => () => st({ root: 'E:/r', placement: { mode: 'worktree', branch: W.name, checkout: W.path, repo: 'E:/r/code' }, ...o })

test('3.32 worktree placement with a path-bound build gate blocks (F-IP-S03)', async () => {
  const { r, stages } = await run(withKey({ placement: W }), { state: wtState({ pathBound: [{ section: 'build-gate', value: 'E:/proj' }] }) })
  assert.equal(r.outcome, 'blocked')
  assert.equal(r.reason, 'worktree placement: build-gate is path-bound: E:/proj')
  assert.deepEqual(r.controllerCommands, blockCmd(r.reason))
  assert.ok(!stages.includes('implement'))
})

test('3.33 worktree placement, tested path: a path-bound test-compile-gate or the recipe of a tested mode blocks', async () => {
  for (const section of ['test-compile-gate', 'recipe:unit']) {
    const { r } = await run(withKey({ placement: W }), { state: wtState({ plan: { test: ['unit'] }, pathBound: [{ section, value: 'the Editor' }] }) })
    assert.equal(r.outcome, 'blocked', section)
    assert.equal(r.reason, `worktree placement: ${section} is path-bound: the Editor`, section)
  }
})

test('3.34 worktree placement: path-bound test sections do not block the trivial path or another mode recipe', async () => {
  let x = await run(withKey({ placement: W }), { state: wtState({ pathBound: [{ section: 'test-compile-gate', value: 'v' }, { section: 'recipe:unit', value: 'v' }] }) })
  assert.equal(x.r.outcome, 'delivered')
  x = await run(withKey({ placement: W }), { state: wtState({ plan: { test: ['unit'] }, pathBound: [{ section: 'recipe:unity-play', value: 'v' }] }) })
  assert.equal(x.r.outcome, 'delivered')
})

test('3.35 path-bound entries do not block outside worktree placement', async () => {
  const { r } = await run(withKey(), { state: st({ plan: { test: ['unit'] }, pathBound: [{ section: 'build-gate', value: 'v' }] }) })
  assert.equal(r.outcome, 'delivered')
})

test('3.36 agent counts per situation (§4.7)', async () => {
  // plan decided, spec attached, context filled, trivial path: implementer only
  let x = await run(withKey(), { state: st({ filled: ['context', 'spec'] }) })
  assert.equal(x.r.agents, 1)
  // plan decided, spec attached, tested path: explorer, implementer, test-writer, test-runner
  x = await run(withKey(), { state: tested({ filled: ['spec'] }) })
  assert.deepEqual(x.stages, ['explore', 'implement', 'write-tests', 'run-tests'])
  assert.equal(x.r.agents, 4)
  // plan decided as brief, trivial path: explorer, lead (brief spec), implementer
  x = await run(withKey(), { state: st({ filled: [], plan: { spec: 'brief' } }) })
  assert.deepEqual(x.stages, ['explore', 'spec', 'implement'])
  assert.equal(x.r.agents, 3)
  // bare item, key-only launch, trivial path: preflight, explorer, lead (plan + brief spec), implementer
  x = await run(withKey(), { preflight: () => pre(bare()), plan: lead({ decided: ['research', 'spec', 'test'], wroteAcceptance: true, wroteBriefSpec: true }) })
  assert.deepEqual(x.stages, ['preflight', 'explore', 'plan', 'implement'])
  assert.equal(x.r.agents, 4)
  assert.equal(x.r.outcome, 'delivered')
})

test('3.37 a relaunch of an item whose plan is decided starts no lead for planning', async () => {
  const { stages } = await run(withKey(), { state: st({ stage: 'implement' }) })
  assert.ok(!stages.includes('plan'))
})

// ---------------------------------------------------------------- 4. discovered research is reviewed (F-IP-L04)

const discovered = { state: () => st({ filled: ['context', 'spec'], plan: { research: '' } }), plan: lead({ research: 'needed', decided: ['research'] }) }

test('4.1 lead decides research needed and the launch gave no gates.research: the run ends at research-review after the researcher', async () => {
  const { r, stages } = await run(withKey(), discovered)
  assert.deepEqual(stages, ['plan', 'research'])
  assert.equal(r.outcome, 'review')
  assert.equal(r.stage, 'research-review')
  assert.match(r.reviewFile, /research\.md$/)
  assert.deepEqual(r.controllerCommands, stageCmd('research-review'))
})

test('4.2 a preset default for the research gate does not count as the launch naming it', async () => {
  const { r, stages } = await run(withKey({ preset: 'build' }), discovered)
  assert.equal(r.stage, 'research-review')
  assert.deepEqual(stages, ['plan', 'research'])
})

test('4.3 a launch that names gates.research gets that value', async () => {
  let x = await run(withKey({ gates: { research: 'none' } }), discovered)
  assert.deepEqual(x.stages, ['plan', 'research', 'implement'])
  assert.equal(x.r.outcome, 'delivered')
  x = await run(withKey({ gates: { research: 'agent' } }), discovered)
  assert.deepEqual(x.stages, ['plan', 'research', 'review-research', 'implement'])
  assert.equal(x.r.outcome, 'delivered')
})

test('4.4 research already decided needed before the run: the gate is the launch gate (none under build)', async () => {
  const { r, stages } = await run(withKey(), { state: st({ filled: ['context', 'spec'], plan: { research: 'needed' } }) })
  assert.deepEqual(stages, ['research', 'implement'])
  assert.equal(r.outcome, 'delivered')
})

test('4.5 research gate escalate from the launch reviews after the researcher', async () => {
  const { r, stages } = await run(withKey({ gates: { research: 'escalate' } }), { state: st({ filled: ['context', 'spec'], plan: { research: 'needed' } }) })
  assert.deepEqual(stages, ['research'])
  assert.equal(r.stage, 'research-review')
})

// ---------------------------------------------------------------- 5. slots, resume (F-IP-R01..R05)

test('5.1 api slot filled on the trivial path: no implement from scratch; an implementer RESUME call re-checks and the controller delivers', async () => {
  const { r, calls, stages } = await run(withKey(), { state: st({ filled: ['context', 'spec', 'api'] }) })
  assert.deepEqual(stages, ['implement'])
  assert.equal(calls[0].opts.agentType, 'anthill-claude:loop-coder')
  assert.ok(calls[0].prompt.includes('RESUME'))
  assert.equal(r.outcome, 'delivered')
  assert.equal(r.deliveredBy, 'implementer')
})

test('5.2 tested path: a filled tests slot skips write-tests', async () => {
  const { stages } = await run(withKey(), { state: tested({ filled: ['context', 'spec', 'api', 'tests'] }) })
  assert.deepEqual(stages, ['run-tests'])
})

test('5.3 test-report slot empty: run-tests runs (F-IP-R02)', async () => {
  const { stages } = await run(withKey(), { state: tested({ filled: ['context', 'spec', 'api', 'tests'], report: 'none' }) })
  assert.deepEqual(stages, ['run-tests'])
})

test('5.4 Result: pass delivers from the stored report (F-IP-R02)', async () => {
  const { r, calls, stages } = await run(withKey(), { state: deliverOnly })
  assert.deepEqual(stages, ['run-tests'])
  assert.ok(calls[0].prompt.includes('MODE: from-report'))
  assert.equal(r.outcome, 'delivered')
  assert.equal(r.deliveredBy, 'test-runner')
})

test('5.5 Result: fail classifies the failure, then the fix loop, with no runner call first (F-IP-R02)', async () => {
  const { stages } = await run(withKey(), { state: deliverOnly({ report: 'fail' }), 'run-tests': () => PASS })
  assert.deepEqual(stages, ['classify', 'implement', 'run-tests'])
})

test('5.6 Result: error runs the tests; the earlier run could not execute (F-IP-R02)', async () => {
  const { r, stages, calls } = await run(withKey(), { state: deliverOnly({ report: 'error' }) })
  assert.deepEqual(stages, ['run-tests'])
  assert.ok(!calls[0].prompt.includes('MODE: from-report'))
  assert.equal(r.outcome, 'delivered')
})

test('5.7 an unparseable result (unknown) reads as error: run-tests runs (F-IP-P05, R02)', async () => {
  const { stages, calls } = await run(withKey(), { state: deliverOnly({ report: 'unknown' }) })
  assert.deepEqual(stages, ['run-tests'])
  assert.ok(!calls[0].prompt.includes('MODE: from-report'))
})

test('5.8 a run that stops mid-flight leaves a resumable state: a recorded stage does not block a relaunch (F-IP-R05)', async () => {
  const { r } = await run(withKey(), { state: st({ stage: 'write-tests', filled: ['context', 'spec', 'api'] }) })
  assert.equal(r.outcome, 'delivered')
})

test('5.9 implementer contract starts from git: git log --oneline --grep for the key (F-IP-R03)', async () => {
  const { calls } = await run(withKey())
  const p = callOf(calls, 'implement').prompt
  assert.ok(p.includes(`git log --oneline --grep '^${KEY}:'`) || p.includes("git log --oneline --grep '^<KEY>:'"))
  assert.match(p, /already done/i)
})

test('5.10 the test-runner contract copies Cases, Files and Recipe into a Tests section of evidence.md (F-IP-E01)', async () => {
  const { calls } = await run(withKey(), { state: tested() })
  const p = callOf(calls, 'run-tests').prompt
  assert.ok(p.includes('## Tests (test-writer, tests.md)'))
  assert.match(p, /Cases/)
  assert.match(p, /Files/)
  assert.match(p, /Recipe/)
  assert.match(p, /verbatim/i)
  assert.match(p, /## Compile gate/)
})

test('5.11 the frame carries no plan exception on the first-command line', async () => {
  const { calls } = await run(withKey(), { state: tested() })
  for (const c of calls) assert.doesNotMatch(c.prompt, /the lead at plan|except the plan/i, c.stage)
})

// ---------------------------------------------------------------- 6. trivial vs tested

test('6.1 trivial modes (none, build, manual) deliver by the implementer with the build gate as evidence', async () => {
  for (const m of ['none', 'build', 'manual']) {
    const { r, calls, stages } = await run(withKey(), { state: st({ plan: { test: [m] } }) })
    assert.equal(r.path, 'trivial', m)
    assert.deepEqual(stages, ['implement'], m)
    assert.ok(callOf(calls, 'implement').prompt.includes('EVIDENCE: yes'), m)
    assert.equal(r.deliveredBy, 'implementer')
    assert.equal(r.evidence.build.by, 'implementer')
    assert.equal(r.evidence.build.exitCode, 0)
    assert.equal(r.evidence.tests, undefined)
  }
})

test('6.2 each tested mode takes the tested path; the implementer supplies no evidence; a runner pass is delivered by the controller', async () => {
  for (const m of ALL_RECIPES) {
    const { r, calls, stages } = await run(withKey(), { state: st({ filled: ['spec'], plan: { test: [m] } }) })
    assert.equal(r.path, 'tested', m)
    assert.deepEqual(stages, ['explore', 'implement', 'write-tests', 'run-tests'], m)
    assert.ok(callOf(calls, 'implement').prompt.includes('EVIDENCE: no'), m)
    assert.ok(callOf(calls, 'run-tests').prompt.includes('MODE: on-pass'), m)
    assert.equal(r.deliveredBy, 'test-runner')
    assert.equal(r.agents, 4)
    assert.equal(r.fixRounds, 0)
    assert.equal(r.evidence.tests.by, 'test-runner')
    assert.equal(r.evidence.tests.result, 'pass')
    assert.equal(r.evidence.compile.by, 'test-writer')
    assert.equal(r.evidence.build.by, 'implementer')
  }
})

test('6.3 a mix of a tested and an untested mode is on the tested path', async () => {
  const { r } = await run(withKey(), { state: st({ plan: { test: ['manual', 'http'] } }) })
  assert.equal(r.path, 'tested')
})

test('6.4 a ui-flow item runs the test-runner on loop-frontend-tester; other tested modes use loop-coder', async () => {
  let x = await run(withKey(), { state: st({ plan: { test: ['ui-flow'] } }) })
  assert.equal(callOf(x.calls, 'run-tests').opts.agentType, 'anthill-claude:loop-frontend-tester')
  assert.equal(callOf(x.calls, 'implement').opts.agentType, 'anthill-claude:loop-coder')
  x = await run(withKey(), { state: st({ plan: { test: ['unit', 'ui-flow'] } }) })
  assert.equal(callOf(x.calls, 'run-tests').opts.agentType, 'anthill-claude:loop-frontend-tester')
  x = await run(withKey(), { state: st({ plan: { test: ['http'] } }) })
  assert.equal(callOf(x.calls, 'run-tests').opts.agentType, 'anthill-claude:loop-coder')
})

// ---------------------------------------------------------------- 7. gates

test('7.1 gate none: no reviewer is called', async () => {
  const { stages } = await run(withKey({ preset: 'full', gates: { research: 'none', spec: 'none' } }), { state: st({ filled: ['context'], plan: { research: 'needed', spec: 'full' } }) })
  assert.ok(!stages.some(s => s.startsWith('review')))
})

test('7.2 gate escalate on spec: review stop spec-review after the spec stage', async () => {
  const { r, stages } = await run(withKey({ gates: { spec: 'escalate' } }), { state: st({ filled: ['context'], plan: { spec: 'full' } }) })
  assert.deepEqual(stages, ['spec'])
  assert.equal(r.stage, 'spec-review')
})

test('7.3 gate agent: revise runs the producer once more with the findings, with no second review', async () => {
  const { r, stages, calls } = await run(withKey({ preset: 'full' }), {
    state: st({ filled: ['context'], plan: { spec: 'full' } }),
    'review-spec': { verdict: 'revise', findings: [{ issue: 'ISSUE-MARK', fix: 'FIX-MARK' }], summary: '' },
  })
  assert.deepEqual(stages, ['spec', 'review-spec', 'spec', 'implement'])
  assert.ok(calls[2].prompt.includes('REVISION:'))
  assert.ok(calls[2].prompt.includes('ISSUE-MARK'))
  assert.equal(r.outcome, 'delivered')
})

test('7.4 gate agent: a reviewed brief spec is revised by the lead', async () => {
  const { calls } = await run(withKey({ gates: { spec: 'agent' } }), {
    state: st({ filled: ['context'], plan: { spec: 'brief' } }),
    'review-spec': { verdict: 'revise', findings: [{ issue: 'i', fix: 'f' }], summary: '' },
  })
  assert.equal(calls.find(c => c.prompt.includes('REVISION:')).opts.model, 'sonnet')
})

test('7.5 gate agent: escalate verdict ends the run with the reviewer escalation', async () => {
  const { r, stages } = await run(withKey({ preset: 'full' }), { state: st({ filled: ['context'], plan: { spec: 'full' } }), 'review-spec': { verdict: 'escalate', findings: [], summary: '', escalation: ESC } })
  assert.equal(stages.at(-1), 'review-spec')
  assert.equal(r.outcome, 'escalate')
  assert.deepEqual(r.escalation, ESC)
  assert.deepEqual(r.controllerCommands, stageCmd('escalated'))
})

test('7.6 gate agent: a reviewer that died is a hard stop', async () => {
  const { r } = await run(withKey({ preset: 'full' }), { state: st({ filled: ['context'], plan: { spec: 'full' } }), 'review-spec': null })
  assert.equal(r.outcome, 'blocked')
  assert.equal(r.controllerCommands[0][2], 'block')
})

test('7.7 gates apply only to this launch: a spec filled before launch is not reviewed', async () => {
  const { stages } = await run(withKey({ preset: 'full' }), { state: st({ filled: ['spec', 'context'], plan: { spec: 'full' } }) })
  assert.ok(!stages.includes('review-spec'))
})

test('7.8 gates apply when the recorded stage names the stage', async () => {
  const { r } = await run(withKey({ preset: 'spec' }), { state: st({ stage: 'spec', filled: ['spec', 'context'], plan: { spec: 'full' } }) })
  assert.equal(r.outcome, 'review')
  assert.equal(r.stage, 'spec-review')
})

test('7.9 a recorded <stage>-review means the controller reviewed it: the gate counts as passed', async () => {
  const { r, stages } = await run(withKey({ preset: 'full' }), { state: st({ stage: 'spec-review', filled: ['spec', 'context'], plan: { spec: 'full' } }) })
  assert.ok(!stages.includes('review-spec'))
  assert.equal(r.outcome, 'delivered')
  const res = await run(withKey({ preset: 'research' }), { state: st({ stage: 'research-review', filled: ['research', 'context'], plan: { research: 'needed' } }) })
  assert.ok(!res.stages.includes('review-research'))
})

// ---------------------------------------------------------------- 8. fix loop

const failThenPass = { 'run-tests': c => (c.n === 1 ? { ...FAIL } : { ...PASS }) }

test('8.1 product-bug: the implementer fixes (no delivery, no test commands), the runner re-runs and delivers', async () => {
  const { r, calls, stages } = await run(withKey(), { state: () => testedE(), ...failThenPass })
  assert.deepEqual(stages, ['explore', 'implement', 'write-tests', 'run-tests', 'classify', 'implement', 'run-tests'])
  const fix = calls[5]
  assert.ok(fix.prompt.includes('FIX ROUND 1'))
  assert.ok(fix.prompt.includes('EVIDENCE: no'))
  assert.ok(!fix.prompt.includes('RUN-CMD-XYZ'))
  assert.equal(fix.opts.agentType, 'anthill-claude:loop-coder')
  assert.equal(r.fixRounds, 1)
  assert.equal(r.outcome, 'delivered')
  assert.equal(r.deliveredBy, 'test-runner')
  assert.equal(r.agents, 7)
})

test('8.2 test-bug: the test-writer fixes, then the runner re-runs', async () => {
  const { r, calls, stages } = await run(withKey(), { state: tested, ...failThenPass, classify: { cause: 'test-bug', rationale: 'r', instructions: 'i' } })
  assert.deepEqual(stages.slice(-3), ['classify', 'write-tests', 'run-tests'])
  assert.ok(calls.find(c => c.stage === 'write-tests' && c.n === 2).prompt.includes('FIX ROUND 1'))
  assert.equal(r.fixRounds, 1)
  assert.equal(r.outcome, 'delivered')
})

test('8.3 environment ends the run blocked with a block command carrying the reason', async () => {
  const { r } = await run(withKey(), { state: tested, 'run-tests': FAIL, classify: { cause: 'environment', rationale: 'server down', instructions: '' } })
  assert.equal(r.outcome, 'blocked')
  assert.match(r.reason, /^run-tests environment: server down/)
  assert.deepEqual(r.controllerCommands, blockCmd(r.reason))
  assert.equal(r.fixRounds, 0)
})

test('8.4 unclear ends the run with an escalation', async () => {
  const { r } = await run(withKey(), { state: tested, 'run-tests': FAIL, classify: { cause: 'unclear', rationale: 'dunno', instructions: '' } })
  assert.equal(r.outcome, 'escalate')
  assert.equal(r.stage, 'escalated')
  assert.ok(r.escalation.question)
  assert.deepEqual(r.controllerCommands, stageCmd('escalated'))
})

test('8.5 a classifier that died is a hard stop', async () => {
  const { r } = await run(withKey(), { state: tested, 'run-tests': FAIL, classify: null })
  assert.equal(r.outcome, 'blocked')
  assert.equal(r.controllerCommands[0][2], 'block')
})

test('8.6 at most 2 fix rounds: the third failing report escalates', async () => {
  const { r, stages } = await run(withKey(), { state: tested, 'run-tests': FAIL })
  assert.equal(r.fixRounds, 2)
  assert.equal(stages.filter(s => s === 'classify').length, 2)
  assert.equal(stages.filter(s => s === 'run-tests').length, 3)
  assert.equal(r.outcome, 'escalate')
  assert.equal(r.deliveredBy, null)
})

test('8.7 a fix that passes in round 2 delivers with fixRounds 2', async () => {
  const { r } = await run(withKey(), { state: tested, 'run-tests': c => (c.n < 3 ? FAIL : { ...PASS }) })
  assert.equal(r.fixRounds, 2)
  assert.equal(r.outcome, 'delivered')
})

test('8.8 F-TL-F06: the classify and test-writer prompts state the tests.md ownership rule', async () => {
  const { calls } = await run(withKey(), { state: tested, ...failThenPass, classify: { cause: 'test-bug', rationale: 'r', instructions: 'i' } })
  const cl = callOf(calls, 'classify')
  assert.match(cl.prompt, /tests\.md/)
  assert.match(cl.prompt, /environment/)
  assert.match(callOf(calls, 'write-tests').prompt, /tests\.md/)
  assert.match(callOf(calls, 'write-tests').prompt, /weaken|did not write/i)
})

test('8.9 the implementer role carries the no-test rule', async () => {
  const { calls } = await run(withKey())
  assert.match(callOf(calls, 'implement').prompt, /run any test|test suite|test recipe/i)
})

// ---------------------------------------------------------------- 9. hard stops

test('9.1 stage agents: died, blocked and escalate are hard stops with the right reason and command', async () => {
  const cases = [
    ['research', { preset: 'research' }, st({ filled: ['context'], plan: { research: 'needed' } })],
    ['explore', {}, st({ filled: ['spec'] })],
    ['spec', {}, st({ filled: ['context'], plan: { spec: 'full' } })],
    ['implement', {}, st()],
    ['write-tests', {}, tested()],
  ]
  const full = { buildGate: gate(), commits: [], compileGate: gate(), files: [] }
  for (const [stage, extra, s] of cases) {
    let x = await run(withKey(extra), { state: () => structuredClone(s), [stage]: null })
    assert.equal(x.r.outcome, 'blocked', stage)
    assert.equal(x.r.reason, `${stage}: agent died`, stage)
    assert.deepEqual(x.r.controllerCommands, blockCmd(`${stage}: agent died`), stage)
    assert.equal(x.r.heldClaim, true, stage)
    x = await run(withKey(extra), { state: () => structuredClone(s), [stage]: { status: 'blocked', reason: 'REASON', summary: '', ...full } })
    assert.equal(x.r.reason, `${stage}: REASON`, stage)
    x = await run(withKey(extra), { state: () => structuredClone(s), [stage]: { status: 'escalate', reason: '', summary: '', escalation: ESC, ...full } })
    assert.equal(x.r.outcome, 'escalate', stage)
    assert.deepEqual(x.r.escalation, ESC, stage)
    assert.deepEqual(x.r.controllerCommands, stageCmd('escalated'), stage)
  }
})

test('9.2 run-tests agent died is a hard stop', async () => {
  const { r } = await run(withKey(), { state: tested, 'run-tests': null })
  assert.equal(r.outcome, 'blocked')
  assert.equal(r.reason, 'run-tests: agent died')
})

// ---------------------------------------------------------------- 10. return shape

const SHAPE = ['outcome', 'key', 'preset', 'stage', 'path', 'plan', 'stagesRun', 'agents', 'fixRounds', 'deliveredBy',
  'evidence', 'commits', 'followups', 'controllerCommands', 'heldClaim', 'takenOverFrom', 'workDir']
const EVIDENCE_FILE = `.anthill/backlog/work/${KEY}/evidence.md`
const isDeliverCmd = c => c[2] === 'deliver' || (c[2] === 'stage' && c[4] === 'deliver')

function assertDeliverCommands(cmds, label) {
  assert.equal(cmds.length, 2, label)
  assert.deepEqual(cmds[0].slice(0, 5), ['anthill', 'backlog', 'stage', KEY, 'deliver'], label)
  assert.ok(cmds[0].includes('--by') && cmds[0].includes(HANDLE), label)
  assert.deepEqual(cmds[1].slice(0, 4), ['anthill', 'backlog', 'deliver', KEY], label)
  assert.ok(cmds[1].includes('--evidence'), label)
  const i = cmds[1].indexOf('--evidence-file')
  assert.ok(i > 0, label)
  assert.equal(String(cmds[1][i + 1]).split('\\').join('/'), EVIDENCE_FILE, label)
}

test('10.1 delivered: full shape, stage deliver, deliver controller commands, commits and followups accumulated', async () => {
  const { r } = await run(withKey(), {
    state: () => testedE(),
    implement: ok({ buildGate: gate(), commits: ['i1'], followups: ['F1'], branch: '' }),
    'write-tests': ok({ compileGate: gate(), files: ['a'], commits: ['t1'] }),
    'run-tests': { ...PASS },
  })
  for (const k of SHAPE) assert.ok(k in r, k)
  assert.equal(r.outcome, 'delivered')
  assert.equal(r.stage, 'deliver')
  assert.equal(r.key, KEY)
  assert.equal(r.preset, 'build')
  assert.deepEqual(r.plan.test, ['unit'])
  assert.deepEqual(r.stagesRun, ['explore', 'implement', 'write-tests', 'run-tests'])
  assertDeliverCommands(r.controllerCommands, 'shape')
  assert.equal(r.heldClaim, true)
  assert.deepEqual([...r.commits].sort(), ['i1', 't1'])
  assert.deepEqual(r.followups, ['F1'])
  assert.match(String(r.workDir).replace(/\\/g, '/'), /work\/ANT-11$/)
  assert.equal(r.evidence.build.command, 'build')
  assert.equal(r.evidence.compile.exitCode, 0)
})

test('10.2 review outcome: stage, reviewFile and one stage command; heldClaim true', async () => {
  const { r } = await run(withKey({ preset: 'spec' }), { state: st({ filled: ['context'], plan: { spec: 'full' } }) })
  for (const k of SHAPE) assert.ok(k in r, k)
  assert.equal(r.outcome, 'review')
  assert.equal(r.heldClaim, true)
  assert.equal(r.controllerCommands.length, 1)
})

test('10.3 escalate outcome shape: stage escalated, escalation and reason present', async () => {
  const { r } = await run(withKey(), { implement: { status: 'escalate', reason: 'RSN', summary: '', escalation: ESC, buildGate: gate(), commits: [], branch: '' } })
  assert.equal(r.stage, 'escalated')
  assert.deepEqual(r.escalation, ESC)
  assert.ok('reason' in r)
})

test('10.4 every call carries its role type, model, effort, a schema and a label ending in the key', async () => {
  const r1 = await run(withKey({ preset: 'full' }), {
    preflight: () => pre(bare({ filled: ['requirements'], plan: { research: 'needed', spec: 'full', test: [] } })),
    plan: lead({ research: 'needed', spec: 'full', test: ['unit'], decided: ['test'], wroteAcceptance: true }),
    ...failThenPass,
  })
  // spec slot empty, plan.spec decided brief: the lead writes the brief spec in a call labelled spec
  const r2 = await run(withKey({ preset: 'full' }), { state: () => st({ filled: ['context'], plan: { spec: 'brief' } }) })
  const calls = [...r1.calls, ...r2.calls]
  const want = {
    preflight: ['loop-thinker', 'haiku', 'low'],
    plan: ['loop-thinker', 'sonnet', 'medium'],
    research: ['loop-researcher', 'opus', 'high'],
    explore: ['explorer', 'haiku', 'low'],
    spec: ['loop-thinker', 'opus', 'high'],
    'review-research': ['loop-thinker', 'opus', 'high'],
    'review-spec': ['loop-thinker', 'opus', 'high'],
    implement: ['loop-coder', 'sonnet', 'medium'],
    'write-tests': ['loop-coder', 'sonnet', 'medium'],
    'run-tests': ['loop-coder', 'haiku', 'low'],
    classify: ['loop-thinker', 'sonnet', 'medium'],
  }
  const seen = new Set()
  for (const c of calls) {
    // a brief spec is written by the lead (sonnet, medium); a full spec by the spec-writer
    const [type, model, effort] = c.stage === 'spec' && r2.calls.includes(c) ? ['loop-thinker', 'sonnet', 'medium'] : want[c.stage]
    assert.equal(c.opts.agentType, `anthill-claude:${type}`, c.stage)
    assert.equal(c.opts.model, model, c.stage)
    assert.equal(c.opts.effort, effort, c.stage)
    assert.ok(c.opts.schema && typeof c.opts.schema === 'object', c.stage)
    assert.ok(c.opts.label.endsWith(` ${KEY}`), c.stage)
    if (c.stage !== 'preflight') assert.ok(c.prompt.startsWith(FRAME), `${c.stage}: common frame first`)
    seen.add(c.stage)
  }
  for (const s of Object.keys(want)) assert.ok(seen.has(s), `exercised ${s}`)
})

test('10.5 every agentType the workflow uses is a shipped agent file', async () => {
  const shipped = readdirSync(new URL('../agents/', import.meta.url)).map(f => f.replace(/\.md$/, ''))
  const { calls } = await run(withKey({ preset: 'full' }), { preflight: () => pre(bare({ plan: { research: '', spec: '', test: ['ui-flow'] } })), plan: lead({ research: 'needed', spec: 'full', test: ['ui-flow'], decided: ['research', 'spec'], wroteAcceptance: true }) })
  for (const c of calls) assert.ok(shipped.includes(c.opts.agentType.replace('anthill-claude:', '')), c.opts.agentType)
})

test('10.6 stage agents name their stage in the prompt; the explorer gets a report path', async () => {
  const { calls } = await run(withKey(), { state: tested({ filled: ['spec'] }) })
  for (const s of ['explore', 'implement', 'write-tests', 'run-tests']) assert.ok(callOf(calls, s).prompt.includes(`STAGE: ${s}`), s)
  assert.ok(callOf(calls, 'explore').prompt.includes('REPORT TO'))
})

// ---------------------------------------------------------------- 11. acceptance checks (F-TL-D06)

const CHECK_OK = { line: 1, check: 'parse ok', status: 'passed', command: 'CHECK-CMD', exitCode: 0, tail: '' }
const CHECK_BAD = { ...CHECK_OK, status: 'failed', exitCode: 1 }
const NO_TEST_RULE = /run any test|test suite|test recipe/i

test('11.1 trivial contract text: the implement prompt names Acceptance, the failure reason and "none named"', async () => {
  const p = callOf((await run(withKey())).calls, 'implement').prompt
  assert.ok(p.includes('## Acceptance'))
  assert.ok(p.includes('acceptance check failed:'))
  assert.ok(p.includes('none named'))
  assert.match(p, NO_TEST_RULE)
})

test('11.2 tested contract text: the run-tests prompt names Acceptance and the fail rule', async () => {
  const p = callOf((await run(withKey(), { state: tested })).calls, 'run-tests').prompt
  assert.ok(p.includes('## Acceptance'))
  assert.ok(p.includes('Acceptance checks'))
  assert.ok(p.includes('A failing acceptance check makes the Result fail.'))
})

test('11.3 implementer on the tested path runs no acceptance check with EVIDENCE: no', async () => {
  const p = callOf((await run(withKey(), { state: tested })).calls, 'implement').prompt
  assert.ok(p.includes('EVIDENCE: no'))
  assert.ok(p.includes('With EVIDENCE: no, run no acceptance check'))
  assert.ok(p.includes('write no evidence.md'))
})

test('11.4 classify prompt: a failing acceptance check is never a test-bug', async () => {
  const p = callOf((await run(withKey(), { state: tested, ...failThenPass })).calls, 'classify').prompt
  assert.match(p, /never goes to the test-writer/)
  assert.match(p, /failing acceptance check[^.]*product-bug, environment or unclear/)
})

test('11.5 trivial pass: evidence.acceptance carries the implementer checks', async () => {
  const impl = { ...ok({ buildGate: gate(), commits: ['i'], branch: '' }), acceptanceChecks: [CHECK_OK] }
  const { r } = await run(withKey(), { implement: impl })
  assert.equal(r.outcome, 'delivered')
  assert.deepEqual(r.evidence.acceptance, { by: 'implementer', checks: [CHECK_OK] })
  const none = await run(withKey())
  assert.equal(none.r.evidence.acceptance, undefined)
})

test('11.6 trivial blocked: the failing check is the reason and is recorded', async () => {
  const impl = { status: 'blocked', reason: 'acceptance check failed: X', summary: 's', acceptanceChecks: [CHECK_BAD] }
  const { r } = await run(withKey(), { implement: impl })
  assert.equal(r.outcome, 'blocked')
  assert.equal(r.reason, 'implement: acceptance check failed: X')
  assert.deepEqual(r.evidence.acceptance.checks, [CHECK_BAD])
  assert.equal(r.deliveredBy, null)
})

test('11.7 trivial guard: done with a failing check is blocked', async () => {
  const impl = { ...ok({ buildGate: gate(), commits: ['i'], branch: '' }), acceptanceChecks: [CHECK_BAD] }
  const { r } = await run(withKey(), { implement: impl })
  assert.equal(r.outcome, 'blocked')
  assert.match(r.reason, /^acceptance check failed: parse ok: CHECK-CMD \(exit 1\)/)
  assert.ok(!r.controllerCommands.some(isDeliverCmd))
})

test('11.8 tested: a failing check fails the report and enters the fix loop', async () => {
  const { r, stages } = await run(withKey(), { state: tested, 'run-tests': c => (c.n === 1 ? { ...FAIL, acceptanceChecks: [CHECK_BAD] } : { ...PASS, acceptanceChecks: [CHECK_OK] }) })
  assert.deepEqual(stages.slice(-4), ['run-tests', 'classify', 'implement', 'run-tests'])
  assert.equal(r.fixRounds, 1)
  assert.deepEqual(r.evidence.acceptance, { by: 'test-runner', checks: [CHECK_OK] })
})

test('11.9 tested guard: pass with a failing check is treated as fail; endless failure escalates after 2 rounds', async () => {
  const bad = await run(withKey(), { state: tested, 'run-tests': { ...PASS, acceptanceChecks: [CHECK_BAD] } })
  assert.equal(bad.r.outcome, 'escalate')
  assert.equal(bad.r.fixRounds, 2)
})

test('11.10 from-report guard: copied checks that did not pass block the run, with no deliver command', async () => {
  const { r } = await run(withKey(), { state: deliverOnly, 'run-tests': { ...PASS, acceptanceChecks: [CHECK_BAD] } })
  assert.equal(r.outcome, 'blocked')
  assert.match(r.reason, /^acceptance check failed:/)
  assert.ok(!r.controllerCommands.some(isDeliverCmd))
})

test('11.11 delivery is a controller command on every path', async () => {
  let x = await run(withKey(), { implement: { ...ok({ buildGate: gate(), commits: ['i'], branch: '' }), acceptanceChecks: [CHECK_OK] } })
  assertDeliverCommands(x.r.controllerCommands, 'trivial')
  x = await run(withKey(), { state: tested, 'run-tests': { ...PASS, acceptanceChecks: [CHECK_OK] } })
  assertDeliverCommands(x.r.controllerCommands, 'tested')
  x = await run(withKey(), { state: st({ filled: ['context', 'spec', 'api'] }) })
  assertDeliverCommands(x.r.controllerCommands, 'resume')
  x = await run(withKey(), { state: deliverOnly })
  assertDeliverCommands(x.r.controllerCommands, 'from-report')
})

test('11.12 a build gate that did not exit 0 is blocked with no deliver command', async () => {
  const { r } = await run(withKey(), { implement: ok({ buildGate: gate(1), commits: ['i'], branch: '' }) })
  assert.equal(r.outcome, 'blocked')
  assert.ok(!r.controllerCommands.some(isDeliverCmd))
})

test('11.13 no prompt or schema carries a deliver instruction', async () => {
  const cases = [
    await run(withKey(), { state: tested, ...failThenPass }),
    await run(withKey()),
    await run(withKey(), { state: st({ filled: ['context', 'spec', 'api'] }) }),
    await run(withKey(), { state: deliverOnly }),
    await run(withKey(), { preflight: () => pre(bare()), plan: lead({ decided: ['research', 'spec', 'test'], wroteAcceptance: true, wroteBriefSpec: true }) }),
  ]
  for (const { calls } of cases) {
    for (const c of calls) {
      assert.ok(!/DELIVER:|deliver-only/.test(c.prompt), c.stage)
      const props = (c.opts.schema && c.opts.schema.properties) || {}
      assert.equal(props.delivery, undefined, c.stage)
    }
  }
})

test('11.14 role contract files instruct no deliver command', () => {
  const dir = new URL('../agents/', import.meta.url)
  for (const f of readdirSync(dir)) {
    assert.ok(!/anthill backlog deliver|backlog stage <KEY> deliver/.test(readFileSync(new URL(f, dir), 'utf8')), f)
  }
})

test('11.15 runner evidence is per-return: the last runner return checks and tests only', async () => {
  const other = { ...CHECK_OK, check: 'second check', command: 'OTHER-CMD' }
  const { r } = await run(withKey(), { state: tested, 'run-tests': c => (c.n === 1 ? { ...FAIL, acceptanceChecks: [CHECK_BAD, CHECK_OK] } : { ...PASS, acceptanceChecks: [other] }) })
  assert.equal(r.outcome, 'delivered')
  assert.deepEqual(r.evidence.acceptance, { by: 'test-runner', checks: [other] })
  assert.ok(!JSON.stringify(r.evidence).includes('FAILED-TEST-NAME'))
  const noArr = await run(withKey(), { state: tested, 'run-tests': c => (c.n === 1 ? { ...FAIL, acceptanceChecks: [CHECK_BAD] } : { ...PASS }) })
  assert.deepEqual(noArr.r.evidence.acceptance.checks, [])
})

test('11.16 RUN_TESTS schema requires acceptanceChecks', async () => {
  const schema = callOf((await run(withKey(), { state: tested })).calls, 'run-tests').opts.schema
  assert.ok(schema.required.includes('acceptanceChecks'))
  assert.equal(schema.properties.acceptanceChecks.type, 'array')
})

// ---- per-line acceptance entries (ANT-40): passed | failed | pending, tags, coverage

const LINES3 = ['parse ok', '[user] play it by hand', 'docs mention it']
const entry = (line, status, o = {}) => ({ line, check: `line ${line}`, status, ...(status === 'pending' ? {} : { command: 'CHECK-CMD', exitCode: status === 'passed' ? 0 : 1, tail: '' }), ...o })
const evidenceArg = cmds => { const c = cmds.find(x => x.includes('--evidence')); return c[c.indexOf('--evidence') + 1] }
const triv = ch => ({ implement: { ...ok({ buildGate: gate(), commits: ['i'], branch: '' }), acceptanceChecks: ch } })
const withLines = (lines, mk = st) => () => mk({ acceptanceLines: lines })
const PEND3 = [entry(1, 'passed'), entry(2, 'pending', { owner: 'user' }), entry(3, 'pending', { owner: 'controller', reason: 'outside repo' })]

test('11.17 tested: only pending non-passed entries deliver, no classify; evidence line counts by owner and lists untagged lines', async () => {
  const { r, stages } = await run(withKey(), { state: withLines(LINES3, tested), 'run-tests': { ...PASS, acceptanceChecks: PEND3 } })
  assert.equal(r.outcome, 'delivered')
  assert.ok(!stages.includes('classify'))
  assert.ok(evidenceArg(r.controllerCommands).includes('tests pass, acceptance 1 passed, 2 pending (controller: 1, user: 1), untagged pending lines: 3'))
})

test('11.18 trivial: passed and pending entries deliver; the line has a pending part only when pending exists', async () => {
  const a = await run(withKey(), { state: withLines(LINES3), ...triv(PEND3) })
  assert.equal(a.r.outcome, 'delivered')
  assert.ok(evidenceArg(a.r.controllerCommands).includes('build exit 0, acceptance 1 passed, 2 pending'))
  const b = await run(withKey(), { state: withLines(['a']), ...triv([entry(1, 'passed')]) })
  const line = evidenceArg(b.r.controllerCommands)
  assert.ok(line.includes('build exit 0, acceptance 1 passed'))
  assert.ok(!line.includes('pending'))
})

test('11.19 tested: a failed entry enters the fix loop', async () => {
  const { r, stages } = await run(withKey(), { state: withLines(['a', 'b'], tested), 'run-tests': c => (c.n === 1 ? { ...PASS, acceptanceChecks: [entry(1, 'passed'), entry(2, 'failed')] } : { ...PASS, acceptanceChecks: [entry(1, 'passed'), entry(2, 'passed')] }) })
  assert.deepEqual(stages.slice(-4), ['run-tests', 'classify', 'implement', 'run-tests'])
  assert.equal(r.outcome, 'delivered')
})

test('11.20 trivial: done with a failed entry is blocked with no deliver command', async () => {
  const { r } = await run(withKey(), { state: withLines(['a', 'b']), ...triv([entry(1, 'passed'), entry(2, 'failed', { check: 'second' })]) })
  assert.equal(r.outcome, 'blocked')
  assert.match(r.reason, /^acceptance check failed: second: CHECK-CMD \(exit 1\)/)
  assert.ok(!r.controllerCommands.some(isDeliverCmd))
})

test('11.21 pending never triggers classify: on-pass and from-report', async () => {
  const ch = [entry(1, 'passed'), entry(2, 'pending', { owner: 'user' }), entry(3, 'pending', { owner: 'controller', reason: 'x' })]
  for (const mk of [tested, deliverOnly]) {
    const { r, stages } = await run(withKey(), { state: withLines(LINES3, mk), 'run-tests': { ...PASS, acceptanceChecks: ch } })
    assert.equal(r.outcome, 'delivered')
    assert.ok(!stages.includes('classify'))
  }
})

test('11.22 a tagged line returned failed counts pending: delivered, no classify', async () => {
  const lines = ['[controller] check elsewhere', 'b']
  const ch = [entry(1, 'failed', { owner: 'controller' }), entry(2, 'passed')]
  const t = await run(withKey(), { state: withLines(lines, tested), 'run-tests': { ...PASS, acceptanceChecks: ch } })
  assert.equal(t.r.outcome, 'delivered')
  assert.ok(!t.stages.includes('classify'))
  assert.ok(evidenceArg(t.r.controllerCommands).includes('1 pending (controller: 1)'))
  const v = await run(withKey(), { state: withLines(lines), ...triv(ch) })
  assert.equal(v.r.outcome, 'delivered')
})

test('11.23 coverage: entries missing a line block, naming it, on trivial, tested and from-report paths', async () => {
  const lines = ['a', 'b', 'c', 'd']
  const ch = [entry(1, 'passed'), entry(2, 'passed'), entry(4, 'passed')]
  const runs = [
    await run(withKey(), { state: withLines(lines), ...triv(ch) }),
    await run(withKey(), { state: withLines(lines, tested), 'run-tests': { ...PASS, acceptanceChecks: ch } }),
    await run(withKey(), { state: withLines(lines, deliverOnly), 'run-tests': { ...PASS, acceptanceChecks: ch } }),
  ]
  for (const { r } of runs) {
    assert.equal(r.outcome, 'blocked')
    assert.match(r.reason, /acceptance lines without an entry: 3$/)
    assert.ok(!r.controllerCommands.some(isDeliverCmd))
  }
})

test('11.24 no acceptanceLines in the start state: fewer entries than lines still deliver', async () => {
  const { r } = await run(withKey(), triv([entry(1, 'passed')]))
  assert.equal(r.outcome, 'delivered')
})

test('11.25 lead wrote the Acceptance this run: coverage is skipped', async () => {
  const { r } = await run(withKey(), { preflight: () => pre(bare({ acceptanceLines: [] })), plan: lead({ decided: ['research', 'spec', 'test'], wroteAcceptance: true, wroteBriefSpec: true }), ...triv([entry(1, 'passed')]) })
  assert.equal(r.outcome, 'delivered')
})

test('11.26 a bad acceptanceLines shape is a preflight block with no claim held', async () => {
  for (const bad of ['x', [1]]) {
    const { r, calls } = await run(withKey(), { state: st({ acceptanceLines: bad }) })
    assert.equal(r.outcome, 'blocked')
    assert.equal(r.reason, 'preflight: start state has bad acceptanceLines')
    assert.equal(r.heldClaim, false)
    assert.equal(calls.length, 0)
  }
})

test('11.27 prompts carry the numbered ACCEPTANCE LINES; without lines they say not given; EVIDENCE: no carries neither', async () => {
  const withL = await run(withKey(), { state: withLines(LINES3, tested) })
  const rt = callOf(withL.calls, 'run-tests').prompt
  assert.ok(rt.includes('ACCEPTANCE LINES (3;'))
  assert.ok(rt.includes('1. parse ok'))
  const noEv = callOf(withL.calls, 'implement').prompt
  assert.ok(noEv.includes('EVIDENCE: no'))
  assert.ok(!/ACCEPTANCE LINES \(\d+;/.test(noEv))
  assert.ok(!noEv.includes('ACCEPTANCE LINES: not given'))
  const triv1 = callOf((await run(withKey(), { state: withLines(LINES3) })).calls, 'implement').prompt
  assert.ok(triv1.includes('ACCEPTANCE LINES (3;'))
  assert.ok(triv1.includes('2. [user] play it by hand'))
  const none = await run(withKey(), { state: tested })
  assert.ok(callOf(none.calls, 'run-tests').prompt.includes('ACCEPTANCE LINES: not given'))
  assert.ok(callOf((await run(withKey())).calls, 'implement').prompt.includes('ACCEPTANCE LINES: not given'))
})

test('11.28 contracts: one entry per line, tags pending and not run, untagged un-checkable pending with reason, cases, classify', async () => {
  const impl = callOf((await run(withKey())).calls, 'implement').prompt
  const runner = callOf((await run(withKey(), { state: tested })).calls, 'run-tests').prompt
  for (const p of [impl, runner]) {
    assert.match(p, /one entry per Acceptance line/)
    assert.ok(p.includes('[controller]') && p.includes('[user]'))
    assert.match(p, /pending/)
    assert.match(p, /owner controller|owner `controller`/)
    assert.match(p, /reason/)
    assert.match(p, /do not run it|not run/i)
  }
  assert.match(runner, /cases/)
  const cls = callOf((await run(withKey(), { state: tested, ...failThenPass })).calls, 'classify').prompt
  assert.match(cls, /pending[^.]*never a cause/)
})

test('11.29 CHECK schema: line, check, status required; status enum; no passed property', async () => {
  const schema = callOf((await run(withKey(), { state: tested })).calls, 'run-tests').opts.schema
  const chk = schema.properties.acceptanceChecks.items
  for (const k of ['line', 'check', 'status']) assert.ok(chk.required.includes(k), k)
  assert.deepEqual([...chk.properties.status.enum].sort(), ['failed', 'passed', 'pending'])
  assert.equal(chk.properties.passed, undefined)
})

test('11.30 docs: F-TL-D06 names pending, tags and acceptanceLines; the changelog has an (ANT-40) entry under Unreleased', () => {
  const i = DOC.indexOf('**F-TL-D06**')
  assert.ok(i >= 0)
  const sec = DOC.slice(i, i + 3500)
  for (const w of ['pending', '[controller]', '[user]', 'acceptanceLines']) assert.ok(sec.includes(w), w)
  const un = CHANGELOG.split(/\n(?=## )/).find(s => s.startsWith('## Unreleased'))
  assert.ok(un && un.includes('(ANT-40)'))
})

// ---------------------------------------------------------------- 12. models and efforts overrides

test('12.1 models override hits only the named role; others keep defaults', async () => {
  const { calls } = await run(withKey({ models: { 'spec-writer': 'fable' } }), { state: st({ filled: ['context'], plan: { spec: 'full' } }) })
  assert.equal(callOf(calls, 'spec').opts.model, 'fable')
  const x = await run(withKey({ models: { 'spec-writer': 'fable' } }), { state: st({ filled: ['spec'] }) })
  assert.equal(callOf(x.calls, 'explore').opts.model, 'haiku')
})

test('12.2 an implementer override applies to the implement call and to product-bug fix rounds', async () => {
  const { calls, r } = await run(withKey({ models: { implementer: 'opus' } }), { state: tested, ...failThenPass })
  const impl = calls.filter(c => c.stage === 'implement')
  assert.equal(impl.length, 2)
  for (const c of impl) assert.equal(c.opts.model, 'opus')
  assert.equal(callOf(calls, 'write-tests').opts.model, 'sonnet')
  assert.equal(r.fixRounds, 1)
})

test('12.3 a test-writer override applies to test-bug fix rounds', async () => {
  const { calls } = await run(withKey({ models: { 'test-writer': 'opus' } }), { state: tested, ...failThenPass, classify: { cause: 'test-bug', rationale: 'r', instructions: 'i' } })
  const tw = calls.filter(c => c.stage === 'write-tests')
  assert.equal(tw.length, 2)
  for (const c of tw) assert.equal(c.opts.model, 'opus')
})

test('12.4 efforts override applies per role, including the lead at the plan stage', async () => {
  const { calls } = await run(withKey({ efforts: { implementer: 'high', lead: 'low' } }), { state: tested({ plan: { research: '' } }), plan: lead({ test: ['unit'], decided: ['research'] }), ...failThenPass })
  for (const c of calls.filter(c => c.stage === 'implement')) assert.equal(c.opts.effort, 'high')
  assert.equal(callOf(calls, 'plan').opts.effort, 'low')
  assert.equal(callOf(calls, 'write-tests').opts.effort, 'medium')
})

test('12.5 no models/efforts (absent or null) leaves defaults unchanged; overrides do not leak between runs', async () => {
  for (const extra of [{}, { models: null, efforts: null }]) {
    const { calls } = await run(withKey(extra), { state: tested })
    assert.equal(callOf(calls, 'implement').opts.model, 'sonnet')
    assert.equal(callOf(calls, 'implement').opts.effort, 'medium')
    assert.equal(callOf(calls, 'run-tests').opts.model, 'haiku')
  }
  await run(withKey({ models: { implementer: 'opus' } }))
  assert.equal(callOf((await run(withKey())).calls, 'implement').opts.model, 'sonnet')
})

test('12.6 bad models/efforts end the run blocked with bad args, before any agent', async () => {
  const bad = [
    { models: { nobody: 'opus' } }, { models: { implementer: 5 } }, { models: { implementer: '' } },
    { models: 'opus' }, { models: ['opus'] }, { models: 3 },
    { efforts: { nobody: 'high' } }, { efforts: { implementer: 'extreme' } }, { efforts: { implementer: 3 } },
    { efforts: 'high' }, { efforts: ['high'] },
  ]
  for (const a of bad) {
    const { r, calls } = await run(withKey(a))
    assert.equal(r.outcome, 'blocked', JSON.stringify(a))
    assert.match(r.reason, /^bad args/, JSON.stringify(a))
    assert.equal(r.heldClaim, false)
    assert.deepEqual(r.controllerCommands, [])
    assert.equal(calls.length, 0)
  }
})

test('12.7 every valid effort level is accepted', async () => {
  for (const e of ['low', 'medium', 'high', 'xhigh', 'max']) {
    const { r } = await run(withKey({ efforts: { lead: e } }))
    assert.equal(r.outcome, 'delivered', e)
  }
})

test('12.8 the return value reports models for the lead, researcher, explorer, spec-writer, reviewer, implementer, test-writer and test-runner', async () => {
  const roles = ['lead', 'researcher', 'explorer', 'spec-writer', 'reviewer', 'implementer', 'test-writer', 'test-runner']
  let x = await run(withKey())
  for (const k of roles) assert.ok(k in x.r.models, k)
  assert.equal(x.r.models.lead, 'sonnet')
  assert.equal(x.r.models['test-runner'], 'haiku')
  assert.equal(x.r.models['spec-writer'], 'opus')
  x = await run(withKey({ models: { implementer: 'opus', 'spec-writer': 'fable' } }))
  assert.equal(x.r.models.implementer, 'opus')
  assert.equal(x.r.models['spec-writer'], 'fable')
  assert.equal(x.r.models.reviewer, 'opus')
})

// ---------------------------------------------------------------- 13. placement

const SWITCHERS = ['implement', 'write-tests', 'run-tests']

test('13.1 placement valid shapes are accepted: omitted, null, current, branch with a name', async () => {
  for (const placement of [undefined, null, { mode: 'current' }, { mode: 'branch', name: 'task-loop-ANT-11' }]) {
    const start = placement && placement.mode ? { mode: placement.mode, branch: placement.mode === 'branch' ? placement.name : '', ok: true } : {}
    const { r } = await run(withKey(placement === undefined ? {} : { placement }), { state: () => st({ placement: start }) })
    assert.equal(r.outcome, 'delivered', JSON.stringify(placement))
  }
})

test('13.2 placement bad shapes block with bad args and no agents', async () => {
  const bad = [{ mode: 'branch' }, { mode: 'branch', name: '' }, { mode: 'branch', name: '   ' }, { mode: 'branch', name: 7 }, { mode: 'nope' }, {}, 'branch', 5, [], { mode: 'worktree' }]
  for (const placement of bad) {
    const { r, calls } = await run(withKey({ placement }))
    assert.equal(r.outcome, 'blocked', JSON.stringify(placement))
    assert.match(r.reason, /^bad args/, JSON.stringify(placement))
    assert.equal(r.heldClaim, false)
    assert.deepEqual(r.controllerCommands, [])
    assert.equal(calls.length, 0)
  }
})

test('13.3 bad worktree shapes block with bad args placement.worktree and no agents', async () => {
  const bad = [
    { mode: 'worktree', path: W.path }, { mode: 'worktree', name: W.name }, { mode: 'worktree', name: '  ', path: W.path },
    { mode: 'worktree', name: W.name, path: '' }, { mode: 'worktree', name: W.name, path: 'rel/wt' }, { mode: 'worktree', name: W.name, path: 7 },
    { mode: 'worktree', name: W.name, path: "E:/r/it's" }, { mode: 'worktree', name: "a'b", path: W.path },
  ]
  for (const placement of bad) {
    const { r, calls } = await run(withKey({ placement }))
    assert.equal(r.outcome, 'blocked', JSON.stringify(placement))
    assert.match(r.reason, /^bad args: placement\.worktree/, JSON.stringify(placement))
    assert.equal(calls.length, 0)
  }
})

test('13.4 a bad checkout blocks with bad args placement.checkout and no agents; a good one is trimmed', async () => {
  for (const checkout of ['rel/code', '   ', 7, true, {}, "E:/r/it's"]) {
    for (const base of [{ mode: 'current' }, { mode: 'branch', name: 'task-loop-ANT-11' }]) {
      const { r, calls } = await run(withKey({ placement: { ...base, checkout } }))
      assert.match(r.reason, /^bad args: placement\.checkout/, JSON.stringify(checkout))
      assert.equal(calls.length, 0)
    }
  }
  const { calls } = await run(withKey({ placement: { mode: 'current', checkout: 'E:/r/code/' } }), { state: st({ placement: { mode: 'current' } }) })
  assert.ok(callOf(calls, 'implement').prompt.includes('\nCHECKOUT: E:/r/code\n'))
})

test('13.5 EXPECTED BRANCH comes from start.placement.branch for implementer, test-writer and test-runner', async () => {
  const { calls } = await run(withKey(), { state: st({ plan: { test: ['unit'] }, placement: { mode: 'branch', branch: 'exp-branch-1' } }) })
  for (const s of SWITCHERS) assert.match(callOf(calls, s).prompt, /EXPECTED BRANCH: exp-branch-1/, s)
})

test('13.6 plan and classify prompts carry no EXPECTED BRANCH', async () => {
  const { calls } = await run(withKey(), {
    state: st({ plan: { test: ['unit'], research: '' }, placement: { mode: 'branch', branch: 'exp-branch-3' } }),
    plan: lead({ test: ['unit'], decided: ['research'] }),
    'run-tests': [{ ...FAIL }, { ...PASS }],
  })
  assert.ok(calls.some(c => c.stage === 'classify'))
  assert.ok(calls.some(c => c.stage === 'plan'))
  for (const c of calls.filter(c => ['classify', 'plan'].includes(c.stage))) assert.doesNotMatch(c.prompt, /EXPECTED BRANCH/, c.stage)
})

test('13.7 role contracts verify with git branch --show-current, block on mismatch and never switch', async () => {
  const { calls } = await run(withKey(), { state: tested })
  for (const s of SWITCHERS) {
    const p = callOf(calls, s).prompt
    assert.match(p, /git branch --show-current/, s)
    assert.match(p, /placement mismatch: expected <x>, found <y>/, s)
    assert.match(p, /Never create, check out or switch a branch/, s)
    assert.doesNotMatch(p, /task-loop-<KEY>|base branch|back out|do not switch/, s)
  }
})

test('13.8 return value reports placement mode, branch and path from the start state', async () => {
  let x = await run(withKey(), { state: st({ placement: { mode: 'current', branch: 'cur-branch' } }) })
  assert.deepEqual(x.r.placement, { mode: 'current', branch: 'cur-branch', path: '' })
  x = await run(withKey({ placement: W }), { state: wtState() })
  assert.equal(x.r.outcome, 'delivered')
  assert.deepEqual(x.r.placement, { mode: 'worktree', branch: W.name, path: W.path })
})

test('13.9 worktree prompts carry the placement facts and the --root form; controller-facing values stay relative', async () => {
  const { calls, r } = await run(withKey({ placement: W }), { state: wtState({ filled: ['spec'], plan: { test: ['unit'] } }), 'run-tests': [{ ...FAIL }, { ...PASS }] })
  const seen = new Set(calls.map(c => c.stage))
  for (const s of ['explore', 'implement', 'write-tests', 'run-tests', 'classify']) assert.ok(seen.has(s), s)
  for (const c of calls) {
    const p = c.prompt
    assert.match(p, /^PLACEMENT: mode=worktree/m, c.stage)
    assert.match(p, /^ROOT: E:\/r$/m, c.stage)
    assert.match(p, /^REPO: E:\/r\/code$/m, c.stage)
    assert.match(p, /^CHECKOUT: E:\/r\/\.anthill\/worktrees\/task-loop-ANT-11$/m, c.stage)
    assert.match(p, /^BRANCH: task-loop-ANT-11$/m, c.stage)
    assert.match(p, /^WORK DIRECTORY: E:\/r\/\.anthill\/backlog\/work\/ANT-11$/m, c.stage)
    assert.ok(p.includes("anthill --root 'E:/r' backlog"), c.stage)
    assert.ok(p.includes("cd '<CHECKOUT>' &&"), c.stage)
    assert.ok(p.includes("--root '<ROOT>'"), c.stage)
    assert.ok(p.includes('never create or remove a worktree'), c.stage)
  }
  assert.equal(String(r.workDir).split('\\').join('/'), `.anthill/backlog/work/${KEY}`)
  const dc = r.controllerCommands.find(c => c[2] === 'deliver')
  assert.equal(String(dc[dc.indexOf('--evidence-file') + 1]).split('\\').join('/'), EVIDENCE_FILE)
})

test('13.10 current and branch prompts carry PLACEMENT, a relative work directory, and no worktree fields', async () => {
  for (const placement of [undefined, { mode: 'current' }, { mode: 'branch', name: 'task-loop-ANT-11' }, { mode: 'current', checkout: 'E:/r/code' }]) {
    const { calls } = await run(withKey(placement ? { placement } : {}), { state: st({ plan: { test: ['unit'] }, placement: placement ? { mode: placement.mode, branch: 'task-loop-ANT-11' } : {} }), 'run-tests': [{ ...FAIL }, { ...PASS }] })
    assert.ok(calls.length > 3)
    for (const c of calls) {
      const label = `${JSON.stringify(placement)} ${c.stage}`
      assert.match(c.prompt, /^PLACEMENT: /m, label)
      assert.doesNotMatch(c.prompt, /^ROOT: /m, label)
      assert.doesNotMatch(c.prompt, /^REPO: /m, label)
      if (placement && placement.checkout) assert.match(c.prompt, /^CHECKOUT: E:\/r\/code$/m, label)
      else assert.doesNotMatch(c.prompt, /^CHECKOUT: /m, label)
      assert.match(c.prompt, /^WORK DIRECTORY: \.anthill\/backlog\/work\/ANT-11$/m, label)
    }
  }
})

test('13.11 no outcome emits a worktree command', async () => {
  const outs = [
    await run(withKey({ placement: W }), { state: wtState() }),
    await run(withKey({ placement: W }), { state: wtState({ placement: { mode: 'worktree', ok: false, reason: 'placement mismatch: x', branch: W.name, checkout: W.path, repo: 'E:/r/code' } }) }),
    await run(withKey({ placement: W }), { state: wtState({ plan: { test: ['unit'] } }), 'run-tests': FAIL, classify: { cause: 'unclear', rationale: 'dunno', instructions: '' } }),
  ]
  assert.deepEqual(outs.map(o => o.r.outcome), ['delivered', 'blocked', 'escalate'])
  for (const { r } of outs) for (const c of r.controllerCommands) assert.ok(!c.some(a => /worktree/.test(String(a))), JSON.stringify(c))
  assert.doesNotMatch(SRC, /worktree (add|remove)/)
})

// ---------------------------------------------------------------- 14. implementer: misrouted, partial, brokenTests

const MIS = reason => ({ status: 'misrouted', reason, summary: '', buildGate: { command: '', exitCode: 0 }, commits: [], branch: 'task-loop-ANT-11' })
const IMPL_OK = ok({ buildGate: gate(), commits: ['i1'], branch: 'task-loop-ANT-11' })
const IMPL_GATE_FAIL = (extra = {}) => ({ ...ok({ buildGate: { command: 'GATE-CMD-Q', exitCode: 1, tail: 'boom' }, commits: ['i1'], branch: 'task-loop-ANT-11' }), ...extra })
const PARTIAL = (remaining, extra = {}) => ({ ...ok({ buildGate: gate(), commits: ['p1'], branch: 'task-loop-ANT-11' }), status: 'partial', remaining, ...extra })
const GATE_FAIL = { command: 'GATE-CMD-Q', exitCode: 1, tail: 'boom' }
const PARTIAL_BT = bt => PARTIAL([], { brokenTests: bt, buildGate: GATE_FAIL })
const implCalls = calls => calls.filter(c => c.stage === 'implement')

test('14.1 every role contract tells the role to read instructions.md when its slot is filled', async () => {
  const fixing = await run(withKey(), { state: () => testedE(), ...failThenPass })
  const planned = await run(withKey(), { state: st({ plan: { research: '' } }), plan: lead({ decided: ['research'] }) })
  const seen = new Set()
  for (const c of [...fixing.calls, ...planned.calls]) {
    seen.add(c.stage)
    assert.match(c.prompt, /Read instructions\.md when (its slot is|filled)/, c.stage)
  }
  for (const s of ['plan', 'explore', 'implement', 'write-tests', 'run-tests', 'classify']) assert.ok(seen.has(s), s)
})

test('14.2 the implementer schema accepts misrouted and partial; brokenTests and remaining are string arrays; branch is a string', async () => {
  const s = callOf((await run(withKey())).calls, 'implement').opts.schema
  for (const st_ of ['done', 'blocked', 'escalate', 'misrouted', 'partial']) assert.ok(s.properties.status.enum.includes(st_), st_)
  assert.equal(s.properties.brokenTests.items.type, 'string')
  assert.equal(s.properties.remaining.items.type, 'string')
  assert.ok(s.required.includes('branch'))
})

test('14.3 misrouted in a fix round counts as a fix round and goes to the test-writer with the fix', async () => {
  const { r, calls, stages } = await run(withKey(), {
    state: () => testedE(),
    implement: [IMPL_OK, MIS('MISROUTE-REASON fixture must change')],
    classify: { cause: 'product-bug', rationale: 'why', instructions: 'LEAD-INSTRUCTIONS edit the fixture' },
    'run-tests': [{ ...FAIL }, { ...PASS }],
  })
  assert.deepEqual(stages, ['explore', 'implement', 'write-tests', 'run-tests', 'classify', 'implement', 'write-tests', 'run-tests'])
  const tw = calls.filter(c => c.stage === 'write-tests')[1]
  assert.ok(tw.prompt.includes('MISROUTE-REASON fixture must change'))
  assert.ok(tw.prompt.includes('LEAD-INSTRUCTIONS edit the fixture'))
  assert.equal(r.fixRounds, 2)
  assert.equal(r.outcome, 'delivered')
})

test('14.4 misrouted outside a fix round is a blocked stop', async () => {
  for (const state of [st(), tested()]) {
    const x = await run(withKey(), { state, implement: MIS('R') })
    assert.equal(x.r.reason, 'implement: misrouted outside a fix round')
    assert.deepEqual(x.r.controllerCommands, blockCmd(x.r.reason))
  }
})

test('14.5 a runner Result: error blocks as environment without a classify call', async () => {
  const { r, stages } = await run(withKey(), { state: tested, 'run-tests': { result: 'error', summary: 'could not start', runs: [] } })
  assert.equal(r.reason, 'run-tests environment: the test run could not execute (Result: error)')
  assert.ok(!stages.includes('classify'))
  assert.deepEqual(r.controllerCommands, blockCmd(r.reason))
})

test('14.6 build gate exit != 0 with empty brokenTests blocks naming the gate; no test-writer, no runner', async () => {
  for (const bt of [undefined, []]) {
    for (const state of [st, tested]) {
      const x = await run(withKey(), { state, implement: IMPL_GATE_FAIL(bt === undefined ? {} : { brokenTests: bt }) })
      assert.equal(x.r.outcome, 'blocked')
      assert.match(x.r.reason, /build gate failed/)
      assert.match(x.r.reason, /GATE-CMD-Q/)
      assert.match(x.r.reason, /exit 1/)
      assert.deepEqual(x.r.controllerCommands, blockCmd(x.r.reason))
      assert.ok(!x.stages.includes('write-tests') && !x.stages.includes('run-tests'))
    }
  }
})

test('14.7 gate fails with brokenTests: the test-writer runs next with a BROKEN TESTS line naming the files', async () => {
  const { r, calls, stages } = await run(withKey(), { state: () => testedE(), implement: IMPL_GATE_FAIL({ brokenTests: ['tests/a.spec.mjs', 'tests/b.spec.mjs'] }) })
  assert.deepEqual(stages.slice(0, 3), ['explore', 'implement', 'write-tests'])
  const tw = callOf(calls, 'write-tests')
  assert.match(tw.prompt, /BROKEN TESTS/)
  assert.ok(tw.prompt.includes('tests/a.spec.mjs') && tw.prompt.includes('tests/b.spec.mjs'))
  assert.deepEqual(r.brokenTests, ['tests/a.spec.mjs', 'tests/b.spec.mjs'])
})

test('14.8 fix round: broken tests after the implementer run an extra test-writer call before the runner', async () => {
  const { r, stages } = await run(withKey(), {
    state: () => testedE(),
    implement: [IMPL_OK, IMPL_GATE_FAIL({ brokenTests: ['tests/fix-broken.spec.mjs'] })],
    'run-tests': [{ ...FAIL }, { ...PASS }],
  })
  assert.deepEqual(stages, ['explore', 'implement', 'write-tests', 'run-tests', 'classify', 'implement', 'write-tests', 'run-tests'])
  assert.equal(r.outcome, 'delivered')
})

test('14.9 trivial path, failing gate with brokenTests: no test-writer runs; the run is blocked', async () => {
  const { r, stages } = await run(withKey(), { implement: IMPL_GATE_FAIL({ brokenTests: ['tests/x.spec.mjs'] }) })
  assert.ok(!stages.includes('write-tests'))
  assert.equal(r.outcome, 'blocked')
})

test('14.10 partial: a fresh implementer continues the remaining waves, then the run proceeds', async () => {
  const { r, calls } = await run(withKey(), { implement: [PARTIAL(['W2', 'W3']), IMPL_OK] })
  const [first, second] = implCalls(calls)
  assert.doesNotMatch(first.prompt, /CONTINUATION \d of 2/)
  assert.match(second.prompt, /CONTINUATION 1 of 2/)
  assert.match(second.prompt, /WAVES: W2, ?W3/)
  assert.equal(r.continuations, 1)
  assert.equal(r.outcome, 'delivered')
})

test('14.11 partial after the bound blocks "incomplete: <waves>" and starts no further implementer; empty remaining blocks at once', async () => {
  let x = await run(withKey(), { implement: PARTIAL(['W4']) })
  assert.equal(implCalls(x.calls).length, 3)
  assert.match(x.r.reason, /incomplete: W4/)
  assert.deepEqual(x.r.controllerCommands, blockCmd(x.r.reason))
  x = await run(withKey(), { implement: PARTIAL([]) })
  assert.equal(implCalls(x.calls).length, 1)
  assert.match(x.r.reason, /incomplete/)
})

test('14.12 implementer contract: brokenTests, partial/remaining, WAVES, out-of-scope followups; test-writer contract: BROKEN TESTS compile repair', async () => {
  const { calls } = await run(withKey(), { state: tested })
  const p = callOf(calls, 'implement').prompt
  for (const re of [/brokenTests/, /partial/, /remaining/, /WAVES/, /out-of-scope/i]) assert.match(p, re)
  assert.ok(p.includes("grep -n '^#'"))
  const t = callOf(calls, 'write-tests').prompt
  assert.match(t, /BROKEN TESTS/)
  assert.match(t, /compile/i)
  assert.match(t, /assertion/i)
  assert.match(t, /Branch and commit policy/)
})

test('14.13 the return value carries the implementer branch and updates it in fix rounds', async () => {
  const { r } = await run(withKey(), {
    state: tested,
    implement: [ok({ buildGate: gate(), commits: ['i1'], branch: 'task-loop-ANT-11' }), ok({ buildGate: gate(), commits: ['i2'], branch: 'task-loop-ANT-11-fix' })],
    'run-tests': [{ ...FAIL }, { ...PASS }],
  })
  assert.equal(r.branch, 'task-loop-ANT-11-fix')
  const early = await run(withKey({ until: 'spec' }), { state: st({ filled: ['context'], plan: { spec: 'full' } }) })
  assert.equal(typeof early.r.branch, 'string')
})

test('14.14 the spec-writer contract: core of about 150 lines plus one "## Wave <id>" section per wave; brief spec stays 10 to 30 lines', async () => {
  const x = await run(withKey(), { state: st({ filled: ['context'], plan: { spec: 'full' } }) })
  const p = callOf(x.calls, 'spec').prompt
  assert.match(p, /150/)
  assert.ok(p.includes('## Wave <id>'))
  assert.match(p, /Waves index/)
  assert.match(p, /How to verify/)
  const y = await run(withKey(), { state: st({ filled: ['context'], plan: { spec: 'brief' } }) })
  assert.match(callOf(y.calls, 'spec').prompt, /10(-|\sto\s)30 lines/)
})

test('14.15 partial with empty remaining and non-empty brokenTests: one WAVES: none continuation, then write-tests lists exactly those files', async () => {
  const bt = ['tests/a.spec.mjs', 'tests/b.spec.mjs']
  const { r, calls, stages } = await run(withKey(), { state: () => testedE(), implement: [PARTIAL_BT(bt), IMPL_GATE_FAIL({ brokenTests: bt })] })
  const impl = implCalls(calls)
  assert.equal(impl.length, 2)
  assert.match(impl[1].prompt, /CONTINUATION 1 of 2/)
  assert.match(impl[1].prompt, /WAVES: none/)
  assert.deepEqual(stages.slice(0, 4), ['explore', 'implement', 'implement', 'write-tests'])
  const tw = callOf(calls, 'write-tests')
  assert.match(tw.prompt, /BROKEN TESTS/)
  assert.ok(tw.prompt.includes('tests/a.spec.mjs') && tw.prompt.includes('tests/b.spec.mjs'))
  assert.deepEqual([...new Set(r.brokenTests)], bt)
  assert.equal(r.continuations, 1)
})

test('14.16 partial with empty remaining and empty brokenTests blocks "incomplete: no remaining waves named" after one implementer call', async () => {
  const { r, calls } = await run(withKey(), { state: () => testedE(), implement: PARTIAL([], { brokenTests: [] }) })
  assert.equal(implCalls(calls).length, 1)
  assert.equal(r.outcome, 'blocked')
  assert.match(r.reason, /incomplete: no remaining waves named/)
  assert.deepEqual(r.controllerCommands, blockCmd(r.reason))
})

test('14.17 the empty-remaining continuation counts against MAX_CONTINUATIONS', async () => {
  const bt = ['tests/a.spec.mjs']
  // one real continuation, then the brokenTests fallback is the second (last) continuation
  let x = await run(withKey(), { state: () => testedE(), implement: [PARTIAL(['W2']), PARTIAL_BT(bt), IMPL_GATE_FAIL({ brokenTests: bt })] })
  assert.equal(implCalls(x.calls).length, 3)
  assert.match(implCalls(x.calls)[2].prompt, /CONTINUATION 2 of 2/)
  assert.match(implCalls(x.calls)[2].prompt, /WAVES: none/)
  assert.equal(x.r.continuations, 2)
  // the fallback continuation returning partial again with the limit reached blocks
  x = await run(withKey(), { state: () => testedE(), implement: PARTIAL_BT(bt) })
  assert.equal(implCalls(x.calls).length, 3)
  assert.equal(x.r.outcome, 'blocked')
  assert.match(x.r.reason, /incomplete: no remaining waves named/)
})

// ---------------------------------------------------------------- 15. documents

test('15.1 the companion spec states the item-plan flow: preflight, start state, plan stage, resume rules', () => {
  assert.match(DOC, /preflight/i)
  assert.match(DOC, /start state/i)
  assert.match(DOC, /plan stage/i)
  assert.match(DOC, /F-IP-/)
  assert.match(DOC, /work <KEY> --start|work <key> --start/i)
  assert.match(DOC, /Result: error/)
})

test('15.2 the companion spec keeps its placement, worktree, build-gate and continuation rules', () => {
  assert.match(DOC, /EXPECTED BRANCH/)
  assert.match(DOC, /placement mismatch/)
  assert.match(DOC, /Path-bound:/)
  assert.ok(DOC.includes("--root '<ROOT>'"))
  assert.match(DOC, /F-TL-F09/)
  assert.match(DOC, /CONTINUATION/)
  assert.match(DOC, /incomplete: /)
  assert.ok(DOC.includes('## Wave <id>'))
  assert.doesNotMatch(DOC, /startAt/)
  assert.doesNotMatch(DOC, /recorded\s+base\s+branch/)
})

test('15.3 the companion spec holds no launch-argument route decision: specDepth is not a documented argument', () => {
  assert.doesNotMatch(DOC, /specDepth\s*[:=]\s*['"`]?(auto|brief|full)/)
})

test('15.4 the changelog section holding the item-plan entry names the flow and the CLI requirement', () => {
  const m = CHANGELOG.split(/\n(?=## )/).map(s => [s, s]).find(([s]) => s.includes('(ANT-44)'))
  assert.ok(m, 'changelog section with the ANT-44 entry')
  assert.match(m[1], /preflight/i)
  assert.match(m[1], /state/i)
  assert.match(m[1], /plan/i)
  assert.match(m[1], /CLI/)
})

test('15.5 the README documents the state launch argument', () => {
  assert.match(README, /\bstate\b/)
  assert.match(README, /preflight/i)
})

test('15.6 the workflow source: startAt and base branch are gone', () => {
  assert.doesNotMatch(SRC, /startAt/)
  assert.doesNotMatch(SRC, /base branch/)
})

test('15.7 startAt is not an arg: ignored, and the run is the normal one', async () => {
  const plain = await run(withKey())
  const withIt = await run(withKey({ startAt: 'implement' }))
  assert.deepEqual(withIt.stages, plain.stages)
  assert.equal(withIt.r.outcome, plain.r.outcome)
})
