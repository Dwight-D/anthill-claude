// Run: node --test tests/   Spec: docs/specs/spec-task-loop.md §4.1 (F-TL-A01..A03), §7.1
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'

const DIR = new URL('../agents/', import.meta.url)
const BASE = ['Read', 'Glob', 'Grep']
const CODER = [...BASE, 'Edit', 'Write', 'Bash', 'PowerShell']
const EXPECT = {
  explorer: { tools: [...BASE, 'Write', 'Bash'], skills: ['anthill-claude:worker-explore'] },
  thinker: { tools: [...BASE, 'Write', 'Bash'], skills: [] },
  coder: { tools: CODER, skills: [] },
  researcher: { tools: [...BASE, 'Write', 'Bash', 'WebSearch', 'WebFetch'], skills: [] },
  'frontend-tester': { tools: [...CODER, 'mcp__claude-in-chrome'], skills: [] },
  sheets: { tools: ['Read', 'Write', 'Bash', 'PowerShell', 'mcp__claude_ai_Google_Sheets'], skills: ['xlsx'] },
}

// Minimal frontmatter parser: `key: value` lines and `key:` followed by `  - item` lines.
function parse(file) {
  const text = readFileSync(new URL(file, DIR), 'utf8').replace(/\r\n/g, '\n')
  const m = text.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/)
  assert.ok(m, `${file}: frontmatter`)
  const fm = {}
  let list = null
  for (const line of m[1].split('\n')) {
    const item = line.match(/^\s+-\s+(.*)$/)
    if (item && list) { fm[list].push(item[1].trim()); continue }
    const kv = line.match(/^([A-Za-z_-]+):\s*(.*)$/)
    assert.ok(kv, `${file}: parsable line "${line}"`)
    if (kv[2] === '') { fm[kv[1]] = []; list = kv[1] } else { fm[kv[1]] = kv[2].trim(); list = null }
  }
  return { fm, body: m[2].trim() }
}
const csv = s => String(s).split(',').map(x => x.trim()).filter(Boolean)

test('exactly the six agent types ship', () => {
  const files = readdirSync(DIR).filter(f => f.endsWith('.md')).map(f => f.replace(/\.md$/, '')).sort()
  assert.deepEqual(files, Object.keys(EXPECT).sort())
})

for (const [type, want] of Object.entries(EXPECT)) {
  test(`${type}: frontmatter parses, name matches the file, description present`, () => {
    const { fm } = parse(`${type}.md`)
    assert.equal(fm.name, type)
    assert.ok(fm.description && fm.description.length > 10)
    assert.ok(!fm.description.includes(': '), 'plain YAML scalar must not contain ": "')
  })

  test(`${type}: tools exactly as spec 4.1, no Skill or Agent`, () => {
    const { fm } = parse(`${type}.md`)
    const tools = csv(fm.tools)
    assert.deepEqual([...tools].sort(), [...want.tools].sort())
    assert.ok(!tools.includes('Skill'))
    assert.ok(!tools.includes('Agent'))
    assert.ok(!tools.includes('Task'))
  })

  test(`${type}: skills exactly as spec 4.1`, () => {
    const { fm } = parse(`${type}.md`)
    assert.deepEqual(fm.skills || [], want.skills)
  })

  test(`${type}: body is the type frame (F-TL-A02)`, () => {
    const { body } = parse(`${type}.md`)
    assert.equal(body, `You are a subagent of type \`${type}\`. Your prompt carries your role contract and your task; follow the contract. Return only what the prompt asks for.`)
  })
}

test('frontend-tester is the coder tools plus the claude-in-chrome MCP server', () => {
  const coder = csv(parse('coder.md').fm.tools)
  const ft = csv(parse('frontend-tester.md').fm.tools)
  assert.deepEqual(ft.filter(t => !t.startsWith('mcp__')), coder)
  assert.deepEqual(ft.filter(t => t.startsWith('mcp__')), ['mcp__claude-in-chrome'])
})
