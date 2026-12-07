// Run: node --test tests/
// Runs skills/session-profile/profile.mjs on tests/fixtures/session-profile/sample.jsonl.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const SCRIPT = join(ROOT, 'skills', 'session-profile', 'profile.mjs')
const FIXTURE = join(ROOT, 'tests', 'fixtures', 'session-profile', 'sample.jsonl')

const run = (args, env = process.env) => spawnSync(process.execPath, [SCRIPT, ...args], { env, encoding: 'utf8' })

function profile() {
  const out = mkdtempSync(join(tmpdir(), 'session profile '))
  const r = run([FIXTURE, '--out', out])
  assert.equal(r.status, 0, r.stderr)
  return { text: r.stdout, out }
}

// The lines of one numbered section (`## n. ...`).
function section(text, n) {
  const start = text.indexOf(`## ${n}.`)
  assert.notEqual(start, -1, `section ${n}`)
  const next = text.indexOf('\n## ', start + 1)
  return text.slice(start, next === -1 ? undefined : next)
}

const count = (file, re) => (readFileSync(file, 'utf8').match(re) || []).length

test('API turns are counted once per message id; peak context is the largest sum of the input fields', () => {
  const { text } = profile()
  assert.match(text, /6 API turns/)
  assert.match(text, /peak context: 2955/)
  assert.match(text, /sum cache-read tokens: 7950/)
})

test('an api-request line is not sized as conversation', () => {
  const { text } = profile()
  const cats = section(text, 2)
  assert.match(cats, /\s4\s+\d+\s+assistant text/) // m1, m4, m5, m6; the copy would add one and a 4000-char block
  assert.doesNotMatch(cats, /COPY/)
  assert.match(section(text, 1), /1\s+api-request/)
  assert.match(section(text, 1), /1\s+<not json>/)
  assert.doesNotMatch(section(text, 10), /COPYCOPY/)
})

test('one idle notification and one report from the sender', () => {
  const { text } = profile()
  const s = section(text, 7)
  assert.match(s, /total: 2/)
  assert.match(s, /^\s+2\s+\d+\s+w1$/m)
  assert.match(s, /^\s+1\s+\d+ avg\s+\d+ wrapper\s+\d+\s+idle notification$/m)
  assert.match(s, /^\s+1\s+\d+ avg\s+\d+ wrapper\s+\d+\s+report$/m)
})

test('each API turn is attributed to the event before it', () => {
  const { text } = profile()
  const rows = Object.fromEntries(
    section(text, 5)
      .split('\n')
      .map(l => /^\s*(\d+)\s+\d+\s+[\d.]+%\s+\d+\s+(.+)$/.exec(l))
      .filter(Boolean)
      .map(m => [m[2], Number(m[1])]),
  )
  assert.deepEqual(rows, {
    'user input': 2,
    'tool-loop': 1,
    'agent report': 1,
    'agent idle notification': 1,
    'task notification': 1,
  })
})

test('compactions, shell groups, sends and spawns are reported', () => {
  const { text } = profile()
  assert.match(section(text, 3), /compact_boundary/)
  assert.match(section(text, 8), /1 in\s+\d+ out\s+\d+\s+git/)
  assert.match(section(text, 9), /1\s+16\s+w1/)
  assert.match(section(text, 9), /name=w1 type=coder model=haiku/)
})

test('--out writes the extract files with one entry per event', () => {
  const { out } = profile()
  const entry = /^##### line \d+ /gm
  assert.equal(count(join(out, 'inbound_messages_1.txt'), entry), 2)
  assert.equal(count(join(out, 'inbound_messages_1.txt'), /kind=idle notification/g), 1)
  assert.equal(count(join(out, 'own_text.txt'), entry), 5) // four text entries and one with the thinking text
  assert.equal(count(join(out, 'shell_calls.txt'), entry), 1)
  assert.equal(count(join(out, 'sends_and_spawns.txt'), entry), 2)
})

test('--list shows the transcripts of a project under the home directory', () => {
  const home = mkdtempSync(join(tmpdir(), 'session profile home '))
  const project = join(home, 'work', 'my.proj')
  const slug = project.replace(/[^A-Za-z0-9]/g, '-')
  const dir = join(home, '.claude', 'projects', slug)
  mkdirSync(dir, { recursive: true })
  copyFileSync(FIXTURE, join(dir, 'abc.jsonl'))
  const r = run(['--list', project], { ...process.env, HOME: home, USERPROFILE: home })
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /abc\.jsonl/)
  assert.match(r.stdout, /19 lines/)
  assert.match(r.stdout, /2026-01-01T10:00:00\.000Z \.\. 2026-01-01T10:00:15\.000Z/)
})
