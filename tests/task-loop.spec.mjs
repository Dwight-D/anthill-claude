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
const DELIVERED = { delivery: { ran: true, exitCode: 0 } }
const NOT_DELIVERING = { delivery: { ran: false, exitCode: 0 } }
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
  implement: c => ({ ...ok({ buildGate: gate(), commits: ['impl1'] }), ...(c.prompt.includes('DELIVER: yes') ? DELIVERED : NOT_DELIVERING) }),
  deliver: () => ({ ...ok({ buildGate: gate(), commits: [] }), ...DELIVERED }),
  'write-tests': () => ok({ compileGate: gate(), files: ['t.spec'], commits: ['tests1'] }),
  'run-tests': c => ({ ...PASS, ...(c.prompt.includes('DELIVER: yes') ? DELIVERED : NOT_DELIVERING) }),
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
  assert.ok(x.calls.find(c => c.stage === 'implement').prompt.includes('DELIVER: no'))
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

test('api slot filled on the trivial path: no implement; a deliver-only implementer call delivers (F-TL-D05)', async () => {
  const { r, calls, stages } = await run(withKey(), { plan: () => plan({ slots: { context: true, spec: true, api: true } }) })
  assert.deepEqual(stages, ['plan', 'deliver'])
  assert.equal(calls[1].opts.agentType, 'anthill-claude:loop-coder')
  assert.ok(calls[1].prompt.includes('MODE: deliver-only'))
  assert.equal(r.outcome, 'delivered')
  assert.equal(r.deliveredBy, 'implementer')
  assert.equal(r.agents, 2)
})

test('tested path: filled tests slot skips write-tests', async () => {
  const { stages } = await run(withKey(), { plan: () => plan({ testModes: ['unit'], slots: { context: true, spec: true, api: true, tests: true } }) })
  assert.deepEqual(stages, ['plan', 'run-tests'])
})

test('tested path: test-report already pass -> the runner runs deliver-only and delivers (F-TL-D05)', async () => {
  const { r, calls, stages } = await run(withKey(), {
    plan: () => plan({ testModes: ['unit'], testReportResult: 'pass', slots: { context: true, spec: true, api: true, tests: true, testReport: true } }),
  })
  assert.deepEqual(stages, ['plan', 'run-tests'])
  assert.ok(calls[1].prompt.includes('MODE: deliver-only'))
  assert.equal(r.outcome, 'delivered')
  assert.equal(r.deliveredBy, 'test-runner')
})

// ---------------------------------------------------------------- trivial vs tested (F-TL-T01..T03, D01)

test('trivial modes (none, build, manual) deliver by the implementer with the build gate as evidence', async () => {
  for (const m of ['none', 'build', 'manual']) {
    const { r, calls, stages } = await run(withKey(), { plan: () => plan({ testModes: [m] }) })
    assert.equal(r.path, 'trivial', m)
    assert.deepEqual(stages, ['plan', 'explore', 'implement'], m)
    assert.ok(calls[2].prompt.includes('DELIVER: yes'), m)
    assert.equal(r.deliveredBy, 'implementer')
    assert.equal(r.evidence.build.by, 'implementer')
    assert.equal(r.evidence.build.exitCode, 0)
    assert.equal(r.evidence.tests, undefined)
  }
})

test('each tested mode takes the tested path; the implementer does not deliver; the runner delivers', async () => {
  for (const m of ['unit', 'http', 'unity-play', 'ui-flow']) {
    const { r, calls, stages } = await run(withKey(), { plan: () => plan({ testModes: [m] }) })
    assert.equal(r.path, 'tested', m)
    assert.deepEqual(stages, ['plan', 'explore', 'implement', 'write-tests', 'run-tests'], m)
    assert.ok(calls[2].prompt.includes('DELIVER: no'), m)
    assert.ok(calls[4].prompt.includes('DELIVER: yes'), m)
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

const failThenPass = { 'run-tests': c => (c.n === 1 ? { ...FAIL, ...NOT_DELIVERING } : { ...PASS, ...DELIVERED }) }
const tested = () => plan({ testModes: ['unit'] })

test('product-bug: the implementer fixes (no delivery, no test commands), the runner re-runs and delivers', async () => {
  const { r, calls, stages } = await run(withKey(), { plan: tested, ...failThenPass })
  assert.deepEqual(stages, ['plan', 'explore', 'implement', 'write-tests', 'run-tests', 'classify', 'implement', 'run-tests'])
  const fix = calls[6]
  assert.ok(fix.prompt.includes('FIX ROUND 1'))
  assert.ok(fix.prompt.includes('DELIVER: no'))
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
  const { r } = await run(withKey(), { plan: tested, 'run-tests': c => (c.n < 3 ? FAIL : { ...PASS, ...DELIVERED }) })
  assert.equal(r.fixRounds, 2)
  assert.equal(r.outcome, 'delivered')
})

test('a stored fail report enters classification directly, without a runner call first', async () => {
  const { stages } = await run(withKey(), {
    plan: () => plan({ testModes: ['unit'], testReportResult: 'fail', slots: { context: true, spec: true, api: true, tests: true, testReport: true } }),
    'run-tests': () => ({ ...PASS, ...DELIVERED }),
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

test('delivery that did not run or failed is blocked with the delivering role named', async () => {
  let x = await run(withKey(), { implement: ok({ buildGate: gate(), commits: [] }) })
  assert.equal(x.r.outcome, 'blocked')
  assert.equal(x.r.reason, 'deliver by implementer failed: not run')
  assert.equal(x.r.controllerCommands[0][2], 'block')
  x = await run(withKey(), { implement: ok({ buildGate: gate(), commits: [], delivery: { ran: true, exitCode: 2, detail: 'DETAIL' } }) })
  assert.equal(x.r.reason, 'deliver by implementer failed: DETAIL')
  x = await run(withKey(), { plan: tested, 'run-tests': PASS })
  assert.equal(x.r.outcome, 'blocked')
  assert.equal(x.r.reason, 'deliver by test-runner failed: not run')
})

// ---------------------------------------------------------------- return shape (§3.11)

const SHAPE = ['outcome', 'key', 'preset', 'stage', 'path', 'testModes', 'stagesRun', 'agents', 'fixRounds', 'deliveredBy',
  'evidence', 'commits', 'followups', 'controllerCommands', 'heldClaim', 'takenOverFrom', 'workDir']

test('delivered: full shape, stage deliver, no controller commands, commits and followups accumulated', async () => {
  const { r } = await run(withKey(), {
    plan: tested,
    implement: ok({ buildGate: gate(), commits: ['i1'], followups: ['F1'] }),
    'write-tests': ok({ compileGate: gate(), files: ['a'], commits: ['t1'] }),
    'run-tests': { ...PASS, ...DELIVERED },
  })
  for (const k of SHAPE) assert.ok(k in r, k)
  assert.equal(r.outcome, 'delivered')
  assert.equal(r.stage, 'deliver')
  assert.equal(r.key, KEY)
  assert.equal(r.preset, 'build')
  assert.deepEqual(r.testModes, ['unit'])
  assert.deepEqual(r.stagesRun, ['plan', 'explore', 'implement', 'write-tests', 'run-tests'])
  assert.ok(!r.controllerCommands || r.controllerCommands.length === 0)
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

test('F-TL-D06 implementer on the tested path runs no acceptance check with DELIVER: no', async () => {
  const p = (await run(withKey(), { plan: tested })).calls.find(c => c.stage === 'implement').prompt
  assert.ok(p.includes('DELIVER: no'))
  assert.ok(p.includes('With DELIVER: no, run no acceptance check.'))
  assert.match(p, NO_TEST_RULE)
})

test('F-TL-D06 classify prompt: a failing acceptance check is never a test-bug', async () => {
  const { calls } = await run(withKey(), { plan: tested, ...failThenPass })
  assert.ok(calls.find(c => c.stage === 'classify').prompt.includes('A failing acceptance check is never a test-bug'))
})

test('F-TL-D06 trivial pass: evidence.acceptance carries the implementer checks; 3 agents', async () => {
  const impl = { ...ok({ buildGate: gate(), commits: ['i'] }), ...DELIVERED, acceptanceChecks: [CHECK_OK] }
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

test('F-TL-D06 trivial guard: done + delivery with a failing check is blocked', async () => {
  const impl = { ...ok({ buildGate: gate(), commits: ['i'] }), ...DELIVERED, acceptanceChecks: [CHECK_BAD] }
  const { r } = await run(withKey(), { implement: impl })
  assert.equal(r.outcome, 'blocked')
  assert.match(r.reason, /^acceptance check failed: parse ok: CHECK-CMD \(exit 1\)/)
  assert.equal(r.deliveredBy, null)
  const d = await run(withKey(), {
    plan: () => plan({ slots: { context: true, spec: true, api: true } }),
    deliver: { ...ok({ buildGate: gate(), commits: [] }), ...DELIVERED, acceptanceChecks: [CHECK_BAD] },
  })
  assert.equal(d.r.outcome, 'blocked')
  assert.match(d.r.reason, /acceptance check failed: parse ok: CHECK-CMD \(exit 1\)/)
  assert.equal(d.r.deliveredBy, null)
})

test('F-TL-D06 tested: a failing check fails the report and enters the fix loop', async () => {
  const { r, stages } = await run(withKey(), {
    plan: tested,
    'run-tests': c => (c.n === 1 ? { ...FAIL, acceptanceChecks: [CHECK_BAD] } : { ...PASS, ...DELIVERED, acceptanceChecks: [CHECK_OK] }),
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
    'run-tests': c => (c.n === 1 ? { ...PASS, ...DELIVERED, acceptanceChecks: [CHECK_BAD] } : { ...PASS, ...DELIVERED, acceptanceChecks: [CHECK_OK] }),
  })
  assert.equal(stages[stages.indexOf('run-tests') + 1], 'classify')
  assert.equal(r.fixRounds, 1)
  assert.equal(r.outcome, 'delivered')
  const bad = await run(withKey(), { plan: tested, 'run-tests': { ...PASS, ...DELIVERED, acceptanceChecks: [CHECK_BAD] } })
  assert.equal(bad.r.outcome, 'escalate')
  assert.equal(bad.r.fixRounds, 2)
})

test('F-TL-D06 tested deliver-only guard: copied checks that did not pass block the run', async () => {
  const { r } = await run(withKey(), {
    plan: testedDeliverOnly,
    'run-tests': { ...PASS, ...DELIVERED, acceptanceChecks: [CHECK_BAD] },
  })
  assert.equal(r.outcome, 'blocked')
  assert.match(r.reason, /^acceptance check failed:/)
})

// ---------------------------------------------------------------- delivery required (ANT-20)

test('ANT-20: IMPLEMENT and RUN_TESTS schemas require delivery; DELIVERY requires ran and exitCode', async () => {
  const { calls } = await run(withKey(), { plan: tested })
  const impl = calls.find(c => c.stage === 'implement').opts.schema
  const runTests = calls.find(c => c.stage === 'run-tests').opts.schema
  assert.ok(impl.required.includes('delivery'))
  assert.ok(runTests.required.includes('delivery'))
  for (const s of [impl, runTests]) {
    assert.ok(s.properties.delivery.required.includes('ran'))
    assert.ok(s.properties.delivery.required.includes('exitCode'))
    assert.equal(s.properties.delivery.properties.ran.type, 'boolean')
    assert.equal(s.properties.delivery.properties.exitCode.type, 'integer')
  }
})

test('ANT-20: a delivering call returning {ran:true, exitCode:0} ends delivered (trivial and tested)', async () => {
  let x = await run(withKey())
  assert.equal(x.r.outcome, 'delivered')
  x = await run(withKey(), { plan: tested })
  assert.equal(x.r.outcome, 'delivered')
  assert.equal(x.r.deliveredBy, 'test-runner')
})

test('ANT-20: ran:false on a delivering call ends blocked with the existing reason', async () => {
  let x = await run(withKey(), { implement: ok({ buildGate: gate(), commits: [], ...NOT_DELIVERING }) })
  assert.equal(x.r.outcome, 'blocked')
  assert.equal(x.r.reason, 'deliver by implementer failed: not run')
  x = await run(withKey(), { plan: tested, 'run-tests': { ...PASS, ...NOT_DELIVERING } })
  assert.equal(x.r.outcome, 'blocked')
  assert.equal(x.r.reason, 'deliver by test-runner failed: not run')
})

test('ANT-20: non-delivering calls carry DELIVER: no and the contracts state delivery is always returned', async () => {
  const { calls } = await run(withKey(), { plan: tested })
  const impl = calls.find(c => c.stage === 'implement')
  assert.ok(impl.prompt.includes('DELIVER: no'))
  for (const c of [impl, calls.find(c => c.stage === 'run-tests')]) {
    assert.match(c.prompt, /ran:\s*false/, c.stage)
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
  assert.match(p, /base branch/)
  assert.match(p, /check the recorded base branch back out/)
})

test('ANT-22: test-writer and test-runner contracts: same work branch, verified before committing/running', async () => {
  const { calls } = await run(withKey(), { plan: tested })
  for (const s of ['write-tests', 'run-tests']) {
    const p = calls.find(c => c.stage === s).prompt
    assert.doesNotMatch(p, /task-loop-<KEY>/, s)
    assert.doesNotMatch(p, /never commit on `?main/, s)
    assert.match(p, /Branch and commit policy/, s)
    assert.match(p, /git branch --show-current/, s)
    assert.match(p, /check the recorded base branch back out/, s)
  }
})

test('ANT-22: IMPLEMENT schema requires a string branch', async () => {
  const { calls } = await run(withKey())
  const s = calls.find(c => c.stage === 'implement').opts.schema
  assert.ok(s.required.includes('branch'))
  assert.equal(s.properties.branch.type, 'string')
})

test('ANT-22: the run return value carries the implementer branch (trivial and tested)', async () => {
  let x = await run(withKey(), { implement: c => ({ ...ok({ buildGate: gate(), commits: ['i'], branch: 'task-loop-ANT-11' }), ...(c.prompt.includes('DELIVER: yes') ? DELIVERED : NOT_DELIVERING) }) })
  assert.equal(x.r.outcome, 'delivered')
  assert.equal(x.r.branch, 'task-loop-ANT-11')
  x = await run(withKey(), {
    plan: tested,
    implement: ok({ buildGate: gate(), commits: ['i'], branch: 'task-loop-ANT-11', ...NOT_DELIVERING }),
    'run-tests': { ...PASS, ...DELIVERED },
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
      ok({ buildGate: gate(), commits: ['i1'], branch: 'task-loop-ANT-11', ...NOT_DELIVERING }),
      ok({ buildGate: gate(), commits: ['i2'], branch: 'task-loop-ANT-11-fix', ...NOT_DELIVERING }),
    ],
    'run-tests': [{ ...FAIL, ...NOT_DELIVERING }, { ...PASS, ...DELIVERED }],
  })
  assert.equal(r.fixRounds, 1)
  assert.equal(r.branch, 'task-loop-ANT-11-fix')
})

test('ANT-22: the script does not validate the branch name', async () => {
  const { r } = await run(withKey(), { implement: c => ({ ...ok({ buildGate: gate(), commits: ['i'], branch: 'whatever' }), ...(c.prompt.includes('DELIVER: yes') ? DELIVERED : NOT_DELIVERING) }) })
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

test('ANT-27: implementer, test-writer, test-runner point at the bindings policy verbatim and record the base branch', async () => {
  const { calls } = await run(withKey(), { plan: tested })
  for (const s of ['implement', 'write-tests', 'run-tests']) {
    const p = calls.find(c => c.stage === s).prompt
    assert.match(p, /Branch and commit policy/, s)
    assert.match(p, /\.anthill\/task-loop\/bindings\.md/, s)
    assert.match(p, /verbatim/, s)
    assert.match(p, /base branch/, s)
  }
})

test('ANT-27: return-to-base rule covers blocked/escalate and states no switch when the policy commits on the base branch', async () => {
  const { calls } = await run(withKey(), { plan: tested })
  for (const s of ['implement', 'write-tests', 'run-tests']) {
    const p = calls.find(c => c.stage === s).prompt
    assert.match(p, /blocked(,| or) (or )?escalate/, s)
    assert.match(p, /commits on the base branch, do not switch/, s)
  }
})

test('ANT-27: implementer returns the branch its commits landed on', async () => {
  const { calls } = await run(withKey())
  assert.match(calls.find(c => c.stage === 'implement').prompt, /`branch` the branch your commits landed on/)
})

test('ANT-27: spec doc states the return-to-base rule and the changelog has an entry', () => {
  assert.match(DOC, /check(s)?\s+the\s+recorded\s+base\s+branch\s+back/)
  assert.match(DOC, /no\s+switch|do(es)?\s+not\s+switch/i)
  assert.match(CHANGELOG, /Unreleased[\s\S]*?base branch/)
})

// ---------------------------------------------------------------- ANT-28: startAt, misrouted, CLASSIFY routing

const MIS = reason => ({ status: 'misrouted', reason, summary: '', buildGate: { command: '', exitCode: 0 }, commits: [], delivery: { ran: false, exitCode: 0 }, branch: 'task-loop-ANT-11' })
const blockCmd = reason => [['anthill', 'backlog', 'block', KEY, reason]]
const filled = (...names) => Object.fromEntries(names.map(n => [n, true]))
const ALL = filled('context', 'spec', 'api', 'tests', 'testReport')

test('ANT-28: startAt unknown or non-string value is bad args naming the value, before any agent', async () => {
  for (const v of ['deliver', 'plan', 'x', 5, true, {}]) {
    const { r, calls } = await run(withKey({ startAt: v }))
    assert.equal(r.outcome, 'blocked', JSON.stringify(v))
    assert.match(r.reason, /^bad args: startAt/, JSON.stringify(v))
    assert.equal(r.agents, 0)
    assert.equal(r.heldClaim, false)
    assert.deepEqual(r.controllerCommands, [])
    assert.equal(calls.length, 0)
  }
  const named = await run(withKey({ startAt: 'bogus' }))
  assert.match(named.r.reason, /startAt bogus/)
})

test('ANT-28: startAt beyond until is bad args before any agent', async () => {
  const cases = [['implement', 'spec'], ['write-tests', 'implement'], ['run-tests', 'spec'], ['write-tests', 'spec'], ['run-tests', 'implement']]
  for (const [startAt, until] of cases) {
    const { r, calls } = await run(withKey({ startAt, until }))
    assert.equal(r.outcome, 'blocked', `${startAt}/${until}`)
    assert.match(r.reason, /^bad args/, `${startAt}/${until}`)
    assert.ok(r.reason.includes('is beyond until'), `${startAt}/${until}`)
    assert.equal(r.agents, 0)
    assert.deepEqual(r.controllerCommands, [])
    assert.equal(calls.length, 0)
  }
})

test('ANT-28: startAt within until is accepted (implement with until implement or end)', async () => {
  for (const until of ['implement', 'end']) {
    const { r } = await run(withKey({ startAt: 'implement', until }), { plan: () => plan({ slots: filled('spec') }) })
    assert.notEqual(r.agents, 0, until)
    assert.doesNotMatch(String(r.reason || ''), /bad args/, until)
  }
})

test('ANT-28: startAt write-tests and run-tests on a trivial path block after plan, claim held', async () => {
  for (const startAt of ['write-tests', 'run-tests']) {
    const reason = `bad args: startAt ${startAt} needs a tested path`
    const { r, stages } = await run(withKey({ startAt }), { plan: () => plan({ slots: ALL }) })
    assert.deepEqual(stages, ['plan'], startAt)
    assert.equal(r.outcome, 'blocked', startAt)
    assert.equal(r.reason, reason)
    assert.equal(r.agents, 1)
    assert.equal(r.heldClaim, true)
    assert.deepEqual(r.controllerCommands, blockCmd(reason))
  }
})

test('ANT-28: startAt with empty required slots blocks after plan naming each missing file', async () => {
  const cases = [
    ['implement', plan({ slots: {} }), 'bad args: startAt implement needs spec.md'],
    ['write-tests', plan({ testModes: ['unit'], slots: {} }), 'bad args: startAt write-tests needs spec.md, api.md'],
    ['write-tests', plan({ testModes: ['unit'], slots: filled('spec') }), 'bad args: startAt write-tests needs api.md'],
    ['write-tests', plan({ testModes: ['unit'], slots: filled('api') }), 'bad args: startAt write-tests needs spec.md'],
    ['run-tests', plan({ testModes: ['unit'], slots: {} }), 'bad args: startAt run-tests needs api.md, tests.md'],
    ['run-tests', plan({ testModes: ['unit'], slots: filled('api') }), 'bad args: startAt run-tests needs tests.md'],
    ['run-tests', plan({ testModes: ['unit'], slots: filled('tests') }), 'bad args: startAt run-tests needs api.md'],
  ]
  for (const [startAt, p, reason] of cases) {
    const { r, stages } = await run(withKey({ startAt }), { plan: () => p })
    assert.deepEqual(stages, ['plan'], reason)
    assert.equal(r.outcome, 'blocked', reason)
    assert.equal(r.reason, reason)
    assert.equal(r.heldClaim, true)
    assert.equal(r.agents, 1)
    assert.deepEqual(r.controllerCommands, blockCmd(reason))
  }
})

test('ANT-28: startAt implement runs without context.md; the optional slot does not block', async () => {
  const { r, stages } = await run(withKey({ startAt: 'implement' }), { plan: () => plan({ slots: filled('spec') }) })
  assert.deepEqual(stages, ['plan', 'implement'])
  assert.equal(r.outcome, 'delivered')
})

test('ANT-28: startAt implement skips research/explore/spec/reviews, requests no brief spec, re-runs implement and run-tests fresh', async () => {
  const { r, calls, stages } = await run(withKey({ startAt: 'implement', preset: 'full' }), {
    plan: () => plan({ testModes: ['unit'], needsResearch: true, wroteBriefSpec: false, testReportResult: 'pass', slots: ALL }),
    'run-tests': { ...PASS, ...DELIVERED },
  })
  assert.deepEqual(stages, ['plan', 'implement', 'run-tests'])
  assert.ok(calls[0].prompt.includes('startAt=implement'))
  assert.ok(calls[1].prompt.includes('DELIVER: no'))
  assert.ok(!calls[2].prompt.includes('MODE: deliver-only'), 'stored pass report is ignored')
  assert.equal(r.outcome, 'delivered')
})

test('ANT-28: startAt implement writes tests only when the tests slot is empty', async () => {
  const empty = await run(withKey({ startAt: 'implement' }), { plan: () => plan({ testModes: ['unit'], slots: filled('spec', 'api') }), 'run-tests': { ...PASS, ...DELIVERED } })
  assert.deepEqual(empty.stages, ['plan', 'implement', 'write-tests', 'run-tests'])
  const have = await run(withKey({ startAt: 'implement' }), { plan: () => plan({ testModes: ['unit'], slots: filled('spec', 'api', 'tests') }), 'run-tests': { ...PASS, ...DELIVERED } })
  assert.deepEqual(have.stages, ['plan', 'implement', 'run-tests'])
})

test('ANT-28: startAt implement with until implement stops for review after the implementer', async () => {
  const { r, stages } = await run(withKey({ startAt: 'implement', until: 'implement' }), { plan: () => plan({ slots: filled('spec') }) })
  assert.deepEqual(stages, ['plan', 'implement'])
  assert.equal(r.outcome, 'review')
  assert.equal(r.stage, 'implement')
})

test('ANT-28: startAt write-tests runs the test-writer fresh although tests.md is filled, no implement, then a fresh run-tests', async () => {
  const { r, calls, stages } = await run(withKey({ startAt: 'write-tests' }), {
    plan: () => plan({ testModes: ['unit'], testReportResult: 'pass', slots: ALL }),
    'run-tests': { ...PASS, ...DELIVERED },
  })
  assert.deepEqual(stages, ['plan', 'write-tests', 'run-tests'])
  assert.ok(!calls[2].prompt.includes('MODE: deliver-only'))
  assert.equal(r.outcome, 'delivered')
})

test('ANT-28: startAt run-tests with a stored pass report runs the runner on-pass (not deliver-only) and delivers', async () => {
  const { r, calls, stages } = await run(withKey({ startAt: 'run-tests' }), {
    plan: () => plan({ testModes: ['unit'], testReportResult: 'pass', slots: ALL }),
    'run-tests': { ...PASS, ...DELIVERED },
  })
  assert.deepEqual(stages, ['plan', 'run-tests'])
  assert.ok(!calls[1].prompt.includes('MODE: deliver-only'))
  assert.ok(calls[1].prompt.includes('DELIVER: yes'))
  assert.equal(r.outcome, 'delivered')
  assert.equal(r.deliveredBy, 'test-runner')
})

test('ANT-28: startAt run-tests ignores a stored report: a fresh run, classification only on a fresh failure', async () => {
  const pass = await run(withKey({ startAt: 'run-tests' }), {
    plan: () => plan({ testModes: ['unit'], testReportResult: 'fail', slots: ALL }),
    'run-tests': { ...PASS, ...DELIVERED },
  })
  assert.deepEqual(pass.stages, ['plan', 'run-tests'])
  assert.equal(pass.r.outcome, 'delivered')
  const fail = await run(withKey({ startAt: 'run-tests' }), {
    plan: () => plan({ testModes: ['unit'], testReportResult: 'pass', slots: ALL }),
    ...failThenPass,
  })
  assert.deepEqual(fail.stages, ['plan', 'run-tests', 'classify', 'implement', 'run-tests'])
  assert.equal(fail.r.fixRounds, 1)
  assert.equal(fail.r.outcome, 'delivered')
})

test('ANT-28: plan prompt carries startAt and the skip-brief-spec sentence; the lead contract skips step 6', async () => {
  const withJump = (await run(withKey({ startAt: 'implement' }), { plan: () => plan({ slots: filled('spec') }) })).calls[0].prompt
  assert.match(withJump, /startAt=implement/)
  assert.match(withJump, /When startAt is not none, write no brief spec \(wroteBriefSpec false\)\./)
  assert.match(withJump, /Skip this step when RESOLVED ARGUMENTS names a startAt\./)
  const without = (await run(withKey())).calls[0].prompt
  assert.match(without, /startAt=none/)
})

test('ANT-28: CLASSIFY prompt names instructions.md and the contract states routing, precedence and the Arrange rule', async () => {
  const { calls } = await run(withKey(), { plan: tested, ...failThenPass })
  const p = calls.find(c => c.stage === 'classify').prompt
  assert.match(p, /Also read \S*instructions\.md when its slot is filled/)
  assert.match(p, /the test-writer fixes/)
  assert.match(p, /the implementer fixes/)
  assert.match(p, /Arrange/)
  assert.match(p, /never overrides `?environment/)
  assert.match(p, /unclear/)
  assert.match(p, /A failing acceptance check is never a test-bug/)
  assert.match(p, /tests\.md does not list is outside the run/)
  assert.ok(p.indexOf('outside the run') < p.indexOf('Arrange'), 'evidence rules precede the Arrange rule')
})

test('ANT-28: implementer contract states the misrouted return; the schema enum accepts misrouted', async () => {
  const { calls } = await run(withKey())
  const c = calls.find(x => x.stage === 'implement')
  assert.match(c.prompt, /return status `misrouted`/)
  assert.match(c.prompt, /blocked, escalate or misrouted/)
  assert.match(c.prompt, /spec\.md and context\.md when filled/)
  for (const st of ['done', 'blocked', 'escalate', 'misrouted']) assert.ok(c.opts.schema.properties.status.enum.includes(st), st)
})

test('ANT-28: misrouted once: the same fix round goes to the test-writer, bookkeeping of the misrouted return is dropped', async () => {
  const { r, calls, stages } = await run(withKey(), {
    plan: tested,
    implement: [
      ok({ buildGate: gate(), commits: ['i1'], branch: 'task-loop-ANT-11', ...NOT_DELIVERING }),
      { ...MIS('MISROUTE-REASON fixture must change'), branch: 'elsewhere' },
    ],
    'write-tests': [
      ok({ compileGate: gate(), files: ['t.spec'], commits: ['t1'] }),
      ok({ compileGate: gate(), files: ['t.spec'], commits: ['t2'] }),
    ],
    classify: { cause: 'product-bug', rationale: 'why', instructions: 'LEAD-INSTRUCTIONS edit the fixture' },
    'run-tests': [{ ...FAIL, ...NOT_DELIVERING }, { ...PASS, ...DELIVERED }],
  })
  assert.deepEqual(stages, ['plan', 'explore', 'implement', 'write-tests', 'run-tests', 'classify', 'implement', 'write-tests', 'run-tests'])
  const tw = calls.filter(c => c.stage === 'write-tests')[1]
  assert.ok(tw.prompt.includes('FIX ROUND 1'))
  assert.ok(tw.prompt.includes('implementer returned misrouted: MISROUTE-REASON fixture must change'))
  assert.ok(tw.prompt.includes('LEAD-INSTRUCTIONS edit the fixture'))
  assert.match(tw.prompt, /Edit only the test files listed in tests\.md/)
  assert.equal(r.fixRounds, 1)
  assert.equal(r.outcome, 'delivered')
  assert.deepEqual([...r.commits].sort(), ['i1', 't1', 't2'])
  assert.equal(r.branch, 'task-loop-ANT-11')
  assert.equal(r.evidence.build.command, 'build')
})

test('ANT-28: misrouted twice escalates with both reasons, stage escalated', async () => {
  const { r, stages } = await run(withKey(), {
    plan: tested,
    implement: [
      ok({ buildGate: gate(), commits: ['i1'], branch: 'task-loop-ANT-11', ...NOT_DELIVERING }),
      MIS('FIRST-MISROUTE'),
      MIS('SECOND-MISROUTE'),
    ],
    'run-tests': { ...FAIL, ...NOT_DELIVERING },
  })
  assert.equal(r.outcome, 'escalate')
  assert.equal(r.stage, 'escalated')
  assert.deepEqual(r.controllerCommands, stageCmd('escalated'))
  assert.equal(stages.filter(s => s === 'implement').length, 3)
  assert.equal(stages.filter(s => s === 'write-tests').length, 2)
  const e = r.escalation
  assert.match(e.question, /misrouted twice on ANT-11/)
  assert.match(e.context, /FIRST-MISROUTE/)
  assert.match(e.context, /SECOND-MISROUTE/)
  assert.ok(Array.isArray(e.options) && e.options.length >= 3)
  for (const o of e.options) assert.ok(o.option && o.tradeoff)
  assert.match(e.options[0].option, /startAt: write-tests/)
  assert.ok(e.recommendation)
})

test('ANT-28: misrouted outside a fix round is a blocked stop', async () => {
  let x = await run(withKey(), { implement: MIS('R') })
  assert.equal(x.r.outcome, 'blocked')
  assert.equal(x.r.reason, 'implement: misrouted outside a fix round')
  assert.deepEqual(x.r.controllerCommands, blockCmd(x.r.reason))
  assert.equal(x.r.heldClaim, true)
  x = await run(withKey(), { plan: tested, implement: MIS('R') })
  assert.equal(x.r.outcome, 'blocked')
  assert.equal(x.r.reason, 'implement: misrouted outside a fix round')
  x = await run(withKey({ startAt: 'implement' }), { plan: () => plan({ slots: filled('spec') }), implement: MIS('R') })
  assert.equal(x.r.reason, 'implement: misrouted outside a fix round')
})

test('ANT-28: misrouted from a non-implementer role is blocked (deliver-only runner)', async () => {
  const { r } = await run(withKey(), { plan: testedDeliverOnly, 'run-tests': MIS('R') })
  assert.equal(r.outcome, 'blocked')
  assert.match(r.reason, /misrouted outside a fix round$/)
  assert.deepEqual(r.controllerCommands, blockCmd(r.reason))
})
