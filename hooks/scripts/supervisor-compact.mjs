#!/usr/bin/env node
// Compact hooks for a supervisor session (ANTHILL_SUPERVISOR=1).
//   supervisor-compact.mjs precompact    stdout joins the compaction instructions
//   supervisor-compact.mjs sessionstart  stdout joins the fresh context after a compaction
// Any other session, a project without .anthill/supervisor/, or any failure:
// prints nothing, exits 0.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'

const TOTAL_CAP = 9000
const FILE_CAP = 3000
const REPORTS = 12

const PRECOMPACT = `This is a supervisor session coordinating worker agents (a worker subagent reading this ignores it).
The summary must keep, exactly:
- every live agent: name, role, model, current assignment, its report file path, and whether it is running or idle;
- background commands still running and what each is for;
- every open question to the user or from a worker, and every decision taken on the user's behalf;
- the user's instructions and preferences stated in this session, verbatim;
- backlog items in flight: key, owner, state, the evidence still needed to close;
- commit hashes not yet verified.
Drop: log excerpts, command output, worker narrative and cause analysis (it is in the report files), results already acted on, the text of briefs already sent.
`

const HEADER = `The context was compacted. This session is still the supervisor. Workers spawned earlier are still alive: run ListAgents before acting. The files below are the source of truth over the summary. Procedures are in .claude/skills/supervisor/SKILL.md and .anthill/supervisor/bindings.md.
`

function readStdin() {
  try {
    return readFileSync(0, 'utf8')
  } catch {
    return ''
  }
}

function findRoot(start) {
  let dir = resolve(start)
  for (;;) {
    if (existsSync(join(dir, '.anthill', 'supervisor'))) return dir
    const up = dirname(dir)
    if (up === dir) return null
    dir = up
  }
}

function readText(file, cap) {
  try {
    const text = readFileSync(file, 'utf8')
    return cap && text.length > cap ? `${text.slice(0, cap)}\n[truncated]` : text
  } catch {
    return null
  }
}

function inside(root, file) {
  const rel = relative(root, file)
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
}

// Expands one include line; `*` is a wildcard in the last path segment only.
function expand(root, line) {
  const abs = resolve(root, line)
  if (!inside(root, abs)) return []
  const segs = line.split(/[\\/]/)
  const last = segs[segs.length - 1]
  if (segs.slice(0, -1).some(s => s.includes('*') || s === '..')) return []
  if (!last.includes('*')) return [abs]
  const dir = dirname(abs)
  if (!inside(root, join(dir, 'x'))) return []
  const re = new RegExp(`^${last.split('*').map(p => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`)
  try {
    return readdirSync(dir).filter(n => re.test(n)).sort().map(n => join(dir, n)).filter(f => statSync(f).isFile())
  } catch {
    return []
  }
}

function pad(n) {
  return String(n).padStart(2, '0')
}

function stamp(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function sessionStart(root) {
  const sup = join(root, '.anthill', 'supervisor')
  const parts = [HEADER]
  const agenda = readText(join(sup, 'agenda.md'))
  if (agenda !== null) parts.push(`=== .anthill/supervisor/agenda.md ===\n${agenda}\n`)

  const include = readText(join(sup, 'compact-include'))
  if (include !== null) {
    for (const raw of include.split(/\r?\n/)) {
      const line = raw.trim()
      if (!line || line.startsWith('#')) continue
      for (const file of expand(root, line)) {
        const text = readText(file, FILE_CAP)
        if (text === null) continue
        parts.push(`=== ${relative(root, file).split(sep).join('/')} ===\n${text}\n`)
      }
    }
  }

  const scratch = join(sup, 'scratchpad')
  let names = []
  try {
    names = readdirSync(scratch)
      .map(n => ({ n, s: statSync(join(scratch, n)) }))
      .filter(e => e.s.isFile())
      .sort((a, b) => b.s.mtimeMs - a.s.mtimeMs)
      .slice(0, REPORTS)
  } catch {
    // no scratchpad
  }
  if (names.length) {
    parts.push(
      `=== newest report files in .anthill/supervisor/scratchpad (read on demand) ===\n${names
        .map(e => `${stamp(e.s.mtime)}  ${e.n}`)
        .join('\n')}\n`,
    )
  }

  const out = parts.join('\n')
  return out.length > TOTAL_CAP ? `${out.slice(0, TOTAL_CAP)}\n[truncated]\n` : out
}

function main() {
  const mode = process.argv[2]
  if (process.env.ANTHILL_SUPERVISOR !== '1') return
  if (mode !== 'precompact' && mode !== 'sessionstart') return
  let cwd = process.cwd()
  const raw = readStdin()
  try {
    const input = JSON.parse(raw)
    if (typeof input?.cwd === 'string' && input.cwd) cwd = input.cwd
  } catch {
    // empty or invalid stdin
  }
  const root = findRoot(cwd)
  if (!root) return
  process.stdout.write(mode === 'precompact' ? PRECOMPACT : sessionStart(root))
}

try {
  main()
} catch {
  // never fail a session
}
process.exitCode = 0
