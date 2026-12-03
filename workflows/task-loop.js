export const meta = {
  name: 'task-loop',
  description: 'Carry one backlog item through preflight, explore, plan, research, spec, implement, write-tests and run-tests to delivery, one role agent per stage',
  whenToUse: 'Launched by the delegate skill with {key, state, preset, ...}; never by hand-written briefs',
  phases: [
    { title: 'Preflight' }, { title: 'Explore' }, { title: 'Plan' }, { title: 'Research' }, { title: 'Spec' },
    { title: 'Implement' }, { title: 'Test' }, { title: 'Deliver' },
  ],
}

// Spec: anthill-claude/docs/specs/spec-item-plan.md (route, preflight, plan stage) and spec-task-loop.md (section 3.12 is the control flow, section 4.3 the role contracts).

// ---- schemas (spec 3.10) ----
const STR = { type: 'string' }
const BOOL = { type: 'boolean' }
const GATE = { type: 'object', required: ['command', 'exitCode'],
  properties: { command: STR, exitCode: { type: 'integer' }, tail: STR } }
const CHECK = { type: 'object', required: ['line', 'check', 'status'],
  properties: { line: { type: 'integer' }, check: STR,
    status: { enum: ['passed', 'failed', 'pending'] },
    owner: { enum: ['controller', 'user'] },
    reason: STR,
    command: STR, exitCode: { type: 'integer' }, tail: STR,
    cases: { type: 'array', items: STR } } }
const ESCALATION = { type: 'object', required: ['question', 'context', 'options', 'recommendation'],
  properties: {
    question: STR, context: STR, recommendation: STR,
    options: { type: 'array', items: { type: 'object', required: ['option', 'tradeoff'],
      properties: { option: STR, tradeoff: STR } } } } }
const TEST_MODES = ['none', 'build', 'manual', 'unit', 'http', 'unity-play', 'ui-flow']
const STAGES = ['plan', 'research', 'research-review', 'explore', 'spec', 'spec-review',
  'implement', 'write-tests', 'run-tests', 'deliver', 'escalated']

// F-IP-P02: the preflight agent relays the CLI's exit code and standard output
const PREFLIGHT = { type: 'object', required: ['exitCode', 'stdout'],
  properties: { exitCode: { type: 'integer' }, stdout: STR } }
const SLOT_NAMES = ['instructions', 'requirements', 'research', 'context', 'spec', 'api', 'tests', 'test-report']

// F-IP-S02: the lead's plan-stage return (spec-item-plan.md 4.4)
const PLAN = { type: 'object', required: ['status', 'reason'],
  properties: {
    status: { enum: ['ok', 'blocked', 'escalate'] },
    reason: STR,
    escalation: ESCALATION,
    research: STR,                                              // the item's values after the plan command
    spec: STR,
    test: { type: 'array', items: { enum: TEST_MODES } },
    decided: { type: 'array', items: { enum: ['research', 'spec', 'test'] } },   // the fields this call wrote
    wroteAcceptance: BOOL,
    wroteBriefSpec: BOOL,
  } }

const STAGE = { type: 'object', required: ['status', 'reason', 'summary'],
  properties: { status: { enum: ['done', 'blocked', 'escalate'] }, reason: STR, summary: STR,
                escalation: ESCALATION } }

const REVIEW = { type: 'object', required: ['verdict', 'findings', 'summary'],
  properties: { verdict: { enum: ['pass', 'revise', 'escalate'] }, summary: STR,
    findings: { type: 'array', items: { type: 'object', required: ['issue', 'fix'],
      properties: { issue: STR, fix: STR } } },
    escalation: ESCALATION } }

const IMPLEMENT = { type: 'object', required: ['status', 'reason', 'summary', 'buildGate', 'commits', 'branch'],
  properties: { status: { enum: ['done', 'partial', 'blocked', 'escalate', 'misrouted'] }, reason: STR, summary: STR,
    branch: STR, buildGate: GATE, commits: { type: 'array', items: STR }, escalation: ESCALATION,
    followups: { type: 'array', items: STR },
    brokenTests: { type: 'array', items: STR },   // test files that fail to compile under the change (gate exit != 0)
    remaining: { type: 'array', items: STR },     // wave ids not yet implemented (status partial)
    acceptanceChecks: { type: 'array', items: CHECK } } }

const WRITE_TESTS = { type: 'object', required: ['status', 'reason', 'summary', 'compileGate', 'files', 'commits'],
  properties: { status: { enum: ['done', 'blocked', 'escalate'] }, reason: STR, summary: STR,
    compileGate: GATE, files: { type: 'array', items: STR }, commits: { type: 'array', items: STR },
    escalation: ESCALATION } }

const RUN_TESTS = { type: 'object', required: ['result', 'summary', 'runs', 'acceptanceChecks'],
  properties: { result: { enum: ['pass', 'fail', 'error'] }, summary: STR,
    runs: { type: 'array', items: { type: 'object', required: ['recipe', 'command', 'exitCode', 'passed', 'failed'],
      properties: { recipe: STR, command: STR, exitCode: { type: 'integer' },
                    passed: { type: 'integer' }, failed: { type: 'integer' }, skipped: { type: 'integer' } } } },
    acceptanceChecks: { type: 'array', items: CHECK } } }

const CLASSIFY = { type: 'object', required: ['cause', 'rationale', 'instructions'],
  properties: { cause: { enum: ['product-bug', 'test-bug', 'environment', 'unclear'] },
                rationale: STR, instructions: STR } }

// ---- presets, roles, args ----
const PRESETS = {                                  // F-IP-L01: shorthand for until and gates
  build:    { until: 'end',      gates: { research: 'none',     spec: 'none' } },
  spec:     { until: 'spec',     gates: { research: 'escalate', spec: 'escalate' } },
  research: { until: 'research', gates: { research: 'escalate', spec: 'escalate' } },
  full:     { until: 'end',      gates: { research: 'agent',    spec: 'agent' } },
}
const TESTED = ['unit', 'http', 'unity-play', 'ui-flow']
const MAX_FIX_ROUNDS = 2
const MAX_CONTINUATIONS = 2
const COMMITTING = ['implement', 'write-tests', 'run-tests', 'deliver']
const ROLES = {
  preflight:     { type: 'loop-thinker',    model: 'haiku',  effort: 'low' },
  lead:          { type: 'loop-thinker',    model: 'sonnet', effort: 'medium' },
  researcher:    { type: 'loop-researcher', model: 'opus',   effort: 'high' },
  explorer:      { type: 'explorer',        model: 'haiku',  effort: 'low' },
  'spec-writer': { type: 'loop-thinker',    model: 'opus',   effort: 'high' },
  reviewer:      { type: 'loop-thinker',    model: 'opus',   effort: 'high' },
  implementer:   { type: 'loop-coder',      model: 'sonnet', effort: 'medium' },
  'test-writer': { type: 'loop-coder',      model: 'sonnet', effort: 'medium' },
  'test-runner': { type: 'loop-coder',      model: 'haiku',  effort: 'low' },
}

function resolveArgs(raw) {
  const r = raw || {}
  const preset = r.preset || 'build'
  const p = PRESETS[preset]
  if (!p) return { error: `unknown preset ${preset}` }
  for (const k of ['specDepth', 'research'])             // F-IP-L02: route decisions live on the item
    if (r[k] !== undefined) return { error: `${k} is a plan field of the item, not a launch argument` }
  if (typeof r.key !== 'string' || !r.key) return { error: 'missing key' }
  const until = r.until || p.until
  if (!['research', 'spec', 'implement', 'end'].includes(until)) return { error: `bad until ${until}` }
  const gates = { ...p.gates, ...(r.gates || {}) }
  for (const g of ['research', 'spec'])
    if (!['none', 'agent', 'escalate'].includes(gates[g])) return { error: `bad gate ${g}=${gates[g]}` }
  const roles = {}
  for (const k of Object.keys(ROLES)) roles[k] = { ...ROLES[k] }
  for (const [field, arg, allowed] of [['model', 'models', null], ['effort', 'efforts', ['low', 'medium', 'high', 'xhigh', 'max']]]) {
    const o = r[arg]
    if (o === undefined || o === null) continue
    if (typeof o !== 'object' || Array.isArray(o)) return { error: `${arg} must be an object` }
    for (const [role, v] of Object.entries(o)) {
      if (!Object.prototype.hasOwnProperty.call(ROLES, role)) return { error: `${arg}: unknown role ${role}` }
      if (typeof v !== 'string' || !v) return { error: `${arg}.${role} must be a non-empty string` }
      if (allowed && !allowed.includes(v)) return { error: `${arg}.${role}: bad effort ${v}` }
      roles[role][field] = v
    }
  }
  const placement = resolvePlacement(r.placement)
  if (placement.error) return { error: placement.error }
  let state = null
  if (r.state !== undefined && r.state !== null) {
    if (typeof r.state !== 'object' || Array.isArray(r.state)) return { error: 'state must be an object' }
    state = r.state
  }
  return { key: r.key, preset, until, gates, roles, placement: placement.value, state,
           gatesResearchGiven: !!(r.gates && r.gates.research !== undefined),
           placementGiven: r.placement !== undefined && r.placement !== null }
}

// Placement: where the run commits. Prepared by the controller; roles only verify it.
// Three modes (current, branch, worktree), one entry each here; the controller prepares each before launch.
const ABS_PATH = /^(?:[A-Za-z]:[\\/]|\/|\\\\)/        // E:/x, E:\x, /e/x, /tmp/x, \\server\share
const trimSep = s => String(s || '').trim().replace(/[\\/]+$/, '')
// current and branch: an optional `checkout` (the item's repo directory, absolute, no ') the roles verify the branch in.
const checkoutOf = o => {
  if (o.checkout === undefined || o.checkout === null || o.checkout === '') return { value: '' }
  const c = typeof o.checkout === 'string' ? o.checkout.trim() : ''
  if (!c || !ABS_PATH.test(c)) return { error: `placement.checkout must be an absolute path: ${o.checkout}` }
  if (c.includes("'")) return { error: "placement.checkout must not contain '" }
  return { value: trimSep(c) || c }
}
const PLACEMENT_MODES = {
  current: o => { const c = checkoutOf(o); return c.error ? c : { mode: 'current', ...(c.value ? { checkout: c.value } : {}) } },
  branch: o => {
    if (!(typeof o.name === 'string' && o.name.trim())) return { error: 'placement.branch needs a non-empty name' }
    const c = checkoutOf(o)
    return c.error ? c : { mode: 'branch', name: o.name.trim(), ...(c.value ? { checkout: c.value } : {}) }
  },
  worktree: o => {
    const name = typeof o.name === 'string' ? o.name.trim() : ''
    const path = typeof o.path === 'string' ? o.path.trim() : ''
    if (!name) return { error: 'placement.worktree needs a non-empty name' }
    if (!path) return { error: 'placement.worktree needs a non-empty path' }
    if (!ABS_PATH.test(path)) return { error: `placement.worktree path must be absolute: ${path}` }
    if ((name + path).includes("'")) return { error: "placement.worktree name and path must not contain '" }
    return { mode: 'worktree', name, path: trimSep(path) || path }
  },
}
function resolvePlacement(raw) {
  if (raw === undefined || raw === null) return { value: { mode: 'current' } }
  if (typeof raw !== 'object' || Array.isArray(raw)) return { error: 'placement must be an object' }
  if (!Object.prototype.hasOwnProperty.call(PLACEMENT_MODES, raw.mode)) return { error: `unknown placement mode ${raw.mode}` }
  const v = PLACEMENT_MODES[raw.mode](raw)
  return v.error ? { error: v.error } : { value: v }
}

// F-IP-P04: the start state's shape; returns what is wrong, or ''
function stateProblem(st) {
  const obj = v => v && typeof v === 'object' && !Array.isArray(v)
  if (!obj(st)) return 'start state is not an object'
  if (typeof st.id !== 'string' || !st.id) return 'start state has no id'
  if (!obj(st.slots)) return 'start state has no slots'
  for (const n of SLOT_NAMES)
    if (!obj(st.slots[n]) || typeof st.slots[n].filled !== 'boolean') return `start state has no slot ${n}`
  const p = st.plan
  if (!obj(p) || typeof p.research !== 'string' || typeof p.spec !== 'string' || !Array.isArray(p.test)) return 'start state has no plan'
  if (typeof st.acceptance !== 'boolean') return 'start state has no acceptance'
  if (st.acceptanceLines !== undefined && st.acceptanceLines !== null && !(Array.isArray(st.acceptanceLines) && st.acceptanceLines.every(s => typeof s === 'string'))) return 'start state has bad acceptanceLines'
  const s = st.start
  if (!obj(s) || typeof s.claimed !== 'boolean') return 'start state has no start.claimed'
  if (!obj(s.placement) || typeof s.placement.ok !== 'boolean') return 'start state has no start.placement'
  if (!obj(s.bindings) || typeof s.bindings.exists !== 'boolean') return 'start state has no start.bindings'
  return ''
}

const a = resolveArgs(args)
if (a.error) return { outcome: 'blocked', key: args && args.key, reason: `bad args: ${a.error}`,
                      heldClaim: false, stage: '', controllerCommands: [], agents: 0 }

const ignored = a.until === 'research' || a.until === 'spec'   // runs that stop before implement ignore placement
let KEY = a.key
const out = { outcome: null, key: KEY, preset: a.preset, stage: '', path: null, testModes: [], plan: { research: '', spec: '', test: [], decidedByRun: [] },
              stagesRun: [], agents: 0, fixRounds: 0, continuations: 0, brokenTests: [], deliveredBy: null, evidence: {}, commits: [], branch: '', placement: { mode: a.placement.mode, branch: '', path: a.placement.path || '' },
              followups: [], controllerCommands: [], heldClaim: false, takenOverFrom: '',
              workDir: `.anthill/backlog/work/${KEY}`,
              models: Object.fromEntries(Object.entries(a.roles).map(([k, v]) => [k, v.model])) }
const classifications = []
let lastReport = null
let acceptanceLines = null            // the start state's Acceptance lines; null = coverage skipped
let expectedBranch = ''
let place = null                     // worktree mode, after preflight: { root, repo, checkout, branch }
const handle = () => `task-loop:${KEY}`
const dir = () => `.anthill/backlog/work/${KEY}`
const wdir = () => place ? `${place.root}/.anthill/backlog/work/${KEY}` : dir()
const cli = () => place ? `anthill --root '${place.root}'` : 'anthill'
const checkoutDir = () => place ? place.checkout : (a.placement.checkout || '')
const checkoutLine = () => checkoutDir() ? [`CHECKOUT: ${checkoutDir()}`] : []
const placementLine = p => p.mode === 'branch' ? `mode=branch name=${p.name}`
  : p.mode === 'worktree' ? `mode=worktree name=${p.name} path=${p.path}` : 'mode=current'
// F-IP-P04: a run that never held the claim ends blocked with no controller command
const early = reason => ({ ...out, outcome: 'blocked', reason: `preflight: ${reason}`, heldClaim: false, stage: '', controllerCommands: [] })
const STOP = Symbol('stop')
const stop = (outcome, fields) => ({ [STOP]: true, outcome, ...fields })

// F-TL-D06: the first acceptance check that did not pass, or undefined
const TAG = /^\[(controller|user)\]/
const tagOf = c => { const t = (acceptanceLines && typeof acceptanceLines[c.line - 1] === 'string')
  ? acceptanceLines[c.line - 1] : String(c.check || ''); const m = TAG.exec(t.trim()); return m ? m[1] : '' }
// the status the script acts on: a tagged line is pending with the tag's owner whatever the role said
const stateOf = c => { const tag = tagOf(c)
  if (tag) return { status: 'pending', owner: tag, tagged: true }
  if (c.status === 'passed') return { status: 'passed' }
  if (c.status === 'pending') return { status: 'pending', owner: c.owner === 'user' ? 'user' : 'controller', tagged: false }
  return { status: 'failed' } }
const checksOf = r => (r && Array.isArray(r.acceptanceChecks)) ? r.acceptanceChecks : []
const failedCheck = r => checksOf(r).find(c => stateOf(c).status === 'failed')
const checkLine = c => `${c.check}: ${c.command} (exit ${c.exitCode})`
const missingLines = r => { if (!acceptanceLines) return []
  const have = new Set(checksOf(r).map(c => c.line))
  return acceptanceLines.map((_, i) => i + 1).filter(n => !have.has(n)) }
function acceptanceSummary(r) {
  const s = checksOf(r).map(c => ({ c, ...stateOf(c) }))
  const passed = s.filter(x => x.status === 'passed').length
  const pend = s.filter(x => x.status === 'pending')
  let t = `acceptance ${passed} passed`
  if (pend.length) {
    const by = ['controller', 'user'].map(o => [o, pend.filter(x => x.owner === o).length]).filter(([, n]) => n)
    t += `, ${pend.length} pending (${by.map(([o, n]) => `${o}: ${n}`).join(', ')})`
    const un = pend.filter(x => !x.tagged).map(x => x.c.line).sort((p, q) => p - q)
    if (un.length) t += `, untagged pending lines: ${un.join(', ')}`
  }
  return t
}
function recordChecks(r, by) {
  if (r && Array.isArray(r.acceptanceChecks)) out.evidence.acceptance = { by, checks: r.acceptanceChecks }
}

async function call(stageName, roleName, facts, schema, phaseTitle) {
  out.agents += 1
  const spec = a.roles[roleName]
  const type = roleName === 'test-runner' && out.testModes.includes('ui-flow') ? 'loop-frontend-tester' : spec.type
  const r = await agent(`${roleContract(roleName)}\n\n${facts}`, {
    agentType: `anthill-claude:${type}`, model: spec.model, effort: spec.effort,
    schema, label: `${stageName} ${KEY}`, phase: phaseTitle })
  out.stagesRun.push(stageName)
  return r
}

// One working stage. Throws a stop on null / blocked / escalate.
async function run(stageName, roleName, prompt, schema, phaseTitle, allowMisrouted = false) {
  const r = await call(stageName, roleName, prompt, schema, phaseTitle)
  if (!r) throw stop('blocked', { reason: `${stageName}: agent died` })
  if (r.status === 'misrouted') {
    if (roleName === 'implementer' && allowMisrouted) return r
    throw stop('blocked', { reason: `${stageName}: misrouted outside a fix round` })
  }
  if (roleName === 'implementer' && out.path === 'trivial') recordChecks(r, 'implementer')
  if (r.status === 'blocked') throw stop('blocked', { reason: `${stageName}: ${r.reason}` })
  if (r.status === 'escalate') throw stop('escalate', { escalation: r.escalation, reason: `${stageName}: ${r.reason}` })
  if (roleName === 'implementer' && r.buildGate && r.buildGate.exitCode !== 0) {
    const broken = Array.isArray(r.brokenTests) ? r.brokenTests : []
    if (broken.length === 0)
      throw stop('blocked', { reason: `${stageName}: build gate failed: ${r.buildGate.command} (exit ${r.buildGate.exitCode})` })
    out.brokenTests.push(...broken)                        // the test-writer repairs exactly these files next
  }
  if (r.followups) out.followups.push(...r.followups)
  if (r.commits) out.commits.push(...r.commits)
  if (roleName === 'implementer' && r.branch) out.branch = r.branch
  return r
}

// Implement with continuation: a partial return starts a fresh implementer for the remaining waves.
async function implementStage(c, evidence, phaseTitle, allowMisrouted = false) {
  let impl = await run('implement', 'implementer', implementPrompt(c, evidence), IMPLEMENT, phaseTitle, allowMisrouted)
  while (impl.status === 'partial') {
    const left = Array.isArray(impl.remaining) ? impl.remaining : []
    // Empty remaining with broken test files: every wave is done; one continuation finishes api.md and returns done.
    const finish = left.length === 0 && out.brokenTests.length > 0
    if ((left.length === 0 && !finish) || out.continuations >= MAX_CONTINUATIONS)
      throw stop('blocked', { reason: `incomplete: ${left.length ? left.join(', ') : 'no remaining waves named'}` })
    out.continuations += 1
    impl = await run('implement', 'implementer', implementPrompt(c, evidence, finish ? [] : left), IMPLEMENT, phaseTitle, allowMisrouted)
  }
  return impl
}

// Delivery is a controller command: the script validates the return, then emits stage + deliver
// as controllerCommands. The agent supplies evidence.md and never delivers.
function delivered(r, by) {
  const f = failedCheck(r)
  if (f) throw stop('blocked', { reason: `acceptance check failed: ${checkLine(f)}` })
  const miss = missingLines(r)
  if (miss.length) throw stop('blocked', { reason: `acceptance lines without an entry: ${miss.join(', ')}` })
  let line
  if (by === 'implementer') {
    if (!r || !r.buildGate || r.buildGate.exitCode !== 0)
      throw stop('blocked', { reason: `deliver by ${by}: build gate did not exit 0` })
    line = `build exit 0, ${acceptanceSummary(r)}`
  } else {
    if (!r || r.result !== 'pass') throw stop('blocked', { reason: `deliver by ${by}: Result is not pass` })
    line = `tests pass, ${acceptanceSummary(r)}`
  }
  const evidence = `${dir()}/evidence.md`
  out.controllerCommands.push(
    ['anthill', 'backlog', 'stage', KEY, 'deliver', '--by', handle()],
    ['anthill', 'backlog', 'deliver', KEY, '--by', handle(),
     '--evidence', `${evidence}: ${line}`, '--evidence-file', evidence])
  out.deliveredBy = by
  return { ...out, outcome: 'delivered', stage: 'deliver' }
}

async function gate(which, producerRole, ranNow, recordedStage, gates) {
  const mode = gates[which]
  const applies = ranNow || recordedStage === which                  // F-TL-G01
  if (!applies || recordedStage === `${which}-review` || mode === 'none') return   // F-TL-G02, G03
  if (mode === 'escalate')
    throw stop('review', { stage: `${which}-review`, reviewFile: `${dir()}/${which}.md` })
  const ph = which === 'research' ? 'Research' : 'Spec'
  const v = await call(`review-${which}`, 'reviewer', reviewPrompt(which), REVIEW, ph)
  if (!v) throw stop('blocked', { reason: `${which} review: agent died` })
  if (v.verdict === 'escalate') throw stop('escalate', { escalation: v.escalation, reason: `${which} review: ${v.summary}` })
  if (v.verdict === 'revise') await run(which, producerRole, revisePrompt(which, v.findings), STAGE, ph)
}

async function runTests(mode) {
  let r = await call('run-tests', 'test-runner', runTestsPrompt(mode), RUN_TESTS, 'Test')
  if (!r) throw stop('blocked', { reason: 'run-tests: agent died' })
  if (r.result === 'pass' && failedCheck(r)) r = { ...r, result: 'fail' }
  out.evidence.tests = { by: 'test-runner', result: r.result, runs: r.runs }
  out.evidence.acceptance = { by: 'test-runner', checks: Array.isArray(r.acceptanceChecks) ? r.acceptanceChecks : [] }
  lastReport = r
  return r
}

try {
  // ---- preflight (F-IP-P01..P05): the start state is the script's only source of item state ----
  phase('Preflight')
  let st = a.state
  if (!st) {
    const pre = await call('preflight', 'preflight', preflightPrompt(), PREFLIGHT, 'Preflight')
    if (!pre) return early('agent died')
    if (pre.exitCode !== 0) return early(`command exited ${pre.exitCode}`)
    try { st = JSON.parse(pre.stdout) } catch (e) { return early('stdout is not JSON') }
  }
  const bad = stateProblem(st)
  if (bad) return early(bad)
  if (!st.start.claimed) return early('not claimed')

  KEY = st.id
  out.key = KEY
  out.workDir = dir()
  out.heldClaim = true
  const before = st.start['claimed-by-before']
  if (typeof before === 'string' && before && before !== handle()) out.takenOverFrom = before
  if (Array.isArray(st.problems) && st.problems.length) throw stop('blocked', { reason: `work directory: ${st.problems[0]}` })
  if (!st.start.bindings.exists) throw stop('blocked', { reason: 'no .anthill/task-loop/bindings.md' })

  const sp = st.start.placement
  const recorded = st.stage || ''
  const slots = {}
  for (const n of SLOT_NAMES) slots[n] = st.slots[n].filled
  slots.testReport = slots['test-report']
  const tr = st.slots['test-report']
  const storedResult = !tr.filled ? 'none' : (tr.result === 'pass' || tr.result === 'fail') ? tr.result : 'error'   // unknown reads as error (F-IP-P05)
  const P = { research: st.plan.research, spec: st.plan.spec, test: [...st.plan.test] }
  let acceptance = st.acceptance
  acceptanceLines = Array.isArray(st.acceptanceLines) ? [...st.acceptanceLines] : null
  const G = { ...a.gates }
  expectedBranch = sp.branch || ''
  out.branch = expectedBranch
  out.placement = { mode: a.placement.mode, branch: expectedBranch, path: a.placement.path || '' }
  if (a.placement.mode === 'worktree' && !ignored) {
    const root = trimSep(st.root)
    if (!root) throw stop('blocked', { reason: 'preflight: worktree placement: root not reported' })
    place = { root, repo: trimSep(sp.repo), checkout: a.placement.path, branch: a.placement.name }
  }
  out.plan = { ...P, decidedByRun: [] }

  // ---- explore (F-IP-S01) ----
  if (!slots.context) {
    phase('Explore')
    await run('explore', 'explorer', explorePrompt(), STAGE, 'Explore')
    slots.context = true
  }

  // ---- plan (F-IP-S02) ----
  const resolved = { research: P.research !== '' || slots.research, spec: P.spec !== '' || slots.spec, test: P.test.length > 0 }
  let ranSpec = false, specRole = 'spec-writer'
  if (!resolved.research || !resolved.spec || !resolved.test || !acceptance) {
    phase('Plan')
    const undecided = ['research', 'spec', 'test'].filter(k => !resolved[k])
    const researchRuns = P.research === 'needed' && !slots.research
    const wantBrief = !slots.spec && a.until !== 'research' && (P.spec === '' || P.spec === 'brief') && !researchRuns
    const pr = await run('plan', 'lead', leadStagePrompt(undecided, !acceptance, wantBrief, !resolved.research), PLAN, 'Plan')
    if (undecided.includes('research') && typeof pr.research === 'string') P.research = pr.research
    if (undecided.includes('spec') && typeof pr.spec === 'string') P.spec = pr.spec
    if (undecided.includes('test') && Array.isArray(pr.test)) P.test = [...pr.test]
    const decided = (Array.isArray(pr.decided) ? pr.decided : []).filter(k => undecided.includes(k))
    for (const k of undecided)
      if (k === 'test' ? P.test.length === 0 : (P[k] === '' && !slots[k]))
        throw stop('blocked', { reason: `plan: ${k} still undecided` })
    if (pr.wroteAcceptance) { acceptance = true; acceptanceLines = null }
    if (pr.wroteBriefSpec && wantBrief) { slots.spec = true; ranSpec = true; specRole = 'lead' }
    out.plan = { ...P, decidedByRun: decided }
    // F-IP-L04: research the lead discovered is reviewed unless the launch named its own research gate
    if (decided.includes('research') && P.research === 'needed' && !a.gatesResearchGiven) G.research = 'escalate'
  }
  out.testModes = P.test
  const tested = P.test.some(m => TESTED.includes(m))
  out.path = tested ? 'tested' : 'trivial'

  // ---- recipes and path-bound entries (F-IP-S03) ----
  const recipes = Array.isArray(st.start.bindings.recipes) ? st.start.bindings.recipes : []
  const missing = P.test.filter(m => TESTED.includes(m) && !recipes.includes(m))
  if (missing.length) throw stop('blocked', { reason: `no test recipe for mode ${missing.join(', ')}` })
  if (a.placement.mode === 'worktree' && !ignored) {
    const bound = Array.isArray(st.start.bindings['path-bound']) ? st.start.bindings['path-bound'] : []
    const hit = bound.find(b => b.section === 'build-gate' ||
      (tested && (b.section === 'test-compile-gate' || P.test.some(m => TESTED.includes(m) && b.section === `recipe:${m}`))))
    if (hit) throw stop('blocked', { reason: `worktree placement: ${hit.section} is path-bound: ${hit.value}` })
  }

  // ---- research (F-IP-S04) ----
  if (a.until === 'research' && P.research === 'none' && !slots.research)
    throw stop('blocked', { reason: `until research: the item's plan says research none` })
  let ranResearch = false
  if (P.research === 'needed' && !slots.research) {
    phase('Research')
    await run('research', 'researcher', researchPrompt(), STAGE, 'Research')
    slots.research = true; ranResearch = true
  }
  await gate('research', 'researcher', ranResearch, recorded, G)
  if (a.until === 'research') throw stop('review', { stage: 'research-review', reviewFile: `${dir()}/research.md` })

  // ---- spec (F-IP-S05): brief written in the plan call is already filled ----
  if (!slots.spec) {
    phase('Spec')
    const depth = P.spec === 'full' ? 'full' : 'brief'
    specRole = depth === 'full' ? 'spec-writer' : 'lead'
    await run('spec', specRole, specPrompt(depth), STAGE, 'Spec')
    slots.spec = true; ranSpec = true
  }
  await gate('spec', specRole, ranSpec, recorded, G)
  if (a.until === 'spec') throw stop('review', { stage: 'spec-review', reviewFile: `${dir()}/spec.md` })

  // ---- placement (F-IP-P04, rows reached at implement) ----
  if (!sp.ok) throw stop('blocked', { reason: sp.reason })
  if (a.placementGiven && sp.mode !== a.placement.mode)
    throw stop('blocked', { reason: `placement mismatch: start state has mode ${sp.mode}, launch has ${a.placement.mode}` })

  // ---- implement (supplies evidence.md on the trivial path; the controller delivers) ----
  const implEvidence = !tested && a.until === 'end'
  if (!slots.api) {
    phase('Implement')
    const impl = await implementStage(null, implEvidence ? 'new' : null, 'Implement')
    out.evidence.build = { by: 'implementer', ...impl.buildGate }
    slots.api = true
    if (implEvidence) return delivered(impl, 'implementer')
  }
  if (a.until === 'implement') throw stop('review', { stage: 'implement', reviewFile: `${dir()}/api.md` })
  if (!tested) {                                            // api filled by an earlier launch (F-TL-D05)
    phase('Deliver')
    const d = await run('implement', 'implementer', implementPrompt(null, 'resume'), IMPLEMENT, 'Deliver')
    out.evidence.build = { by: 'implementer', ...d.buildGate }
    return delivered(d, 'implementer')
  }

  // ---- tests (the runner supplies evidence.md on pass; the controller delivers) ----
  phase('Test')
  if (!slots.tests) {
    const wt = await run('write-tests', 'test-writer', writeTestsPrompt(null, null, out.brokenTests), WRITE_TESTS, 'Test')
    out.evidence.compile = { by: 'test-writer', ...wt.compileGate }
    slots.tests = true
  }
  // F-IP-R02: a stored report is read by its result; error or unparseable reruns the tests
  if (storedResult === 'pass') {
    phase('Deliver')
    return delivered(await runTests('from-report'), 'test-runner')
  }
  let report = storedResult === 'fail' ? { result: 'fail', fromDisk: true } : await runTests('on-pass')
  while (report.result !== 'pass') {
    if (out.fixRounds >= MAX_FIX_ROUNDS)
      throw stop('escalate', { reason: `tests still failing after ${MAX_FIX_ROUNDS} fix rounds`,
                               escalation: fixLoopEscalation(report) })
    if (report.result === 'error')                           // the run could not execute: environment, no classify
      throw stop('blocked', { reason: 'run-tests environment: the test run could not execute (Result: error)' })
    const c = await call('classify', 'lead', classifyPrompt(), CLASSIFY, 'Test')
    if (!c) throw stop('blocked', { reason: 'classify: agent died' })
    classifications.push(c)
    if (c.cause === 'environment') throw stop('blocked', { reason: `run-tests environment: ${c.rationale}` })
    if (c.cause === 'unclear') throw stop('escalate', { reason: 'test failure cause unclear', escalation: classifyEscalation(c) })
    out.fixRounds += 1
    if (c.cause === 'product-bug') {
      out.brokenTests = []
      out.continuations = 0
      const impl = await implementStage(c, false, 'Test', true)
      if (impl.status === 'misrouted') {
        out.fixRounds += 1                                   // the reroute is a fix round
        const wt = await run('write-tests', 'test-writer', writeTestsPrompt(c, impl.reason), WRITE_TESTS, 'Test')
        out.evidence.compile = { by: 'test-writer', ...wt.compileGate }
      } else {
        out.evidence.build = { by: 'implementer', ...impl.buildGate }
        if (out.brokenTests.length) {                          // compile repair of exactly those test files
          const wt = await run('write-tests', 'test-writer', writeTestsPrompt(null, null, out.brokenTests), WRITE_TESTS, 'Test')
          out.evidence.compile = { by: 'test-writer', ...wt.compileGate }
        }
      }
    } else {
      const wt = await run('write-tests', 'test-writer', writeTestsPrompt(c), WRITE_TESTS, 'Test')
      out.evidence.compile = { by: 'test-writer', ...wt.compileGate }
    }
    report = await runTests('on-pass')
  }
  return delivered(report, 'test-runner')

} catch (e) {
  if (!e || !e[STOP]) throw e
  const { outcome, reason, escalation, reviewFile } = e
  const cmd = (...rest) => ['anthill', 'backlog', ...rest]
  if (outcome === 'blocked') {
    out.controllerCommands.push(cmd('block', KEY, reason))
    return { ...out, outcome, reason, stage: null }        // the stopping stage stays recorded
  }
  const stage = outcome === 'escalate' ? 'escalated' : e.stage
  out.controllerCommands.push(cmd('stage', KEY, stage, '--by', handle()))
  return { ...out, outcome, reason, escalation, reviewFile, stage }
}

// ---- prompt builders: per-run facts only, never a role rule (F-TL-A04) ----

function facts(stage, extra, noStageCommand) {
  return [
    `KEY: ${KEY}`,
    `HANDLE: ${handle()}`,
    `PLACEMENT: ${placementLine(a.placement)}`,
    ...(place ? [`ROOT: ${place.root}`, `REPO: ${place.repo}`, `CHECKOUT: ${place.checkout}`, `BRANCH: ${place.branch}`] : checkoutLine()),
    `WORK DIRECTORY: ${wdir()}`,
    `STAGE: ${stage}`,
    noStageCommand ? `Run no stage command.` : `First command: ${cli()} backlog stage ${KEY} ${stage} --by ${handle()}`,
    `Inputs: run \`${cli()} backlog work ${KEY} --json\` and read each slot's \`path\`.${place ? ' Resolve a relative path against ROOT.' : ''}`,
    ...(!noStageCommand && COMMITTING.includes(stage) ? [`EXPECTED BRANCH: ${expectedBranch}`] : []),
    ...extra,
  ].join('\n')
}

function acceptanceFacts() {
  return acceptanceLines
    ? [`ACCEPTANCE LINES (${acceptanceLines.length}; one entry per line, numbered as here):`, ...acceptanceLines.map((l, i) => `${i + 1}. ${l}`)]
    : [`ACCEPTANCE LINES: not given; number the top-level list items of the item's ## Acceptance from 1.`]
}

function preflightPrompt() {
  const p = a.placement
  const q = v => `'${v}'`
  const co = p.checkout ? ` --checkout ${q(p.checkout)}` : ''
  const flags = ignored ? ''                                                       // F-IP-P03: research and spec runs pass no placement flag; an omitted placement is current
    : p.mode === 'current' ? ` --placement current${co}`
    : p.mode === 'branch' ? ` --placement branch --branch ${p.name}${co}`
    : ` --placement worktree --branch ${p.name} --worktree ${q(p.path)}`
  return `anthill backlog work ${KEY} --start${flags} --json`
}

function leadStagePrompt(undecided, needAcceptance, wantBrief, researchUndecided) {
  return facts('plan', [
    `UNDECIDED: ${undecided.length ? undecided.join(', ') : 'none'}`,
    `ACCEPTANCE: ${needAcceptance ? 'missing, draft it' : 'present'}`,
    `UNTIL: ${a.until}`,
    wantBrief
      ? (researchUndecided
        ? `BRIEF SPEC: part of this call; write the brief spec if you decide \`brief\` and \`none\``
        : `BRIEF SPEC: part of this call; write the brief spec if you decide \`brief\`, or the item's spec is brief`)
      : `BRIEF SPEC: not part of this call`,
  ])
}

function researchPrompt() {
  return facts('research', [`Write ${wdir()}/research.md.`])
}

function explorePrompt() {
  return facts('explore', [
    `Brief for the explorer: repo = ${place ? `${place.checkout} (the run's git worktree; use absolute paths under it)` : 'the current working directory'}. Task = the item, plus the spec when its slot is filled, else the requirements slot.`,
    `Find, as a numbered list: 1. the files and types the change touches; 2. their entry points, callers and tests; 3. the build and test commands; 4. the docs that cover them.`,
    `Cap: 900 words.`,
    `REPORT TO ${wdir()}/context.md`,
  ])
}

function specPrompt(depth) {
  return facts('spec', [
    `Spec depth: ${depth}.`,
    `Write ${wdir()}/spec.md at depth ${depth}.`,
    depth === 'brief' ? `Also read ${wdir()}/context.md (the explorer has run since the plan call).` : `Read research, requirements, context and instructions when filled.`,
  ])
}

function implementPrompt(c, evidence, waves) {
  const lines = [evidence === 'resume'
    ? `EVIDENCE: yes. RESUME: api.md was written by an earlier launch. Re-read the stage files, confirm the change is present, re-run the build gate and update api.md's Build gate section, run the acceptance checks, write evidence.md. Make no other change.`
    : `EVIDENCE: ${evidence ? 'yes' : 'no'}`]
  if (evidence) lines.push(...acceptanceFacts())
  if (waves) lines.push(
    `CONTINUATION ${out.continuations} of ${MAX_CONTINUATIONS}: an earlier implementer returned partial. WAVES: ${waves.length ? waves.join(', ') : 'none'}. ${waves.length ? 'Implement only these waves; the others are committed.' : 'Every wave is committed: write api.md and return done.'}`)
  if (c) lines.push(
    `FIX ROUND ${out.fixRounds}: the lead classified the last test report as a product bug.`,
    `Lead's instructions: ${c.instructions}`,
    `Failure observations (fix against the spec; you have no test commands): see the Failures section of ${wdir()}/test-report.md.`)
  return facts('implement', lines)
}

function writeTestsPrompt(c, misroutedReason, broken) {
  const lines = []
  if (broken && broken.length) lines.push(
    `BROKEN TESTS: the implementer's build gate failed because these test files no longer compile: ${broken.join(', ')}.`,
    `Repair compilation in exactly those files (signatures, imports, names). Change no assertion and no expected value.`)
  if (c && misroutedReason) lines.push(
    `FIX ROUND ${out.fixRounds}: the implementer returned misrouted: ${misroutedReason}. The fix is a test edit.`,
    `Lead's instructions: ${c.instructions}`,
    `Edit only the test files listed in ${wdir()}/tests.md.`)
  else if (c) lines.push(
    `FIX ROUND ${out.fixRounds}: the lead classified the last test report as a test bug.`,
    `Lead's instructions: ${c.instructions}`,
    `Edit only the test files listed in ${wdir()}/tests.md.`)
  return facts('write-tests', lines)
}

function runTestsPrompt(mode) {
  const lines = [`MODE: ${mode}`]
  lines.push(mode === 'from-report'
    ? `From-report: read the passing ${wdir()}/test-report.md, write evidence.md. Run nothing.`
    : `Write evidence.md only when your own Result is pass.`)
  lines.push(...acceptanceFacts())
  return facts('run-tests', lines)
}

function classifyPrompt() {
  return facts('run-tests', [
    `TASK: classify the failing test report in ${wdir()}/test-report.md.`,
    `Fix rounds so far: ${out.fixRounds} of ${MAX_FIX_ROUNDS}.`,
    `Also read ${wdir()}/instructions.md when its slot is filled.`,
  ], true)
}

function reviewPrompt(which) {
  return facts(`${which}`, [
    `TASK: review ${wdir()}/${which}.md as the gate for the ${which} stage.`,
  ], true)
}

function revisePrompt(which, findings) {
  return facts(which, [
    `REVISION: a reviewer returned revise for ${wdir()}/${which}.md. Apply these findings and rewrite the file:`,
    ...findings.map((f, i) => `${i + 1}. issue: ${f.issue} / fix: ${f.fix}`),
  ])
}

function fixLoopEscalation(report) {
  return {
    question: `Tests still fail after ${MAX_FIX_ROUNDS} fix rounds on ${KEY}. How should the item proceed?`,
    context: `Last report result: ${report && report.result}. Report: ${dir()}/test-report.md. Classifications: ${classifications.map(c => `${c.cause} (${c.rationale})`).join(' | ') || 'none'}.`,
    options: [
      { option: 'Relaunch after the controller reads the report and adjusts the spec or instructions', tradeoff: 'costs another run; addresses a cause the loop could not classify' },
      { option: 'Block the item and hand it to a person', tradeoff: 'stops automated progress' },
    ],
    recommendation: 'Read the report, then relaunch with corrected instructions.',
  }
}

function classifyEscalation(c) {
  return {
    question: `The cause of the failing tests on ${KEY} is unclear. How should the item proceed?`,
    context: `The lead's rationale: ${c.rationale}. Instructions it gave: ${c.instructions}. Report: ${dir()}/test-report.md.`,
    options: [
      { option: 'Relaunch with the controller\'s own classification in instructions.md', tradeoff: 'needs the controller to read the report' },
      { option: 'Block the item', tradeoff: 'stops automated progress' },
    ],
    recommendation: 'Read the report, write the classification into instructions.md and relaunch.',
  }
}

// ---- role contracts (F-TL-A04, F-TL-A05); hoisted ----

function roleContract(role) {
  const frame = `You are one stage of the Anthill task loop for one backlog item. Your prompt gives the key, the handle task-loop:<KEY>, the work directory and the stage name.
- First command: \`anthill backlog stage <KEY> <stage> --by task-loop:<KEY>\` (a lead classifying or reviewing runs no stage command).
- Read inputs through \`anthill backlog work <KEY> --json\`: use each slot's \`path\`. Never open \`*.attach\` files.
- Write only the files your contract names. Run no \`anthill backlog\` verb except \`work\`, \`show\`, \`stage\` and those your contract names. \`block\`, \`close\`, \`release\` and \`approve\` are never yours: a hard stop is a \`blocked\` return, and the controller records it.
- Read instructions.md when its slot is filled.
- Worktree placement (your prompt has ROOT and CHECKOUT lines): the code under change is the git worktree at CHECKOUT, on BRANCH; REPO is the main checkout. Run every command that touches the code as \`cd '<CHECKOUT>' && …\` or \`git -C '<CHECKOUT>' …\`, use absolute paths under CHECKOUT for Read, Edit and Write, and run a bindings command meant for the item's repo inside CHECKOUT. Never edit, commit, check out or switch anything in REPO, and never create or remove a worktree. Pass \`--root '<ROOT>'\` to every \`anthill\` command. Read the work directory, \`.anthill/task-loop/bindings.md\` and \`.anthill/resources.md\` under ROOT, and resolve every relative slot \`path\` against ROOT. A lease on the repo's checkout (resources.md) is a lease on CHECKOUT.
- Never contact the user, never spawn agents, never launch workflows.
- Return only the structured result. Use \`blocked\` with a reason when you cannot proceed. Use \`escalate\` with the full escalation body (question, context, options with trade-offs, recommendation) when a decision is beyond your authority.`
  const contracts = {
    preflight: `ROLE: preflight. You relay one command's result and decide nothing.
Run the exact command line your prompt gives, once, from the current working directory, with no change. Return exitCode (the command's exit code) and stdout (its standard output copied character for character, with no edit, trim, summary or wrapping). Run nothing else.
Must not: edit any file, run any other command, interpret the output.`,
    lead: `ROLE: lead. You carry the loop's judgement.
PLAN (your prompt's STAGE is plan). Your prompt names UNDECIDED (the plan fields you decide), ACCEPTANCE (missing or present), UNTIL, and whether the brief spec is part of this call. Run no git command and no \`anthill\` verb beyond \`stage\`, \`show\`, \`work\` and \`plan\`. In order:
1. \`anthill backlog stage <KEY> plan --by task-loop:<KEY>\`.
2. Read the item (\`anthill backlog show <KEY>\`), the slot paths from \`anthill backlog work <KEY> --json\`, context.md, instructions.md and requirements.md when filled, and .anthill/task-loop/bindings.md.
3. Actionable? When the description does not say what to change, return status blocked with reason \`not actionable: <what is missing>\` and write nothing.
4. Decide each field named in UNDECIDED, and only those:
   - research: \`needed\` when a question that decides the design has no answer in the item, the slots or the code, and evidence can settle it. Signs: the item names alternatives without choosing; context.md shows no precedent for the change, or two viable approaches that touch different parts of the code; the item assumes something the code contradicts; the change depends on a library, API or protocol whose behaviour is not in the repo. Otherwise \`none\`. The questions go under \`Open questions:\` in the plan entry. A question only the user can decide (what the product should do) is not research: return status escalate with the full escalation body and write nothing.
   - spec: \`full\` when research is \`needed\` or present, or requirements.md is filled, or the change adds or alters a public interface or data shape, or spans more than three files or more than one wave; else \`brief\`. The design is known and small: brief; known and large: full; unknown: research, then full.
   - test: the modes the item's verify and ## Acceptance call for (none, build, manual, unit, http, unity-play, ui-flow; \`none\` only alone). With an empty verify: the tested mode whose recipe in bindings covers the code context.md shows under change; \`build\` when only a build check applies; \`none\` for prose and configuration with no build. A verify that names a test always yields a tested mode.
5. Acceptance (only when ACCEPTANCE says missing): write 2 to 6 observable, checkable outcomes derived from the description to <work dir>/acceptance-draft.md. A line no loop role can check starts with \`[user]\` (a person's look, a manual playtest) or \`[controller]\` (a check the controller runs, outside the run's repo or after delivery).
6. Write the plan entry to <work dir>/plan-entry.md, at most 20 lines, the four labelled lines \`Approach:\`, \`Look at:\`, \`Validation:\` (the test modes that apply and why; any acceptance line that needs a specific kind of check; with a verify naming \`manual\`, name the \`[user]\` lines) and \`Open questions:\` (the questions the research stage answers when research is needed; otherwise \`none\`). Each may continue over following lines.
7. Persist in one command: \`anthill backlog plan <KEY> [--research none|needed] [--spec brief|full] [--test <mode>[,<mode>...]] --plan-file <work dir>/plan-entry.md [--acceptance-file <work dir>/acceptance-draft.md] --by task-loop:<KEY> --json\`, with a flag only for each field you decide. Never pass --force or --clear. Exit 5 (a field was decided meanwhile): read the item again with show and return the values it holds, with decided listing only the fields this call wrote.
8. Brief spec (only when your prompt says it is part of this call, and only when your decisions make it apply: spec brief and research none, or the item's spec is brief and research is not needed): run \`anthill backlog stage <KEY> spec --by task-loop:<KEY>\` and write spec.md at depth brief (see SPEC below). Set wroteBriefSpec true; otherwise false.
Return: status ok; research, spec, test = the item's values after the plan command (a decided field you did not touch keeps its value); decided = the fields this call wrote; wroteAcceptance; wroteBriefSpec. For blocked or escalate return the status and reason (and the escalation body), the other fields empty.
SPEC (STAGE spec: the brief spec, in the plan call or as a separate call; a separate call also reads context.md): write spec.md from the item and instructions.md: first line \`# Spec — <KEY>\`, then \`Depth: brief\`, then the headings Goal, Design (approach hints, 1-10 lines), Files (each with one line of intent), Tests (the tests that cover the change and their mode, or "none (trivial path: <reason>)"), Acceptance, How to verify (build gate command; test recipe names from bindings). 10 to 30 lines in total. Name per change the implementation files, the tests and whether it is on the trivial path. Never give the implementer a "run these tests" done check.
CLASSIFY (your prompt says TASK: classify): read test-report.md, spec.md, api.md, tests.md, instructions.md (when filled) and the test files tests.md names. Return the cause (product-bug: the implementation contradicts the spec or acceptance; test-bug: a test contradicts the spec, api.md or acceptance; environment: the run could not execute; unclear) and instructions for the fixing role, stated as what is wrong against the spec, not as code. Precedence: the evidence rules (a failing test that tests.md does not list, or a failing acceptance check, never goes to the test-writer; an unlisted test that also fails without the run's changes, or a run that could not execute, is environment, otherwise an unlisted test is product-bug and a failing acceptance check is product-bug, environment or unclear), then the controller's routing in instructions.md (a line naming the fixing role for a failing listed test decides test-bug for the test-writer or product-bug for the implementer, never overrides environment, and a routing rule 1 forbids makes the cause unclear), then the cause definitions above; an acceptance entry with status pending is not a failure and never a cause; a failing test whose own setup (Arrange) prevents the behaviour under test is a test-bug.
Allowed evidence: CLI output you relay.
Must not: edit code or tests, write any file but plan-entry.md, acceptance-draft.md and a brief spec.md, pass --force or --clear, change a decided field, run builds or tests, deliver.`,
    researcher: `ROLE: researcher. You answer the item's open questions.
Read the item, instructions.md and requirements.md; investigate code, docs and the web. Write research.md with required headings in order: \`# Research — <KEY>\`, ## Questions (numbered), ## Findings (per question: the answer, with evidence: file:line, doc URL, command output), ## Options (where a question has several answers: options and trade-offs), ## Recommendation (one per question with options), ## Sources.
Must not: edit tracked files; decide product questions (you recommend).`,
    explorer: `ROLE: explorer. You produce the codebase fact report, under the worker-explore contract preloaded in your context.
Your prompt is an explore brief: repo and stack, the task, a numbered list of what to find, a word cap, and a REPORT TO <path> line. Write your report to that one path in the report format (\`# Context — <KEY>\`, one or two sentences on what exists today relative to the item, one numbered section per thing asked for, then a Docs list) and return the structured result.
Facts only. Write no other file.
Must not: recommend, edit any other file.`,
    'spec-writer': `ROLE: spec-writer. You write the full spec.
Read requirements.md, research.md, context.md, instructions.md and the item (those that are filled). Write spec.md at depth full: \`# Spec — <KEY>\`, \`Depth: full\`, then a core of about 150 lines with headings Goal, Design (the design, data shapes, signatures to add or change, edge cases), Waves index (one line per wave: id, what, files), Files (each file with one line of intent), Tests (the tests that cover the change and their mode, or "none (trivial path: <reason>)"), Acceptance (observable outcomes; copied or expanded from the item), How to verify (build gate command; test recipe names from bindings); then one \`## Wave <id>\` section per wave holding that wave's detail, so readers read the core, \`grep -n '^#'\` and only the sections they need. Every claim about existing code carries a file:line reference. Name per change the implementation files, the tests and whether it is on the trivial path. Never give the implementer a "run these tests" done check.
Must not: edit code; decide questions requirements.md leaves open (escalate instead).`,
    reviewer: `ROLE: reviewer. You are the agent gate. Your prompt names the file under review.
Read the gated file, the item, requirements.md and instructions.md. Check completeness against the item's acceptance, internal consistency, claims about code (spot-check the file:line references) and, for a spec, that it names per change the implementation files, the tests and the path, and gives the implementer no "run these tests" done check. Return pass; revise with concrete findings (issue and fix); or escalate when the output rests on an undecided product question. You run no stage command.
Must not: create, edit or delete any file.`,
    implementer: `ROLE: implementer. You make the change, and on the trivial path supply the evidence the controller delivers.
Read context.md when filled and spec.md as follows: a brief spec whole; a full spec is a core (Goal, Design, Waves index, Acceptance, How to verify) plus one section per wave, so read the core, run \`grep -n '^#' spec.md\`, then read only the sections of the waves you implement (a prompt line \`WAVES: <ids>\` names them). (In a fix round, the lead's instructions and the failure observations in your prompt). Before the first change run \`git -C '<CHECKOUT>' branch --show-current\` (CHECKOUT is the prompt's CHECKOUT line, the item's repo checkout; without one, \`git branch --show-current\`): it must equal the EXPECTED BRANCH in your prompt, else return blocked with reason \`placement mismatch: expected <x>, found <y>\`. Never create, check out or switch a branch. Then run \`git -C '<CHECKOUT>' log --oneline --grep '^<KEY>:'\` (without a CHECKOUT line, \`git log --oneline --grep '^<KEY>:'\`) and treat the commits it lists as work already done: read what they changed and implement only what the spec still lacks. Implement. Run the build gate from .anthill/task-loop/bindings.md until it passes. When the gate cannot pass because existing test files no longer compile under your change, do not edit them: return the gate as it exits and list those files in brokenTests (the test-writer repairs them); a failing gate with empty brokenTests blocks the run. With every wave implemented and the gate failing only on files in brokenTests, return status \`done\` and write api.md (its Build gate section shows the failing gate). When you cannot finish every wave in your turn, commit the finished waves, write no api.md and return status \`partial\` with remaining = the unfinished wave ids (\`partial\` only for unfinished waves, always named in remaining); a fresh implementer continues (at most 2 continuations). followups are for out-of-scope finds only, never for unfinished work. Commit path-scoped with the key in the message, per "Branch and commit policy" in .anthill/task-loop/bindings.md (commit conventions). Return in \`branch\` the branch you confirmed. In a fix round, when the lead's instructions require creating, editing or deleting a test file or fixture, make no change and return status \`misrouted\` with a reason naming the test and why the fix belongs to the test-writer; buildGate {command:'', exitCode:0}, commits [], branch = current branch; write no api.md. Write api.md last: \`# API — <KEY>\`, ## Summary (one paragraph), ## Interfaces (per public symbol, endpoint or command: exact signature, behaviour, errors), ## Edge cases, ## Files changed (paths, one line each), ## Commits (hashes, one per line), ## Build gate (command, exit code, last lines of output).
EVIDENCE: yes (trivial path only): after the build gate passes and the commits, and before writing api.md, run the acceptance checks: read the item's ## Acceptance (\`anthill backlog show <KEY>\`) and report in acceptanceChecks: record one entry per Acceptance line, in order: \`line\` = its number in your prompt's ACCEPTANCE LINES (without that list, the top-level list items of ## Acceptance numbered from 1; prose outside a list item is no line); \`check\` = the line's wording. A line starting \`[controller]\` or \`[user]\` is not yours: record status \`pending\`, owner = that tag, and do not run it. Any other line: run the check it names (a named check without a literal command becomes the command that performs it) and record status \`passed\` or \`failed\` with command, exitCode and tail (last lines of output). A check passes when it shows what its line asks for (exit 0 unless the line names another outcome). An untagged line you cannot check (no command can show it, or it concerns files outside the run's repo): status \`pending\`, owner \`controller\`, reason = why. Never omit a line. A failing check is fixed against the spec and re-run, like the build gate. A check that still fails or cannot run: return blocked with reason "acceptance check failed: <check>: <command> (exit <code>)", write no api.md and no evidence.md. A check that is a test suite, test recipe or test runner is not yours: return blocked with reason "acceptance check is a test on the trivial path: <check>". No entry is failed, or no Acceptance line: write api.md, then evidence.md with \`# Evidence — <KEY>\`, \`Path: trivial\`, then ## Build gate (implementer, api.md) and ## Commits, both copied verbatim from api.md, and ## Acceptance checks (one entry per Acceptance line: line, status, wording; passed or failed: command, exit code, last lines; pending: owner, reason; or the line "none named"); add no other claim. Run no \`anthill backlog\` deliver or stage-deliver command: the controller delivers from your return.
With EVIDENCE: no, run no acceptance check and write no evidence.md.
A prompt that says RESUME: api.md exists from an earlier launch; re-run the build gate and the acceptance checks (no fixing; the same per-line entries), update api.md's Build gate section, write evidence.md; a failed entry returns blocked as above; make no other change.
Allowed evidence: the build gate (command, exit code) and, with EVIDENCE: yes, the acceptance checks (command, exit code, last lines). Nothing else.
Must not: create, edit or delete test files or fixtures; run any test suite, test recipe or test runner; claim tests pass; deliver, ever.`,
    'test-writer': `ROLE: test-writer. You write the tests.
Read spec.md (its Tests and Acceptance), api.md, the item's verify and Acceptance, the test recipes in .anthill/task-loop/bindings.md and existing tests for conventions. Write test cases derived from the spec and acceptance, not from the implementation. Before committing run \`git -C '<CHECKOUT>' branch --show-current\` (CHECKOUT is the prompt's CHECKOUT line, the item's repo checkout; without one, \`git branch --show-current\`): it must equal the EXPECTED BRANCH in your prompt, else return blocked with reason \`placement mismatch: expected <x>, found <y>\`. Never create, check out or switch a branch. Run the test compile gate from bindings; commit path-scoped with the key in the message, per "Branch and commit policy" in .anthill/task-loop/bindings.md (commit conventions). Write tests.md: \`# Tests — <KEY>\`, ## Cases (numbered: case -> which acceptance line or spec requirement it covers), ## Files (test files created or modified), ## Recipe (test mode(s) and the bindings recipe name(s) the runner uses, with arguments), ## Commits, ## Compile gate (command, exit code, last lines of output).
A prompt with BROKEN TESTS: edit only the listed files, only to restore compilation (signatures, imports, names); change no assertion or expected value.
In a fix round: edit only the test files listed in this run's tests.md. A failing test that tests.md does not list is outside the run.
Allowed evidence: the tests compile.
Must not: read implementation files beyond the signatures api.md lists (you may open a file api.md names to confirm a signature, never to derive expected behaviour); run the tests; edit implementation files; weaken or delete a test this run did not write; deliver.`,
    'test-runner': `ROLE: test-runner. You run the tests and, on a pass, supply the evidence the controller delivers.
Read tests.md's Recipe section, the recipes in .anthill/task-loop/bindings.md and the item's ## Acceptance (\`anthill backlog show <KEY>\`). Before running anything run \`git -C '<CHECKOUT>' branch --show-current\` (CHECKOUT is the prompt's CHECKOUT line, the item's repo checkout; without one, \`git branch --show-current\`): it must equal the EXPECTED BRANCH in your prompt, else return blocked with reason \`placement mismatch: expected <x>, found <y>\`. Never create, check out or switch a branch. Take any lease a recipe names, per .anthill/resources.md; run each recipe; release the lease. Then run the acceptance checks and report in acceptanceChecks: record one entry per Acceptance line, in order: \`line\` = its number in your prompt's ACCEPTANCE LINES (without that list, the top-level list items of ## Acceptance numbered from 1; prose outside a list item is no line); \`check\` = the line's wording. A line starting \`[controller]\` or \`[user]\` is not yours: record status \`pending\`, owner = that tag, and do not run it. Any other line: run the check it names (a named check without a literal command becomes the command that performs it) and record status \`passed\` or \`failed\` with command, exitCode and tail (last lines of output). A check passes when it shows what its line asks for (exit 0 unless the line names another outcome). An untagged line you cannot check (no command can show it, or it concerns files outside the run's repo): status \`pending\`, owner \`controller\`, reason = why. Never omit a line. A line the test run covers (tests.md ## Cases names it) is recorded from the recipe run: \`passed\` when every covering case passed, else \`failed\`; command = the recipe command; \`cases\` = those tests.md case numbers. A check whose command is a recipe run already recorded in this report is recorded from that run, not run again. A check that is a test is yours to run. Write test-report.md: \`# Test report — <KEY>\`, a blank line, then line 3 exactly \`Result: pass\` or \`Result: fail\` or \`Result: error\` (error = the run could not execute, as distinct from tests that ran and failed). Result is pass only when every run passed and no acceptance entry is failed; a pending entry does not change the Result. A failing acceptance check makes the Result fail.; an acceptance check that could not execute makes it error, ## Runs (per recipe: command, exit code, passed / failed / skipped counts), ## Acceptance checks (per Acceptance line in order: line, status, wording; passed or failed: command, exit code, cases, last lines; pending: owner, reason; or "none named"), ## Failures (per failure: test name, assertion, relevant output excerpt; each failed acceptance entry too: check wording, expected outcome vs exit code, output excerpt), ## Output (last 80 lines of raw output per run).
When your own Result is pass, write evidence.md with \`# Evidence — <KEY>\`, \`Path: tested\`, ## Build gate (implementer, api.md), ## Compile gate (test-writer, tests.md), ## Tests (test-writer, tests.md) followed by the Cases, Files and Recipe sections of tests.md copied verbatim, ## Test results (test-runner: your own Result line and Runs section), ## Acceptance checks (test-runner, test-report.md), ## Commits (from api.md and tests.md); each copied verbatim from its source; add no claim beyond those copies. Run no deliver or stage-deliver command: the controller delivers from your return.
MODE from-report: read the passing test-report.md, copy its ## Acceptance checks section into evidence.md and its entries into acceptanceChecks (each with its line, status, owner, reason, command, exit code, cases and tail), write evidence.md with the same \`## Tests (test-writer, tests.md)\` section; run nothing. A report without an ## Acceptance checks section: write no evidence.md and return Result error.
Allowed evidence: the runs' and acceptance checks' commands, exit codes, counts, output.
Must not: edit, create or delete any tracked file (your type's Edit tool is not for this role); retry a failing test or acceptance check to get a pass; diagnose or fix; write evidence.md on fail or error; deliver.`,
  }
  return `${frame}\n\n${contracts[role]}`
}
