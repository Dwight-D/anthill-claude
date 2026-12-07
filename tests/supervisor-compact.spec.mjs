// Run: node --test tests/
// Spawns hooks/scripts/supervisor-compact.mjs the way session-link.spec.mjs spawns its script.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), '..', 'hooks', 'scripts', 'supervisor-compact.mjs')

function run(mode, { cwd, supervisor = true, input } = {}) {
  const env = { ...process.env }
  delete env.ANTHILL_SUPERVISOR
  if (supervisor) env.ANTHILL_SUPERVISOR = '1'
  const payload = input ?? (cwd ? JSON.stringify({ cwd, hook_event_name: 'x' }) : '')
  return spawnSync(process.execPath, [SCRIPT, mode], { input: payload, env, encoding: 'utf8', cwd: cwd || tmpdir() })
}

function project() {
  const root = mkdtempSync(join(tmpdir(), 'supervisor compact '))
  mkdirSync(join(root, '.anthill', 'supervisor', 'scratchpad'), { recursive: true })
  return root
}

const put = (root, rel, text) => {
  const file = join(root, ...rel.split('/'))
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, text)
  return file
}

test('without ANTHILL_SUPERVISOR both modes print nothing', () => {
  const root = project()
  put(root, '.anthill/supervisor/agenda.md', 'agenda text')
  for (const mode of ['precompact', 'sessionstart']) {
    const r = run(mode, { cwd: root, supervisor: false })
    assert.equal(r.status, 0)
    assert.equal(r.stdout, '')
    assert.equal(r.stderr, '')
  }
})

test('precompact prints the compaction instructions', () => {
  const r = run('precompact', { cwd: project() })
  assert.equal(r.status, 0)
  assert.match(r.stdout, /supervisor session coordinating worker agents/)
  assert.match(r.stdout, /commit hashes not yet verified/)
  assert.match(r.stdout, /Drop:/)
})

test('empty or invalid stdin is not an error', () => {
  for (const input of ['', 'not json {']) {
    const r = run('precompact', { cwd: undefined, input })
    assert.equal(r.status, 0)
  }
  const root = project()
  const r = spawnSync(process.execPath, [SCRIPT, 'sessionstart'], {
    input: 'garbage',
    cwd: root,
    env: { ...process.env, ANTHILL_SUPERVISOR: '1' },
    encoding: 'utf8',
  })
  assert.equal(r.status, 0)
  assert.match(r.stdout, /ListAgents/) // fell back to process.cwd()
})

test('sessionstart prints header, agenda, wildcard includes and the newest scratchpad files', () => {
  const root = project()
  put(root, '.anthill/supervisor/agenda.md', 'AGENDA-BODY')
  put(root, '.anthill/supervisor/compact-include', '# comment\n\ndocs/notes/*.md\nmissing.md\n')
  put(root, 'docs/notes/a.md', 'NOTE-A')
  put(root, 'docs/notes/b.txt', 'NOTE-B-TXT')
  put(root, 'docs/notes/c.md', 'x'.repeat(5000))
  const old = put(root, '.anthill/supervisor/scratchpad/old.md', 'o')
  put(root, '.anthill/supervisor/scratchpad/new.md', 'n')
  utimesSync(old, new Date('2026-01-02T03:04:00'), new Date('2026-01-02T03:04:00'))
  const r = run('sessionstart', { cwd: join(root, 'docs') })
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /ListAgents/)
  assert.match(r.stdout, /=== \.anthill\/supervisor\/agenda\.md ===\nAGENDA-BODY/)
  assert.match(r.stdout, /=== docs\/notes\/a\.md ===\nNOTE-A/)
  assert.doesNotMatch(r.stdout, /NOTE-B-TXT/)
  assert.match(r.stdout, /=== docs\/notes\/c\.md ===\nx{3000}\n\[truncated\]/)
  assert.doesNotMatch(r.stdout, /x{3001}/)
  const list = r.stdout.slice(r.stdout.indexOf('=== newest report files'))
  assert.match(list, /read on demand/)
  assert.match(list, /2026-01-02 03:04  old\.md/)
  assert.ok(list.indexOf('new.md') < list.indexOf('old.md'))
})

test('a project without .anthill/supervisor prints nothing', () => {
  const dir = mkdtempSync(join(tmpdir(), 'supervisor compact none '))
  for (const mode of ['precompact', 'sessionstart']) {
    const r = run(mode, { cwd: dir })
    assert.equal(r.status, 0)
    assert.equal(r.stdout, '')
  }
})

test('a 20000-character agenda is cut to the total cap', () => {
  const root = project()
  put(root, '.anthill/supervisor/agenda.md', 'a'.repeat(20000))
  const r = run('sessionstart', { cwd: root })
  assert.equal(r.status, 0)
  assert.ok(r.stdout.trimEnd().endsWith('[truncated]'))
  assert.ok(r.stdout.length <= 9000 + '\n[truncated]\n'.length)
  assert.ok(r.stdout.length > 8000)
})

test('an include line that leaves the project root is ignored', () => {
  const root = project()
  const outside = mkdtempSync(join(tmpdir(), 'supervisor outside '))
  writeFileSync(join(outside, 'secret.md'), 'OUTSIDE-SECRET')
  put(root, 'inside.md', 'INSIDE')
  put(root, '.anthill/supervisor/compact-include', `../secret.md\n..\\..\\secret.md\n${join(outside, 'secret.md')}\n../*.md\ninside.md\n`)
  const r = run('sessionstart', { cwd: root })
  assert.equal(r.status, 0)
  assert.doesNotMatch(r.stdout, /OUTSIDE-SECRET/)
  assert.match(r.stdout, /=== inside\.md ===\nINSIDE/)
})
