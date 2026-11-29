export const meta = {
  name: 'task-loop',
  description: 'Carry one backlog item through plan, research, explore, spec, implement, write-tests, run-tests and deliver, one role agent per stage',
  whenToUse: 'Launched by the delegate skill with {key, preset, ...}; never by hand-written briefs',
  phases: [{ title: 'Explore' }],
}

const PRESETS = {
  build:    { until: 'end',      research: 'never',  specDepth: 'auto', gates: { research: 'none',     spec: 'none' } },
  spec:     { until: 'spec',     research: 'never',  specDepth: 'full', gates: { research: 'escalate', spec: 'escalate' } },
  research: { until: 'research', research: 'always', specDepth: 'auto', gates: { research: 'escalate', spec: 'escalate' } },
  full:     { until: 'end',      research: 'lead',   specDepth: 'full', gates: { research: 'agent',    spec: 'agent' } },
}
const role = name => `anthill-claude:${name}`

function resolveArgs(raw) {
  const r = raw || {}
  const preset = r.preset || 'build'
  const p = PRESETS[preset]
  if (!p) return { error: `unknown preset ${preset}` }
  if (typeof r.key !== 'string' || !r.key) return { error: 'missing key' }
  const until = r.until || p.until
  if (!['research', 'spec', 'implement', 'end'].includes(until)) return { error: `bad until ${until}` }
  const gates = { ...p.gates, ...(r.gates || {}) }
  for (const g of ['research', 'spec'])
    if (!['none', 'agent', 'escalate'].includes(gates[g])) return { error: `bad gate ${g}=${gates[g]}` }
  const specDepth = r.specDepth || p.specDepth
  if (!['auto', 'full', 'brief'].includes(specDepth)) return { error: `bad specDepth ${specDepth}` }
  return { key: r.key, preset, until, gates, specDepth, research: p.research, force: r.force === true }
}

const STR = { type: 'string' }
const EXPLORE_PROBE = {
  type: 'object',
  required: ['status', 'reason', 'agentModel', 'preloadedSkills'],
  properties: {
    status: { enum: ['ok', 'blocked'] },
    reason: STR,
    agentModel: STR,
    preloadedSkills: { type: 'array', items: STR },
  },
}

const a = resolveArgs(args)
if (a.error) return { outcome: 'blocked', key: args && args.key, reason: `bad args: ${a.error}`, heldClaim: false, stage: '' }

const KEY = a.key
const dir = `.anthill/backlog/work/${KEY}`

const prompt = [
  `You are the explore stage of task-loop:${KEY} (handle task-loop:${KEY}).`,
  `Repo: the current working directory.`,
  `Task: read item ${KEY} with \`anthill backlog show ${KEY}\`, then find the code areas it touches.`,
  `Find, as a numbered list: 1. the files and types the item concerns; 2. their entry points and tests; 3. the docs that cover them.`,
  `Cap: 400 words.`,
  `REPORT TO ${dir}/context.md`,
  `Also report in your structured result: agentModel = your exact model id; preloadedSkills = the names of the skills preloaded into your context (empty list if none).`,
].join('\n')

phase('Explore')
const r = await agent(prompt, { agentType: role('explorer'), schema: EXPLORE_PROBE, label: `explore ${KEY}`, phase: 'Explore' })
if (!r) return { outcome: 'blocked', key: KEY, reason: 'explore: agent died', heldClaim: false, stage: 'explore' }
if (r.status === 'blocked') return { outcome: 'blocked', key: KEY, reason: `explore: ${r.reason}`, heldClaim: false, stage: 'explore' }
return { outcome: 'review', stage: 'explore', key: KEY, probe: { args, agentModel: r.agentModel, preloadedSkills: r.preloadedSkills } }
