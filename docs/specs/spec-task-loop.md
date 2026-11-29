# Task loop — Specification

**Feature:** `task-loop`
**Repos:** `anthill-claude` (workflow + role agents), `anthill-cli` (stage field, work directory verbs), `anthill-fw` (`delegate` skill, supervisor edits, templates)
**Plugin version:** 0.7.0 (wave 1), 0.8.0 (wave 5)
**Backlog item:** ANT-11 (GitHub `Dwight-D/anthill#8`)
**Status:** Specified 2026-11-29, not implemented.
**Design record:** `.anthill/supervisor/scratchpad/2026-11-29-task-loop-design.md` in the Anthill parent installation (findings F1–F11, decisions D1–D5, probes P1–P4).

The task loop carries ONE backlog item from its starting point to delivery.
It is a saved Claude Code Workflow script, `task-loop`, shipped in the
`anthill-claude` plugin. The supervisor launches it with the item's key and
a small argument object; the script runs a fixed sequence of stages, each a
fresh subagent with one role, one set of input files and one output file in
the item's work directory; it ends with one structured result that tells the
supervisor what happened (`delivered`, `review`, `blocked`, `escalate`).

The loop exists so that the role split — one agent implements, another
writes the tests, a third runs them — holds by construction rather than by
the supervisor's discipline, so that small changes take a cheap path that is
decided by the item's own validation instructions, and so that a run is
visible on the backlog and resumable after a crash in any session.

Normative words: **must** / **must not** are requirements; **may** is
permission. Requirements carry IDs (`F-TL-…`); tests, commits and the
changelogs cite them.

---

## 1. Vocabulary and invariants

### 1.1 Vocabulary

| Term | Meaning |
|---|---|
| **item** | One backlog item, identified by its key (`ANT-11`). The schema and lifecycle are the `anthill` CLI's (`anthill-cli/docs/BACKLOG_V2_SPEC.md` §1–§2). |
| **work directory** | `.anthill/backlog/work/<KEY>/` — the item's per-run durable state: one file per slot, plus history. Untracked runtime state (§2.1). |
| **slot** | A named stage output in the work directory (`research`, `requirements`, `instructions`, `context`, `spec`, `api`, `tests`, `test-report`). A slot is **filled** when its file exists and is non-empty, or when an attachment pointer names an existing file. A filled slot means its stage is done; the loop runs only stages whose slot is empty. |
| **attachment** | A slot filled by pointing at an existing document instead of a copy (`anthill backlog attach`), stored as a pointer file `<slot>.attach`. |
| **stage** | One step of the loop, run by one fresh agent: `plan`, `research`, `explore`, `spec`, `implement`, `write-tests`, `run-tests`, `deliver`. The item's current stage is the `stage` frontmatter field (§5.1). |
| **role** | The fixed contract an agent works under: `lead`, `researcher`, `explorer`, `spec-writer`, `reviewer`, `implementer`, `test-writer`, `test-runner`, `deliverer`. Each is one plugin agent definition (§4). |
| **gate** | A checkpoint after `research` and after `spec`, set per launch to `none`, `agent` or `escalate` (§3.6). |
| **preset** | A named argument set for a common entry point: `research`, `spec`, `build`, `full` (§3.2). |
| **lead** | The role that makes the loop's judgement calls: it reads the item and the CLI's slot state at `plan`, writes a brief spec on the small-task path, and classifies test failures in the fix loop. It never implements, writes tests or runs tests. |
| **test mode** | The kind of test the item's `verify` calls for: `none`, `build`, `manual`, `unit`, `http`, `unity-play`, `ui-flow`. The last four are **tested** modes; the first three put the item on the trivial path (§3.5). |
| **trivial path** | An item whose test modes are all untested: the loop runs implement then deliver, with the build gate as evidence, and no test stages. |
| **controller** | The session that launched the run — normally the supervisor. It owns `close`, `approve`, `release` and every decision the run escalates. |
| **handle** | The claim handle the loop uses for the item: `task-loop:<KEY>` (`task-loop:ANT-11`). |

### 1.2 Invariants

- **F-TL-I01 One stage, one fresh agent, one role.** Every stage is one
  `agent()` call with `agentType` set to the role's plugin agent. No agent
  carries two roles; no stage reuses an earlier agent's context.
- **F-TL-I02 The implementer never writes or runs tests.** It produces code,
  `api.md` and build-gate evidence. Test files, test runs and test fixtures
  are outside its contract, including edits to existing tests.
- **F-TL-I03 The test writer never reads the implementation and never runs
  the tests.** It works from `spec.md`, `api.md`, the item's `verify` and
  `## Acceptance`; its evidence is that the tests compile.
- **F-TL-I04 The test runner changes no tracked file.** It runs the recipe
  from bindings and writes `test-report.md` only.
- **F-TL-I05 Evidence for a tested item comes from the runner.** The pass /
  fail evidence delivered for an item with a tested mode is the runner's
  `test-report.md`; no other role's claim of passing tests counts.
- **F-TL-I06 Slot state never passes through free text.** The CLI computes
  it (`anthill backlog work <KEY> --json`, §5.4); the plan stage copies it
  into a schema of one boolean per slot (probe P3 in the design record: a
  free-form string array came back as one prose sentence and every slot
  read as empty).
- **F-TL-I07 The work directory is the durable state.** The script holds no
  state across launches; a relaunch in any session reads the work directory
  through the CLI and continues from the first empty slot. Nothing depends on
  the Workflow run journal.
- **F-TL-I08 Testing cannot be waived at launch.** No launch argument
  disables the test stages. The trivial path follows only from the item's
  `verify`, which triage sets (issue 8 §2).
- **F-TL-I09 One terminal transition per run.** Each run ends in exactly one
  of: item delivered, item blocked, item left `in-progress` with a review or
  escalated stage, or item untouched (the run never held the claim).

### 1.3 Platform facts the design relies on

From the design record's findings (Claude Code Workflow documentation,
verified 2026-11-29) and probes:

- A saved workflow is a `.js` script; a plugin ships it in `workflows/` and it
  runs as `<plugin>:<meta.name>` (F1). It receives the launch `args` object
  verbatim.
- Only the main session can launch a workflow; the Workflow tool is removed
  from every subagent (F2). A dispatcher subagent therefore cannot launch the
  loop.
- A run executes in the background; the launcher receives one notification
  at completion and cannot steer the run (F3).
- The script has no filesystem or shell access and cannot call
  `Date.now()`, `Math.random()` or argless `new Date()`; agents do all reads,
  writes and commands (F4). Each `agent()` call takes `agentType`, `schema`,
  `model`, `effort`, `label`, `phase`; with a schema the call returns the
  validated object, and it returns `null` when the agent dies.
- A plugin ships agent definitions in `agents/`, referenced as
  `<plugin>:<agent>`, with frontmatter `model`, `effort`, `tools`, `skills`
  (preloaded) (F6). Probe P1 confirmed per-call `model`, a built-in
  `agentType`, file-writing agents, branching on structured returns and
  concurrent runs; P2 confirmed slot skipping.
- **Not yet verified (P4):** launching a plugin-shipped workflow by name with
  `args` from a skill, and resolving a plugin agent as `agentType` inside a
  workflow. Wave 1 (§8) exists to verify both before anything depends on
  them.

---

## 2. The work directory

### 2.1 Location and lifecycle

- **F-TL-W01** The work directory of item `<KEY>` is
  `.anthill/backlog/work/<KEY>/`, `<KEY>` in canonical form (`ANT-11`).
- **F-TL-W02** `.anthill/backlog/work/` holds a `.gitignore` containing `*`,
  written by the CLI on the first write into `work/` (the pattern the session
  ledger uses: `anthill-cli/internal/session/store.go:369-380`). The work
  directory is runtime state and is never committed.
- **F-TL-W03** `work` is a reserved backlog subdirectory: it is never a
  workstream (§5.7).
- **F-TL-W04** The directory is created by `anthill backlog work <KEY> --init`
  (§5.4), by `attach` and by `stage`. Agents write slot files into an existing
  directory.
- **F-TL-W05** Backlog transitions never delete the work directory. A slot
  is replaced only through `anthill backlog work <KEY> --clear <slot>`, which
  moves the old file to `history/` (§5.4).

```
.anthill/backlog/work/
  .gitignore                 "*"
  ANT-11/
    instructions.md          controller → lead, spec-writer
    requirements.md          controller → spec-writer, reviewer
    research.md              researcher (or attachment) → spec-writer, reviewer, controller
    context.md               explorer → spec-writer, lead, implementer
    spec.md                  spec-writer | lead | attachment → implementer, test-writer, reviewer
    api.md                   implementer → test-writer, deliverer
    tests.md                 test-writer → test-runner, deliverer
    test-report.md           test-runner → lead (fix loop), deliverer
    evidence.md              deliverer → `anthill backlog deliver --evidence-file`
    spec.attach              (example) pointer file: one line, a repo-relative path
    history/
      test-report.1.md       slot files moved aside by `work --clear`
```

### 2.2 Slots

Every slot has a fixed file name `<slot>.md`. The headings listed are
required, in order; a consumer may rely on them. Extra headings are allowed
after the required ones. "Producer" is the only role that writes the slot
inside the loop; the controller may fill any attachable slot before launch.

| Slot | File | Producer | Consumers | Attachable |
|---|---|---|---|---|
| `instructions` | `instructions.md` | controller (`delegate` skill) | lead, spec-writer | yes |
| `requirements` | `requirements.md` | controller (interactive planning) | spec-writer, reviewer | yes |
| `research` | `research.md` | researcher | spec-writer, reviewer, controller | yes |
| `context` | `context.md` | explorer | spec-writer, lead, implementer | yes |
| `spec` | `spec.md` | spec-writer (`full`), lead (`brief`) | implementer, test-writer, reviewer | yes |
| `api` | `api.md` | implementer | test-writer, deliverer | no |
| `tests` | `tests.md` | test-writer | test-runner, deliverer | no |
| `test-report` | `test-report.md` | test-runner | lead, deliverer | no |

`evidence.md` is not a slot: the deliverer writes it at the end of every
delivering run and it is never read to decide what to skip.

**F-TL-W10 `instructions.md`** — the controller's one-paragraph steer for
this run (scope limits, things already decided, files not to touch).

```
# Instructions — <KEY>
<free prose, one paragraph or a short list>
```

**F-TL-W11 `requirements.md`** — the hand-off from an interactive planning
session; the spec-writer's main input.

```
# Requirements — <KEY>
## Goal
## Requirements          numbered, each testable
## Approach hints        decided directions, rejected options with reason
## Out of scope
## Acceptance            how done is observed; may expand the item's ## Acceptance
```

**F-TL-W12 `research.md`** — answers the item's open questions.

```
# Research — <KEY>
## Questions             the open questions, numbered
## Findings              per question: the answer, with evidence (file:line, doc URL, command output)
## Options               where a question has several answers: options, trade-offs
## Recommendation        one per question with options
## Sources
```

**F-TL-W13 `context.md`** — the explorer's fact report, in the
`worker-explore` report format (`anthill-claude/skills/worker-explore/SKILL.md:26-43`):
an opening summary, one numbered section per thing the brief asked to find,
then a `Docs` list. Required headings:

```
# Context — <KEY>
<one or two sentences: what exists today relative to the item>
## 1. <first thing asked for>
…
## Docs
```

**F-TL-W14 `spec.md`** — the implementer's one contract on every path. It
exists at two depths; both carry the same required headings so the
implementer and test writer read one shape.

```
# Spec — <KEY>
Depth: full | brief
## Goal
## Design                full: the design, data shapes, signatures to add or change, edge cases
                         brief: approach hints, 1–10 lines
## Files                 the files to create or modify, each with one line of intent
## Tests                 the tests that cover the change and their mode, or "none (trivial path: <reason>)"
## Acceptance            observable outcomes; copied or expanded from the item
## How to verify         build gate command; test recipe names from bindings
```

- `full` is written by the spec-writer from `requirements.md`, `research.md`,
  `context.md`, the item and `instructions.md`. No length cap.
- `brief` is written by the lead from the item, `instructions.md` and
  `context.md`: 10–30 lines in total. No smart agent runs.
- An attached spec (`spec.attach`) is used as is and need not carry these
  headings; the implementer reads it whole.
- **F-TL-W15** A spec names, per change, the implementation files, the tests
  that cover them and whether it is on the trivial path. It never gives the
  implementer a "run these tests" done check (issue 8 §5, spec guidance).

**F-TL-W16 `api.md`** — what the tests need from the implementation, and
the build-gate evidence. Written last by the implementer, so a filled `api`
slot means implementation is complete.

```
# API — <KEY>
## Summary               one paragraph: what changed
## Interfaces            per public symbol / endpoint / command: exact signature, behaviour, errors
## Edge cases
## Files changed         paths, one line each
## Commits               hashes, one per line
## Build gate            command, exit code, last lines of output
```

**F-TL-W17 `tests.md`** — the test writer's manifest.

```
# Tests — <KEY>
## Cases                 numbered: case → which acceptance line or spec requirement it covers
## Files                 test files created or modified
## Recipe                test mode(s) and the bindings recipe name(s) the runner uses, with arguments
## Commits
## Compile gate          command, exit code, last lines of output
```

**F-TL-W18 `test-report.md`** — the runner's report. Line 3 is the machine
line the CLI parses (§5.4).

```
# Test report — <KEY>

Result: pass | fail | error
## Runs                  per recipe: command, exit code, passed / failed / skipped counts
## Failures              per failure: test name, assertion, relevant output excerpt
## Output                last 80 lines of raw output per run
```

`error` means the run could not execute (missing resource, harness crash),
as distinct from tests that ran and failed.

**F-TL-W19 `evidence.md`** — written by the deliverer, one section per
producing role, each section copied verbatim from its source slot; the
deliverer adds no claim of its own.

```
# Evidence — <KEY>
Path: trivial | tested
## Build gate (implementer, api.md)
## Compile gate (test-writer, tests.md)          tested path only
## Test results (test-runner, test-report.md)    tested path only
## Commits
```

### 2.3 Attachment pointer files

- **F-TL-W20** An attachment is a file `<slot>.attach` in the work
  directory holding exactly one line: the attached document's path relative
  to the installation root, forward slashes (`docs/specs/spec-task-loop.md`).
- **F-TL-W21** A slot must not have both `<slot>.md` and `<slot>.attach`;
  `attach` refuses it (§5.3) and `validate` reports it (§5.6).
- **F-TL-W22** Consumers never read `<slot>.attach` themselves. They read the
  path the CLI resolves (`slots.<slot>.path` in `work --json`), which is the
  `.md` file or the attachment target.

---

## 3. The workflow

### 3.1 Launch

- **F-TL-L01** The workflow is `anthill-claude/workflows/task-loop.js`,
  `meta.name: 'task-loop'`, launched from the main session as
  `anthill-claude:task-loop` (exact launch form confirmed in wave 1).
- **F-TL-L02** Launch `args`, passed as a JSON object (never a JSON string):

```js
{
  key: 'ANT-11',                 // required; any form the CLI accepts
  preset: 'build',               // optional: research | spec | build | full; default build
  until: 'end',                  // optional override: research | spec | implement | end
  gates: {                       // optional overrides, each none | agent | escalate
    research: 'escalate',
    spec: 'none',
  },
  specDepth: 'auto',             // optional override: auto | full | brief
  force: false,                  // optional: claim a non-ready triaged item (claim --force)
}
```

- **F-TL-L03** Arguments are resolved as: preset defaults (§3.2), then each
  explicitly given field overrides. An unknown preset, field value or a
  missing key ends the run at once with `outcome: blocked`,
  `reason: "bad args: …"`, without touching the item.
- **F-TL-L04** `force` is set by the `delegate` skill only when the item is
  triaged but not ready and the user's mission is its greenlight — the rule
  the supervisor skill states for hand-written briefs
  (`anthill-fw/.claude/skills/supervisor/SKILL.md:124-126`). `claim` refuses
  any item that is not `triaged` or `in-progress` even with `--force`
  (`anthill-cli/internal/backlog/transitions.go:151-152`), so an untriaged
  item cannot enter the loop.

### 3.2 Presets

| Preset | `until` | Research | Spec depth | Gates (research / spec) | Runs | Typical use |
|---|---|---|---|---|---|---|
| `build` (default) | `end` | never | `auto` | `none` / `none` | plan → explore → spec (`brief` if empty) → implement → [write-tests → run-tests → fix loop] → deliver | plan settled, spec written or attached; or a small change with no spec |
| `spec` | `spec` | never | `full` | `escalate` / `escalate` | plan → explore → `full` spec → spec gate | requirements settled; hand to the smart spec-writer |
| `research` | `research` | always | `auto` | `escalate` / `escalate` | plan → research → research gate | open proposals to discuss with the supervisor |
| `full` | `end` | lead decides | `full` | `agent` / `agent` | every stage; research when the lead finds an open question | autonomous end-to-end run |

- **F-TL-P01** Default gates: `escalate` for the `research` and `spec`
  presets, `none` for `build`, `agent` for `full`; each overridable per launch.
- **F-TL-P02** Spec depth `auto`: `spec` slot filled → used as is;
  `requirements` or `research` filled → `full`; neither → `brief`.
  Depth `full` / `brief` force that depth when the slot is empty; a filled
  `spec` slot is always used as is.
- **F-TL-P03** `until` names the last stage to run. After that stage (and its
  gate) the run ends with `outcome: review` and the item's stage set to
  `<until>-review` for `research` and `spec`, or `implement` left as is.
  `until: end` runs through `deliver`.

### 3.3 Stage order and skip rules

```
plan ─► research? ─► [research gate] ─► explore ─► spec ─► [spec gate] ─► implement
     ─► tested? ─► write-tests ─► run-tests ─► fix loop (≤2 rounds) ─► deliver
```

- **F-TL-S01 plan** always runs (lead). It initialises the work directory,
  claims the item, reads the slot state and classifies the test mode.
- **F-TL-S02 research** runs when the `research` slot is empty and the
  preset's research rule says so: `always`; `lead` and the lead's
  `needsResearch` is true; never for `never`.
- **F-TL-S03 explore** runs when the run continues past `research` and the
  `context` slot is empty.
- **F-TL-S04 spec** runs when the `spec` slot is empty, at the depth from
  F-TL-P02: `full` → spec-writer; `brief` → lead.
- **F-TL-S05 implement** runs when the `api` slot is empty.
- **F-TL-S06 write-tests** runs on the tested path when the `tests` slot is
  empty.
- **F-TL-S07 run-tests** runs on the tested path unless `test-report` is
  filled with `Result: pass`. A filled report with `fail` or `error` enters
  the fix loop's classification directly.
- **F-TL-S08 deliver** always runs when the run reaches the end.
- **F-TL-S09** Every stage agent's first command is
  `anthill backlog stage <KEY> <stage> --by task-loop:<KEY>`, so the
  backlog shows the running stage.

### 3.4 Gates apply to work produced in this launch

- **F-TL-G01** A gate applies when its stage ran in this launch, or when the
  item's recorded stage equals that stage name at plan time (the previous run
  stopped inside that stage, so its output was never gated).
- **F-TL-G02** A gate does not apply to a slot the controller filled or
  attached before launch: the controller placed it and reviewed it.
- **F-TL-G03** A recorded stage of `research-review` or `spec-review` at plan
  time means the controller relaunched after reviewing; that gate counts as
  passed.

### 3.5 Test mode and the trivial path

- **F-TL-T01** At plan the lead classifies the item's `verify` and
  `## Acceptance` into a non-empty set of test modes (enum array, §3.9 PLAN).
  `none` = no verify or `none`; `build` = only a compile / build check;
  `manual` = a human look only; `unit`, `http`, `unity-play`, `ui-flow` =
  the tested modes.
- **F-TL-T02** The item is on the **tested path** when any mode is tested;
  otherwise on the **trivial path**: implement → deliver, evidence = the
  build gate in `api.md`.
- **F-TL-T03** A tested mode with no recipe in
  `.anthill/task-loop/bindings.md` ends the run at plan with
  `outcome: blocked`, reason `no test recipe for mode <m>`; the item is
  blocked.

### 3.6 Gates

| Mode | Behaviour |
|---|---|
| `none` | Continue. |
| `agent` | The reviewer checks the stage output against the item, `requirements.md` and `instructions.md`. `pass` → continue. `revise` → the producing role runs once more with the findings, then the loop continues without a second review. `escalate` → the run ends with `outcome: escalate`. |
| `escalate` | An upward escalation. The run ends with `outcome: review`; the item's stage becomes `research-review` or `spec-review`; the result names the file to review. The controller reads it, summarises it and recommends to the user, applies any changes to the file, and relaunches on the user's say-so or on authority the user has granted (`delegate`, §6.1). The relaunch continues from the next empty slot (F-TL-G03). |

A `brief` spec is gated like a full one when the spec gate is not `none`.

### 3.7 Fix loop

- **F-TL-F01** On a `fail` or `error` report the lead classifies the cause:
  `product-bug` (the implementation contradicts the spec or acceptance),
  `test-bug` (a test contradicts the spec, `api.md` or acceptance),
  `environment` (the run could not execute: resource down, recipe broken),
  `unclear`.
- **F-TL-F02** `product-bug` → the implementer runs with the report and the
  lead's instructions, rewrites `api.md`; `test-bug` → the test writer runs
  with the report, rewrites `tests.md`; then the runner runs again and
  rewrites `test-report.md`.
- **F-TL-F03** At most 2 fix rounds per launch. A third failing report ends
  the run with `outcome: escalate`, carrying the last report and both
  classifications.
- **F-TL-F04** `environment` ends the run with `outcome: blocked` and the
  item blocked with the lead's reason. `unclear` ends it with
  `outcome: escalate`.
- **F-TL-F05** The fix rounds' implementer never receives test commands; it
  receives the failing test names and assertion excerpts as observations to
  fix against the spec.

### 3.8 Hard stops

- **F-TL-H01** A stage agent returns `status: blocked` with a reason when it
  cannot proceed (missing input, build gate cannot pass, territory conflict).
  An agent that returns `null` (died) is a hard stop with reason
  `<stage> agent died`.
- **F-TL-H02** On a hard stop while the run holds the claim, the deliverer
  runs `anthill backlog block <KEY> "<stage>: <reason>"`; the run returns
  `outcome: blocked`.
- **F-TL-H03** When the run never held the claim (plan found the item
  claimed by someone else, blocked, in validation, or terminal), the run
  returns `outcome: blocked` without any backlog write.
- **F-TL-H04** A stage agent returns `status: escalate` with an escalation
  body when it meets a decision beyond its authority (an open design choice,
  a contradiction between item and spec). The run sets stage `escalated`
  and returns `outcome: escalate` with the body; the controller persists it
  (`escalate` skill) and blocks the item.

### 3.9 Structured return schemas

All schemas are JSON Schema objects passed as `agent(…, {schema})`.

```js
const STR = { type: 'string' }
const BOOL = { type: 'boolean' }
const GATE = { type: 'object', required: ['command', 'exitCode'],
  properties: { command: STR, exitCode: { type: 'integer' }, tail: STR } }
const ESCALATION = { type: 'object', required: ['question', 'context', 'options', 'recommendation'],
  properties: {
    question: STR, context: STR, recommendation: STR,
    options: { type: 'array', items: { type: 'object', required: ['option', 'tradeoff'],
      properties: { option: STR, tradeoff: STR } } } } }
const TEST_MODES = ['none', 'build', 'manual', 'unit', 'http', 'unity-play', 'ui-flow']
const STAGES = ['plan', 'research', 'research-review', 'explore', 'spec', 'spec-review',
  'implement', 'write-tests', 'run-tests', 'deliver', 'escalated']

// plan (lead) — slot state copied from `anthill backlog work <KEY> --json`
const PLAN = { type: 'object',
  required: ['status', 'reason', 'claimed', 'item', 'slots', 'testReportResult', 'testModes', 'needsResearch', 'missingRecipes'],
  properties: {
    status: { enum: ['ok', 'not-ours', 'blocked'] },  // not-ours: claim held elsewhere / wrong status; nothing written
    reason: STR,
    claimed: BOOL,                                   // true when this run now holds the claim
    item: { type: 'object', required: ['id', 'status', 'stage'],
      properties: { id: STR, status: STR, stage: { enum: [...STAGES, ''] } } },
    slots: { type: 'object',
      required: ['research', 'requirements', 'instructions', 'context', 'spec', 'api', 'tests', 'testReport'],
      properties: { research: BOOL, requirements: BOOL, instructions: BOOL, context: BOOL,
                    spec: BOOL, api: BOOL, tests: BOOL, testReport: BOOL } },
    testReportResult: { enum: ['pass', 'fail', 'error', 'none'] },
    testModes: { type: 'array', minItems: 1, items: { enum: TEST_MODES } },
    needsResearch: BOOL,
    missingRecipes: { type: 'array', items: { enum: TEST_MODES } },
  } }

// research, explore, spec, revisions — one generic stage result
const STAGE = { type: 'object', required: ['status', 'reason', 'summary'],
  properties: { status: { enum: ['done', 'blocked', 'escalate'] }, reason: STR, summary: STR,
                escalation: ESCALATION } }

const REVIEW = { type: 'object', required: ['verdict', 'findings', 'summary'],
  properties: { verdict: { enum: ['pass', 'revise', 'escalate'] }, summary: STR,
    findings: { type: 'array', items: { type: 'object', required: ['issue', 'fix'],
      properties: { issue: STR, fix: STR } } },
    escalation: ESCALATION } }

const IMPLEMENT = { type: 'object', required: ['status', 'reason', 'summary', 'buildGate', 'commits'],
  properties: { status: { enum: ['done', 'blocked', 'escalate'] }, reason: STR, summary: STR,
    buildGate: GATE, commits: { type: 'array', items: STR }, escalation: ESCALATION,
    followups: { type: 'array', items: STR } } }

const WRITE_TESTS = { type: 'object', required: ['status', 'reason', 'summary', 'compileGate', 'files', 'commits'],
  properties: { status: { enum: ['done', 'blocked', 'escalate'] }, reason: STR, summary: STR,
    compileGate: GATE, files: { type: 'array', items: STR }, commits: { type: 'array', items: STR },
    escalation: ESCALATION } }

const RUN_TESTS = { type: 'object', required: ['result', 'summary', 'runs'],
  properties: { result: { enum: ['pass', 'fail', 'error'] }, summary: STR,
    runs: { type: 'array', items: { type: 'object', required: ['recipe', 'command', 'exitCode', 'passed', 'failed'],
      properties: { recipe: STR, command: STR, exitCode: { type: 'integer' },
                    passed: { type: 'integer' }, failed: { type: 'integer' }, skipped: { type: 'integer' } } } } } }

const CLASSIFY = { type: 'object', required: ['cause', 'rationale', 'instructions'],
  properties: { cause: { enum: ['product-bug', 'test-bug', 'environment', 'unclear'] },
                rationale: STR, instructions: STR } }

// deliverer — every terminal backlog write
const CLERK = { type: 'object', required: ['action', 'ok', 'exitCode', 'detail'],
  properties: { action: { enum: ['deliver', 'block', 'stage'] }, ok: BOOL,
                exitCode: { type: 'integer' }, detail: STR } }
```

### 3.10 Return value

- **F-TL-R01** The script returns one object:

```js
{
  outcome: 'delivered' | 'review' | 'blocked' | 'escalate',
  key: 'ANT-11',
  preset: 'build',
  stage: 'deliver',                // the item's stage at exit; '' when the run never held the claim, null after a block (the stopping stage stays recorded)
  path: 'trivial' | 'tested' | null,
  testModes: ['unit'],
  stagesRun: ['plan', 'explore', 'spec', 'implement', 'write-tests', 'run-tests', 'deliver'],
  fixRounds: 0,
  evidence: {                      // per producing role; absent parts omitted
    build:   { by: 'implementer', command, exitCode },
    compile: { by: 'test-writer', command, exitCode },
    tests:   { by: 'test-runner', result, runs: [...] },
  },
  commits: ['abc1234'],
  workDir: '.anthill/backlog/work/ANT-11',
  reviewFile: '.anthill/backlog/work/ANT-11/spec.md',  // outcome review
  reason: '…',                                          // outcome blocked
  escalation: { question, context, options, recommendation }, // outcome escalate
  heldClaim: true,                 // false when the run never claimed (F-TL-H03)
  followups: ['…'],
}
```

### 3.11 The script

The script below is normative for control flow; prompt wording may be
tightened in implementation. Role contracts live in the agent definitions
(§4); prompts carry only the per-run facts.

```js
export const meta = {
  name: 'task-loop',
  description: 'Carry one backlog item through plan, research, explore, spec, implement, write-tests, run-tests and deliver, one role agent per stage',
  whenToUse: 'Launched by the delegate skill with {key, preset, ...}; never by hand-written briefs',
  phases: [
    { title: 'Plan' }, { title: 'Research' }, { title: 'Explore' }, { title: 'Spec' },
    { title: 'Implement' }, { title: 'Test' }, { title: 'Deliver' },
  ],
}

// ... schemas from §3.9 ...

const PRESETS = {
  build:    { until: 'end',      research: 'never',  specDepth: 'auto', gates: { research: 'none',     spec: 'none' } },
  spec:     { until: 'spec',     research: 'never',  specDepth: 'full', gates: { research: 'escalate', spec: 'escalate' } },
  research: { until: 'research', research: 'always', specDepth: 'auto', gates: { research: 'escalate', spec: 'escalate' } },
  full:     { until: 'end',      research: 'lead',   specDepth: 'full', gates: { research: 'agent',    spec: 'agent' } },
}
const TESTED = ['unit', 'http', 'unity-play', 'ui-flow']
const MAX_FIX_ROUNDS = 2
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

const a = resolveArgs(args)
if (a.error) return { outcome: 'blocked', key: args && args.key, reason: `bad args: ${a.error}`, heldClaim: false, stage: '' }

// Canonical key and handle are fixed after plan; until then use the given form.
let KEY = a.key
const out = { outcome: null, key: KEY, preset: a.preset, stage: '', path: null, testModes: [],
              stagesRun: [], fixRounds: 0, evidence: {}, commits: [], followups: [], heldClaim: false }
const handle = () => `task-loop:${KEY}`
const dir = () => `.anthill/backlog/work/${KEY}`
const STOP = Symbol('stop')
const stop = (outcome, fields) => ({ [STOP]: true, outcome, ...fields })

// One stage agent. Throws a stop on null / blocked / escalate.
async function run(stageName, roleName, prompt, schema, phaseTitle) {
  const r = await agent(prompt, { agentType: role(roleName), schema, label: `${stageName} ${KEY}`, phase: phaseTitle })
  out.stagesRun.push(stageName)
  if (!r) throw stop('blocked', { reason: `${stageName}: agent died` })
  if (r.status === 'blocked') throw stop('blocked', { reason: `${stageName}: ${r.reason}` })
  if (r.status === 'escalate') throw stop('escalate', { escalation: r.escalation, reason: `${stageName}: ${r.reason}` })
  if (r.followups) out.followups.push(...r.followups)
  if (r.commits) out.commits.push(...r.commits)
  return r
}

// Every terminal backlog write goes through the deliverer (the script has no shell).
async function clerk(action, detail) {
  const r = await agent(clerkPrompt(action, detail), { agentType: role('deliverer'), schema: CLERK,
                                                       label: `${action} ${KEY}`, phase: 'Deliver' })
  return r && r.ok ? r : null
}

async function gate(which, producerRole, ranNow, recordedStage) {
  const mode = a.gates[which]
  const applies = ranNow || recordedStage === which                  // F-TL-G01
  if (!applies || recordedStage === `${which}-review` || mode === 'none') return
  if (mode === 'escalate')
    throw stop('review', { stage: `${which}-review`, reviewFile: `${dir()}/${which}.md` })
  const v = await agent(reviewPrompt(which), { agentType: role('reviewer'), schema: REVIEW,
                                               label: `review ${which} ${KEY}`, phase: which === 'research' ? 'Research' : 'Spec' })
  if (!v) throw stop('blocked', { reason: `${which} review: agent died` })
  if (v.verdict === 'escalate') throw stop('escalate', { escalation: v.escalation, reason: `${which} review: ${v.summary}` })
  if (v.verdict === 'revise')
    await run(which, producerRole, revisePrompt(which, v.findings), STAGE, which === 'research' ? 'Research' : 'Spec')
}

try {
  // ---- plan ----
  phase('Plan')
  const plan = await agent(planPrompt(a), { agentType: role('lead'), schema: PLAN, label: `plan ${KEY}`, phase: 'Plan' })
  out.stagesRun.push('plan')
  if (!plan) return { ...out, outcome: 'blocked', reason: 'plan: agent died' }
  KEY = plan.item.id || KEY
  out.key = KEY
  out.heldClaim = plan.claimed
  if (plan.status === 'not-ours') return { ...out, outcome: 'blocked', reason: plan.reason, stage: plan.item.stage }
  if (plan.status === 'blocked') throw stop('blocked', { reason: `plan: ${plan.reason}` })
  if (plan.missingRecipes.length) throw stop('blocked', { reason: `no test recipe for mode ${plan.missingRecipes.join(', ')}` })
  const s = plan.slots
  const recorded = plan.item.stage
  out.testModes = plan.testModes
  const tested = plan.testModes.some(m => TESTED.includes(m))
  out.path = tested ? 'tested' : 'trivial'

  // ---- research ----
  const wantResearch = a.research === 'always' || (a.research === 'lead' && plan.needsResearch)
  let ranResearch = false
  if (wantResearch && !s.research) {
    phase('Research')
    await run('research', 'researcher', researchPrompt(), STAGE, 'Research')
    s.research = true; ranResearch = true
  }
  await gate('research', 'researcher', ranResearch, recorded)
  if (a.until === 'research') throw stop('review', { stage: 'research-review', reviewFile: `${dir()}/research.md` })

  // ---- explore ----
  if (!s.context) {
    phase('Explore')
    await run('explore', 'explorer', explorePrompt(), STAGE, 'Explore')
    s.context = true
  }

  // ---- spec ----
  let ranSpec = false
  let specRole = 'spec-writer'                       // reviser of a spec produced in an earlier launch
  if (!s.spec) {
    phase('Spec')
    const depth = a.specDepth === 'auto' ? ((s.requirements || s.research) ? 'full' : 'brief') : a.specDepth
    specRole = depth === 'full' ? 'spec-writer' : 'lead'
    await run('spec', specRole, specPrompt(depth), STAGE, 'Spec')
    s.spec = true; ranSpec = true
  }
  await gate('spec', specRole, ranSpec, recorded)
  if (a.until === 'spec') throw stop('review', { stage: 'spec-review', reviewFile: `${dir()}/spec.md` })

  // ---- implement ----
  if (!s.api) {
    phase('Implement')
    const impl = await run('implement', 'implementer', implementPrompt(null), IMPLEMENT, 'Implement')
    out.evidence.build = { by: 'implementer', ...impl.buildGate }
    s.api = true
  }
  if (a.until === 'implement') throw stop('review', { stage: 'implement', reviewFile: `${dir()}/api.md` })

  // ---- tests ----
  if (tested) {
    phase('Test')
    if (!s.tests) {
      const wt = await run('write-tests', 'test-writer', writeTestsPrompt(null), WRITE_TESTS, 'Test')
      out.evidence.compile = { by: 'test-writer', ...wt.compileGate }
      s.tests = true
    }
    let report = null
    if (!(s.testReport && plan.testReportResult === 'pass')) {
      if (s.testReport && plan.testReportResult !== 'none') report = { result: plan.testReportResult, fromDisk: true }
      else report = await runTests()
      while (report.result !== 'pass') {
        if (out.fixRounds >= MAX_FIX_ROUNDS)
          throw stop('escalate', { reason: `tests still failing after ${MAX_FIX_ROUNDS} fix rounds`,
                                   escalation: fixLoopEscalation(report) })
        const c = await agent(classifyPrompt(), { agentType: role('lead'), schema: CLASSIFY,
                                                  label: `classify ${KEY}`, phase: 'Test' })
        if (!c) throw stop('blocked', { reason: 'classify: agent died' })
        if (c.cause === 'environment') throw stop('blocked', { reason: `run-tests environment: ${c.rationale}` })
        if (c.cause === 'unclear') throw stop('escalate', { reason: 'test failure cause unclear', escalation: classifyEscalation(c) })
        out.fixRounds += 1
        if (c.cause === 'product-bug') {
          const impl = await run('implement', 'implementer', implementPrompt(c), IMPLEMENT, 'Test')
          out.evidence.build = { by: 'implementer', ...impl.buildGate }
        } else {
          const wt = await run('write-tests', 'test-writer', writeTestsPrompt(c), WRITE_TESTS, 'Test')
          out.evidence.compile = { by: 'test-writer', ...wt.compileGate }
        }
        report = await runTests()
      }
    }
  }

  // ---- deliver ----
  phase('Deliver')
  const d = await clerk('deliver', { path: out.path })
  if (!d) throw stop('blocked', { reason: 'deliver: backlog deliver failed' })
  return { ...out, outcome: 'delivered', stage: 'deliver' }

} catch (e) {
  if (!e || !e[STOP]) throw e
  const { outcome, reason, escalation, reviewFile } = e
  if (!out.heldClaim) return { ...out, outcome, reason, escalation, stage: '' }
  if (outcome === 'blocked') {
    await clerk('block', { reason })
    return { ...out, outcome, reason, stage: null }      // stage left as the stopping stage recorded it
  }
  const stage = outcome === 'escalate' ? 'escalated' : e.stage
  await clerk('stage', { stage })
  return { ...out, outcome, reason, escalation, reviewFile, stage }
}

async function runTests() {
  const r = await agent(runTestsPrompt(), { agentType: role('test-runner'), schema: RUN_TESTS,
                                            label: `run-tests ${KEY}`, phase: 'Test' })
  out.stagesRun.push('run-tests')
  if (!r) throw stop('blocked', { reason: 'run-tests: agent died' })
  out.evidence.tests = { by: 'test-runner', result: r.result, runs: r.runs }
  return r
}
```

Notes on the script:

- `planPrompt`, `researchPrompt`, `explorePrompt`, `specPrompt`,
  `implementPrompt`, `writeTestsPrompt`, `runTestsPrompt`, `classifyPrompt`,
  `reviewPrompt`, `revisePrompt`, `clerkPrompt`, `fixLoopEscalation`,
  `classifyEscalation` are plain string builders. Each prompt states: the
  key, the handle, the work directory, the stage name to record, the slot
  paths to read (from the plan's `work --json` result, which the prompt tells
  the agent to re-read with `anthill backlog work <KEY> --json`), and for fix
  rounds the lead's `instructions`. No prompt restates a role contract.
- The implementer prompt never contains a test command or a recipe name
  (F-TL-F05); the test-writer prompt never names implementation files beyond
  what `api.md` lists.
- Function declarations are hoisted, so `runTests` may sit after the main
  block. The script uses no `Date`, `Math.random` or filesystem API.
- `out.evidence.build` / `.compile` are absent when the slot was filled by an
  earlier launch; the deliverer reads them from `api.md` / `tests.md`, which
  are the durable source.

### 3.12 The plan stage contract (lead)

The plan prompt instructs, in order:

1. `anthill backlog work <KEY> --init --json` — creates the work directory,
   prints item status, stage, claimant, `verify` and slot state.
2. Claim:
   - status `triaged` → `anthill backlog claim <KEY> --by task-loop:<KEY>`
     (plus `--force` when the args say so); `claimed: true`.
   - status `in-progress` and `claimed-by` equals the handle → no claim
     (a relaunch); `claimed: true`.
   - status `in-progress` claimed by another handle, `blocked`,
     `validation`, `new`, `parked` or terminal → `status: not-ours`,
     `claimed: false`, reason naming the status and claimant; nothing else.
   - claim fails with exit 5 or 6 → `status: not-ours` with the CLI message.
3. `anthill backlog stage <KEY> plan --by task-loop:<KEY>` — only when the
   recorded stage is empty or `plan`; a recorded `research-review`,
   `spec-review` or other stage is left in place so the script can read it
   (F-TL-G01, G03). The plan agent reports the stage it read, before any write.
4. Copy each `slots.<name>.filled` boolean and `slots.test-report.result`
   from the JSON into the schema — copied, never inferred (F-TL-I06).
5. Read the item (`anthill backlog show <KEY>`), `instructions.md` when
   filled, and `.anthill/task-loop/bindings.md`; classify the test modes
   (F-TL-T01); list in `missingRecipes` each tested mode bindings has no
   recipe for; set `needsResearch` when the item states open questions that
   no slot answers.

---

## 4. Role agents (plugin `agents/`)

### 4.1 Common frame

- **F-TL-A01** Each role is one file `anthill-claude/agents/<role>.md` with
  frontmatter `name`, `description`, `model`, `effort`, `tools`, `skills`
  and a body that is the role prompt. The workflow references it as
  `anthill-claude:<role>`.
- **F-TL-A02** Every role prompt opens with the common frame:
  - You are one stage of the Anthill task loop for one backlog item. Your
    prompt gives the key, the handle `task-loop:<KEY>`, the work directory
    and the stage name.
  - First command: `anthill backlog stage <KEY> <stage> --by task-loop:<KEY>`
    (lead at plan: see §3.12).
  - Read inputs through `anthill backlog work <KEY> --json`: use each slot's
    `path`; never open `*.attach` files.
  - Write only the files your contract names. Never run any `anthill backlog`
    verb except `stage` and those your contract names.
  - Never contact the user, never spawn agents, never launch workflows.
  - Return only the structured result. `blocked` with a reason when you
    cannot proceed; `escalate` with the full escalation body (question,
    context, options with trade-offs, recommendation) when a decision is
    beyond your authority.
- **F-TL-A03** Tool lists use tool names. Whether a plugin agent's `tools`
  field honours Bash command patterns (`Bash(anthill *)`) is verified in
  wave 1; where it does not, the restriction stands in the prompt.

### 4.2 Roles

| Role | Model | Effort | Tools | Skills | Writes |
|---|---|---|---|---|---|
| `lead` | sonnet | medium | Read, Glob, Grep, Write, Bash | — | `spec.md` (brief only) |
| `researcher` | opus | high | Read, Glob, Grep, Write, Bash, WebFetch, WebSearch | — | `research.md` |
| `explorer` | haiku | low | Read, Glob, Grep, Write, Bash | `anthill-claude:worker-explore` | `context.md` |
| `spec-writer` | opus | high | Read, Glob, Grep, Write, Bash | — | `spec.md` (full) |
| `reviewer` | opus | high | Read, Glob, Grep, Bash | — | nothing |
| `implementer` | sonnet | medium | Read, Glob, Grep, Edit, Write, Bash | — | code, `api.md` |
| `test-writer` | sonnet | medium | Read, Glob, Grep, Edit, Write, Bash | — | test files, `tests.md` |
| `test-runner` | haiku | low | Read, Glob, Grep, Write, Bash | — | `test-report.md` |
| `deliverer` | haiku | low | Read, Write, Bash | — | `evidence.md` |

Model tiers: smart = `opus`, mid = `sonnet`, cheap = `haiku`.

**lead** — the loop's judgement.
- Plan: §3.12. Brief spec: write `spec.md` at depth `brief` (F-TL-W14,
  10–30 lines) from the item, `instructions.md` and `context.md`.
  Classify: read `test-report.md`, `spec.md`, `api.md`, `tests.md` and the
  test files named in `tests.md`; return the cause and instructions for the
  fixing role, stated as what is wrong against the spec, not as code.
- Allowed evidence: CLI output it relays.
- Must not: edit code or tests, run builds or tests, deliver, block, close.

**researcher** — answers open questions.
- Reads the item, `instructions.md`, `requirements.md`; investigates code,
  docs and the web; writes `research.md` (F-TL-W12) with evidence per
  finding.
- Must not: edit tracked files, decide product questions (it recommends).

**explorer** — the codebase fact report, under the `worker-explore`
contract (`anthill-claude/skills/worker-explore/SKILL.md:12-43`), preloaded.
- Its prompt is an explore brief in the shape the `explore` skill prescribes
  (`anthill-claude/skills/explore/SKILL.md:12-35`): repo and stack, the task
  (the item and `spec.md` when filled, else `requirements.md`), a numbered
  list of what to find, a 900-word cap — plus a `REPORT TO <dir>/context.md`
  line.
- It writes its report to `context.md` through the `REPORT TO` clause that
  wave 1 adds to `worker-explore` (§7.2): the one file an explorer may write
  (open question Q2 records the alternative). Its tools exclude Edit.
- Must not: recommend, edit any other file.

**spec-writer** — the full spec.
- Reads `requirements.md`, `research.md`, `context.md`, `instructions.md`,
  the item; writes `spec.md` at depth `full` (F-TL-W14, F-TL-W15). Every
  claim about existing code carries a file:line reference.
- Must not: edit code, decide questions `requirements.md` leaves open
  (escalate instead).

**reviewer** — the `agent` gate.
- Reads the gated file, the item, `requirements.md`, `instructions.md`;
  checks completeness against the item's acceptance, internal consistency,
  claims about code (spot-checks file:line references), and for a spec,
  F-TL-W15. Returns `pass`, `revise` with concrete findings, or `escalate`
  when the output rests on an undecided product question.
- Must not: edit any file.

**implementer** — the change.
- Reads `spec.md` and `context.md` (and, in a fix round, the lead's
  instructions and the failure excerpts in its prompt); implements; runs the
  build gate from bindings until it passes; commits path-scoped with the key
  in the message, per the branch policy in bindings; writes `api.md`
  (F-TL-W16) last.
- Allowed evidence: the build gate (command, exit code). Nothing else.
- Must not: create, edit or delete test files or fixtures; run any test
  suite, test recipe or test runner; claim tests pass; deliver.

**test-writer** — the tests.
- Reads `spec.md` (its `## Tests` and `## Acceptance`), `api.md`, the item's
  `verify` and `## Acceptance`, the test recipes in bindings, and existing
  tests for conventions. Writes test cases derived from the spec and
  acceptance, not from the implementation; runs the compile gate for tests
  from bindings; commits path-scoped; writes `tests.md` (F-TL-W17).
- Allowed evidence: the tests compile.
- Must not: read implementation files beyond the signatures `api.md` lists
  (it may open a file `api.md` names to confirm a signature, never to derive
  expected behaviour); run the tests; edit implementation files.

**test-runner** — the run.
- Reads `tests.md` `## Recipe` and the recipes in bindings; takes any lease
  the recipe names, per `.anthill/resources.md`; runs each recipe; releases
  the lease; writes `test-report.md` (F-TL-W18).
- Allowed evidence: the runs' commands, exit codes, counts, output.
- Must not: edit, create or delete any tracked file; retry a failing test
  to get a pass; diagnose or fix.

**deliverer** — the bookkeeper for every terminal backlog write.
- `deliver`: write `evidence.md` (F-TL-W19) by copying the `## Build gate`
  section of `api.md`, and on the tested path `## Compile gate` of
  `tests.md` and the `Result` line plus `## Runs` of `test-report.md`; then
  `anthill backlog deliver <KEY> --by task-loop:<KEY> --evidence "<path>: <one line: build exit, tests result>" --evidence-file <dir>/evidence.md`.
  Refuse (`ok: false`) when the tested path's report does not say
  `Result: pass`.
- `block`: `anthill backlog block <KEY> "<reason>"`.
- `stage`: `anthill backlog stage <KEY> <stage> --by task-loop:<KEY>`.
- Must not: write any claim of its own into `evidence.md`, run builds or
  tests, close or release.

---

## 5. CLI changes (`anthill-cli`)

### 5.1 The `stage` field

- **F-TL-C01** Item frontmatter gains `stage`, an enum:
  `plan`, `research`, `research-review`, `explore`, `spec`, `spec-review`,
  `implement`, `write-tests`, `run-tests`, `deliver`, `escalated`; absent
  when empty.
- **F-TL-C02** `Stage string \`yaml:"stage,omitempty"\`` is placed right
  after `Status` in `Item` (`anthill-cli/internal/backlog/item.go:20`), so it
  serialises next to `status`.
- **F-TL-C03** `stage` is written only by the `stage` verb and cleared only
  by the transitions in §5.5. `set stage=…` is refused with exit 3, beside
  the existing `status` / `dispatch` refusals
  (`anthill-cli/internal/cli/backlog.go:207-214`); `stage` is not added to
  `settableKeys` (`anthill-cli/internal/backlog/enums.go:86-90`).
- **F-TL-C04** The enum values join the enum maps
  (`anthill-cli/internal/backlog/enums.go:38-61`) and are checked by
  `validateForPersist` (`anthill-cli/internal/backlog/validate.go:27`) and
  the `enum` rule.

### 5.2 `anthill backlog stage <KEY> <stage>`

```
anthill backlog stage <id> <stage> [--by h] [--force]
anthill backlog stage <id> --clear [--by h] [--force]
```

- Guard: status `in-progress` (exit 6 otherwise). Caller
  (`ResolveActor(by)`) must equal `claimed-by` unless `--force` — the same
  claimant rule as `deliver` (`anthill-cli/internal/backlog/transitions.go:187-194`).
- Sets or clears `stage`; appends a Log line `stage <value> by <actor>`
  (`--clear` logs `stage cleared`); creates the work directory (F-TL-W04).
- Unknown stage → exit 3. Setting the current value again is a no-op with
  exit 0 and no Log line.
- `--json` → the item view, like other transitions (`emitTransition`,
  `anthill-cli/internal/cli/backlog.go:60`).

### 5.3 `anthill backlog attach <KEY> <slot> <path>`

```
anthill backlog attach <id> <slot> <path> [--replace]
anthill backlog attach <id> <slot> --detach
```

- Attachable slots: `instructions`, `requirements`, `research`, `context`,
  `spec` (exit 3 for `api`, `tests`, `test-report`: those are produced only
  by loop roles, F-TL-I05).
- `<path>` resolves relative to the CWD, must exist, must be a regular file
  inside the installation root (`resolveRoot`,
  `anthill-cli/internal/cli/app.go:32-55`); exit 4 when missing, exit 3 when
  outside the root. Stored root-relative with forward slashes (F-TL-W20).
- `<slot>.md` already present → exit 5 unless `--replace`, which moves it to
  `history/` first (F-TL-W05). An existing `<slot>.attach` is overwritten.
- `--detach` removes `<slot>.attach` (exit 4 when absent).
- Item status: any non-terminal (exit 6 on done / discarded). No claimant
  check: attaching is the controller's preparation before launch.
- Appends a Log line `attach <slot> <path>`.

### 5.4 `anthill backlog work <KEY> [--json]`

```
anthill backlog work <id> [--init] [--clear <slot>]… [--json]
```

- Read-only by default. `--init` creates the work directory (and the
  `work/.gitignore`, F-TL-W02). `--clear <slot>` (repeatable) moves the
  slot's `.md` (or `.attach`) to `history/<slot>.<n>.md` (`<n>` = next free
  integer) and appends a Log line `work --clear <slot>`; refused (exit 6) on
  terminal items.
- `--json` output, the machine-readable source the plan stage relays:

```json
{
  "id": "ANT-11",
  "status": "in-progress",
  "stage": "spec-review",
  "claimed-by": "task-loop:ANT-11",
  "verify": "go test ./...",
  "dir": ".anthill/backlog/work/ANT-11",
  "exists": true,
  "slots": {
    "instructions": { "filled": true,  "kind": "file",     "path": ".anthill/backlog/work/ANT-11/instructions.md" },
    "requirements": { "filled": false, "kind": "empty",    "path": "" },
    "research":     { "filled": false, "kind": "empty",    "path": "" },
    "context":      { "filled": true,  "kind": "file",     "path": ".anthill/backlog/work/ANT-11/context.md" },
    "spec":         { "filled": true,  "kind": "attached", "path": "anthill-claude/docs/specs/spec-task-loop.md" },
    "api":          { "filled": false, "kind": "empty",    "path": "" },
    "tests":        { "filled": false, "kind": "empty",    "path": "" },
    "test-report":  { "filled": false, "kind": "empty",    "path": "", "result": "none" }
  },
  "problems": []
}
```

- Every slot key is always present. `kind`: `empty` | `file` | `attached` |
  `broken` (attachment target missing; `filled: false`) | `conflict` (both
  `.md` and `.attach`; `filled: false`). Each `broken` / `conflict` slot adds
  a line to `problems`.
- A `.md` file of zero bytes or whitespace only is `empty`.
- `test-report.result` parses the first line matching `^Result:\s*(pass|fail|error)\s*$`
  in `test-report.md`; absent or unparseable → `unknown`; empty slot →
  `none`. The plan schema maps `unknown` to `error`.
- Paths are root-relative, forward slashes.
- Human output: one line per slot `<slot> <kind> <path>`, then stage.
- Exit 4 when the item does not exist; `work` on a terminal item still
  reads (exit 0).

### 5.5 Stage and the existing transitions

| Verb | Effect on `stage` | Effect on the work directory |
|---|---|---|
| `claim` (`transitions.go:135-171`) | unchanged | none |
| `deliver` (`:183-201`) | unchanged (the loop sets `deliver` first) | none |
| `block` (`:204-211`) | unchanged — shows where the run stopped | none |
| `unblock` (`:215-228`) | unchanged | none |
| `unblock --release` | cleared, with the claim (`clearClaim`, `:230-232`) | none |
| `release` (`:235-244`) | cleared, with the claim | none |
| `close --done` (`:342-356`) | cleared | none |
| `close --reject` (`:357-366`) | unchanged | none (the controller clears slots to redo, §6.1) |
| `close --discard` / `--remove` | cleared / file deleted | none |
| `park` / `unpark` | not reachable with a stage (park needs `triaged` / `new`) | none |

`clearClaim` gains `it.Stage = ""` so every claim-dropping path clears the
stage in one place.

### 5.6 Display and validation

- **show**: `stage` joins `FieldNames` right after `status`
  (`anthill-cli/internal/backlog/ops.go:105-110`), the `Field` getter
  (`ops.go:38`) and the `itemView` JSON struct
  (`anthill-cli/internal/cli/output.go:15-44`); `printItemDetail`
  (`output.go:132`) then prints it when set.
- **list**: `--stage <value>` filter joins `listFilterKeys`
  (`anthill-cli/internal/cli/backlog_list.go:19-22`); `--fields …,stage`
  works through `FieldNames`. Default columns
  (`output.go:161`) are unchanged.
- **TUI Now mode**: the status cell of an `in-progress` row shows the stage
  when set (`implement` instead of `in-progress`), in `Row`
  (`anthill-cli/internal/tui/nowmode.go:146-152`); widths unchanged
  (stage values fit `nowStatusW` or truncate).
- **validate** gains:
  - `stage-coherence` — `stage` set while status is not `in-progress`,
    `blocked` or `validation`.
  - `work-orphan` (warning) — `work/<dir>` whose name resolves to no item.
  - `slot-conflict` — a slot with both `.md` and `.attach`.
  - `attach-target` — an `.attach` whose target is missing.
  - the existing `unknown-key` strict decode
    (`anthill-cli/internal/backlog/validate.go:218-222`) accepts `stage`
    through the struct field.

### 5.7 Reserved directory

`Workstreams()` lists every non-reserved subdirectory of
`.anthill/backlog/` as a workstream
(`anthill-cli/internal/backlog/store.go:73-86`); `reservedDir`
(`store.go:62-66`) reserves `intake`, `done`, `discarded`
(`anthill-cli/internal/backlog/enums.go:33-35`). A `WorkDir = "work"`
constant joins them, so `work/` is never a workstream, never walked for
items (`itemDirs`, `store.go:288-301`) and never reported as `stray-file`.

### 5.8 Schema version

- `CurrentSchema` becomes `4` (`anthill-cli/internal/backlog/schema.go:17`);
  `ErrNeedsMigration`'s message names the current schema from the constant
  (`anthill-cli/internal/backlog/validate.go:21`).
- A tree stamped with a schema newer than `CurrentSchema` is refused by
  every verb with exit 6 `backlog schema <n> is newer than this anthill
  (schema <CurrentSchema>); upgrade anthill`; `migrate` refuses it too.
- The scaffold template stamps `schema: 4`
  (`anthill-fw/.anthill/backlog/workstreams.md:2`, re-vendored to
  `anthill-cli/internal/bootstrap/template/.anthill/backlog/workstreams.md:2`).

### 5.9 Migration (v3 → v4)

This is the one section that describes a transition between schema
versions.

- `anthill backlog migrate` gains a third idempotent pass after v2 → v3
  (`Store.Migrate`, `anthill-cli/internal/backlog/migrate.go:78`): when `.anthill/backlog/work/`
  exists and holds `*.md` files directly (a workstream named `work`), it
  refuses with exit 6 and tells the user to rename that workstream
  (`set workstream=` per item) first. Otherwise it stamps `schema: 4`. No
  item file changes: `stage` is optional and absent on every existing item.
- A CLI on schema 3 reads a schema-4 tree as needing migration
  (`NeedsMigration`, `schema.go:102-115`, compares for equality) and refuses
  until upgraded. Its `migrate` would re-stamp `schema: 3`; consumers must
  not run an older CLI's `migrate` on a migrated tree. The changelog states
  this.
- Consumer action: upgrade the CLI, `anthill backlog migrate`, `anthill sync`,
  install or update the `anthill-claude` plugin (≥ 0.8.0), derive
  `.anthill/task-loop/bindings.md`.
- `docs/BACKLOG_V2_SPEC.md` is updated: §1.1 (row `stage`), §1.3 (`work/`),
  §2 (stage interplay table, §5.5), §6.2 (`--stage`), §6.5 (`stage`,
  `attach`, `work`), §6.6 (rules), §9 (v3 → v4).

### 5.10 Tests (`anthill-cli/test/`)

New e2e files in the harness style of `test/harness_test.go:99-133`:
`backlog_stage_test.go` (guards, claimant check, Log line, `--clear`,
`set stage=` refused, clearing on release / unblock --release / close --done),
`backlog_attach_test.go` (attachable slots, outside-root path, `--replace`
moving to history, `--detach`), `backlog_work_test.go` (JSON shape with every
slot key, `kind` values, `result` parsing, `--init` writing `.gitignore`,
`--clear` history numbering), additions to `backlog_migrate_test.go`
(v3 → v4 stamp, `work` workstream refusal, newer-schema refusal),
`validate_test.go` (four new rules), `internal/tui/nowmode_test.go` (stage
in the status cell).

---

## 6. Framework changes (`anthill-fw`)

### 6.1 The `delegate` skill

New file `anthill-fw/.claude/skills/delegate/SKILL.md`. Frontmatter
description: "Hand ONE backlog item's build work to the task loop — the
`anthill-claude:task-loop` workflow — and handle its outcome. Use from the
main session (supervisor or interactive) whenever an item is to be
researched, specified or built by agents. Requires the anthill-claude
plugin." Full contract:

**Who and where.** The main session only: the Workflow tool does not exist
in subagents. The invoking session is the run's controller. Invoking
`delegate` for an item is the authorization to launch the workflow for it.

**1. Preconditions on the item.**
- It exists and is `triaged` (an untriaged item: run `triage` on it first;
  `claim` refuses `new` items).
- `## Acceptance` is filled and `verify` is set (a real test, `build`, or
  `none` — it decides the path, and only triage or the user sets it). Missing
  → fill them through triage before launching; never launch without.
- Not `in-progress` under another claimant, not `blocked` (unblock first),
  not in `validation`.
- Ready, or the user's mission is the greenlight (then `force: true`).
- `.anthill/task-loop/bindings.md` exists and has a recipe for every tested
  mode the item's `verify` names.

**2. Prepare the work directory.**
- `anthill backlog work <KEY> --init`.
- Settled requirements from an interactive session → write
  `requirements.md` (F-TL-W11).
- An existing spec or investigation →
  `anthill backlog attach <KEY> spec|research|context <path>`.
- A one-paragraph steer → write `instructions.md` (F-TL-W10).

**3. Choose a preset.**

| Situation | Preset |
|---|---|
| Spec written or attached; or a small change with settled intent | `build` |
| Requirements settled, design not | `spec` |
| Open questions to discuss first | `research` |
| The user asked for an unattended end-to-end run | `full` |

Gate overrides only when the user asked or granted it (e.g. `gates.spec:
'agent'` on `build` to have a brief spec reviewed).

**4. Launch.** Call the Workflow tool with name `anthill-claude:task-loop`
and `args: { key, preset, …overrides }` as a JSON object. Record the run on
the task board row with the key. One launch per item; several items may run
concurrently only on separate checkouts or when their territories do not
overlap (stages on one checkout share it).

**5. Handle the outcome** (one completion notification per run):

- `delivered` — `anthill backlog show <KEY>`; verify `## Evidence` against
  `## Acceptance` and `verify`. On the tested path the evidence must contain
  the test-runner's `Test results` section with `Result: pass`; evidence
  that only the implementer produced does not close a tested item. Then
  `close --done`, or `close --reject "<what is missing>"`, then clear the
  slots to redo (`anthill backlog work <KEY> --clear test-report` …), write
  the reason into `instructions.md`, and relaunch `build`.
- `review` — read `reviewFile`. Summarise it to the user with a
  recommendation, pointing at the file. Apply the user's changes to the
  file. Relaunch (typically `build` after a spec review, `spec` after a
  research review) on the user's say-so, or on the controller's own
  authority when the agenda records that the user granted it for that gate.
- `blocked` — read `reason`. `heldClaim: false` → the item was not the
  loop's to touch; resolve the conflict. Otherwise the item is blocked:
  diagnose (resource health per bindings, a missing recipe), fix,
  `anthill backlog unblock <KEY>`, relaunch; or report to the user.
- `escalate` — persist the escalation body with the `escalate` skill
  (record file, `block`), decide within the controller's authority or route
  it to the user with the recommendation; on the answer apply it (write it
  to `instructions.md`, edit `spec.md`, clear slots as needed),
  `unblock`, relaunch.

**6. Never.** Hand-write an implementation brief for an item the loop can
carry; edit `api.md`, `tests.md` or `test-report.md`; deliver on the loop's
behalf; relaunch past an escalate gate without the user's say-so or a
recorded grant.

**Trivial path rule** (stated in the skill): an item whose `verify` calls
for no tests runs implement → deliver with the build gate as evidence; the
controller does not waive testing for an item whose `verify` calls for
tests, and no launch argument can.

### 6.2 Supervisor skill edits (`anthill-fw/.claude/skills/supervisor/SKILL.md`)

- **Spawning rule 4** (`:136-140`) becomes: build work on a backlog item goes
  through the `delegate` skill (the task loop), never a hand-written
  implementation brief. Hand-written briefs carry roles the loop does not:
  `investigate`, `docs`, `spec`, and the exceptions in §6.3. State evidence
  by role: the implementer's evidence is the build gate and the API summary;
  test evidence comes only from the runner. State the trivial path.
- **Spawning rule 5** (`:141-144`) gains: a spec the supervisor has written
  for a multi-wave build names, per wave, its implementation files, the
  tests that cover them and whether the wave is on the trivial path — never a
  per-wave "run these tests" done check for the implementer.
- **Backlog items** (`:171-181`) gains: an item carried by the loop is
  claimed by `task-loop:<KEY>`; the outcome handling is `delegate`'s.
- **Delegation gate** section (`:148-169`) gains the `ROLE` line
  description and the rejection cases of §6.3.

### 6.3 Delegation gate ROLE check

The prompt hook (`anthill-fw/.claude/skills/supervisor/SKILL.md:7-73`) gains,
after the relatedness rule:

```
Every Agent brief carries a ROLE line, one of: implement, write-tests,
run-tests, docs, investigate, spec, or "implement (trivial path: <reason>)".
SendMessage calls carry none.

Also answer {"ok": false, "reason": "..."} when:
3. An Agent brief has no ROLE line.
4. A ROLE implement brief asks the worker to write, extend or edit tests,
   fixtures or test scenes, or to run tests, suites or test fixtures.
5. A ROLE write-tests brief asks the worker to run the tests.
6. A ROLE run-tests brief asks the worker to edit, create or delete files
   other than its report.
7. A brief claims the trivial path while its GOAL describes new behaviour,
   or while it quotes validation instructions that call for tests.
The reason names the ROLE and the offending instruction, and ends with:
"Split the work by role: one brief per role, or delegate the item to the
task loop (delegate skill)."
```

- A building or compiling step is not a test run (an implement brief may
  run the build gate).
- Workflow-spawned agents do not pass through this hook (the hook matches
  `Agent|SendMessage` only, `:9`); the loop enforces roles by construction.
  Whether a workflow's agents trigger `PreToolUse` on `Agent` at all is
  checked in wave 1; if they do, the loop's prompts carry `ROLE` lines too.

### 6.4 Brief template (`anthill-fw/.anthill/supervisor/brief-template.md`)

A `ROLE` section after `GOAL` (`:10-14`):

```
ROLE
<one of: implement | write-tests | run-tests | docs | investigate | spec,
or "implement (trivial path: <reason>)". One role per worker. implement:
writes the change; evidence = build gate + API summary; writes and runs no
tests. write-tests: writes tests from the spec / validation instructions;
evidence = they compile; runs nothing. run-tests: runs the named suites and
reports; changes no tracked file. Backlog items with build work go to the
task loop (delegate skill), not to a hand-written brief.>
```

### 6.5 Supervisor bindings template — evidence by role

`anthill-fw/.anthill/supervisor/bindings.md` "Evidence requirements"
(`:20-27`) becomes:

```
## Evidence requirements

Each kind of evidence is produced by one role; a role's own claim outside
its kind is not evidence.
- Build gate (<build/compile command> exit 0): the implementer.
- API summary (signatures, behaviour, edge cases): the implementer.
- Tests compile: the test writer.
- Tests pass (output, counts, exit code): the test runner only. "Tests pass"
  is never the implementer's done check.
- <Deliverable class A>: <named artifact / render / count> — <role>.
- Backlog items: `## Acceptance` met and `verify` passing, delivered under
  `## Evidence`; for an item whose `verify` calls for tests, the pass
  evidence is the runner's report (task loop: `evidence.md` section
  "Test results").
```

### 6.6 `.anthill/task-loop/bindings.md` template

New file `anthill-fw/.anthill/task-loop/bindings.md`, created in consumers by
`anthill sync`'s create-if-absent pass
(`anthill-cli/internal/bootstrap/sync.go:28-50`) and by `anthill init`.
Template content:

```
# Task-loop bindings — <YOUR PROJECT>

> PROJECT-SPECIFIC TIER — TEMPLATE. Read by the task loop's lead, implementer,
> test-writer and test-runner roles (anthill-claude plugin). Derive every
> value with the user. Delete this quote block once done.

## Build gate
Command: <e.g. go build ./... && go vet ./...>
Run by: the implementer, after every change, until exit 0. Evidence: command,
exit code, last lines.

## Test compile gate
Command: <e.g. go vet ./... ; dotnet build Tests.csproj>
Run by: the test writer. Evidence: command, exit code.

## Test recipes
One section per test mode the project uses. Modes without a section are not
available: an item whose verify needs one is blocked at plan.

### unit
Command: <e.g. go test ./... -run <pattern>>
Arguments: <how the test writer names the cases to run>
Lease: <none | resource name from .anthill/resources.md>

### http
Setup: <start the server: command, readiness check>
Command: <e.g. curl … | a scripted request file runner>
Teardown: <stop command>
Lease: <…>

### unity-play
Command: <e.g. nodev test playmode --filter <pattern>>
Lease: <Unity Editor — per .anthill/resources.md>

### ui-flow
Command: <e.g. playwright test <spec>>
Lease: <…>

## Exclusive-resource leases
Stages that use a resource take its lease per .anthill/resources.md and
release it when done; on one resource, stages run serially. A lease that
cannot be taken within <N min> → the stage returns blocked (environment).

## Branch and commit policy
<e.g. work branch task-loop/<KEY>, path-scoped commits tagged with the key,
no push | commit to main>

## Evidence by role
- Build gate — implementer. API summary — implementer.
- Tests compile — test writer.
- Tests pass — test runner only (test-report.md). The deliverer copies these
  sections into evidence.md and adds nothing.
```

### 6.7 Other framework files

- `anthill-fw/.anthill/backlog/bindings.md`: commands block (`:21-43`) gains
  `stage`, `attach`, `work`; the schema table (`:57-76`) gains the `stage`
  row; a "Work directory" paragraph names `.anthill/backlog/work/<KEY>/`.
- `anthill-fw/.anthill/backlog/workstreams.md:2`: `schema: 4`.
- `anthill-fw/CHANGELOG.md`: the release entry with the consumer action
  (§5.9).
- `anthill-fw/INSTALLATION.md`: the task loop requires the
  `anthill-claude` plugin; derive `.anthill/task-loop/bindings.md`.

---

## 7. Plugin changes (`anthill-claude`)

### 7.1 Files

Add:
- `workflows/task-loop.js` — §3.11.
- `agents/lead.md`, `researcher.md`, `explorer.md`, `spec-writer.md`,
  `reviewer.md`, `implementer.md`, `test-writer.md`, `test-runner.md`,
  `deliverer.md` — §4.
- `tests/task-loop.spec.mjs` — loads `workflows/task-loop.js` as text,
  strips the `export const meta` line, and runs the body in a stub harness
  (`agent`, `phase`, `log`, `args` injected) with scripted agent returns, to
  check control flow: preset resolution, slot skipping, trivial path, each
  gate mode, fix-loop bounds and classification routing, hard stops with and
  without the claim, and the return shape. Run by `node --test tests/`
  (`anthill-claude/tests/index.js:1-10`).
- `tests/agents.spec.mjs` — every `agents/*.md` parses, has the §4.2 model
  and tools, and its body contains the common frame (F-TL-A02).

Modify:
- `skills/worker-explore/SKILL.md` — §7.2.
- `.claude-plugin/plugin.json` (`:3-4`) — `version`; description appends
  "the task-loop workflow and its role agents".
- `README.md` — a `task-loop` feature section.
- `CHANGELOG.md`.

### 7.2 `worker-explore` report path

`worker-explore`'s read-only rule
(`anthill-claude/skills/worker-explore/SKILL.md:17-18`) gains one
exception: when the brief carries a line `REPORT TO <path>`, the explorer
writes its report to that one path, in the report format, and returns the
same text; it writes no other file. Briefs from the `explore` skill carry no
such line and are unaffected.

### 7.3 Now pane stage display

The Now pane's `Item` type (`anthill-claude/hooks/features/now-pane/model.ts:11-38`)
gains `stage?: string`; `toRow` (`model.ts:111-136`) carries `stage`; the row
renders `in-progress · <stage>` when set. `list --active --json` carries the
field once the CLI has it (§5.6). Tests: `tests/now-pane-model.spec.mjs`
gains a row-with-stage case.

---

## 8. Implementation waves

Each wave lands on a branch in its repo, path-scoped commits tagged ANT-11.

**Wave 1 — P4 probe slice (`anthill-claude`).** Validates the platform
facts the rest depends on, with no CLI dependency.
- Files: `agents/explorer.md` (§4.2), `skills/worker-explore/SKILL.md`
  (§7.2), `workflows/task-loop.js` at v0: resolves `args` (§3.11
  `resolveArgs`), runs one `agent({agentType: 'anthill-claude:explorer',
  schema: STAGE})` on `args.key` with `REPORT TO
  .anthill/backlog/work/<KEY>/context.md` (the explorer reads the item with
  `anthill backlog show`), and returns `{outcome: 'review', stage:
  'explore', probe: {args, agentModel, preloadedSkills}}` where the agent
  reports its model id and preloaded skills in two extra schema fields.
  `plugin.json` 0.7.0, CHANGELOG. Release 0.7.0 (`release-plugin` skill).
- Verify (fresh session after plugin update): (V1) a throwaway local skill
  in a scratch installation that instructs "call the Workflow tool with name
  `anthill-claude:task-loop` and args `{key: '<KEY>'}`" launches it and the
  args arrive intact; (V2) the result shows the agent ran as the plugin
  explorer with model haiku and `worker-explore` preloaded, and
  `context.md` exists; (V3) two launches with different keys run
  concurrently. Also record: the exact launch name form; whether `tools:
  Bash(anthill *)` patterns are honoured (F-TL-A03); whether workflow agents
  trigger the supervisor's `PreToolUse` hook (§6.3). Findings go into this
  spec as an amendment before wave 2 starts. If V1 or V2 fails, stop and
  escalate: the fallback is shipping the workflow and agents through the
  framework template with a sync extension (design D4, alternative).

**Wave 2 — CLI stage field and work directory (`anthill-cli`).**
- Files: `internal/backlog/item.go`, `enums.go`, `store.go`, `ops.go`,
  `schema.go`, `validate.go`, `migrate.go`, `transitions.go` (clearClaim,
  close), new `internal/backlog/work.go` (slot resolution, history moves,
  `.gitignore`), `internal/cli/backlog.go` (register `stage`, `attach`,
  `work`; refuse `set stage=`), `backlog_list.go`, `output.go`,
  `internal/tui/nowmode.go`, the tests of §5.10, `docs/BACKLOG_V2_SPEC.md`,
  `CHANGELOG.md`.
- Delivers §5 in full.
- Verify: `go build ./...`, `go vet ./...`, `go test ./...` exit 0; a
  scratch tree migrated v3 → v4; `anthill backlog work <KEY> --json` on a
  scratch item with one file slot, one attachment and one broken attachment
  prints the §5.4 shape.

**Wave 3 — framework (`anthill-fw`).** Depends on wave 2's verb names.
- Files: `.claude/skills/delegate/SKILL.md` (§6.1),
  `.claude/skills/supervisor/SKILL.md` (§6.2, §6.3),
  `.anthill/supervisor/brief-template.md` (§6.4),
  `.anthill/supervisor/bindings.md` (§6.5),
  `.anthill/task-loop/bindings.md` (§6.6),
  `.anthill/backlog/bindings.md`, `.anthill/backlog/workstreams.md`,
  `INSTALLATION.md`, `CHANGELOG.md` (§6.7).
- Verify: `anthill scaffold --dry-run` against a scratch dir lists
  `.anthill/task-loop/bindings.md`; gate check by hand — three briefs sent
  through the hook prompt text in a scratch supervisor session (implement +
  run tests → rejected naming both; write-tests + run → rejected; a clean
  `ROLE investigate` brief → ok).

**Wave 4 — CLI release (`anthill-cli`).** Re-vendor the embedded template
at wave 3's `anthill-fw` commit, release CLI 0.3.0 (`release` skill), install.
- Verify: `anthill version`; `anthill init` in a scratch dir stamps
  `schema: 4` and creates `.anthill/task-loop/bindings.md`.

**Wave 5 — full workflow and role agents (`anthill-claude`).** Depends on
wave 2 (verbs) and wave 1 (resolution facts).
- Files: `workflows/task-loop.js` (§3.11 in full), the remaining eight
  `agents/*.md`, `tests/task-loop.spec.mjs`, `tests/agents.spec.mjs`, Now
  pane stage (§7.3), `README.md`, `plugin.json` 0.8.0, `CHANGELOG.md`.
  Release 0.8.0.
- Verify: `node --test tests/` exit 0, covering every branch listed in
  §7.1.

**Wave 6 — dogfood (parent installation).** `anthill sync`, `anthill backlog
migrate`, derive `.anthill/task-loop/bindings.md` for the parent (Go build
gate, `go test` unit recipe, `node --test` recipe), then via `delegate`:
(a) one item whose `verify` is `none` or build-only → `delivered`, stages
`plan, explore, spec, implement, deliver`, no tester stage; (b) one item with
a `unit` verify → `delivered` with separate build / compile / test sections
in `## Evidence`; (c) a `spec` preset run → `outcome: review`, stage
`spec-review`, then a `build` relaunch continues from implement; (d) a
relaunch after killing a run mid-implement continues from the first empty
slot.
- Verify: the four outcomes, each item's `## Evidence` and `## Log`, the Now
  pane showing stages during the runs.

---

## 9. Issue 8 acceptance mapping

| Issue 8 acceptance line | Satisfied by |
|---|---|
| A brief that mixes implementation with test writing or test running is rejected by the gate with the reason. | §6.3 (ROLE check cases 3–7), §6.4 (ROLE line); wave 3 verification |
| A backlog item without validation instructions is built by one worker with the build gate as evidence, with no tester stage. | §3.5 (F-TL-T01, T02 trivial path), §3.3 (F-TL-S06, S07 tested path only), §2.2 F-TL-W19 (`Path: trivial`); wave 6 (a) |
| A backlog item with validation instructions cannot be closed on evidence produced by the worker that implemented it. | F-TL-I02, I05; §4.2 implementer / deliverer contracts (deliverer refuses without the runner's pass); §6.1 step 5 (`delegate` close check); §6.2, §6.5 (evidence by role); open question Q3 (CLI guard) |
| The wave workflow runs implement → write-tests → run-tests with a bounded fix loop and reports each stage's evidence separately. | §3.3, §3.7 (F-TL-F01–F05, 2 rounds), §3.10 `evidence` by role, §2.2 F-TL-W19 sections; wave 5 tests, wave 6 (b) |

---

## 10. Open questions

**Q1. Schema bump for `stage`.** Options: (a) schema 4 with a stamp-only
migration (§5.8–5.9): older CLIs refuse the tree instead of reporting
`unknown-key` on every staged item and treating `work/` as a workstream;
(b) stay on schema 3 and add `stage` as an optional field: no consumer
action, but an older CLI misreads `work/` as a workstream and fails strict
validation on staged items. **Recommendation: (a).** This spec is written
for (a).

**Q2. How the explorer writes `context.md`.** Options: (a) a `REPORT TO`
exception in `worker-explore` and Write granted to the explorer, restricted
by prompt to that path (§7.2); (b) the explorer stays strictly read-only and
returns its report in the schema, and a deliverer call writes it to
`context.md` (one extra haiku call per run, report text passes through the
script). **Recommendation: (a)** — one agent, one contract; wave 1 confirms
it. This spec is written for (a).

**Q3. A mechanical close guard.** Options: (a) rely on the `delegate`
close check and the deliverer's refusal (§6.1, §4.2); (b) additionally make
`close --done` refuse (exit 6, `--force` overrides) an item whose work
directory has a filled `tests` slot but no `test-report` with
`Result: pass`. **Recommendation: (b)** as a follow-up after wave 6: it
turns issue 8's third acceptance line into a CLI rule, at the cost of the CLI
reading the work directory on close.

**Q4. Work directory after close.** Options: (a) keep it until removed by
hand; (b) `anthill backlog prune` also removes work directories of terminal
items older than its `--older-than`; (c) delete on `close --done`.
**Recommendation: (b)**, follow-up item; until then (a).

**Q5. Fix rounds across relaunches.** Options: (a) count per launch (this
spec: a relaunch after a fix-loop escalation gets 2 more rounds); (b) persist
the count in the work directory. **Recommendation: (a)** — a relaunch is the
controller's explicit decision after reading the escalation.

**Q6. Where a granted gate authority is recorded.** The design lets the
controller pass an `escalate` gate "on its own authority where the user has
granted it". Options: (a) a directive line in `.anthill/supervisor/agenda.md`
("task-loop: supervisor may approve spec gates for ANT-…/for this mission");
(b) a launch argument; (c) the decisions log. **Recommendation: (a)** —
the agenda is where user intent lives; a launch argument would let the
controller grant itself authority.

**Q7. Routing `dispatch` through the loop.** The main-session `dispatch`
skill still hands an item to one worker that implements and tests alone.
Options: (a) leave it; (b) make main-session `dispatch` call `delegate`;
the `dispatch-loop` tier, a subagent, cannot (F2). **Recommendation: (b)**
as a follow-up after wave 6, with `dispatch-receive` kept for subagent
dispatchers until a launcher path exists.

**Q8. Bash restriction for role agents.** If wave 1 shows plugin agent
`tools` ignore command patterns, the implementer can technically run a test
command. Options: (a) prompt rule plus structural absence of test commands in
its inputs (this spec); (b) a plugin `PreToolUse` hook keyed on the agent
type that rejects test-runner commands for `anthill-claude:implementer`,
using the recipe commands from bindings. **Recommendation: (a)** now, (b)
if dogfooding shows the rule broken.

---

## 11. Files

`anthill-claude`: `workflows/task-loop.js`, `agents/*.md` (9),
`skills/worker-explore/SKILL.md`, `hooks/features/now-pane/model.ts` (and its
render in `hooks/features/now-pane.tsx`), `tests/task-loop.spec.mjs`,
`tests/agents.spec.mjs`, `tests/now-pane-model.spec.mjs`,
`.claude-plugin/plugin.json`, `README.md`, `CHANGELOG.md`.

`anthill-cli`: `internal/backlog/{item,enums,store,ops,schema,validate,migrate,transitions,work}.go`,
`internal/cli/{backlog,backlog_list,output}.go`, `internal/tui/nowmode.go`,
`test/backlog_{stage,attach,work}_test.go`, `test/backlog_migrate_test.go`,
`test/validate_test.go`, `internal/tui/nowmode_test.go`,
`docs/BACKLOG_V2_SPEC.md`, `CHANGELOG.md`, embedded template.

`anthill-fw`: `.claude/skills/delegate/SKILL.md`,
`.claude/skills/supervisor/SKILL.md`,
`.anthill/supervisor/{brief-template,bindings}.md`,
`.anthill/task-loop/bindings.md`, `.anthill/backlog/{bindings,workstreams}.md`,
`INSTALLATION.md`, `CHANGELOG.md`.
