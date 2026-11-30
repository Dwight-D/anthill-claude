// Run: node --test tests/   Spec: docs/specs/spec-task-loop.md §3 (workflow), §4.2 (roles), §7.1 (tests)
// Loads workflows/task-loop.js as text and runs its body with a stubbed `agent` that records every call
// and returns scripted results; no real agent starts.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'

const SRC = readFileSync(new URL('../workflows/task-loop.js', import.meta.url), 'utf8')
  .replace(/^export const meta = ([\s\S]*?\n}\n)/m, 'const meta = $1')
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor
const body = new AsyncFunction('agent', 'parallel', 'pipeline', 'phase', 'log', 'args', SRC)

const KEY = 'ANT-11'
const FRAME = 'You are one stage of the Anthill task loop'

const SLOTS = { research: false, requirements: false, instructions: false, context: false, spec: false, api: false, tests: false, testReport: false }
const plan = (o = {}) => ({
  status: 'ok', reason: '', claimed: true,
  item: { id: KEY, status: 'work', stage: '', claimedByBefore: '' },
  testReportResult: 'none', testModes: ['build'], needsResearch: false, missingRecipes: [], wroteBriefSpec: true,
  ...o,
  slots: { ...SLOTS, ...(o.slots || {}) },
})
const ok = (extra = {}) => ({ status: 'done', reason: '', summary: 's', ...extra })
const gate = (exitCode = 0) => ({ command: 'build', exitCode, tail: '' })
const ESC = { question: 'q', context: 'c', options: [{ option: 'a', tradeoff: 't' }], recommendation: 'a' }
const PASS = { result: 'pass', summary: 'all green', runs: [{ recipe: 'unit', command: 'RUN-CMD-XYZ', exitCode: 0, passed: 3, failed: 0 }] }
const FAIL = { result: 'fail', summary: 'FAILED-TEST-NAME boom', runs: [{ recipe: 'unit', command: 'RUN-CMD-XYZ', exitCode: 1, passed: 2, failed: 1 }] }
const REVIEW_PASS = { verdict: 'pass', findings: [], summary: '' }

const defaults = {
  plan: () => plan(),
  research: () => ok(),
  explore: () => ok(),
  spec: () => ok(),
  'review-research': () => REVIEW_PASS,
  'review-spec': () => REVIEW_PASS,
  implement: () => ok({ buildGate: gate(), commits: ['impl1'] }),
  'write-tests': () => ok({ compileGate: gate(), files: ['t.spec'], commits: ['tests1'] }),
  'run-tests': () => PASS,
  classify: () => ({ cause: 'product-bug', rationale: 'why', instructions: 'fix it' }),
}

// handlers[stage]: a value, a function(call), or an array consumed per call (last entry repeats)
async function run(args, handlers = {}) {
  const calls = []
  const counts = {}
  const agent = async (prompt, opts) => {
    const stage = String(opts.label).split(' ')[0]
    const call = { prompt, opts, stage, n: (counts[stage] = (counts[stage] || 0) + 1) }
    calls.push(call)
    let h = stage in handlers ? handlers[stage] : defaults[stage]
    if (Array.isArray(h)) h = h[Math.min(call.n, h.length) - 1]
    return typeof h === 'function' ? h(call) : h
  }
  const result = await body(agent, null, null, () => {}, () => {}, args)
  return { r: result, calls, stages: calls.map(c => c.stage) }
}
const withKey = o => ({ key: KEY, ...o })
const stageCmd = s => [['anthill', 'backlog', 'stage', KEY, s, '--by', `task-loop:${KEY}`]]

// ---------------------------------------------------------------- args (F-TL-L02, L03)

test('bad args end the run at once without agents or commands (F-TL-L03)', async () => {
  const bad = [
    {}, { key: '' }, { key: KEY, preset: 'nope' }, { key: KEY, until: 'later' },
    { key: KEY, gates: { spec: 'maybe' } }, { key: KEY, gates: { research: 'x' } }, { key: KEY, specDepth: 'huge' },
  ]
  for (const a of bad) {
    const { r, calls } = await run(a)
    assert.equal(r.outcome, 'blocked', JSON.stringify(a))
    assert.match(r.reason, /^bad args/, JSON.stringify(a))
    assert.equal(r.heldClaim, false)
    assert.deepEqual(r.controllerCommands, [])
    assert.equal(r.agents, 0)
    assert.equal(calls.length, 0)
  }
})

// ---------------------------------------------------------------- presets (F-TL-P01..P03)

test('build preset: no research, no gates, runs to delivery', async () => {
  const { r, stages } = await run(withKey(), { plan: () => plan({ needsResearch: true }) })
  assert.equal(r.preset, 'build')
  assert.deepEqual(stages, ['plan', 'explore', 'implement'])
  assert.equal(r.outcome, 'delivered')
})

test('spec preset: plan, explore, full spec by the spec-writer, then a review stop on spec.md', async () => {
  const { r, stages, calls } = await run(withKey({ preset: 'spec' }), { plan: () => plan({ wroteBriefSpec: false }) })
  assert.deepEqual(stages, ['plan', 'explore', 'spec'])
  assert.equal(calls[2].opts.agentType, 'anthill-claude:loop-thinker')
  assert.equal(calls[2].opts.model, 'opus')
  assert.equal(r.outcome, 'review')
  assert.equal(r.stage, 'spec-review')
  assert.match(r.reviewFile, /spec\.md$/)
  assert.deepEqual(r.controllerCommands, stageCmd('spec-review'))
})

test('research preset: research always runs, then a review stop on research.md; no explore, no spec', async () => {
  const { r, stages } = await run(withKey({ preset: 'research' }), { plan: () => plan({ needsResearch: false }) })
  assert.deepEqual(stages, ['plan', 'research'])
  assert.equal(r.outcome, 'review')
  assert.equal(r.stage, 'research-review')
  assert.match(r.reviewFile, /research\.md$/)
  assert.deepEqual(r.controllerCommands, stageCmd('research-review'))
})

test('full preset: research only when the lead says so; agent gates review research and spec', async () => {
  const withRes = await run(withKey({ preset: 'full' }), { plan: () => plan({ needsResearch: true, wroteBriefSpec: false }) })
  assert.deepEqual(withRes.stages, ['plan', 'research', 'review-research', 'explore', 'spec', 'review-spec', 'implement'])
  assert.equal(withRes.r.outcome, 'delivered')
  const without = await run(withKey({ preset: 'full' }), { plan: () => plan({ needsResearch: false, wroteBriefSpec: false }) })
  assert.deepEqual(without.stages, ['plan', 'explore', 'spec', 'review-spec', 'implement'])
})

test('explicit args override preset defaults: until, gates, specDepth', async () => {
  let x = await run(withKey({ until: 'spec' }), { plan: () => plan({ wroteBriefSpec: false }) })
  assert.equal(x.r.outcome, 'review')
  assert.equal(x.r.stage, 'spec-review')
  x = await run(withKey({ until: 'implement' }))
  assert.equal(x.r.outcome, 'review')
  assert.equal(x.r.stage, 'implement')
  assert.match(x.r.reviewFile, /api\.md$/)
  assert.deepEqual(x.r.controllerCommands, stageCmd('implement'))
  assert.ok(x.calls.find(c => c.stage === 'implement').prompt.includes('EVIDENCE: no'))
  x = await run(withKey({ gates: { spec: 'escalate' } }), { plan: () => plan({ wroteBriefSpec: false }) })
  assert.equal(x.r.stage, 'spec-review')
  x = await run(withKey({ preset: 'spec', specDepth: 'brief', gates: { spec: 'none' }, until: 'end' }), { plan: () => plan({ wroteBriefSpec: false }) })
  assert.equal(x.calls.find(c => c.stage === 'spec').opts.model, 'sonnet', 'forced brief depth runs the lead')
})

// ---------------------------------------------------------------- spec depth and the brief spec (F-TL-S01, S04, P02)

test('auto depth: neither requirements nor research -> brief spec written in the plan call, no separate spec call', async () => {
  const { stages, r } = await run(withKey())
  assert.deepEqual(stages, ['plan', 'explore', 'implement'])
  assert.equal(r.agents, 3)
})

test('auto depth: a brief spec the plan call failed to write gets one separate lead call', async () => {
  const { stages, calls } = await run(withKey(), { plan: () => plan({ wroteBriefSpec: false }) })
  assert.deepEqual(stages, ['plan', 'explore', 'spec', 'implement'])
  assert.equal(calls[2].opts.agentType, 'anthill-claude:loop-thinker')
  assert.equal(calls[2].opts.model, 'sonnet')
})

test('auto depth: requirements or research slot filled -> full spec by the spec-writer', async () => {
  for (const slot of ['requirements', 'research']) {
    const { stages, calls } = await run(withKey(), { plan: () => plan({ wroteBriefSpec: false, slots: { [slot]: true } }) })
    assert.deepEqual(stages, ['plan', 'explore', 'spec', 'implement'], slot)
    assert.equal(calls[2].opts.model, 'opus', slot)
  }
})

test('specDepth full forces the spec-writer when the slot is empty; a filled spec slot is used as is', async () => {
  let x = await run(withKey({ specDepth: 'full' }), { plan: () => plan({ wroteBriefSpec: false }) })
  assert.equal(x.calls.find(c => c.stage === 'spec').opts.model, 'opus')
  x = await run(withKey({ specDepth: 'full' }), { plan: () => plan({ slots: { spec: true } }) })
  assert.ok(!x.stages.includes('spec'))
})

// ---------------------------------------------------------------- slot skipping (F-TL-S02..S07)

test('filled slots skip their stages', async () => {
  const { stages } = await run(withKey({ preset: 'full' }), {
    plan: () => plan({ needsResearch: true, slots: { research: true, context: true, spec: true } }),
  })
  assert.deepEqual(stages, ['plan', 'implement'])
})

test('api slot filled on the trivial path: no implement; an implementer RESUME call re-checks and the controller delivers (F-TL-D05)', async () => {
  const { r, calls, stages } = await run(withKey(), { plan: () => plan({ slots: { context: true, spec: true, api: true } }) })
  assert.deepEqual(stages, ['plan', 'implement'])
  assert.equal(calls[1].opts.agentType, 'anthill-claude:loop-coder')
  assert.ok(calls[1].prompt.includes('RESUME'))
  assert.ok(!calls[1].prompt.includes('deliver-only'))
  assert.equal(r.outcome, 'delivered')
  assert.equal(r.deliveredBy, 'implementer')
  assert.equal(r.agents, 2)
})

test('tested path: filled tests slot skips write-tests', async () => {
  const { stages } = await run(withKey(), { plan: () => plan({ testModes: ['unit'], slots: { context: true, spec: true, api: true, tests: true } }) })
  assert.deepEqual(stages, ['plan', 'run-tests'])
})

test('tested path: test-report already pass -> the runner runs from-report and the controller delivers (F-TL-D05)', async () => {
  const { r, calls, stages } = await run(withKey(), {
    plan: () => plan({ testModes: ['unit'], testReportResult: 'pass', slots: { context: true, spec: true, api: true, tests: true, testReport: true } }),
  })
  assert.deepEqual(stages, ['plan', 'run-tests'])
  assert.ok(calls[1].prompt.includes('MODE: from-report'))
  assert.ok(!calls[1].prompt.includes('deliver-only'))
  assert.equal(r.outcome, 'delivered')
  assert.equal(r.deliveredBy, 'test-runner')
})

// ---------------------------------------------------------------- trivial vs tested (F-TL-T01..T03, D01)

test('trivial modes (none, build, manual) deliver by the implementer with the build gate as evidence', async () => {
  for (const m of ['none', 'build', 'manual']) {
    const { r, calls, stages } = await run(withKey(), { plan: () => plan({ testModes: [m] }) })
    assert.equal(r.path, 'trivial', m)
    assert.deepEqual(stages, ['plan', 'explore', 'implement'], m)
    assert.ok(calls[2].prompt.includes('EVIDENCE: yes'), m)
    assert.equal(r.deliveredBy, 'implementer')
    assert.equal(r.evidence.build.by, 'implementer')
    assert.equal(r.evidence.build.exitCode, 0)
    assert.equal(r.evidence.tests, undefined)
  }
})

test('each tested mode takes the tested path; the implementer supplies no evidence; a runner pass is delivered by the controller', async () => {
  for (const m of ['unit', 'http', 'unity-play', 'ui-flow']) {
    const { r, calls, stages } = await run(withKey(), { plan: () => plan({ testModes: [m] }) })
    assert.equal(r.path, 'tested', m)
    assert.deepEqual(stages, ['plan', 'explore', 'implement', 'write-tests', 'run-tests'], m)
    assert.ok(calls[2].prompt.includes('EVIDENCE: no'), m)
    assert.ok(calls[4].prompt.includes('MODE: on-pass'), m)
    assert.equal(r.deliveredBy, 'test-runner')
    assert.equal(r.agents, 5)
    assert.equal(r.fixRounds, 0)
    assert.equal(r.evidence.tests.by, 'test-runner')
    assert.equal(r.evidence.tests.result, 'pass')
    assert.equal(r.evidence.compile.by, 'test-writer')
    assert.equal(r.evidence.build.by, 'implementer')
  }
})

test('a mix of a tested and an untested mode is on the tested path', async () => {
  const { r } = await run(withKey(), { plan: () => plan({ testModes: ['manual', 'http'] }) })
  assert.equal(r.path, 'tested')
})

test('agent counts: 3 on the trivial brief path, 5 on the tested path without fix rounds (§1.4)', async () => {
  assert.equal((await run(withKey())).r.agents, 3)
  assert.equal((await run(withKey(), { plan: () => plan({ testModes: ['unit'] }) })).r.agents, 5)
})

// ---------------------------------------------------------------- gates (F-TL-G01..G03, §3.6)

test('gate none: no reviewer is called', async () => {
  const { stages } = await run(withKey({ preset: 'full', gates: { research: 'none', spec: 'none' } }), { plan: () => plan({ needsResearch: true }) })
  assert.ok(!stages.some(s => s.startsWith('review')))
})

test('gate escalate on research: review stop research-review after the research stage', async () => {
  const { r, stages } = await run(withKey({ preset: 'full', gates: { research: 'escalate' } }), { plan: () => plan({ needsResearch: true }) })
  assert.deepEqual(stages, ['plan', 'research'])
  assert.equal(r.outcome, 'review')
  assert.equal(r.stage, 'research-review')
})

test('gate agent: pass continues', async () => {
  const { r, stages } = await run(withKey({ preset: 'full' }), { plan: () => plan({ needsResearch: true }) })
  assert.equal(r.outcome, 'delivered')
  assert.equal(stages.filter(s => s.startsWith('review')).length, 2)
})

test('gate agent: revise runs the producer once more with the findings, with no second review', async () => {
  const { r, stages, calls } = await run(withKey({ preset: 'full' }), {
    plan: () => plan({ wroteBriefSpec: false }),
    'review-spec': { verdict: 'revise', findings: [{ issue: 'ISSUE-MARK', fix: 'FIX-MARK' }], summary: '' },
  })
  assert.deepEqual(stages, ['plan', 'explore', 'spec', 'review-spec', 'spec', 'implement'])
  assert.ok(calls[4].prompt.includes('REVISION:'))
  assert.ok(calls[4].prompt.includes('ISSUE-MARK'))
  assert.equal(r.outcome, 'delivered')
})

test('gate agent: a reviewed brief spec is revised by the lead', async () => {
  const { calls } = await run(withKey({ gates: { spec: 'agent' } }), {
    'review-spec': { verdict: 'revise', findings: [{ issue: 'i', fix: 'f' }], summary: '' },
  })
  const rev = calls.find(c => c.prompt.includes('REVISION:'))
  assert.equal(rev.opts.model, 'sonnet')
})

test('gate agent: escalate verdict ends the run with the reviewer escalation', async () => {
  const { r, stages } = await run(withKey({ preset: 'full' }), { 'review-spec': { verdict: 'escalate', findings: [], summary: '', escalation: ESC } })
  assert.equal(stages.at(-1), 'review-spec')
  assert.equal(r.outcome, 'escalate')
  assert.equal(r.stage, 'escalated')
  assert.deepEqual(r.escalation, ESC)
  assert.deepEqual(r.controllerCommands, stageCmd('escalated'))
})

test('gate agent: a reviewer that died is a hard stop', async () => {
  const { r } = await run(withKey({ preset: 'full' }), { 'review-spec': null })
  assert.equal(r.outcome, 'blocked')
  assert.equal(r.controllerCommands[0][2], 'block')
})

test('gates apply only to this launch: a spec filled before launch is not reviewed (F-TL-G02)', async () => {
  const { stages } = await run(withKey({ preset: 'full' }), { plan: () => plan({ slots: { spec: true, context: true } }) })
  assert.ok(!stages.includes('review-spec'))
})

test('gates apply when the recorded stage names the stage (F-TL-G01)', async () => {
  const { r } = await run(withKey({ preset: 'spec' }), {
    plan: () => plan({ item: { id: KEY, status: 'work', stage: 'spec', claimedByBefore: '' }, slots: { spec: true, context: true } }),
  })
  assert.equal(r.outcome, 'review')
  assert.equal(r.stage, 'spec-review')
})

test('a recorded <stage>-review means the controller reviewed it: the gate counts as passed (F-TL-G03)', async () => {
  const { r, stages } = await run(withKey({ preset: 'full' }), {
    plan: () => plan({ item: { id: KEY, status: 'work', stage: 'spec-review', claimedByBefore: '' }, slots: { spec: true, context: true } }),
  })
  assert.ok(!stages.includes('review-spec'))
  assert.equal(r.outcome, 'delivered')
  const res = await run(withKey({ preset: 'research' }), {
    plan: () => plan({ item: { id: KEY, status: 'work', stage: 'research-review', claimedByBefore: '' }, slots: { research: true } }),
  })
  assert.ok(!res.stages.includes('review-research'))
})

// ---------------------------------------------------------------- fix loop (§3.7)

const failThenPass = { 'run-tests': c => (c.n === 1 ? { ...FAIL } : { ...PASS }) }
const tested = () => plan({ testModes: ['unit'] })

test('product-bug: the implementer fixes (no delivery, no test commands), the runner re-runs and delivers', async () => {
  const { r, calls, stages } = await run(withKey(), { plan: tested, ...failThenPass })
  assert.deepEqual(stages, ['plan', 'explore', 'implement', 'write-tests', 'run-tests', 'classify', 'implement', 'run-tests'])
  const fix = calls[6]
  assert.ok(fix.prompt.includes('FIX ROUND 1'))
  assert.ok(fix.prompt.includes('EVIDENCE: no'))
  assert.ok(!fix.prompt.includes('RUN-CMD-XYZ'), 'F-TL-F05')
  assert.equal(fix.opts.agentType, 'anthill-claude:loop-coder')
  assert.equal(r.fixRounds, 1)
  assert.equal(r.outcome, 'delivered')
  assert.equal(r.deliveredBy, 'test-runner')
  assert.equal(r.agents, 8)
})

test('test-bug: the test-writer fixes, then the runner re-runs', async () => {
  const { r, calls, stages } = await run(withKey(), {
    plan: tested, ...failThenPass,
    classify: { cause: 'test-bug', rationale: 'r', instructions: 'i' },
  })
  assert.deepEqual(stages.slice(-3), ['classify', 'write-tests', 'run-tests'])
  assert.ok(calls.find(c => c.stage === 'write-tests' && c.n === 2).prompt.includes('FIX ROUND 1'))
  assert.equal(r.fixRounds, 1)
  assert.equal(r.outcome, 'delivered')
})

test('environment ends the run blocked with a block command carrying the reason', async () => {
  const { r } = await run(withKey(), { plan: tested, 'run-tests': FAIL, classify: { cause: 'environment', rationale: 'server down', instructions: '' } })
  assert.equal(r.outcome, 'blocked')
  assert.match(r.reason, /^run-tests environment: server down/)
  assert.deepEqual(r.controllerCommands, [['anthill', 'backlog', 'block', KEY, r.reason]])
  assert.equal(r.fixRounds, 0)
})

test('unclear ends the run with an escalation', async () => {
  const { r } = await run(withKey(), { plan: tested, 'run-tests': FAIL, classify: { cause: 'unclear', rationale: 'dunno', instructions: '' } })
  assert.equal(r.outcome, 'escalate')
  assert.equal(r.stage, 'escalated')
  assert.ok(r.escalation.question)
  assert.deepEqual(r.controllerCommands, stageCmd('escalated'))
})

test('a classifier that died is a hard stop', async () => {
  const { r } = await run(withKey(), { plan: tested, 'run-tests': FAIL, classify: null })
  assert.equal(r.outcome, 'blocked')
  assert.equal(r.controllerCommands[0][2], 'block')
})

test('at most 2 fix rounds: the third failing report escalates', async () => {
  const { r, stages } = await run(withKey(), { plan: tested, 'run-tests': FAIL })
  assert.equal(r.fixRounds, 2)
  assert.equal(stages.filter(s => s === 'classify').length, 2)
  assert.equal(stages.filter(s => s === 'run-tests').length, 3)
  assert.equal(r.outcome, 'escalate')
  assert.ok(r.escalation.question)
  assert.equal(r.deliveredBy, null)
})

test('a fix that passes in round 2 delivers with fixRounds 2', async () => {
  const { r } = await run(withKey(), { plan: tested, 'run-tests': c => (c.n < 3 ? FAIL : { ...PASS }) })
  assert.equal(r.fixRounds, 2)
  assert.equal(r.outcome, 'delivered')
})

test('a stored fail report enters classification directly, without a runner call first', async () => {
  const { stages } = await run(withKey(), {
    plan: () => plan({ testModes: ['unit'], testReportResult: 'fail', slots: { context: true, spec: true, api: true, tests: true, testReport: true } }),
    'run-tests': () => ({ ...PASS }),
  })
  assert.deepEqual(stages, ['plan', 'classify', 'implement', 'run-tests'])
})

test('F-TL-F06: the classify and test-writer prompts state the tests.md ownership rule', async () => {
  const { calls } = await run(withKey(), {
    plan: tested, ...failThenPass,
    classify: { cause: 'test-bug', rationale: 'r', instructions: 'i' },
  })
  const cl = calls.find(c => c.stage === 'classify')
  assert.match(cl.prompt, /tests\.md/)
  assert.match(cl.prompt, /environment/)
  const tw = calls.find(c => c.stage === 'write-tests')
  assert.match(tw.prompt, /tests\.md/)
  assert.match(tw.prompt, /weaken|did not write/i)
})

test('the implementer role carries the no-test rule', async () => {
  const { calls } = await run(withKey())
  assert.match(calls.find(c => c.stage === 'implement').prompt, /run any test|test suite|test recipe/i)
})

// ---------------------------------------------------------------- hard stops (§3.8)

test('plan agent died: blocked, no claim, no commands, stage empty (F-TL-H04)', async () => {
  const { r, stages } = await run(withKey(), { plan: null })
  assert.deepEqual(stages, ['plan'])
  assert.equal(r.outcome, 'blocked')
  assert.equal(r.reason, 'plan: agent died')
  assert.equal(r.heldClaim, false)
  assert.deepEqual(r.controllerCommands, [])
  assert.equal(r.stage, '')
})

test('claim failed (claimed:false): blocked, no commands, stage as read', async () => {
  const { r } = await run(withKey(), { plan: () => plan({ claimed: false, status: 'blocked', reason: 'claim refused', item: { id: KEY, status: 'work', stage: 'implement', claimedByBefore: 'x' } }) })
  assert.equal(r.outcome, 'blocked')
  assert.equal(r.reason, 'plan: claim refused')
  assert.equal(r.heldClaim, false)
  assert.deepEqual(r.controllerCommands, [])
  assert.equal(r.stage, 'implement')
})

test('plan blocked after claiming: block command, claim held', async () => {
  const { r } = await run(withKey(), { plan: () => plan({ status: 'blocked', reason: 'no item' }) })
  assert.equal(r.reason, 'plan: no item')
  assert.equal(r.heldClaim, true)
  assert.deepEqual(r.controllerCommands, [['anthill', 'backlog', 'block', KEY, 'plan: no item']])
})

test('a tested mode without a recipe blocks at plan (F-TL-T03)', async () => {
  const { r, stages } = await run(withKey(), { plan: () => plan({ testModes: ['http', 'unit'], missingRecipes: ['http'] }) })
  assert.deepEqual(stages, ['plan'])
  assert.equal(r.outcome, 'blocked')
  assert.equal(r.reason, 'no test recipe for mode http')
  assert.deepEqual(r.controllerCommands, [['anthill', 'backlog', 'block', KEY, r.reason]])
})

test('takeover: a previous claimant is reported in takenOverFrom; the loop own handle is not', async () => {
  let x = await run(withKey(), { plan: () => plan({ item: { id: KEY, status: 'work', stage: '', claimedByBefore: 'worker-3' } }) })
  assert.equal(x.r.takenOverFrom, 'worker-3')
  x = await run(withKey(), { plan: () => plan({ item: { id: KEY, status: 'work', stage: '', claimedByBefore: `task-loop:${KEY}` } }) })
  assert.ok(!x.r.takenOverFrom)
})

test('stage agents: died, blocked and escalate are hard stops with the right reason and command', async () => {
  const cases = [
    ['research', { preset: 'research' }, plan()],
    ['explore', {}, plan()],
    ['spec', { specDepth: 'full' }, plan({ wroteBriefSpec: false })],
    ['implement', {}, plan()],
    ['write-tests', {}, plan({ testModes: ['unit'] })],
  ]
  const full = { buildGate: gate(), commits: [], compileGate: gate(), files: [] }
  for (const [stage, extra, p] of cases) {
    let x = await run(withKey(extra), { plan: () => p, [stage]: null })
    assert.equal(x.r.outcome, 'blocked', stage)
    assert.equal(x.r.reason, `${stage}: agent died`, stage)
    assert.deepEqual(x.r.controllerCommands, [['anthill', 'backlog', 'block', KEY, `${stage}: agent died`]], stage)
    assert.equal(x.r.stage, null, stage)
    assert.equal(x.r.heldClaim, true, stage)
    x = await run(withKey(extra), { plan: () => p, [stage]: { status: 'blocked', reason: 'REASON', summary: '', ...full } })
    assert.equal(x.r.outcome, 'blocked', stage)
    assert.equal(x.r.reason, `${stage}: REASON`, stage)
    x = await run(withKey(extra), { plan: () => p, [stage]: { status: 'escalate', reason: '', summary: '', escalation: ESC, ...full } })
    assert.equal(x.r.outcome, 'escalate', stage)
    assert.deepEqual(x.r.escalation, ESC, stage)
    assert.deepEqual(x.r.controllerCommands, stageCmd('escalated'), stage)
  }
})

test('run-tests agent died is a hard stop', async () => {
  const { r } = await run(withKey(), { plan: tested, 'run-tests': null })
  assert.equal(r.outcome, 'blocked')
  assert.equal(r.reason, 'run-tests: agent died')
})

// ---------------------------------------------------------------- return shape (§3.11)

const SHAPE = ['outcome', 'key', 'preset', 'stage', 'path', 'testModes', 'stagesRun', 'agents', 'fixRounds', 'deliveredBy',
  'evidence', 'commits', 'followups', 'controllerCommands', 'heldClaim', 'takenOverFrom', 'workDir']

test('delivered: full shape, stage deliver, deliver controller commands, commits and followups accumulated', async () => {
  const { r } = await run(withKey(), {
    plan: tested,
    implement: ok({ buildGate: gate(), commits: ['i1'], followups: ['F1'] }),
    'write-tests': ok({ compileGate: gate(), files: ['a'], commits: ['t1'] }),
    'run-tests': { ...PASS },
  })
  for (const k of SHAPE) assert.ok(k in r, k)
  assert.equal(r.outcome, 'delivered')
  assert.equal(r.stage, 'deliver')
  assert.equal(r.key, KEY)
  assert.equal(r.preset, 'build')
  assert.deepEqual(r.testModes, ['unit'])
  assert.deepEqual(r.stagesRun, ['plan', 'explore', 'implement', 'write-tests', 'run-tests'])
  assertDeliverCommands(r.controllerCommands, 'shape')
  assert.equal(r.heldClaim, true)
  assert.deepEqual([...r.commits].sort(), ['i1', 't1'])
  assert.deepEqual(r.followups, ['F1'])
  assert.match(String(r.workDir).replace(/\\/g, '/'), /work\/ANT-11$/)
  assert.equal(r.evidence.build.command, 'build')
  assert.equal(r.evidence.compile.exitCode, 0)
})

test('review outcome: stage, reviewFile and one stage command; heldClaim true', async () => {
  const { r } = await run(withKey({ preset: 'spec' }))
  for (const k of SHAPE) assert.ok(k in r, k)
  assert.equal(r.outcome, 'review')
  assert.equal(r.heldClaim, true)
  assert.equal(r.controllerCommands.length, 1)
})

test('escalate outcome shape: stage escalated, escalation and reason present', async () => {
  const { r } = await run(withKey(), { implement: { status: 'escalate', reason: 'RSN', summary: '', escalation: ESC, buildGate: gate(), commits: [] } })
  assert.equal(r.stage, 'escalated')
  assert.deepEqual(r.escalation, ESC)
  assert.ok('reason' in r)
})

// ---------------------------------------------------------------- role -> type -> model (§4.2)

test('every call carries its role type, model, effort, a schema and a label ending in the key', async () => {
  const { calls } = await run(withKey({ preset: 'full' }), {
    plan: () => plan({ testModes: ['unit'], needsResearch: true, wroteBriefSpec: false, slots: { requirements: true } }),
    ...failThenPass,
  })
  const want = {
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
    const [type, model, effort] = want[c.stage]
    assert.equal(c.opts.agentType, `anthill-claude:${type}`, c.stage)
    assert.equal(c.opts.model, model, c.stage)
    assert.equal(c.opts.effort, effort, c.stage)
    assert.ok(c.opts.schema && typeof c.opts.schema === 'object', c.stage)
    assert.ok(c.opts.label.endsWith(` ${KEY}`), c.stage)
    assert.ok(c.prompt.startsWith(FRAME), `${c.stage}: common frame first (F-TL-A05)`)
    seen.add(c.stage)
  }
  for (const s of Object.keys(want)) assert.ok(seen.has(s), `exercised ${s}`)
})

test('a ui-flow item runs the test-runner on loop-frontend-tester; other tested modes use loop-coder', async () => {
  let x = await run(withKey(), { plan: () => plan({ testModes: ['ui-flow'] }) })
  assert.equal(x.calls.find(c => c.stage === 'run-tests').opts.agentType, 'anthill-claude:loop-frontend-tester')
  assert.equal(x.calls.find(c => c.stage === 'implement').opts.agentType, 'anthill-claude:loop-coder')
  x = await run(withKey(), { plan: () => plan({ testModes: ['unit', 'ui-flow'] }) })
  assert.equal(x.calls.find(c => c.stage === 'run-tests').opts.agentType, 'anthill-claude:loop-frontend-tester')
  x = await run(withKey(), { plan: () => plan({ testModes: ['http'] }) })
  assert.equal(x.calls.find(c => c.stage === 'run-tests').opts.agentType, 'anthill-claude:loop-coder')
})

test('every agentType the workflow uses is a shipped agent file', async () => {
  const shipped = readdirSync(new URL('../agents/', import.meta.url)).map(f => f.replace(/\.md$/, ''))
  const { calls } = await run(withKey({ preset: 'full' }), { plan: () => plan({ testModes: ['ui-flow'], needsResearch: true }) })
  for (const c of calls) assert.ok(shipped.includes(c.opts.agentType.replace('anthill-claude:', '')), c.opts.agentType)
})

test('stage agents name their stage in the prompt; the explorer gets a report path', async () => {
  const { calls } = await run(withKey(), { plan: tested })
  for (const s of ['explore', 'implement', 'write-tests', 'run-tests']) {
    assert.ok(calls.find(x => x.stage === s).prompt.includes(`STAGE: ${s}`), s)
  }
  assert.ok(calls.find(c => c.stage === 'explore').prompt.includes('REPORT TO'))
})

// ---------------------------------------------------------------- acceptance checks (F-TL-D06)

const CHECK_OK = { check: 'parse ok', command: 'CHECK-CMD', exitCode: 0, passed: true, tail: '' }
const CHECK_BAD = { ...CHECK_OK, exitCode: 1, passed: false }
const NO_TEST_RULE = /run any test|test suite|test recipe/i
const testedDeliverOnly = () => plan({ testModes: ['unit'], testReportResult: 'pass', slots: { context: true, spec: true, api: true, tests: true, testReport: true } })

test('F-TL-D06 contract text, trivial: the implement prompt names Acceptance, the failure reason and "none named"', async () => {
  const p = (await run(withKey())).calls.find(c => c.stage === 'implement').prompt
  assert.ok(p.includes('## Acceptance'))
  assert.ok(p.includes('acceptance check failed:'))
  assert.ok(p.includes('none named'))
  assert.match(p, NO_TEST_RULE)
})

test('F-TL-D06 contract text, tested: the run-tests prompt names Acceptance and the fail rule', async () => {
  const p = (await run(withKey(), { plan: tested })).calls.find(c => c.stage === 'run-tests').prompt
  assert.ok(p.includes('## Acceptance'))
  assert.ok(p.includes('Acceptance checks'))
  assert.ok(p.includes('A failing acceptance check makes the Result fail.'))
})

test('F-TL-D06 implementer on the tested path runs no acceptance check with EVIDENCE: no', async () => {
  const p = (await run(withKey(), { plan: tested })).calls.find(c => c.stage === 'implement').prompt
  assert.ok(p.includes('EVIDENCE: no'))
  assert.ok(p.includes('With EVIDENCE: no, run no acceptance check'))
  assert.ok(p.includes('write no evidence.md'))
  assert.match(p, NO_TEST_RULE)
})

test('F-TL-D06 classify prompt: a failing acceptance check is never a test-bug', async () => {
  const { calls } = await run(withKey(), { plan: tested, ...failThenPass })
  const p = calls.find(c => c.stage === 'classify').prompt
  assert.match(p, /never goes to the test-writer/)
  assert.match(p, /failing acceptance check[^.]*product-bug, environment or unclear/)
})

test('F-TL-D06 trivial pass: evidence.acceptance carries the implementer checks; 3 agents', async () => {
  const impl = { ...ok({ buildGate: gate(), commits: ['i'] }), acceptanceChecks: [CHECK_OK] }
  const { r } = await run(withKey(), { implement: impl })
  assert.equal(r.outcome, 'delivered')
  assert.deepEqual(r.evidence.acceptance, { by: 'implementer', checks: [CHECK_OK] })
  assert.equal(r.agents, 3)
  const empty = await run(withKey(), { implement: { ...impl, acceptanceChecks: [] } })
  assert.equal(empty.r.outcome, 'delivered')
  assert.deepEqual(empty.r.evidence.acceptance.checks, [])
})

test('F-TL-D06 absent acceptanceChecks: delivered, no evidence.acceptance', async () => {
  const { r } = await run(withKey())
  assert.equal(r.outcome, 'delivered')
  assert.equal(r.evidence.acceptance, undefined)
})

test('F-TL-D06 trivial blocked: the failing check is the reason and is recorded', async () => {
  const impl = { status: 'blocked', reason: 'acceptance check failed: X', summary: 's', acceptanceChecks: [CHECK_BAD] }
  const { r } = await run(withKey(), { implement: impl })
  assert.equal(r.outcome, 'blocked')
  assert.equal(r.reason, 'implement: acceptance check failed: X')
  assert.equal(r.controllerCommands[0][2], 'block')
  assert.deepEqual(r.evidence.acceptance.checks, [CHECK_BAD])
  assert.equal(r.deliveredBy, null)
})

test('F-TL-D06 trivial guard: done with a failing check is blocked', async () => {
  const impl = { ...ok({ buildGate: gate(), commits: ['i'] }), acceptanceChecks: [CHECK_BAD] }
  const { r } = await run(withKey(), { implement: impl })
  assert.equal(r.outcome, 'blocked')
  assert.match(r.reason, /^acceptance check failed: parse ok: CHECK-CMD \(exit 1\)/)
  assert.equal(r.deliveredBy, null)
  const d = await run(withKey(), {
    plan: () => plan({ slots: { context: true, spec: true, api: true } }),
    implement: { ...ok({ buildGate: gate(), commits: [] }), acceptanceChecks: [CHECK_BAD] },
  })
  assert.equal(d.r.outcome, 'blocked')
  assert.match(d.r.reason, /acceptance check failed: parse ok: CHECK-CMD \(exit 1\)/)
  assert.equal(d.r.deliveredBy, null)
})

test('F-TL-D06 tested: a failing check fails the report and enters the fix loop', async () => {
  const { r, stages } = await run(withKey(), {
    plan: tested,
    'run-tests': c => (c.n === 1 ? { ...FAIL, acceptanceChecks: [CHECK_BAD] } : { ...PASS, acceptanceChecks: [CHECK_OK] }),
  })
  assert.deepEqual(stages.slice(-4), ['run-tests', 'classify', 'implement', 'run-tests'])
  assert.equal(r.fixRounds, 1)
  assert.equal(r.outcome, 'delivered')
  assert.equal(r.deliveredBy, 'test-runner')
  assert.deepEqual(r.evidence.acceptance, { by: 'test-runner', checks: [CHECK_OK] })
})

test('F-TL-D06 tested guard: pass with a failing check is treated as fail; endless failure escalates after 2 rounds', async () => {
  const { r, stages } = await run(withKey(), {
    plan: tested,
    'run-tests': c => (c.n === 1 ? { ...PASS, acceptanceChecks: [CHECK_BAD] } : { ...PASS, acceptanceChecks: [CHECK_OK] }),
  })
  assert.equal(stages[stages.indexOf('run-tests') + 1], 'classify')
  assert.equal(r.fixRounds, 1)
  assert.equal(r.outcome, 'delivered')
  const bad = await run(withKey(), { plan: tested, 'run-tests': { ...PASS, acceptanceChecks: [CHECK_BAD] } })
  assert.equal(bad.r.outcome, 'escalate')
  assert.equal(bad.r.fixRounds, 2)
})

test('F-TL-D06 tested from-report guard: copied checks that did not pass block the run', async () => {
  const { r } = await run(withKey(), {
    plan: testedDeliverOnly,
    'run-tests': { ...PASS, acceptanceChecks: [CHECK_BAD] },
  })
  assert.equal(r.outcome, 'blocked')
  assert.match(r.reason, /^acceptance check failed:/)
})

// ---------------------------------------------------------------- ANT-37: delivery is a controller command

const isDeliverCmd = c => c[2] === 'deliver' || (c[2] === 'stage' && c[4] === 'deliver')
const EVIDENCE_FILE = `.anthill/backlog/work/${KEY}/evidence.md`

function assertDeliverCommands(cmds, label) {
  assert.equal(cmds.length, 2, label)
  assert.deepEqual(cmds[0].slice(0, 5), ['anthill', 'backlog', 'stage', KEY, 'deliver'], label)
  assert.ok(cmds[0].includes('--by') && cmds[0].includes(`task-loop:${KEY}`), label)
  assert.deepEqual(cmds[1].slice(0, 4), ['anthill', 'backlog', 'deliver', KEY], label)
  assert.ok(cmds[1].includes('--evidence'), label)
  const i = cmds[1].indexOf('--evidence-file')
  assert.ok(i > 0, label)
  assert.equal(String(cmds[1][i + 1]).split('\\').join('/'), EVIDENCE_FILE, label)
}

test('ANT-37 trivial path: delivered carries stage + deliver controller commands', async () => {
  const { r } = await run(withKey(), { implement: { ...ok({ buildGate: gate(), commits: ['i'] }), acceptanceChecks: [CHECK_OK] } })
  assert.equal(r.outcome, 'delivered')
  assert.equal(r.stage, 'deliver')
  assert.equal(r.deliveredBy, 'implementer')
  assertDeliverCommands(r.controllerCommands, 'trivial')
})

test('ANT-37 tested path: a passing run delivers through controller commands', async () => {
  const { r } = await run(withKey(), { plan: tested, 'run-tests': { ...PASS, acceptanceChecks: [CHECK_OK] } })
  assert.equal(r.outcome, 'delivered')
  assert.equal(r.deliveredBy, 'test-runner')
  assertDeliverCommands(r.controllerCommands, 'tested')
})

test('ANT-37 resume and from-report paths also deliver through controller commands', async () => {
  let x = await run(withKey(), { plan: () => plan({ slots: { context: true, spec: true, api: true } }) })
  assert.equal(x.r.outcome, 'delivered')
  assertDeliverCommands(x.r.controllerCommands, 'resume')
  x = await run(withKey(), { plan: testedDeliverOnly })
  assert.equal(x.r.outcome, 'delivered')
  assertDeliverCommands(x.r.controllerCommands, 'from-report')
})

test('ANT-37 a failed acceptance check is blocked naming the check, with no deliver command', async () => {
  const { r } = await run(withKey(), { implement: { ...ok({ buildGate: gate(), commits: ['i'] }), acceptanceChecks: [CHECK_OK, CHECK_BAD] } })
  assert.equal(r.outcome, 'blocked')
  assert.match(r.reason, /acceptance check failed: parse ok/)
  assert.ok(r.controllerCommands.some(c => c[2] === 'block'))
  assert.ok(!r.controllerCommands.some(isDeliverCmd))
  assert.equal(r.deliveredBy, null)
})

test('ANT-37 trivial path: a build gate that did not exit 0 is blocked with no deliver command', async () => {
  const { r } = await run(withKey(), { implement: ok({ buildGate: gate(1), commits: ['i'] }) })
  assert.equal(r.outcome, 'blocked')
  assert.ok(!r.controllerCommands.some(isDeliverCmd))
  assert.equal(r.deliveredBy, null)
})

test('ANT-37 tested path: a failed check in a pass-from-report run is blocked with no deliver command', async () => {
  const { r } = await run(withKey(), { plan: testedDeliverOnly, 'run-tests': { ...PASS, acceptanceChecks: [CHECK_BAD] } })
  assert.equal(r.outcome, 'blocked')
  assert.match(r.reason, /^acceptance check failed:/)
  assert.ok(!r.controllerCommands.some(isDeliverCmd))
})

test('ANT-37 no prompt or schema carries a deliver instruction (DELIVER, deliver-only, delivery)', async () => {
  const cases = [
    await run(withKey(), { plan: tested, ...failThenPass }),
    await run(withKey()),
    await run(withKey(), { plan: () => plan({ slots: { context: true, spec: true, api: true } }) }),
    await run(withKey(), { plan: testedDeliverOnly }),
  ]
  for (const { calls } of cases) {
    for (const c of calls) {
      assert.ok(!/DELIVER:|deliver-only/.test(c.prompt), c.stage)
      assert.ok(!/ran:\s*false/.test(c.prompt), c.stage)
      const props = (c.opts.schema && c.opts.schema.properties) || {}
      assert.equal(props.delivery, undefined, c.stage)
      assert.ok(!((c.opts.schema && c.opts.schema.required) || []).includes('delivery'), c.stage)
    }
  }
})

test('ANT-37 role contract files instruct no deliver command', () => {
  const dir = new URL('../agents/', import.meta.url)
  for (const f of readdirSync(dir)) {
    const text = readFileSync(new URL(f, dir), 'utf8')
    assert.ok(!/anthill backlog deliver|backlog stage <KEY> deliver/.test(text), f)
  }
})

// ---------------------------------------------------------------- ANT-19: models / efforts overrides

test('ANT-19: models override hits only the named role; others keep defaults', async () => {
  const { calls } = await run(withKey({ preset: 'spec', models: { 'spec-writer': 'fable' } }), { plan: () => plan({ wroteBriefSpec: false }) })
  assert.equal(calls.find(c => c.stage === 'spec').opts.model, 'fable')
  assert.equal(calls.find(c => c.stage === 'plan').opts.model, 'sonnet')
  assert.equal(calls.find(c => c.stage === 'explore').opts.model, 'haiku')
})

test('ANT-19: an implementer override applies to the implement call and to product-bug fix rounds', async () => {
  const { calls, r } = await run(withKey({ models: { implementer: 'opus' } }), { plan: tested, ...failThenPass })
  const impl = calls.filter(c => c.stage === 'implement')
  assert.equal(impl.length, 2)
  for (const c of impl) assert.equal(c.opts.model, 'opus')
  assert.equal(calls.find(c => c.stage === 'write-tests').opts.model, 'sonnet')
  assert.equal(r.fixRounds, 1)
})

test('ANT-19: a test-writer override applies to test-bug fix rounds', async () => {
  const { calls } = await run(withKey({ models: { 'test-writer': 'opus' } }), {
    plan: tested, ...failThenPass,
    classify: { cause: 'test-bug', rationale: 'r', instructions: 'i' },
  })
  const tw = calls.filter(c => c.stage === 'write-tests')
  assert.equal(tw.length, 2)
  for (const c of tw) assert.equal(c.opts.model, 'opus')
})

test('ANT-19: efforts override applies per role, including fix rounds', async () => {
  const { calls } = await run(withKey({ efforts: { implementer: 'high' } }), { plan: tested, ...failThenPass })
  for (const c of calls.filter(c => c.stage === 'implement')) assert.equal(c.opts.effort, 'high')
  assert.equal(calls.find(c => c.stage === 'plan').opts.effort, 'medium')
  assert.equal(calls.find(c => c.stage === 'write-tests').opts.effort, 'medium')
})

test('ANT-19: no models/efforts (absent or null) leaves defaults unchanged', async () => {
  for (const extra of [{}, { models: null, efforts: null }]) {
    const { calls } = await run(withKey(extra), { plan: tested })
    assert.equal(calls.find(c => c.stage === 'implement').opts.model, 'sonnet')
    assert.equal(calls.find(c => c.stage === 'implement').opts.effort, 'medium')
    assert.equal(calls.find(c => c.stage === 'run-tests').opts.model, 'haiku')
  }
})

test('ANT-19: overrides do not leak between runs', async () => {
  await run(withKey({ models: { implementer: 'opus' } }))
  const { calls } = await run(withKey())
  assert.equal(calls.find(c => c.stage === 'implement').opts.model, 'sonnet')
})

test('ANT-19: bad models/efforts end the run blocked with bad args, before any agent', async () => {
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

test('ANT-19: every valid effort level is accepted', async () => {
  for (const e of ['low', 'medium', 'high', 'xhigh', 'max']) {
    const { r, calls } = await run(withKey({ efforts: { lead: e } }))
    assert.equal(r.outcome, 'delivered', e)
    assert.equal(calls[0].opts.effort, e)
  }
})

test('ANT-19: the return value reports models for all roles, overrides applied', async () => {
  const roles = ['lead', 'researcher', 'explorer', 'spec-writer', 'reviewer', 'implementer', 'test-writer', 'test-runner']
  let x = await run(withKey())
  assert.deepEqual(Object.keys(x.r.models).sort(), [...roles].sort())
  assert.equal(x.r.models.lead, 'sonnet')
  assert.equal(x.r.models['test-runner'], 'haiku')
  assert.equal(x.r.models['spec-writer'], 'opus')
  x = await run(withKey({ models: { implementer: 'opus', 'spec-writer': 'fable' } }))
  assert.equal(x.r.models.implementer, 'opus')
  assert.equal(x.r.models['spec-writer'], 'fable')
  assert.equal(x.r.models.reviewer, 'opus')
})

// ---------------------------------------------------------------- ANT-22: work branch

test('ANT-22: implementer contract: create and check out task-loop-<KEY>, confirm it, never commit on main', async () => {
  const { calls } = await run(withKey())
  const p = calls.find(c => c.stage === 'implement').prompt
  assert.doesNotMatch(p, /task-loop-<KEY>/)
  assert.doesNotMatch(p, /never commit on `?main/)
  assert.match(p, /Branch and commit policy/)
  assert.match(p, /git branch --show-current/)
  assert.doesNotMatch(p, /base branch/)
  assert.doesNotMatch(p, /back out/)
})

test('ANT-22: test-writer and test-runner contracts: same work branch, verified before committing/running', async () => {
  const { calls } = await run(withKey(), { plan: tested })
  for (const s of ['write-tests', 'run-tests']) {
    const p = calls.find(c => c.stage === s).prompt
    assert.doesNotMatch(p, /task-loop-<KEY>/, s)
    assert.doesNotMatch(p, /never commit on `?main/, s)
    if (s === 'write-tests') assert.match(p, /Branch and commit policy/, s)
    assert.match(p, /git branch --show-current/, s)
    assert.doesNotMatch(p, /base branch/, s)
    assert.doesNotMatch(p, /back out/, s)
  }
})

test('ANT-22: IMPLEMENT schema requires a string branch', async () => {
  const { calls } = await run(withKey())
  const s = calls.find(c => c.stage === 'implement').opts.schema
  assert.ok(s.required.includes('branch'))
  assert.equal(s.properties.branch.type, 'string')
})

test('ANT-22: the run return value carries the implementer branch (trivial and tested)', async () => {
  let x = await run(withKey(), { implement: c => ({ ...ok({ buildGate: gate(), commits: ['i'], branch: 'task-loop-ANT-11' }) }) })
  assert.equal(x.r.outcome, 'delivered')
  assert.equal(x.r.branch, 'task-loop-ANT-11')
  x = await run(withKey(), {
    plan: tested,
    implement: ok({ buildGate: gate(), commits: ['i'], branch: 'task-loop-ANT-11' }),
    'run-tests': { ...PASS },
  })
  assert.equal(x.r.outcome, 'delivered')
  assert.equal(x.r.branch, 'task-loop-ANT-11')
})

test('ANT-22: branch is a string in the return value before any implementer call returns one', async () => {
  const { r } = await run(withKey({ until: 'spec' }))
  assert.equal(typeof r.branch, 'string')
})

test('ANT-22: a product-bug fix round updates branch from the new implementer return', async () => {
  const { r } = await run(withKey(), {
    plan: tested,
    implement: [
      ok({ buildGate: gate(), commits: ['i1'], branch: 'task-loop-ANT-11' }),
      ok({ buildGate: gate(), commits: ['i2'], branch: 'task-loop-ANT-11-fix' }),
    ],
    'run-tests': [{ ...FAIL }, { ...PASS }],
  })
  assert.equal(r.fixRounds, 1)
  assert.equal(r.branch, 'task-loop-ANT-11-fix')
})

test('ANT-22: the script does not validate the branch name', async () => {
  const { r } = await run(withKey(), { implement: c => ({ ...ok({ buildGate: gate(), commits: ['i'], branch: 'whatever' }) }) })
  assert.equal(r.outcome, 'delivered')
  assert.equal(r.branch, 'whatever')
})

// ---------------------------------------------------------------- ANT-27: branch policy from bindings

const DOC = readFileSync(new URL('../docs/specs/spec-task-loop.md', import.meta.url), 'utf8')
const CHANGELOG = readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8')

test('ANT-27: no stage prompt names task-loop-<KEY> or a never-commit-on-main rule', async () => {
  const { calls } = await run(withKey(), { plan: tested })
  for (const c of calls) {
    assert.doesNotMatch(c.prompt, /task-loop-<KEY>/, c.stage)
    assert.doesNotMatch(c.prompt, /never commit on `?main/, c.stage)
  }
})

test('ANT-27: implementer and test-writer point at the bindings commit conventions; test-runner names bindings.md', async () => {
  const { calls } = await run(withKey(), { plan: tested })
  for (const s of ['implement', 'write-tests']) {
    const p = calls.find(c => c.stage === s).prompt
    assert.match(p, /Branch and commit policy/, s)
    assert.match(p, /\.anthill\/task-loop\/bindings\.md/, s)
  }
  const rp = calls.find(c => c.stage === 'run-tests').prompt
  assert.match(rp, /\.anthill\/task-loop\/bindings\.md/, 'run-tests')
})

test('ANT-27: implementer returns the branch it confirmed', async () => {
  const { calls } = await run(withKey())
  assert.match(calls.find(c => c.stage === 'implement').prompt, /`branch`/)
})

// ---------------------------------------------------------------- ANT-28: instructions.md, misrouted, CLASSIFY routing, runner error

const MIS = reason => ({ status: 'misrouted', reason, summary: '', buildGate: { command: '', exitCode: 0 }, commits: [], branch: 'task-loop-ANT-11' })
const blockCmd = reason => [['anthill', 'backlog', 'block', KEY, reason]]
const IMPL_OK = ok({ buildGate: gate(), commits: ['i1'], branch: 'task-loop-ANT-11' })

test('ANT-28: startAt is not an arg: it is ignored, absent from the plan prompt, and the run is the normal one', async () => {
  const plain = await run(withKey())
  const withIt = await run(withKey({ startAt: 'implement' }))
  assert.deepEqual(withIt.stages, plain.stages)
  assert.equal(withIt.r.outcome, plain.r.outcome)
  assert.doesNotMatch(withIt.calls[0].prompt, /startAt/)
  assert.doesNotMatch(plain.calls[0].prompt, /startAt/)
})

test('ANT-28: startAt is gone from the workflow source and the spec doc', () => {
  assert.doesNotMatch(SRC, /startAt/)
  assert.doesNotMatch(readFileSync(new URL('../docs/specs/spec-task-loop.md', import.meta.url), 'utf8'), /startAt/)
})

test('ANT-28: every role contract tells the role to read instructions.md when its slot is filled', async () => {
  const seen = new Set()
  const fixing = await run(withKey(), {
    plan: tested, ...failThenPass,
    classify: { cause: 'product-bug', rationale: 'why', instructions: 'fix it' },
  })
  const full = await run(withKey({ preset: 'full' }), { plan: () => plan({ needsResearch: true, testModes: ['unit'] }) })
  const all = [...fixing.calls, ...full.calls]
  for (const c of all) {
    seen.add(c.stage)
    assert.ok(c.prompt.includes(FRAME), c.stage)
    assert.match(c.prompt, /Read instructions\.md when (its slot is|filled)/, c.stage)
  }
  for (const st of ['plan', 'explore', 'implement', 'write-tests', 'run-tests', 'classify']) assert.ok(seen.has(st), st)
})

test('ANT-28: CLASSIFY contract states controller routing, one precedence sentence and the Arrange rule', async () => {
  const { calls } = await run(withKey(), { plan: tested, ...failThenPass })
  const p = calls.find(c => c.stage === 'classify').prompt
  assert.match(p, /instructions\.md/)
  assert.match(p, /Arrange/)
  assert.match(p, /test-bug/)
  assert.match(p, /never goes to the test-writer/)
  assert.match(p, /failing acceptance check[^.]*product-bug, environment or unclear/)
  assert.match(p, /tests\.md does not list/)
  assert.match(p, /evidence rules/i)
  assert.match(p, /controller/i)
  assert.match(p, /cause definitions/i)
  assert.ok(p.search(/evidence rules/i) < p.search(/controller'?s? routing|controller routing/i), 'evidence rules come before controller routing')
  assert.ok(p.search(/controller'?s? routing|controller routing/i) < p.search(/cause definitions/i), 'controller routing comes before cause definitions')
})

test('ANT-28: implementer contract states the misrouted return; the schema enum accepts misrouted', async () => {
  const { calls } = await run(withKey())
  const c = calls.find(x => x.stage === 'implement')
  assert.match(c.prompt, /misrouted/)
  for (const st of ['done', 'blocked', 'escalate', 'misrouted']) assert.ok(c.opts.schema.properties.status.enum.includes(st), st)
})

test('ANT-28: misrouted in a fix round counts as a fix round and goes to the test-writer with the fix', async () => {
  const { r, calls, stages } = await run(withKey(), {
    plan: tested,
    implement: [IMPL_OK, MIS('MISROUTE-REASON fixture must change')],
    classify: { cause: 'product-bug', rationale: 'why', instructions: 'LEAD-INSTRUCTIONS edit the fixture' },
    'run-tests': [{ ...FAIL }, { ...PASS }],
  })
  assert.deepEqual(stages, ['plan', 'explore', 'implement', 'write-tests', 'run-tests', 'classify', 'implement', 'write-tests', 'run-tests'])
  const tw = calls.filter(c => c.stage === 'write-tests')[1]
  assert.ok(tw.prompt.includes('MISROUTE-REASON fixture must change'))
  assert.ok(tw.prompt.includes('LEAD-INSTRUCTIONS edit the fixture'))
  assert.equal(r.fixRounds, 2)
  assert.equal(r.outcome, 'delivered')
})

test('ANT-28: after a misrouted reroute the fix-round cap is reached: the next failing report escalates', async () => {
  const { r, stages } = await run(withKey(), {
    plan: tested,
    implement: [IMPL_OK, MIS('R')],
    'run-tests': { ...FAIL },
  })
  assert.equal(r.outcome, 'escalate')
  assert.equal(r.stage, 'escalated')
  assert.equal(r.fixRounds, 2)
  assert.equal(stages.filter(s => s === 'classify').length, 1)
  assert.equal(stages.filter(s => s === 'write-tests').length, 2)
})

test('ANT-28: misrouted outside a fix round is a blocked stop', async () => {
  for (const plan_ of [undefined, tested]) {
    const x = await run(withKey(), { ...(plan_ ? { plan: plan_ } : {}), implement: MIS('R') })
    assert.equal(x.r.outcome, 'blocked')
    assert.equal(x.r.reason, 'implement: misrouted outside a fix round')
    assert.deepEqual(x.r.controllerCommands, blockCmd(x.r.reason))
    assert.equal(x.r.heldClaim, true)
  }
})

test('ANT-28: a runner Result: error blocks as environment without a classify call', async () => {
  const { r, stages } = await run(withKey(), { plan: tested, 'run-tests': { result: 'error', summary: 'could not start', runs: [] } })
  assert.equal(r.outcome, 'blocked')
  assert.equal(r.reason, 'run-tests environment: the test run could not execute (Result: error)')
  assert.ok(!stages.includes('classify'))
  assert.equal(r.fixRounds, 0)
  assert.deepEqual(r.controllerCommands, blockCmd(r.reason))
})

// ---------------------------------------------------------------- runner evidence is per-return (ANT-36)

test('ANT-36: RUN_TESTS schema requires acceptanceChecks', async () => {
  const { calls } = await run(withKey(), { plan: tested })
  const schema = calls.find(c => c.stage === 'run-tests').opts.schema
  assert.ok(schema.required.includes('acceptanceChecks'))
  assert.equal(schema.properties.acceptanceChecks.type, 'array')
})

test('ANT-36: an empty acceptanceChecks on the last runner return drops an earlier failing check', async () => {
  const { r } = await run(withKey(), {
    plan: tested,
    'run-tests': c => (c.n === 1 ? { ...FAIL, acceptanceChecks: [CHECK_BAD] } : { ...PASS, acceptanceChecks: [] }),
  })
  assert.equal(r.outcome, 'delivered')
  assert.equal(r.fixRounds, 1)
  assert.deepEqual(r.evidence.acceptance, { by: 'test-runner', checks: [] })
})

test('ANT-36: a missing acceptanceChecks array on the last runner return yields empty checks, not stale ones', async () => {
  const { r } = await run(withKey(), {
    plan: tested,
    'run-tests': c => (c.n === 1 ? { ...FAIL, acceptanceChecks: [CHECK_BAD] } : { ...PASS }),
  })
  assert.equal(r.outcome, 'delivered')
  assert.deepEqual(r.evidence.acceptance.checks, [])
})

test('ANT-36: evidence holds only the last runner return checks and tests across fix rounds', async () => {
  const other = { ...CHECK_OK, check: 'second check', command: 'OTHER-CMD' }
  const { r } = await run(withKey(), {
    plan: tested,
    'run-tests': c => (c.n === 1 ? { ...FAIL, acceptanceChecks: [CHECK_BAD, CHECK_OK] } : { ...PASS, acceptanceChecks: [other] }),
  })
  assert.equal(r.outcome, 'delivered')
  assert.deepEqual(r.evidence.acceptance, { by: 'test-runner', checks: [other] })
  assert.ok(!JSON.stringify(r.evidence).includes('FAILED-TEST-NAME'))
})

// ---------------------------------------------------------------- ANT-35: placement

const SWITCHERS = ['implement', 'write-tests', 'run-tests']

test('ANT-35: placement valid shapes are accepted: omitted, null, current, branch with a name', async () => {
  for (const placement of [undefined, null, { mode: 'current' }, { mode: 'branch', name: 'task-loop-ANT-11' }]) {
    const { r } = await run(withKey(placement === undefined ? {} : { placement }), { plan: () => plan({ branch: 'task-loop-ANT-11' }) })
    assert.equal(r.outcome, 'delivered', JSON.stringify(placement))
  }
})

test('ANT-35: placement bad shapes block with bad args and no agents', async () => {
  const bad = [
    { mode: 'branch' }, { mode: 'branch', name: '' }, { mode: 'branch', name: '   ' }, { mode: 'branch', name: 7 },
    { mode: 'nope' }, {}, 'branch', 5, [],
    { mode: 'worktree' },
  ]
  for (const placement of bad) {
    const { r, calls } = await run(withKey({ placement }))
    assert.equal(r.outcome, 'blocked', JSON.stringify(placement))
    assert.match(r.reason, /^bad args/, JSON.stringify(placement))
    assert.equal(r.heldClaim, false)
    assert.deepEqual(r.controllerCommands, [])
    assert.equal(r.agents, 0)
    assert.equal(calls.length, 0)
  }
})

test('ANT-35: plan prompt carries the resolved placement (current and branch)', async () => {
  let x = await run(withKey())
  assert.match(x.calls[0].prompt, /current/)
  x = await run(withKey({ placement: { mode: 'branch', name: 'my-branch-xyz' } }))
  assert.match(x.calls[0].prompt, /my-branch-xyz/)
})

test('ANT-35: plan schema requires a string branch', async () => {
  const { calls } = await run(withKey())
  const s = calls[0].opts.schema
  assert.ok(s.required.includes('branch'))
  assert.equal(s.properties.branch.type, 'string')
})

test('ANT-35: the plan branch is passed as EXPECTED BRANCH to implementer, test-writer, test-runner', async () => {
  const { calls } = await run(withKey(), { plan: () => plan({ testModes: ['unit'], branch: 'exp-branch-1' }) })
  for (const s of SWITCHERS) {
    assert.match(calls.find(c => c.stage === s).prompt, /EXPECTED BRANCH: exp-branch-1/, s)
  }
})

test('ANT-35: the trivial-path implementer prompt carries the expected branch', async () => {
  const { calls } = await run(withKey(), { plan: () => plan({ branch: 'exp-branch-2' }) })
  assert.match(calls.find(c => c.stage === 'implement').prompt, /EXPECTED BRANCH: exp-branch-2/)
})

test('ANT-35: plan and classify prompts carry no EXPECTED BRANCH', async () => {
  const { calls } = await run(withKey(), {
    plan: () => plan({ testModes: ['unit'], branch: 'exp-branch-3' }),
    'run-tests': [{ ...FAIL }, { ...PASS }],
  })
  assert.ok(calls.some(c => c.stage === 'classify'))
  for (const c of calls.filter(c => ['classify', 'plan'].includes(c.stage))) {
    assert.doesNotMatch(c.prompt, /EXPECTED BRANCH/, c.stage)
  }
})

test('ANT-35: role contracts verify with git branch --show-current and block on mismatch', async () => {
  const { calls } = await run(withKey(), { plan: tested })
  for (const s of SWITCHERS) {
    const p = calls.find(c => c.stage === s).prompt
    assert.match(p, /git branch --show-current/, s)
    assert.match(p, /placement mismatch: expected <x>, found <y>/, s)
  }
})

test('ANT-35: role contracts forbid creating or switching branches and name no branch', async () => {
  const { calls } = await run(withKey(), { plan: tested })
  for (const s of SWITCHERS) {
    const p = calls.find(c => c.stage === s).prompt
    assert.match(p, /Never create, check out or switch a branch/, s)
    assert.doesNotMatch(p, /task-loop-<KEY>/, s)
    assert.doesNotMatch(p, /base branch/, s)
    assert.doesNotMatch(p, /back out/, s)
    assert.doesNotMatch(p, /do not switch/, s)
  }
})

test('ANT-35: plan contract blocks on placement mismatch and never switches', async () => {
  const { calls } = await run(withKey({ placement: { mode: 'branch', name: 'want-this' } }))
  assert.match(calls[0].prompt, /placement mismatch: expected <name>, found <current>/)
  assert.match(calls[0].prompt, /Never create, remove or switch a branch or a worktree/)
})

test('ANT-35: a plan block for placement mismatch ends the run blocked with that reason and no role runs', async () => {
  const reason = 'placement mismatch: expected want-this, found main'
  const { r, stages } = await run(withKey({ placement: { mode: 'branch', name: 'want-this' } }), {
    plan: () => plan({ status: 'blocked', reason, branch: '' }),
  })
  assert.equal(r.outcome, 'blocked')
  assert.match(r.reason, /placement mismatch: expected want-this, found main/)
  assert.deepEqual(stages, ['plan'])
})

test('ANT-35: a role returning blocked placement mismatch ends the run blocked with that reason', async () => {
  const reason = 'placement mismatch: expected a, found b'
  const { r } = await run(withKey(), {
    plan: () => plan({ branch: 'a' }),
    implement: { ...ok({ buildGate: gate(), commits: [], branch: 'b' }), status: 'blocked', reason },
  })
  assert.equal(r.outcome, 'blocked')
  assert.match(r.reason, /placement mismatch: expected a, found b/)
})

test('ANT-35: return value reports placement mode and branch', async () => {
  let x = await run(withKey(), { plan: () => plan({ branch: 'cur-branch' }) })
  assert.equal(x.r.placement.mode, 'current')
  assert.equal(x.r.placement.branch, 'cur-branch')
  x = await run(withKey({ placement: { mode: 'branch', name: 'task-loop-ANT-11' } }), {
    plan: () => plan({ branch: 'task-loop-ANT-11' }),
    implement: c => ({ ...ok({ buildGate: gate(), commits: ['i'], branch: 'task-loop-ANT-11' }) }),
  })
  assert.equal(x.r.placement.mode, 'branch')
  assert.equal(x.r.placement.branch, 'task-loop-ANT-11')
  assert.equal(x.r.branch, 'task-loop-ANT-11')
})

test('ANT-35: placement is reported when the run ends early (until spec)', async () => {
  const { r } = await run(withKey({ until: 'spec', placement: { mode: 'branch', name: 'b1' } }), { plan: () => plan({ branch: 'b1' }) })
  assert.equal(r.placement.mode, 'branch')
  assert.equal(r.placement.branch, 'b1')
})

test('ANT-35: spec doc and changelog state placement; base-branch record text is gone', () => {
  assert.match(DOC, /placement/)
  assert.match(DOC, /EXPECTED BRANCH/)
  assert.match(DOC, /placement mismatch/)
  assert.doesNotMatch(DOC, /recorded\s+base\s+branch/)
  assert.match(CHANGELOG, /## (?:Unreleased|\d+\.\d+\.\d+)[\s\S]*?placement/)
  assert.doesNotMatch(SRC, /base branch/)
})

// ---------------------------------------------------------------- ANT-29: build gate, brokenTests, partial waves, spec layout

const IMPL_GATE_FAIL = (extra = {}) => ({ ...ok({ buildGate: { command: 'GATE-CMD-Q', exitCode: 1, tail: 'boom' }, commits: ['i1'], branch: 'task-loop-ANT-11' }), ...extra })
const PARTIAL = (remaining, extra = {}) => ({ ...ok({ buildGate: gate(), commits: ['p1'], branch: 'task-loop-ANT-11' }), status: 'partial', remaining, ...extra })
const implCalls = calls => calls.filter(c => c.stage === 'implement')

test('ANT-29: gate exit != 0 with empty brokenTests blocks naming the gate; no test-writer, no runner', async () => {
  for (const bt of [undefined, []]) {
    for (const p of [undefined, tested]) {
      const x = await run(withKey(), { ...(p ? { plan: p } : {}), implement: IMPL_GATE_FAIL(bt === undefined ? {} : { brokenTests: bt }) })
      assert.equal(x.r.outcome, 'blocked')
      assert.match(x.r.reason, /build gate failed/)
      assert.match(x.r.reason, /GATE-CMD-Q/)
      assert.match(x.r.reason, /exit 1/)
      assert.deepEqual(x.r.controllerCommands, blockCmd(x.r.reason))
      assert.ok(!x.stages.includes('write-tests'))
      assert.ok(!x.stages.includes('run-tests'))
    }
  }
})

test('ANT-29: gate exit 0 with empty brokenTests proceeds as before', async () => {
  const { r, stages } = await run(withKey(), { plan: tested, implement: { ...IMPL_OK, brokenTests: [] } })
  assert.deepEqual(stages, ['plan', 'explore', 'implement', 'write-tests', 'run-tests'])
  assert.equal(r.outcome, 'delivered')
  assert.deepEqual(r.brokenTests, [])
  assert.equal(r.continuations, 0)
})

test('ANT-29: first pass, gate fails with brokenTests: the test-writer runs next with a BROKEN TESTS line naming the files', async () => {
  const { r, calls, stages } = await run(withKey(), {
    plan: tested,
    implement: IMPL_GATE_FAIL({ brokenTests: ['tests/a.spec.mjs', 'tests/b.spec.mjs'] }),
  })
  assert.deepEqual(stages.slice(0, 4), ['plan', 'explore', 'implement', 'write-tests'])
  const tw = calls.find(c => c.stage === 'write-tests')
  assert.match(tw.prompt, /BROKEN TESTS/)
  assert.ok(tw.prompt.includes('tests/a.spec.mjs'))
  assert.ok(tw.prompt.includes('tests/b.spec.mjs'))
  assert.deepEqual(r.brokenTests, ['tests/a.spec.mjs', 'tests/b.spec.mjs'])
})

test('ANT-29: first pass without broken tests: the test-writer prompt names no broken files', async () => {
  const { calls } = await run(withKey(), { plan: tested })
  const tw = calls.find(c => c.stage === 'write-tests')
  assert.doesNotMatch(tw.prompt, /BROKEN TESTS:\s*\S*\.spec/)
})

test('ANT-29: fix round: broken tests after the implementer run an extra test-writer call before the runner', async () => {
  const { r, calls, stages } = await run(withKey(), {
    plan: tested,
    implement: [IMPL_OK, IMPL_GATE_FAIL({ brokenTests: ['tests/fix-broken.spec.mjs'] })],
    'run-tests': [{ ...FAIL }, { ...PASS }],
  })
  assert.deepEqual(stages, ['plan', 'explore', 'implement', 'write-tests', 'run-tests', 'classify', 'implement', 'write-tests', 'run-tests'])
  const tw = calls.filter(c => c.stage === 'write-tests')[1]
  assert.match(tw.prompt, /BROKEN TESTS/)
  assert.ok(tw.prompt.includes('tests/fix-broken.spec.mjs'))
  assert.equal(r.outcome, 'delivered')
})

test('ANT-29: fix round: a failing gate with empty brokenTests blocks', async () => {
  const { r, stages } = await run(withKey(), {
    plan: tested,
    implement: [IMPL_OK, IMPL_GATE_FAIL()],
    'run-tests': { ...FAIL },
  })
  assert.equal(r.outcome, 'blocked')
  assert.match(r.reason, /build gate failed/)
  assert.deepEqual(stages.slice(-2), ['classify', 'implement'])
})

test('ANT-29: trivial path, failing gate with brokenTests: no test-writer runs; the run is blocked on the gate', async () => {
  const { r, stages } = await run(withKey(), { implement: IMPL_GATE_FAIL({ brokenTests: ['tests/x.spec.mjs'] }) })
  assert.ok(!stages.includes('write-tests'))
  assert.equal(r.outcome, 'blocked')
  assert.ok(!r.controllerCommands.some(c => c[2] === 'deliver'))
})

test('ANT-29: misrouted is handled before the gate check', async () => {
  const { r, stages } = await run(withKey(), {
    plan: tested,
    implement: [IMPL_OK, { ...MIS('R'), buildGate: { command: 'GATE-CMD-Q', exitCode: 1, tail: '' } }],
    'run-tests': [{ ...FAIL }, { ...PASS }],
  })
  assert.doesNotMatch(r.reason || '', /build gate failed/)
  assert.deepEqual(stages.slice(-3), ['implement', 'write-tests', 'run-tests'])
})

test('ANT-29: partial: a fresh implementer continues the remaining waves, then the run proceeds', async () => {
  const { r, calls, stages } = await run(withKey(), {
    implement: [PARTIAL(['W2', 'W3']), IMPL_OK],
  })
  assert.deepEqual(stages, ['plan', 'explore', 'implement', 'implement'])
  const [first, second] = implCalls(calls)
  assert.doesNotMatch(first.prompt, /CONTINUATION \d of 2/)
  assert.match(second.prompt, /CONTINUATION 1 of 2/)
  assert.match(second.prompt, /WAVES: W2, ?W3/)
  assert.equal(r.continuations, 1)
  assert.equal(r.outcome, 'delivered')
})

test('ANT-29: partial: two continuations are allowed; the second is labelled 2 of 2', async () => {
  const { r, calls } = await run(withKey(), {
    implement: [PARTIAL(['W2', 'W3']), PARTIAL(['W3']), IMPL_OK],
  })
  const ic = implCalls(calls)
  assert.equal(ic.length, 3)
  assert.match(ic[2].prompt, /CONTINUATION 2 of 2/)
  assert.match(ic[2].prompt, /WAVES: W3/)
  assert.equal(r.continuations, 2)
  assert.equal(r.outcome, 'delivered')
})

test('ANT-29: partial after the bound blocks "incomplete: <waves>" and starts no further implementer', async () => {
  const { r, calls, stages } = await run(withKey(), { implement: PARTIAL(['W4']) })
  assert.equal(implCalls(calls).length, 3)
  assert.equal(r.outcome, 'blocked')
  assert.match(r.reason, /incomplete: W4/)
  assert.deepEqual(r.controllerCommands, blockCmd(r.reason))
  assert.ok(!stages.includes('write-tests'))
})

test('ANT-29: partial with an empty remaining blocks as incomplete without a continuation', async () => {
  const { r, calls } = await run(withKey(), { implement: PARTIAL([]) })
  assert.equal(implCalls(calls).length, 1)
  assert.equal(r.outcome, 'blocked')
  assert.match(r.reason, /incomplete/)
})

test('ANT-29: partial leaves the api slot empty: no deliver command', async () => {
  const { r } = await run(withKey(), { implement: PARTIAL(['W2']) })
  assert.ok(!r.controllerCommands.some(c => c[2] === 'deliver'))
})

test('ANT-29: tested path partial then done: write-tests runs once after the final implementer', async () => {
  const { stages } = await run(withKey(), { plan: tested, implement: [PARTIAL(['W2']), IMPL_OK] })
  assert.deepEqual(stages, ['plan', 'explore', 'implement', 'implement', 'write-tests', 'run-tests'])
})

test('ANT-29: IMPLEMENT schema: status enum has partial; brokenTests and remaining are string arrays', async () => {
  const { calls } = await run(withKey())
  const s = calls.find(c => c.stage === 'implement').opts.schema
  assert.ok(s.properties.status.enum.includes('partial'))
  assert.equal(s.properties.brokenTests.type, 'array')
  assert.equal(s.properties.brokenTests.items.type, 'string')
  assert.equal(s.properties.remaining.type, 'array')
  assert.equal(s.properties.remaining.items.type, 'string')
})

test('ANT-29: implementer contract: brokenTests, partial/remaining, selective spec reading, followups only for out-of-scope', async () => {
  const { calls } = await run(withKey())
  const p = calls.find(c => c.stage === 'implement').prompt
  assert.match(p, /brokenTests/)
  assert.match(p, /partial/)
  assert.match(p, /remaining/)
  assert.ok(p.includes("grep -n '^#'"))
  assert.match(p, /WAVES/)
  assert.match(p, /out-of-scope/i)
})

test('ANT-29: test-writer contract: compile repair only in the listed broken files, no assertion changes', async () => {
  const { calls } = await run(withKey(), { plan: tested })
  const p = calls.find(c => c.stage === 'write-tests').prompt
  assert.match(p, /BROKEN TESTS/)
  assert.match(p, /compile/i)
  assert.match(p, /assertion/i)
})

test('ANT-29: spec-writer contract: core of about 150 lines plus one "## Wave <id>" section per wave', async () => {
  const { calls } = await run(withKey({ preset: 'full' }), { plan: () => plan({ needsResearch: true, wroteBriefSpec: false }) })
  const p = calls.find(c => c.stage === 'spec').prompt
  assert.match(p, /150/)
  assert.ok(p.includes('## Wave <id>'))
  assert.match(p, /Waves index/)
  assert.match(p, /Acceptance/)
  assert.match(p, /How to verify/)
})

test('ANT-29: brief spec stays 10 to 30 lines and is read whole', async () => {
  const { calls } = await run(withKey({ preset: 'full' }), { plan: () => plan({ needsResearch: true, wroteBriefSpec: false }) })
  const text = calls.map(c => c.prompt).join('\n')
  assert.match(text, /10(-|\sto\s)30 lines/)
})

test('ANT-29: spec doc and changelog state the build gate, partial continuation and spec layout', () => {
  assert.match(DOC, /F-TL-F09/)
  assert.match(DOC, /F-TL-F10/)
  assert.match(DOC, /brokenTests/)
  assert.match(DOC, /partial/)
  assert.match(DOC, /CONTINUATION/)
  assert.match(DOC, /incomplete: /)
  assert.ok(DOC.includes('## Wave <id>'))
  assert.match(CHANGELOG, /## (?:Unreleased|\d+\.\d+\.\d+)[\s\S]*?brokenTests/)
  assert.match(CHANGELOG, /## (?:Unreleased|\d+\.\d+\.\d+)[\s\S]*?partial/)
})

// ---------------------------------------------------------------- ANT-38: worktree placement

const W = { mode: 'worktree', name: 'task-loop-ANT-11', path: 'E:/r/.anthill/worktrees/task-loop-ANT-11' }
const wtPlan = (o = {}) => () => plan({ testModes: ['unit'], branch: W.name, root: 'E:/r', repo: 'E:/r/code', ...o })

test('ANT-38: valid worktree shapes are accepted and the trailing separator is trimmed', async () => {
  const paths = [['E:/r/wt', 'E:/r/wt'], ['E:\\r\\wt', 'E:\\r\\wt'], ['/e/r/wt', '/e/r/wt'], ['/tmp/wt/', '/tmp/wt'], ['E:/r/wt/', 'E:/r/wt'], ['E:\\r\\wt\\', 'E:\\r\\wt']]
  for (const [path, want] of paths) {
    const { r } = await run(withKey({ placement: { mode: 'worktree', name: W.name, path } }), { plan: wtPlan() })
    assert.equal(r.outcome, 'delivered', path)
    assert.equal(r.placement.path, want, path)
  }
})

test('ANT-38: bad worktree shapes block with bad args and no agents', async () => {
  const bad = [
    { mode: 'worktree' },
    { mode: 'worktree', path: W.path },
    { mode: 'worktree', name: W.name },
    { mode: 'worktree', name: '  ', path: W.path },
    { mode: 'worktree', name: W.name, path: '' },
    { mode: 'worktree', name: W.name, path: '   ' },
    { mode: 'worktree', name: W.name, path: 'rel/wt' },
    { mode: 'worktree', name: W.name, path: 7 },
    { mode: 'worktree', name: 7, path: W.path },
    { mode: 'worktree', name: W.name, path: "E:/r/it's" },
    { mode: 'worktree', name: "a'b", path: W.path },
  ]
  for (const placement of bad) {
    const { r, calls } = await run(withKey({ placement }))
    assert.equal(r.outcome, 'blocked', JSON.stringify(placement))
    assert.match(r.reason, /^bad args: placement\.worktree/, JSON.stringify(placement))
    assert.equal(r.heldClaim, false)
    assert.deepEqual(r.controllerCommands, [])
    assert.equal(r.agents, 0)
    assert.equal(calls.length, 0)
  }
})

test('ANT-38: a malformed worktree placement is bad args with any until', async () => {
  for (const until of ['research', 'spec']) {
    const { r, calls } = await run(withKey({ until, placement: { mode: 'worktree', name: W.name, path: 'rel' } }))
    assert.equal(r.outcome, 'blocked')
    assert.match(r.reason, /^bad args/)
    assert.equal(calls.length, 0)
  }
})

test('ANT-38: the plan prompt carries the worktree PLACEMENT line and no ROOT, REPO or CHECKOUT line', async () => {
  const { calls } = await run(withKey({ placement: W }), { plan: wtPlan() })
  const p = calls[0].prompt
  assert.ok(p.includes('PLACEMENT: mode=worktree name=task-loop-ANT-11 path=E:/r/.anthill/worktrees/task-loop-ANT-11'))
  assert.doesNotMatch(p, /^ROOT: /m)
  assert.doesNotMatch(p, /^REPO: /m)
  assert.doesNotMatch(p, /^CHECKOUT: /m)
})

test('ANT-38: worktree prompts after plan carry the placement facts and the --root form', async () => {
  const { calls } = await run(withKey({ placement: W }), {
    plan: wtPlan(),
    'run-tests': [{ ...FAIL }, { ...PASS }],
  })
  const seen = new Set(calls.map(c => c.stage))
  for (const s of ['explore', 'implement', 'write-tests', 'run-tests', 'classify']) assert.ok(seen.has(s), s)
  for (const c of calls.filter(c => c.stage !== 'plan')) {
    const p = c.prompt
    assert.match(p, /^PLACEMENT: mode=worktree/m, c.stage)
    assert.match(p, /^ROOT: E:\/r$/m, c.stage)
    assert.match(p, /^REPO: E:\/r\/code$/m, c.stage)
    assert.match(p, /^CHECKOUT: E:\/r\/\.anthill\/worktrees\/task-loop-ANT-11$/m, c.stage)
    assert.match(p, /^BRANCH: task-loop-ANT-11$/m, c.stage)
    assert.match(p, /^WORK DIRECTORY: E:\/r\/\.anthill\/backlog\/work\/ANT-11$/m, c.stage)
    assert.ok(p.includes("anthill --root 'E:/r' backlog"), c.stage)
  }
})

test('ANT-38: worktree explore prompt names absolute work files and the checkout as the repo', async () => {
  const { calls } = await run(withKey({ placement: W }), { plan: wtPlan() })
  const p = calls.find(c => c.stage === 'explore').prompt
  assert.ok(p.includes('E:/r/.anthill/backlog/work/ANT-11/context.md'))
  assert.ok(p.includes('E:/r/.anthill/worktrees/task-loop-ANT-11'))
  assert.doesNotMatch(p, /repo = the current working directory/)
})

test('ANT-38: controller-facing values stay relative in worktree mode', async () => {
  const { r } = await run(withKey({ placement: W }), { plan: wtPlan() })
  assert.equal(r.outcome, 'delivered')
  assert.equal(String(r.workDir).split('\\').join('/'), `.anthill/backlog/work/${KEY}`)
  const dc = r.controllerCommands.find(c => c[2] === 'deliver')
  const i = dc.indexOf('--evidence-file')
  assert.ok(i > 0)
  assert.equal(String(dc[i + 1]).split('\\').join('/'), EVIDENCE_FILE)
})

test('ANT-38: current and branch prompts carry PLACEMENT and no worktree fields; work directory is relative', async () => {
  for (const placement of [undefined, { mode: 'current' }, { mode: 'branch', name: 'task-loop-ANT-11' }, { mode: 'current', checkout: 'E:/r/code' }, { mode: 'branch', name: 'task-loop-ANT-11', checkout: 'E:/r/code' }]) {
    const { calls } = await run(withKey(placement ? { placement } : {}), {
      plan: () => plan({ testModes: ['unit'], branch: 'task-loop-ANT-11' }),
      'run-tests': [{ ...FAIL }, { ...PASS }],
    })
    assert.ok(calls.length > 3)
    for (const c of calls) {
      const label = `${JSON.stringify(placement)} ${c.stage}`
      assert.match(c.prompt, /^PLACEMENT: /m, label)
      assert.doesNotMatch(c.prompt, /^ROOT: /m, label)
      assert.doesNotMatch(c.prompt, /^REPO: /m, label)
      if (placement && placement.checkout) assert.match(c.prompt, /^CHECKOUT: E:\/r\/code$/m, label)
      else assert.doesNotMatch(c.prompt, /^CHECKOUT: /m, label)
      assert.doesNotMatch(c.prompt, /anthill --root '[^<]/, label)
      if (c.stage !== 'plan') assert.match(c.prompt, /^WORK DIRECTORY: \.anthill\/backlog\/work\/ANT-11$/m, label)
    }
  }
})

test('ANT-38: a plan branch other than name blocks with placement mismatch; only plan runs', async () => {
  const { r, stages } = await run(withKey({ placement: W }), { plan: wtPlan({ branch: 'other' }) })
  assert.equal(r.outcome, 'blocked')
  assert.match(r.reason, /placement mismatch: expected task-loop-ANT-11, found other/)
  assert.deepEqual(stages, ['plan'])
  assert.equal(r.controllerCommands.length, 1)
  assert.deepEqual(r.controllerCommands[0].slice(0, 4), ['anthill', 'backlog', 'block', KEY])
  assert.equal(r.placement.mode, 'worktree')
  assert.equal(r.placement.path, W.path)
})

test('ANT-38: an empty root or repo from plan blocks; only plan runs', async () => {
  for (const o of [{ root: '' }, { repo: '' }, { root: '', repo: '' }]) {
    const { r, stages } = await run(withKey({ placement: W }), { plan: wtPlan(o) })
    assert.equal(r.outcome, 'blocked', JSON.stringify(o))
    assert.match(r.reason, /worktree placement: root or repo not reported/, JSON.stringify(o))
    assert.deepEqual(stages, ['plan'])
  }
})

test('ANT-38: plan schema requires string root and repo', async () => {
  const { calls } = await run(withKey())
  const s = calls[0].opts.schema
  for (const k of ['root', 'repo']) {
    assert.ok(s.required.includes(k), k)
    assert.equal(s.properties[k].type, 'string', k)
  }
})

test('ANT-38: the plan contract states the path-bound check; a path-bound block ends the run', async () => {
  const { calls } = await run(withKey({ placement: W }), { plan: wtPlan() })
  assert.ok(calls[0].prompt.includes('Path-bound:'))
  assert.ok(calls[0].prompt.includes('worktree placement: <the build gate'))
  const reason = 'worktree placement: the build gate is path-bound: E:/proj'
  const { r, stages } = await run(withKey({ placement: W }), { plan: () => plan({ status: 'blocked', reason, branch: '', root: '', repo: '' }) })
  assert.equal(r.outcome, 'blocked')
  assert.ok(r.reason.includes(reason))
  assert.deepEqual(stages, ['plan'])
})

test('ANT-38: the return value reports placement mode, branch and path', async () => {
  let x = await run(withKey({ placement: W }), { plan: wtPlan() })
  assert.equal(x.r.outcome, 'delivered')
  assert.deepEqual(x.r.placement, { mode: 'worktree', branch: W.name, path: W.path })
  x = await run(withKey({ placement: W }), { plan: null })
  assert.equal(x.r.outcome, 'blocked')
  assert.deepEqual(x.r.placement, { mode: 'worktree', branch: '', path: W.path })
  x = await run(withKey(), { plan: () => plan({ branch: 'cur-branch' }) })
  assert.deepEqual(x.r.placement, { mode: 'current', branch: 'cur-branch', path: '' })
})

test('ANT-38: no outcome emits a worktree command', async () => {
  const outs = [
    await run(withKey({ placement: W }), { plan: wtPlan() }),
    await run(withKey({ placement: W }), { plan: wtPlan({ branch: 'other' }) }),
    await run(withKey({ placement: W }), { plan: wtPlan(), 'run-tests': FAIL, classify: { cause: 'unclear', rationale: 'dunno', instructions: '' } }),
    await run(withKey({ placement: W, until: 'spec' }), { plan: () => plan({ wroteBriefSpec: false, branch: '', root: '', repo: '' }) }),
  ]
  assert.deepEqual(outs.map(o => o.r.outcome), ['delivered', 'blocked', 'escalate', 'review'])
  for (const { r } of outs) {
    for (const c of r.controllerCommands) {
      assert.deepEqual(c.slice(0, 2), ['anthill', 'backlog'])
      assert.ok(!c.some(a => /worktree/.test(String(a))), JSON.stringify(c))
    }
  }
  assert.doesNotMatch(SRC, /worktree (add|remove)|--force/)
})

test('ANT-38: until spec or research ignore worktree placement', async () => {
  for (const until of ['spec', 'research']) {
    const { r, calls } = await run(withKey({ until, placement: W }), { plan: () => plan({ wroteBriefSpec: false, branch: '', root: '', repo: '' }) })
    assert.equal(r.outcome, 'review', until)
    for (const c of calls) {
      assert.doesNotMatch(c.prompt, /^CHECKOUT: /m, `${until} ${c.stage}`)
      assert.doesNotMatch(c.prompt, /^ROOT: /m, `${until} ${c.stage}`)
    }
  }
  const { calls } = await run(withKey({ until: 'spec', placement: W }), { plan: () => plan({ wroteBriefSpec: false, branch: '', root: '', repo: '' }) })
  assert.match(calls[0].prompt, /until is research or spec, skip this step/)
})

test('ANT-38: worktree role contracts name the checkout forms and the frame rules', async () => {
  const { calls } = await run(withKey({ placement: W }), { plan: wtPlan() })
  for (const s of SWITCHERS) {
    assert.ok(calls.find(c => c.stage === s).prompt.includes("git -C '<CHECKOUT>' branch --show-current"), s)
  }
  for (const c of calls.filter(c => c.stage !== 'plan')) {
    assert.ok(c.prompt.includes("cd '<CHECKOUT>' &&"), c.stage)
    assert.ok(c.prompt.includes("--root '<ROOT>'"), c.stage)
    assert.ok(c.prompt.includes('never create or remove a worktree'), c.stage)
    assert.doesNotMatch(c.prompt, /task-loop-<KEY>|base branch|back out|do not switch/, c.stage)
  }
})

test('ANT-38: spec doc and changelog state worktree placement', () => {
  assert.match(DOC, /worktree/)
  assert.match(DOC, /Path-bound:/)
  assert.match(DOC, /\.anthill\/worktrees\//)
  assert.ok(DOC.includes("--root '<ROOT>'"))
  assert.match(DOC, /F-TL-L10/)
  assert.match(DOC, /F-TL-L11/)
  assert.doesNotMatch(DOC, /not yet supported/)
  assert.match(CHANGELOG, /## (?:Unreleased|\d+\.\d+\.\d+)[\s\S]*?worktree/)
})

test('ANT-38: checkout is accepted for current and branch and trimmed', async () => {
  for (const [checkout, want] of [['E:/r/code', 'E:/r/code'], ['E:\\r\\code', 'E:\\r\\code'], ['/e/r/code', '/e/r/code'], ['/tmp/code/', '/tmp/code'], ['E:/r/code/', 'E:/r/code']]) {
    for (const placement of [{ mode: 'current', checkout }, { mode: 'branch', name: 'task-loop-ANT-11', checkout }]) {
      const { r, calls } = await run(withKey({ placement }), { plan: () => plan({ branch: 'task-loop-ANT-11' }) })
      assert.equal(r.outcome, 'delivered', JSON.stringify(placement))
      assert.ok(calls[0].prompt.includes(`
CHECKOUT: ${want}
`), JSON.stringify(placement))
    }
  }
})

test('ANT-38: a bad checkout blocks with bad args placement.checkout and no agents', async () => {
  for (const checkout of ['rel/code', '   ', 7, true, {}, "E:/r/it's"]) {
    for (const base of [{ mode: 'current' }, { mode: 'branch', name: 'task-loop-ANT-11' }]) {
      const placement = { ...base, checkout }
      const { r, calls } = await run(withKey({ placement }))
      assert.equal(r.outcome, 'blocked', JSON.stringify(placement))
      assert.match(r.reason, /^bad args: placement\.checkout/, JSON.stringify(placement))
      assert.equal(r.agents, 0)
      assert.equal(calls.length, 0)
    }
  }
})

test('ANT-38: with a checkout, runs that stop before implement carry the CHECKOUT line', async () => {
  for (const until of ['research', 'spec']) {
    const { calls } = await run(withKey({ until, placement: { mode: 'current', checkout: 'E:/r/code' } }), { plan: () => plan({ wroteBriefSpec: false, branch: '' }) })
    assert.ok(calls.length > 0)
    for (const c of calls) assert.match(c.prompt, /^CHECKOUT: E:\/r\/code$/m, `${until} ${c.stage}`)
  }
})

test('ANT-38: current and branch role contracts verify the branch with git -C CHECKOUT', async () => {
  for (const placement of [{ mode: 'current', checkout: 'E:/r/code' }, { mode: 'branch', name: 'task-loop-ANT-11', checkout: 'E:/r/code' }]) {
    const { calls } = await run(withKey({ placement }), { plan: () => plan({ testModes: ['unit'], branch: 'task-loop-ANT-11' }) })
    assert.ok(calls[0].prompt.includes("git -C '<CHECKOUT>' branch --show-current"), 'plan')
    assert.match(calls[0].prompt, /^CHECKOUT: E:\/r\/code$/m, 'plan')
    for (const s of SWITCHERS) {
      assert.ok(calls.find(c => c.stage === s).prompt.includes("git -C '<CHECKOUT>' branch --show-current"), s)
    }
  }
})
