#!/usr/bin/env node
// Measures where a Claude Code session's context and turns went.
//   node profile.mjs --list [<project dir>]
//   node profile.mjs <transcript.jsonl> [--out <dir>] [--top 25]
// Streams the transcript; prints plain text tables; with --out also writes
// extract files for summarizer agents. Node standard library only.
import { closeSync, createReadStream, mkdirSync, openSync, readdirSync, statSync, writeSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'

const PART_CAP = 220_000

function usage() {
  console.error('usage: profile.mjs --list [<project dir>]\n       profile.mjs <transcript.jsonl> [--out <dir>] [--top 25]')
  process.exit(2)
}

// ---------- helpers ----------

const sizeOf = o => (typeof o === 'string' ? o.length : JSON.stringify(o ?? '').length)

function flat(o) {
  if (typeof o === 'string') return o
  if (Array.isArray(o)) return o.map(x => (x && typeof x === 'object' ? (typeof x.text === 'string' ? x.text : JSON.stringify(x)) : String(x))).join('\n')
  return o == null ? '' : JSON.stringify(o)
}

const preview = (o, n = 200) => flat(o).replace(/\s+/g, ' ').slice(0, n)
const num = n => String(n)
const pct = (a, b) => (b ? ((100 * a) / b).toFixed(1) : '0.0')
const pad = (v, w) => String(v).padStart(w)

function slugOf(dir) {
  return resolve(dir).replace(/[^A-Za-z0-9]/g, '-')
}

async function scan(file, onLine) {
  const rl = createInterface({ input: createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity })
  let n = 0
  for await (const line of rl) onLine(line, ++n)
  return n
}

// ---------- --list ----------

async function list(dirArg) {
  const dir = join(homedir(), '.claude', 'projects', slugOf(dirArg || process.cwd()))
  let files
  try {
    files = readdirSync(dir)
      .filter(f => f.endsWith('.jsonl'))
      .map(f => ({ f, s: statSync(join(dir, f)) }))
      .sort((a, b) => b.s.mtimeMs - a.s.mtimeMs)
      .slice(0, 15)
  } catch {
    console.log(`no transcripts in ${dir}`)
    return
  }
  console.log(`transcripts in ${dir}`)
  for (const { f, s } of files) {
    let first = ''
    const tail = []
    const lines = await scan(join(dir, f), (line, i) => {
      if (!line.trim()) return
      if (!first && i <= 50) first = tsOf(line)
      tail.push(line)
      if (tail.length > 5) tail.shift()
    })
    let last = ''
    for (let i = tail.length - 1; i >= 0 && !last; i--) last = tsOf(tail[i])
    console.log(`${f}  ${pad(s.size, 11)} bytes  ${pad(lines, 7)} lines  ${first || '?'} .. ${last || '?'}`)
  }
}

function tsOf(line) {
  try {
    const t = JSON.parse(line)?.timestamp
    return typeof t === 'string' ? t : ''
  } catch {
    return ''
  }
}

// ---------- profile ----------

class Extracts {
  constructor(dir) {
    this.dir = dir
    this.fds = new Map()
    this.part = { k: 1, size: 0 }
    if (dir) mkdirSync(dir, { recursive: true })
  }
  fd(name) {
    if (!this.fds.has(name)) this.fds.set(name, openSync(join(this.dir, name), 'w'))
    return this.fds.get(name)
  }
  write(name, text) {
    if (this.dir) writeSync(this.fd(name), text)
  }
  inbound(text) {
    if (!this.dir) return
    if (this.part.size > 0 && this.part.size + text.length > PART_CAP) {
      this.part = { k: this.part.k + 1, size: 0 }
    }
    this.part.size += text.length
    this.write(`inbound_messages_${this.part.k}.txt`, text)
  }
  close() {
    for (const fd of this.fds.values()) closeSync(fd)
  }
}

const MSG_RE = /<(teammate-message|agent-message)\b([^>]*)>([\s\S]*?)<\/\1>/g

function userKind(text) {
  const s = text.trimStart()
  if (/<teammate-message|<agent-message/.test(text)) return 'agent message'
  if (text.includes('<task-notification')) return 'task notification'
  if (s.startsWith('Base directory for this skill')) return 'skill load'
  if (s.startsWith('This session is being continued')) return 'compaction summary'
  if (/<local-command|<command-name|<command-message/.test(s.slice(0, 400))) return 'local command'
  return 'plain user'
}

function commandWord(cmd) {
  const c = String(cmd || '')
    .trim()
    .replace(/^cd\s+(?:"[^"]*"|'[^']*'|\S+)\s*(?:&&|;)\s*/, '')
  return c.split(/\s+/)[0] || '(empty)'
}

async function profile(file, out, top) {
  const ex = new Extracts(out)
  const lineTypes = new Map()
  const cat = new Map() // name -> [chars, count]
  const bump = (m, k, ...d) => {
    const v = m.get(k) || d.map(() => 0)
    d.forEach((x, i) => (v[i] += x))
    m.set(k, v)
  }
  const compactions = []
  const turnsById = new Map()
  const tools = new Map() // tool_use id -> { name, label, input, line, ts }
  const triggers = new Map() // label -> [turns, input, output]
  let trigger = 'user input'
  const senders = new Map() // sender -> [count, chars]
  const kinds = new Map() // kind -> [count, chars, wrapper]
  const toolUse = new Map() // tool -> [calls, inChars, outChars]
  const shell = new Map() // word -> [calls, inChars, outChars]
  const sends = new Map() // recipient -> [count, chars]
  const spawns = []
  let big = []
  const keepBig = (n, line, c, pv) => {
    big.push({ n, line, c, pv: typeof pv === 'function' ? pv() : pv })
    if (big.length > top * 4 + 100) {
      big.sort((a, b) => b.n - a.n)
      big = big.slice(0, top)
    }
  }

  const total = await scan(file, (raw, i) => {
    if (!raw.trim()) return
    let d
    try {
      d = JSON.parse(raw)
    } catch {
      bump(lineTypes, '<not json>', 1)
      return
    }
    if (!d || typeof d !== 'object') return
    const t = d.type ?? '<none>'
    bump(lineTypes, t, 1)
    const ts = d.timestamp || ''
    if (t === 'system' && String(d.subtype || '').startsWith('compact')) {
      compactions.push(`line ${i} ${ts} ${d.subtype} ${preview(d.compactMetadata ?? d.content ?? '', 160)}`)
    }
    if (d.isCompactSummary) compactions.push(`line ${i} ${ts} summary chars=${sizeOf(d.message?.content ?? '')}`)
    if (t === 'attachment') {
      const a = d.attachment ?? {}
      const c = `attachment:${a.type}`
      const n = sizeOf(a)
      bump(cat, c, n, 1)
      keepBig(n, i, c, () => preview(a))
      return
    }
    if ((t !== 'user' && t !== 'assistant') || !d.message || typeof d.message !== 'object') return

    const msg = d.message
    if (t === 'assistant') {
      const u = msg.usage
      const key = msg.id || `line:${i}`
      if (u) {
        const rec = turnsById.get(key) || { line: i, ts, trigger, first: true }
        if (!turnsById.has(key)) {
          turnsById.set(key, rec)
          trigger = 'tool-loop'
        }
        rec.ctx = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0)
        rec.out = u.output_tokens || 0
        rec.read = u.cache_read_input_tokens || 0
        rec.write = u.cache_creation_input_tokens || 0
      }
    }
    let content = msg.content
    if (typeof content === 'string') content = [{ type: 'text', text: content }]
    if (!Array.isArray(content)) return
    for (const b of content) {
      if (!b || typeof b !== 'object') continue
      if (b.type === 'tool_use') {
        const input = b.input ?? {}
        let sub = ''
        if (b.name === 'Agent' || b.name === 'Task') sub = `:${input.subagent_type || 'default'}`
        else if (b.name === 'Skill') sub = `:${input.skill}`
        const label = `${b.name}${sub}`
        tools.set(b.id, { name: b.name, label, input, line: i, ts })
        const n = sizeOf(input)
        bump(cat, `tool_use:${label}`, n, 1)
        bump(toolUse, b.name, 1, n, 0)
        keepBig(n, i, `tool_use:${label}`, () => preview(input))
        if (b.name === 'Bash' || b.name === 'PowerShell') bump(shell, commandWord(input.command), 1, sizeOf(input.command || ''), 0)
        if (b.name === 'SendMessage') {
          const body = flat(input.message ?? '')
          bump(sends, String(input.to), 1, body.length)
          ex.write('sends_and_spawns.txt', `\n##### line ${i} ${ts} SendMessage to=${input.to} chars=${body.length}\n${body}\n`)
        } else if (b.name === 'Agent' || b.name === 'Task') {
          const p = String(input.prompt || '')
          spawns.push({ line: i, ts, name: input.name, type: input.subagent_type, model: input.model, chars: p.length })
          ex.write('sends_and_spawns.txt', `\n##### line ${i} ${ts} Agent name=${input.name} type=${input.subagent_type} model=${input.model} chars=${p.length}\n${p}\n`)
        }
      } else if (b.type === 'tool_result') {
        const tu = tools.get(b.tool_use_id) || { name: '?', label: '?', input: {} }
        const text = flat(b.content ?? '')
        const c = `tool_result:${tu.name}`
        bump(cat, c, text.length, 1)
        if (toolUse.has(tu.name)) toolUse.get(tu.name)[2] += text.length
        keepBig(text.length, i, c, () => `CALL ${preview(tu.input, 100)} => ${preview(text, 100)}`)
        if (tu.name === 'Bash' || tu.name === 'PowerShell') {
          const w = commandWord(tu.input.command)
          if (shell.has(w)) shell.get(w)[2] += text.length
          const cmd = String(tu.input.command || '')
          ex.write('shell_calls.txt', `\n##### line ${i} ${ts} tool=${tu.name} cmd_chars=${cmd.length} result_chars=${text.length}\n$ ${cmd.slice(0, 1500)}\n--- result (first 600 chars)\n${text.slice(0, 600)}\n`)
        }
        trigger = 'tool-loop'
      } else if (b.type === 'text') {
        const text = b.text ?? ''
        if (t === 'assistant') {
          bump(cat, 'assistant text', text.length, 1)
          keepBig(text.length, i, 'assistant text', () => preview(text))
          ex.write('own_text.txt', `\n##### line ${i} ${ts} TEXT chars=${text.length}\n${text}\n`)
          continue
        }
        const kind = userKind(text)
        bump(cat, `user text: ${kind}`, text.length, 1)
        keepBig(text.length, i, `user text: ${kind}`, () => preview(text))
        if (kind === 'agent message') {
          const ms = [...text.matchAll(MSG_RE)]
          const who = ms.length ? /\b(?:teammate_id|from)="([^"]*)"/.exec(ms[0][2])?.[1] ?? '?' : '?'
          const k = text.includes('"type":"idle_notification"') ? 'idle notification' : 'report'
          const wrapper = text.length - ms.reduce((n, m) => n + m[3].length, 0)
          bump(senders, who, 1, text.length)
          bump(kinds, k, 1, text.length, wrapper)
          trigger = k === 'idle notification' ? 'agent idle notification' : 'agent report'
          ex.inbound(`
##### line ${i} ${ts} from=${who} kind=${k} chars=${text.length}
${text}
`)
        } else if (kind === 'task notification') trigger = 'task notification'
        else if (kind === 'plain user' && !text.trimStart().startsWith('<system-reminder')) trigger = 'user input'
      } else if (b.type === 'thinking') {
        const text = b.thinking ?? ''
        bump(cat, 'thinking', text.length, 1)
        keepBig(text.length, i, 'thinking', () => preview(text))
        ex.write('own_text.txt', `\n##### line ${i} ${ts} THINKING chars=${text.length}\n${text}\n`)
      }
    }
  })
  ex.close()

  // ---------- print ----------
  const turns = [...turnsById.values()].filter(r => r.ctx !== undefined).sort((a, b) => a.line - b.line)
  const sum = (a, f) => a.reduce((s, x) => s + f(x), 0)
  const totalIn = sum(turns, r => r.ctx)
  const L = []
  const P = s => L.push(s)

  P(`# session profile: ${basename(file)}  (${total} lines)`)

  P('\n## 1. Line types')
  for (const [k, [n]] of [...lineTypes].sort((a, b) => b[1][0] - a[1][0])) P(`${pad(n, 8)}  ${k}`)

  P('\n## 2. Chars by category (top 40)')
  const catTotal = sum([...cat.values()], v => v[0])
  P(`total chars ${catTotal}`)
  P(`${pad('chars', 10)} ${pad('%', 6)} ${pad('count', 7)} ${pad('avg', 8)}  category`)
  for (const [k, [c, n]] of [...cat].sort((a, b) => b[1][0] - a[1][0]).slice(0, 40)) {
    P(`${pad(c, 10)} ${pad(pct(c, catTotal), 6)} ${pad(n, 7)} ${pad(Math.floor(c / n), 8)}  ${k}`)
  }

  P('\n## 3. Compactions')
  if (compactions.length === 0) P('none')
  for (const c of compactions) P(c)

  P(`\n## 4. Context growth: ${turns.length} API turns`)
  if (turns.length) {
    const step = Math.max(1, Math.floor(turns.length / 40))
    P(`${pad('line', 7)} ${'timestamp'.padEnd(24)} ${pad('context', 9)} ${pad('output', 7)} ${pad('cache_rd', 9)} ${pad('cache_wr', 8)}`)
    for (let j = 0; j < turns.length; j += step) {
      const r = turns[j]
      P(`${pad(r.line, 7)} ${r.ts.padEnd(24)} ${pad(r.ctx, 9)} ${pad(r.out, 7)} ${pad(r.read, 9)} ${pad(r.write, 8)}`)
    }
    const last = turns[turns.length - 1]
    P(`last: line ${last.line} context ${last.ctx}`)
    P(`peak context: ${Math.max(...turns.map(r => r.ctx))}`)
    P(`sum output tokens: ${sum(turns, r => r.out)}`)
    P(`sum cache-read tokens: ${sum(turns, r => r.read)}`)
    P(`sum cache-write tokens: ${sum(turns, r => r.write)}`)
    const jumps = turns.slice(1).map((r, j) => ({ d: r.ctx - turns[j].ctx, line: r.line, ts: r.ts, a: turns[j].ctx, b: r.ctx }))
    P('largest jumps between consecutive turns:')
    for (const j of [...jumps].sort((a, b) => b.d - a.d).slice(0, 15)) P(`  ${j.d > 0 ? '+' : ''}${j.d}  line ${j.line} ${j.ts}  ${j.a} -> ${j.b}`)
    P('largest drops:')
    for (const j of [...jumps].sort((a, b) => a.d - b.d).slice(0, 6)) P(`  ${j.d}  line ${j.line} ${j.ts}  ${j.a} -> ${j.b}`)
    P('context per clock hour (UTC): start -> end, turns')
    const hours = new Map()
    for (const r of turns) {
      const h = r.ts.slice(0, 13)
      const v = hours.get(h) || { a: r.ctx, b: r.ctx, n: 0 }
      v.b = r.ctx
      v.n++
      hours.set(h, v)
    }
    for (const [h, v] of hours) P(`  ${h}  ${pad(v.a, 8)} -> ${pad(v.b, 8)}  turns=${v.n}`)
  }

  P('\n## 5. Turns by trigger')
  for (const r of turns) bump(triggers, r.trigger, 1, r.ctx, r.out)
  P(`${pad('turns', 6)} ${pad('input tokens', 13)} ${pad('share', 6)} ${pad('output', 8)}  trigger`)
  for (const [k, [n, i, o]] of [...triggers].sort((a, b) => b[1][1] - a[1][1])) P(`${pad(n, 6)} ${pad(i, 13)} ${pad(pct(i, totalIn) + '%', 6)} ${pad(o, 8)}  ${k}`)
  P(`total input tokens processed: ${totalIn}`)

  P('\n## 6. Turns by output size')
  for (const [lo, hi] of [[0, 30], [30, 150], [150, 600], [600, 2000], [2000, Infinity]]) {
    const sel = turns.filter(r => r.out >= lo && r.out < hi)
    P(`out ${lo}-${hi === Infinity ? 'inf' : hi}: ${pad(sel.length, 5)} turns, input tokens ${sum(sel, r => r.ctx)}`)
  }
  for (const th of [150_000, 200_000, 300_000, 400_000]) {
    const sel = turns.filter(r => r.ctx > th)
    P(`context > ${th}: ${pad(sel.length, 5)} turns, input tokens ${sum(sel, r => r.ctx)} (${pct(sum(sel, r => r.ctx), totalIn)}%)`)
  }

  P('\n## 7. Inbound agent messages')
  P(`total: ${sum([...senders.values()], v => v[0])}`)
  P('by sender (count, chars):')
  for (const [k, [n, c]] of [...senders].sort((a, b) => b[1][0] - a[1][0])) P(`  ${pad(n, 5)} ${pad(c, 9)}  ${k}`)
  P('by kind (count, chars, avg, wrapper chars outside the message body):')
  for (const [k, [n, c, w]] of [...kinds].sort((a, b) => b[1][0] - a[1][0])) P(`  ${pad(n, 5)} ${pad(c, 9)} avg ${pad(Math.floor(c / n), 6)} wrapper ${pad(w, 8)}  ${k}`)

  P('\n## 8. Own tool use')
  P(`${pad('calls', 6)} ${pad('input chars', 12)} ${pad('result chars', 13)}  tool`)
  for (const [k, [n, i, o]] of [...toolUse].sort((a, b) => b[1][2] - a[1][2])) P(`${pad(n, 6)} ${pad(i, 12)} ${pad(o, 13)}  ${k}`)
  P('shell calls by first command word (top 20):')
  for (const [k, [n, i, o]] of [...shell].sort((a, b) => b[1][0] - a[1][0]).slice(0, 20)) P(`  ${pad(n, 5)} in ${pad(i, 8)} out ${pad(o, 9)}  ${k}`)

  P('\n## 9. Outbound')
  P('SendMessage by recipient (count, chars):')
  for (const [k, [n, c]] of [...sends].sort((a, b) => b[1][0] - a[1][0])) P(`  ${pad(n, 5)} ${pad(c, 8)}  ${k}`)
  P(`Agent spawns: ${spawns.length}`)
  for (const s of spawns) P(`  line ${s.line} ${s.ts} name=${s.name} type=${s.type} model=${s.model} prompt chars=${s.chars}`)

  P(`\n## 10. Largest blocks (top ${top})`)
  big.sort((a, b) => b.n - a.n)
  for (const b of big.slice(0, top)) P(`${pad(b.n, 8)} line ${b.line} ${b.c}\n         ${b.pv.slice(0, 200)}`)

  console.log(L.join('\n'))
  if (out) console.log(`\nextracts written to ${out}`)
}

// ---------- main ----------

const args = process.argv.slice(2)
if (args.length === 0) usage()
if (args[0] === '--list') {
  await list(args[1])
} else {
  let out = ''
  let top = 25
  let file = ''
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--out') out = args[++i] || usage()
    else if (args[i] === '--top') top = Number(args[++i]) || 25
    else if (!file) file = args[i]
    else usage()
  }
  if (!file) usage()
  await profile(resolve(file), out ? resolve(out) : '', top)
}
