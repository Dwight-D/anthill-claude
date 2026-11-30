# Task loop — Specification

**Feature:** `task-loop`
**Repos:** `anthill-claude` (workflow, agent types, role contracts), `anthill-cli` (stage field, work directory verbs), `anthill-fw` (`delegate` skill, supervisor edits, templates)
**Plugin version:** 0.7.0 (wave 1), 0.8.0 (wave 5)
**Backlog item:** ANT-11 (GitHub `Dwight-D/anthill#8`)
**Status:** Specified 2026-11-29. Wave 1 released (plugin 0.7.0), verification pending; waves 2–6 not implemented.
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
| **stage** | One step of the loop: `plan`, `research`, `explore`, `spec`, `implement`, `write-tests`, `run-tests`, `deliver`. Each stage is run by one agent call; two stages share a call where §1.4 says so (plan with a brief spec; delivery with the last working stage). The item's current stage is the `stage` frontmatter field (§5.1). |
| **role** | The fixed contract an agent works under: `lead`, `researcher`, `explorer`, `spec-writer`, `reviewer`, `implementer`, `test-writer`, `test-runner`. Each is prompt text in the workflow script, run on an agent type (§4). |
| **agent type** | A tool profile shipped in the plugin's `agents/` directory (the loop types `explorer`, `loop-thinker`, `loop-coder`, `loop-researcher`, `loop-frontend-tester`; the worker types `thinker`, `coder`, `researcher` for hand-written briefs; the opt-in `sheets`). Several roles share a type; the call supplies the role contract, model and effort (§4.1). |
| **gate** | A checkpoint after `research` and after `spec`, set per launch to `none`, `agent` or `escalate` (§3.6). |
| **preset** | A named argument set for a common entry point: `research`, `spec`, `build`, `full` (§3.2). |
| **lead** | The role that makes the loop's judgement calls: it reads the item and the CLI's slot state at `plan` and, in the same call, writes the brief spec on the small-task path; it classifies test failures in the fix loop. It never implements, writes tests or runs tests. |
| **test mode** | The kind of test the item's `verify` calls for: `none`, `build`, `manual`, `unit`, `http`, `unity-play`, `ui-flow`. The last four are **tested** modes; the first three put the item on the trivial path (§3.5). |
| **trivial path** | An item whose test modes are all untested: the implementer implements and delivers, with the build gate as evidence; no test stages run. |
| **delivering agent** | The last working agent of a run, which supplies the evidence the controller's deliver command carries (§3.9): the test-runner on the tested path, the implementer on the trivial path. |
| **controller** | The session that launched the run — normally the supervisor. It owns `close`, `approve`, `release` and every decision the run escalates. |
| **handle** | The claim handle the loop uses for the item: `task-loop:<KEY>` (`task-loop:ANT-11`). |

### 1.2 Invariants

- **F-TL-I01 One agent call, one fresh agent, one role.** Every agent call
  is one `agent()` with `agentType` set to the role's agent type and the
  role's contract as the prompt's first part (§4). No agent
  carries two roles and no call reuses an earlier agent's context. A call may
  complete two adjacent steps of the same role (§1.4).
- **F-TL-I02 The implementer never writes or runs tests.** It produces code,
  `api.md` and build-gate evidence. Test files, test runs and test fixtures
  are outside its contract, including edits to existing tests.
- **F-TL-I03 The test writer never reads the implementation and never runs
  the tests.** It works from `spec.md`, `api.md`, the item's `verify` and
  `## Acceptance`; its evidence is that the tests compile.
- **F-TL-I04 The test runner changes no tracked file.** It runs the recipe
  from bindings and writes `test-report.md` and, when it delivers,
  `evidence.md` — both in the untracked work directory.
- **F-TL-I05 Evidence for a tested item comes from the runner.** The pass /
  fail evidence delivered for an item with a tested mode is the runner's
  `test-report.md`, and the runner is the agent that delivers it; no other
  role's claim of passing tests counts, and the implementer never delivers a
  tested item.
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
  of: item delivered (by the delivering agent), item to be blocked, item left
  `in-progress` with a review or escalated stage (the last two written by the
  controller from `controllerCommands`, F-TL-H03), or item untouched (the run
  never held the claim).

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

### 1.4 Cost

An agent pays a start cost before it does any work: its system prompt,
CLAUDE.md files, and the schemas of every tool and skill it can reach. A
general-purpose subagent starts at 37.6k tokens (measured 2026-11-29); the
loop's agent types (§4.1) list only the tools their roles need and carry no
skill listing, which brings a start to about 9–13k. The loop also merges
steps that one role can do in one call:

- The plan call of the lead also writes the brief spec when the spec depth
  resolves to `brief`. A `full` spec is a separate spec-writer call.
- No agent delivers. The last working agent supplies `evidence.md`: the
  test-runner on the tested path (only on `Result: pass`), the implementer on
  the trivial path; the script emits the deliver commands.
- Terminal writes other than delivery (block, review and escalated stages)
  are returned to the controller as commands (F-TL-H03) instead of costing an
  agent start.

Resulting agent starts per run:

Start cost per type: `explorer` 9.1k (measured); `loop-thinker` ~9k, `loop-coder`
~13k, `loop-researcher` ~11k (estimates, measured in wave 5).

| Path | Agents (type) | Count | Start cost |
|---|---|---|---|
| Trivial path, brief spec | lead (loop-thinker), explorer (explorer), implementer (loop-coder) | 3 | ~31k (3 general-purpose starts: 113k) |
| Tested path, brief spec, no fix rounds | lead, explorer, implementer, test-writer (loop-coder), test-runner (loop-coder) | 5 | ~57k (5 general-purpose starts: 188k) |
| Each fix round | + lead (classify), + implementer or test-writer, + test-runner | +3 | +~35k |
| Full spec | + spec-writer (loop-thinker) | +1 | +~9k |
| Research | + researcher (loop-researcher) | +1 | +~11k |
| Each `agent` gate that runs | + reviewer (loop-thinker) (+ the producer once on `revise`) | +1 or +2 | +~9k or more |

A slot filled before launch removes its stage's agent from the count.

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
    spec.md                  spec-writer | lead (plan call) | attachment → implementer, test-writer, reviewer, explorer
    api.md                   implementer → test-writer, delivering agent
    tests.md                 test-writer → test-runner (delivering agent)
    test-report.md           test-runner → lead (fix loop), test-runner (delivery)
    evidence.md              delivering agent (implementer | test-runner) → `anthill backlog deliver --evidence-file`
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
| `instructions` | `instructions.md` | controller (`delegate` skill) | every role | yes |
| `requirements` | `requirements.md` | controller (interactive planning) | spec-writer, reviewer | yes |
| `research` | `research.md` | researcher | spec-writer, reviewer, controller | yes |
| `context` | `context.md` | explorer | spec-writer, lead, implementer | yes |
| `spec` | `spec.md` | spec-writer (`full`), lead (`brief`, in the plan call) | explorer, implementer, test-writer, reviewer | yes |
| `api` | `api.md` | implementer | test-writer, delivering agent | no |
| `tests` | `tests.md` | test-writer | test-runner | no |
| `test-report` | `test-report.md` | test-runner | lead, test-runner (delivery) | no |

`evidence.md` is not a slot: the delivering agent (§3.9) writes it at the end of every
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
implementer and test writer read one shape. A brief spec is 10 to 30 lines
and read whole. A full spec is a core of about 150 lines (Goal, Design,
Waves index with one line per wave, Acceptance, How to verify) plus one
`## Wave <id>` section per wave. Readers read the core, run
`grep -n '^#' spec.md`, then read only the sections they need; each
implementer call names its waves (`WAVES: <ids>`).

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
- `brief` is written by the lead in the plan call, from the item and
  `instructions.md`: 10–30 lines in total. No smart agent runs. The explorer
  runs after it and reads it as the task to search for.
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
## Acceptance checks     per check: check, command, exit code, last lines; or "none named"
## Failures              per failure: test name, assertion, relevant output excerpt;
                         each failing acceptance check too (check wording, expected
                         outcome vs exit code, output excerpt)
## Output                last 80 lines of raw output per run
```

`error` means the run could not execute (missing resource, harness crash),
as distinct from tests that ran and failed. A failing acceptance
check (F-TL-D06) makes the Result `fail`; an acceptance check that could not
execute makes it `error`.

**F-TL-W19 `evidence.md`** — written by the delivering agent (the
test-runner on the tested path, the implementer on the trivial path), one
section per producing role, each section copied verbatim from its source
slot; the delivering agent adds no claim beyond those copies. On the tested
path the `Test results` section is the runner's own report, so the delivering
evidence is the runner's.

```
# Evidence — <KEY>
Path: trivial | tested
## Build gate (implementer, api.md)
## Compile gate (test-writer, tests.md)          tested path only
## Test results (test-runner, test-report.md)    tested path only
## Acceptance checks (implementer | test-runner)
## Commits
```

`## Acceptance checks` is present on both paths. On the trivial path it is
the implementer's own record of the checks it ran at delivery; on the tested
path it is copied verbatim from `test-report.md`. It reads `none named` when
the item's Acceptance names no check.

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
  models:  { 'spec-writer': 'fable' },   // optional: role -> model, per run
  efforts: { implementer: 'high' },      // optional: role -> low | medium | high | xhigh | max
  placement: { mode: 'branch', name: 'task-loop-ANT-11' },  // optional: where the run commits; default { mode: 'current' }
  // placement: { mode: 'worktree', name: 'task-loop-ANT-11', path: 'E:/repo/.anthill/worktrees/task-loop-ANT-11' }
}
```

- **F-TL-L06** `placement` says where the run commits. The controller
  prepares it before launch; roles verify it and never create, remove or
  switch a branch or a worktree. Shapes:
  - `{ mode: 'current', checkout? }`: commit on the branch the item's repo has checked
    out at launch.
  - `{ mode: 'branch', name, checkout? }`: commit on branch `name`, which the
    checkout must already be on.

  In `current` and `branch` modes the optional `checkout` is the absolute
  directory of the item's repo checkout (same validation as a worktree
  `path`: absolute, no `'`, trailing separator trimmed; otherwise
  `bad args: placement.checkout …`). The script cannot know it, so the
  controller supplies it. When given, every stage prompt (plan, implement,
  write-tests, run-tests, and the stages of runs that stop before implement)
  carries a `CHECKOUT: <dir>` line and the roles verify the branch with
  `git -C '<CHECKOUT>' branch --show-current` instead of running git in the
  session's working directory. Without it the roles run
  `git branch --show-current` in the working directory. In `worktree` mode
  `path` is the checkout.
  - `{ mode: 'worktree', name, path }`: commit on branch `name` in the git
    worktree at the absolute directory `path`.

  Omitted means `{ mode: 'current' }`. A non-object placement, an unknown
  mode, a `branch` without a non-empty `name`, or a `worktree` with a missing
  or empty `name` or `path`, a relative `path` (an absolute path starts with
  a drive letter and a separator, `/` or `\\`) or a `'` in `name` or `path`
  ends the run at once with `outcome: blocked`, `reason: "bad args: …"` and
  no agent. The `'` is rejected because roles quote both values as `'<…>'` in
  shell commands. Other keys on the placement object are ignored. A trailing
  separator on `path` is trimmed. Each mode is one self-contained entry in
  the script's mode table. The script has no filesystem access: the plan
  stage checks that `path` is a worktree (F-TL-L08).
- **F-TL-L07** The plan stage resolves the expected branch: for `current`,
  the output of `git branch --show-current` at launch; for `branch` and
  `worktree`, `name`, provided the checkout (for `worktree`, the worktree at
  `path`, verified with `git -C '<path>' branch --show-current`) is on it,
  else the run ends `blocked` with reason
  `placement mismatch: expected <name>, found <current>` (worktree:
  `placement mismatch: expected worktree <path> on <name>, found <toplevel or
  the git error> on <current>`). The expected branch is returned by the plan
  call (`branch`) and passed to every implementer, test-writer and
  test-runner prompt as `EXPECTED BRANCH`. Before committing (test-runner:
  before running anything) each of those roles runs
  `git -C '<CHECKOUT>' branch --show-current` (every mode when the prompt
  has a `CHECKOUT` line; else `git branch --show-current`); a result other than the
  expected branch returns `blocked` with reason
  `placement mismatch: expected <x>, found <y>`. Role contracts name no
  branch and run no checkout or switch. The run's return value reports
  `placement: { mode, branch, path }`; `path` is `''` in `current` and
  `branch` modes.
- **F-TL-L08** Worktree facts. In worktree mode the plan returns `root` (the
  installation root) and `repo` (the main checkout) in addition to `branch`.
  The lead takes `root` from the `root` field of `anthill backlog work
  --json` when it has one, else from `git rev-parse --show-toplevel` run in
  the session's working directory; `repo` is the first `worktree` entry of
  `git -C '<path>' worktree list --porcelain`. The plan blocks, with a
  `placement mismatch: …` reason, when `path` is not the toplevel of a linked
  worktree, when its branch is not `name`, when `path` is the main checkout,
  or when `root` has no `.anthill/` directory. After the plan the script
  blocks with `placement mismatch: expected <name>, found <branch>` when the
  plan's `branch` is not `name`, and with `plan: worktree placement: root or
  repo not reported` when `root` or `repo` is empty. Every later prompt then
  carries `PLACEMENT`, `ROOT`, `REPO`, `CHECKOUT` and `BRANCH` lines, names
  the work directory as an absolute path under `ROOT`, and writes every
  `anthill` command as `anthill --root '<ROOT>' …`. The plan prompt carries
  the `PLACEMENT` line only. `PLACEMENT` appears in every mode on every
  stage; `ROOT`, `REPO`, `CHECKOUT` and `BRANCH` appear in worktree mode
  only. The explore brief names `CHECKOUT` as the repo. The script uses no
  agent `isolation` option and emits no git or worktree command in any
  outcome.
- **F-TL-L09** Path-bound gates and recipes. A gate or recipe bound to one
  fixed path or one tool instance (a Unity Editor bound to one project path)
  carries a `Path-bound: <what it is bound to>` entry in its section of
  `.anthill/task-loop/bindings.md`. In worktree mode the plan blocks with
  `worktree placement: <the build gate | the test compile gate | recipe
  <mode>> is path-bound: <its Path-bound value>` when the item's repo build
  gate, or (tested modes) its test compile gate or the recipe of one of its
  tested modes, carries the entry. Leases in `.anthill/resources.md` apply in
  every placement; a lease on the repo's checkout is a lease on `CHECKOUT`.
- **F-TL-L10** Worktree lifecycle. The controller creates the worktree
  before launch (`git -C '<repo>' worktree add -b <name> '<path>' <base>`,
  without `-b` when the branch exists; a worktree already listed on
  `refs/heads/<name>` at `path` is reused; a `path` that exists on another
  branch is not launched). The default location is
  `<ROOT>/.anthill/worktrees/<name>`, which the scaffold ignore rule
  `.anthill/worktrees/` covers. The loop never creates or removes a
  worktree. On `blocked`, `escalate` or `review` the worktree and its branch
  stay, and a relaunch with the same placement continues in them: the plan
  re-verifies and the role checks pass because the branch is still checked
  out there.
- **F-TL-L11** Runs with `until` `research` or `spec` ignore placement in
  every mode: the args are still validated, the lead skips its placement step
  and returns `branch`, `root` and `repo` as `''`, no prompt carries worktree
  facts, and the script runs no worktree check. Worktree mode is for runs
  that reach implement.

- **F-TL-L05** `models` and `efforts` override the §4.2 table for this run
  only. Each is an object whose keys are role names from §4.2 and whose
  values are non-empty strings (efforts: one of the listed levels). The
  overrides apply to every agent call of the named role, fix rounds
  included. An unknown role, a non-object or a non-string value ends the run
  at once with `outcome: blocked`, `reason: "bad args: …"`. Examples:
  `models: { 'spec-writer': 'fable' }` (spec with fable);
  `models: { 'spec-writer': 'sonnet' }` (spec with sonnet);
  `specDepth: 'brief', models: { implementer: 'opus' }` (brief spec, opus
  implementer).


- **F-TL-L03** Arguments are resolved as: preset defaults (§3.2), then each
  explicitly given field overrides. An unknown preset, field value or a
  missing key ends the run at once with `outcome: blocked`,
  `reason: "bad args: …"`, without touching the item.
- **F-TL-L04** Any item can enter the loop, in any status, including an
  untriaged one. The plan stage's `claim` succeeds from every status, needs
  no `--force` and takes over a claim another handle holds, recording the
  jump in `## Log` (`anthill-cli/docs/BACKLOG_V2_SPEC.md:134`, rules
  `:148-170`). Whether launching on an item is right — readiness, the user's
  greenlight, a live worker holding it — is the controller's decision before
  launch (`delegate` step 1).

### 3.2 Presets

| Preset | `until` | Research | Spec depth | Gates (research / spec) | Runs | Typical use |
|---|---|---|---|---|---|---|
| `build` (default) | `end` | never | `auto` | `none` / `none` | plan (+ `brief` spec if empty) → explore → [`full` spec] → implement → [write-tests → run-tests → fix loop]; delivery by the last agent | plan settled, spec written or attached; or a small change with no spec |
| `spec` | `spec` | never | `full` | `escalate` / `escalate` | plan → explore → `full` spec → spec gate | requirements settled; hand to the smart spec-writer |
| `research` | `research` | always | `auto` | `escalate` / `escalate` | plan → research → research gate (no spec is written) | open proposals to discuss with the supervisor |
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
  `until: end` runs through delivery.

### 3.3 Stage order and skip rules

```
plan (+brief spec) ─► research? ─► [research gate] ─► explore ─► full spec? ─► [spec gate]
  ─► implement ──(trivial path: implementer delivers)
  ─► write-tests ─► run-tests ─► fix loop (≤2 rounds) ──(tested path: runner delivers on pass)
```

- **F-TL-S01 plan** always runs (lead). It initialises the work directory,
  claims the item, reads the slot state, classifies the test mode and — in
  the same call — writes the brief spec when the spec slot is empty, the
  depth resolves to `brief` (F-TL-P02) and `until` is not `research`.
- **F-TL-S02 research** runs when the `research` slot is empty and the
  preset's research rule says so: `always`; `lead` and the lead's
  `needsResearch` is true; never for `never`.
- **F-TL-S03 explore** runs when the run continues past `research` and the
  `context` slot is empty.
- **F-TL-S04 spec** runs as its own call when the `spec` slot is still empty
  after plan: depth `full` → spec-writer. A `brief` spec the plan call failed
  to write gets one separate lead call (the same instructions plus
  `context.md`).
- **F-TL-S05 implement** runs when the `api` slot is empty.
- **F-TL-S06 write-tests** runs on the tested path when the `tests` slot is
  empty.
- **F-TL-S07 run-tests** runs on the tested path unless `test-report` is
  filled with `Result: pass`. A filled report with `fail` or `error` enters
  the fix loop's classification directly.
- **F-TL-S08 delivery** is executed by the delivering agent within its
  working call when the run reaches the end (§3.9): the implementer on the
  trivial path, the test-runner on `Result: pass` on the tested path, each
  supplying `evidence.md`; the script emits the deliver commands. It is not a
  separate agent, except the refresh call of F-TL-D05.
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
  `## Acceptance` into a non-empty set of test modes (enum array, §3.10 PLAN).
  `none` = no verify or `none`; `build` = only a compile / build check;
  `manual` = a human look only; `unit`, `http`, `unity-play`, `ui-flow` =
  the tested modes.
- **F-TL-T02** The item is on the **tested path** when any mode is tested;
  otherwise on the **trivial path**: the implementer implements and delivers,
  evidence = the build gate in `api.md`.
- **F-TL-T03** A tested mode with no recipe in
  `.anthill/task-loop/bindings.md` ends the run at plan with
  `outcome: blocked`, reason `no test recipe for mode <m>`; the controller
  blocks the item from `controllerCommands`.

### 3.6 Gates

| Mode | Behaviour |
|---|---|
| `none` | Continue. |
| `agent` | The reviewer checks the stage output against the item, `requirements.md` and `instructions.md`. `pass` → continue. `revise` → the producing role runs once more with the findings, then the loop continues without a second review. `escalate` → the run ends with `outcome: escalate`. |
| `escalate` | An upward escalation. The run ends with `outcome: review`; the item's stage becomes `research-review` or `spec-review`; the result names the file to review. The controller reads it, summarises it and recommends to the user, applies any changes to the file, and relaunches on the user's say-so or on authority the user has granted (`delegate`, §6.1). The relaunch continues from the next empty slot (F-TL-G03). |

A `brief` spec is gated like a full one when the spec gate is not `none`;
its reviser on `revise` is the lead.

### 3.7 Fix loop

- **F-TL-F01** On a `fail` or `error` report the lead classifies the cause:
  `product-bug` (the implementation contradicts the spec or acceptance),
  `test-bug` (a test contradicts the spec, `api.md` or acceptance),
  `environment` (the run could not execute: resource down, recipe broken),
  `unclear`. A failing acceptance check is never `test-bug`.
- **F-TL-F02** `product-bug` → the implementer runs with the report and the
  lead's instructions, rewrites `api.md`; `test-bug` → the test writer runs
  with the report, rewrites `tests.md`; then the runner runs again,
  rewrites `test-report.md` and, on `Result: pass`, delivers.
- **F-TL-F07** Classification precedence, highest first: (1) the evidence
  rules (F-TL-F01, F-TL-F06: an unlisted failing test is outside the run, a
  failing acceptance check is never `test-bug`, a run that could not
  execute is `environment`); (2) controller routing: a line in
  `instructions.md` naming the fixing role for a failure decides `test-bug`
  (test-writer) or `product-bug` (implementer) for a failing test that
  `tests.md` lists, never overrides `environment`, and a routing naming a
  role rule 1 forbids makes the cause `unclear`; (3) the Arrange rule: a
  failing test whose own setup (Arrange) prevents the behaviour under test
  is a `test-bug`; (4) the `product-bug` / `test-bug` definitions. The
  classifier reads `instructions.md` when its slot is filled.
- **F-TL-F08** In a fix round the implementer returns `status: misrouted`
  when the lead's instructions require creating, editing or deleting a test
  file or fixture; it changes nothing and returns `reason` (the test and why
  the fix belongs to the test-writer), `buildGate {command:'', exitCode:0}`,
  `commits: []` and `branch` (the
  branch checked out). The reroute counts as a fix round: `fixRounds`
  increments and the test-writer runs with the misrouted reason and the
  lead's instructions, then the runner.
- **F-TL-F09** Build gate enforcement. The implementer return carries
  `brokenTests: string[]`, the existing test files that no longer compile
  under the change. After every implementer return (first pass and fix
  rounds) with `buildGate.exitCode != 0`: an empty `brokenTests` ends the
  run `outcome: blocked` with reason `implement: build gate failed:
  <command> (exit <n>)`; a non-empty `brokenTests` makes the test-writer run
  next (first pass: the normal test-writer call; fix round: an extra call
  after the implementer), with a `BROKEN TESTS` line naming the files. The
  test-writer contract allows compile repair in exactly those files
  (signatures, imports, names) and no change to any assertion or expected
  value. The implementer never edits the files itself.
- **F-TL-F10** Partial waves. When the implementer cannot finish every
  wave of a full spec in one turn it commits the finished waves, writes no
  `api.md` and returns `status: partial` with `remaining: [wave ids]`. The
  script starts a fresh implementer whose prompt carries
  `CONTINUATION <n> of 2` and `WAVES: <remaining ids>`, at most 2
  continuations per implement stage. A further partial return, or a partial
  return with empty `remaining`, ends the run `outcome: blocked` with
  reason `incomplete: <waves>`; the `api` slot stays empty. `followups`
  carry out-of-scope finds only, never unfinished work.
- **F-TL-F03** At most 2 fix rounds per launch. A third failing report ends
  the run with `outcome: escalate`, carrying the last report and both
  classifications.
- **F-TL-F04** `environment` ends the run with `outcome: blocked`, with a
  `block` command carrying the lead's reason in `controllerCommands`. `unclear` ends it with
  `outcome: escalate`. A test-runner report with `Result: error` (the run
  could not execute) is `environment` by definition: the run ends
  `outcome: blocked` without a classify call.
- **F-TL-F05** The fix rounds' implementer never receives test commands; it
  receives the failing test names and assertion excerpts as observations to
  fix against the spec.
- **F-TL-F06** A fix round's test-writer edits only test files listed in
  this run's `tests.md`. A failing test that `tests.md` does not list is
  outside the run: the lead classifies it `environment` when it also fails
  without the run's changes (a flaky or already-broken test), otherwise
  `product-bug`. No role weakens or deletes a test the run did not write;
  the lead's classification prompt and the test-writer's role prompt both
  state this.

### 3.8 Hard stops and terminal writes

- **F-TL-H01** A stage agent returns `status: blocked` with a reason when it
  cannot proceed (missing input, build gate cannot pass, territory conflict).
  An agent that returns `null` (died) is a hard stop with reason
  `<stage> agent died`.
- **F-TL-H05** A `misrouted` return outside a fix round (the first
  implement stage, the trivial-path RESUME implement, the trivial-path implement) ends
  the run with `outcome: blocked`, `reason: "<stage>: misrouted outside a
  fix round"`; its commits, branch, followups and acceptance checks are not
  recorded.
- **F-TL-H02** A stage agent returns `status: escalate` with an escalation
  body when it meets a decision beyond its authority (an open design choice,
  a contradiction between item and spec).
- **F-TL-H03** Delivery is the only terminal backlog write an agent makes
  (F-TL-D01). Every other terminal write — `block` on a hard stop, `stage
  <x>-review` at a review stop, `stage escalated` at an escalation — is
  returned to the controller as `controllerCommands` (§3.11): argv arrays the
  script builds, which the controller runs before anything else on
  completion (`delegate` step 5). This keeps every exit path free of extra
  agent starts and independent of whether an agent survived.
- **F-TL-H04** When the plan stage could not claim the item (the claim
  command failed, or the plan agent died before claiming), the run returns
  `outcome: blocked` with `heldClaim: false` and no `controllerCommands`.

### 3.9 Delivery

- **F-TL-D01** Delivery is a controller command; no agent delivers. The last
  working agent of a run supplies the evidence: on the **tested path** the
  test-runner, when its report says `Result: pass`; on the **trivial path**
  the implementer, after the build gate passes and `api.md` is written. The
  script tells the implementer in its prompt whether it supplies evidence
  (`EVIDENCE: yes|no`).
- **F-TL-D02** Supplying evidence means: write `evidence.md` (F-TL-W19) by
  copying the stage files' evidence sections, and report the acceptance
  checks in the structured return. The script validates the return (every
  acceptance check passed; build gate exit 0 on the trivial path, `Result:
  pass` on the tested path) and appends two argvs to `controllerCommands`,
  with outcome `delivered`:
  `anthill backlog stage <KEY> deliver --by task-loop:<KEY>` and
  `anthill backlog deliver <KEY> --by task-loop:<KEY> --evidence "<dir>/evidence.md: <one line: build exit or tests result, acceptance checks passed/total>" --evidence-file <dir>/evidence.md`.
  The controller only executes them; the evidence is the agent's. A failing
  check yields `blocked` and no deliver command.
- **F-TL-D03** On the tested path the implementer supplies no evidence, and
  the delivering evidence is the runner's: `evidence.md`'s `Test results`
  section is the runner's own `test-report.md` content (F-TL-I05).
- **F-TL-D04** An implementer told `EVIDENCE: no` (an `until: implement`
  stop, the tested path) runs no acceptance check and writes no `evidence.md`.
- **F-TL-D05** When the run reaches delivery with the delivering stage's slot
  already filled by an earlier launch (`api` on the trivial path;
  `test-report` with `Result: pass` on the tested path), the script runs the
  same role again to refresh the evidence, doing no other work. The
  trivial-path implementer (prompt `RESUME`) re-runs the build gate and the
  acceptance checks and writes `evidence.md`; the test-runner (`MODE:
  from-report`) copies the acceptance checks from the passing
  `test-report.md` into `evidence.md`.
- **F-TL-D06** Acceptance checks. An *acceptance check* is an executable check
  that a line of the item's `## Acceptance` (`anthill backlog show <KEY>`)
  names: a literal command, or a named check the evidence-supplying agent turns into
  the command that performs it. A line that names no executable check yields
  none. A check passes when it shows what its line asks for (exit code 0
  unless the line names another outcome); a check that cannot execute does not
  pass. The evidence-supplying agent runs every acceptance check and records each
  (check wording, command, exit code, passed, last lines) in `## Acceptance
  checks` of `evidence.md` and in `acceptanceChecks` of its return. On the
  trivial path a check that fails or cannot run makes the implementer return
  `blocked` with reason `acceptance check failed: <check>: <command> (exit
  <code>)`; a check that is a test makes it return `blocked` (`acceptance
  check is a test on the trivial path`). On the tested path the runner's
  report is `Result: fail` (`error` when a check could not execute) and
  enters the fix loop like a failing test. The implementer runs no acceptance
  check with `EVIDENCE: no`. The script enforces both: `delivered` blocks on
  any non-passing check, and `runTests` turns a `pass` carrying one into
  `fail`.

### 3.10 Structured return schemas

All schemas are JSON Schema objects passed as `agent(…, {schema})`.

```js
const STR = { type: 'string' }
const BOOL = { type: 'boolean' }
const GATE = { type: 'object', required: ['command', 'exitCode'],
  properties: { command: STR, exitCode: { type: 'integer' }, tail: STR } }
const CHECK = { type: 'object', required: ['check', 'command', 'exitCode', 'passed'],
  properties: { check: STR, command: STR, exitCode: { type: 'integer' }, passed: BOOL, tail: STR } }
// IMPLEMENT adds required `branch: STR` (the work branch the implementer confirmed)
const ESCALATION = { type: 'object', required: ['question', 'context', 'options', 'recommendation'],
  properties: {
    question: STR, context: STR, recommendation: STR,
    options: { type: 'array', items: { type: 'object', required: ['option', 'tradeoff'],
      properties: { option: STR, tradeoff: STR } } } } }
const TEST_MODES = ['none', 'build', 'manual', 'unit', 'http', 'unity-play', 'ui-flow']
const STAGES = ['plan', 'research', 'research-review', 'explore', 'spec', 'spec-review',
  'implement', 'write-tests', 'run-tests', 'deliver', 'escalated']

// plan (lead) — slot state copied from `anthill backlog work <KEY> --json`;
// wroteBriefSpec reports the brief spec written in the same call (F-TL-S01)
const PLAN = { type: 'object',
  required: ['status', 'reason', 'claimed', 'item', 'slots', 'testReportResult', 'testModes',
             'needsResearch', 'missingRecipes', 'wroteBriefSpec', 'branch', 'root', 'repo'],
  properties: {
    status: { enum: ['ok', 'blocked'] },
    reason: STR,
    claimed: BOOL,                                   // true when this run now holds the claim
    item: { type: 'object', required: ['id', 'status', 'stage', 'claimedByBefore'],
      properties: { id: STR, status: STR, stage: { enum: [...STAGES, ''] }, claimedByBefore: STR } },
    slots: { type: 'object',
      required: ['research', 'requirements', 'instructions', 'context', 'spec', 'api', 'tests', 'testReport'],
      properties: { research: BOOL, requirements: BOOL, instructions: BOOL, context: BOOL,
                    spec: BOOL, api: BOOL, tests: BOOL, testReport: BOOL } },  // as read, before the brief spec
    testReportResult: { enum: ['pass', 'fail', 'error', 'none'] },
    testModes: { type: 'array', minItems: 1, items: { enum: TEST_MODES } },
    needsResearch: BOOL,
    missingRecipes: { type: 'array', items: { enum: TEST_MODES } },
    wroteBriefSpec: BOOL,
    branch: STR,    // the confirmed branch (F-TL-L07); '' when placement is ignored (F-TL-L11)
    root: STR,      // worktree placement: the installation root; '' otherwise (F-TL-L08)
    repo: STR,      // worktree placement: the main checkout; '' otherwise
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
  properties: { status: { enum: ['done', 'partial', 'blocked', 'escalate', 'misrouted'] }, reason: STR, summary: STR,
    buildGate: GATE, commits: { type: 'array', items: STR }, escalation: ESCALATION,
    followups: { type: 'array', items: STR },
    brokenTests: { type: 'array', items: STR },   // test files that fail to compile under the change (gate exit != 0)
    remaining: { type: 'array', items: STR },     // wave ids not yet implemented (status partial)
    acceptanceChecks: { type: 'array', items: CHECK } } }   // present with EVIDENCE: yes

const WRITE_TESTS = { type: 'object', required: ['status', 'reason', 'summary', 'compileGate', 'files', 'commits'],
  properties: { status: { enum: ['done', 'blocked', 'escalate'] }, reason: STR, summary: STR,
    compileGate: GATE, files: { type: 'array', items: STR }, commits: { type: 'array', items: STR },
    escalation: ESCALATION } }

const RUN_TESTS = { type: 'object', required: ['result', 'summary', 'runs', 'delivery', 'acceptanceChecks'],
  properties: { result: { enum: ['pass', 'fail', 'error'] }, summary: STR,
    runs: { type: 'array', items: { type: 'object', required: ['recipe', 'command', 'exitCode', 'passed', 'failed'],
      properties: { recipe: STR, command: STR, exitCode: { type: 'integer' },
                    passed: { type: 'integer' }, failed: { type: 'integer' }, skipped: { type: 'integer' } } } },
    acceptanceChecks: { type: 'array', items: CHECK } } }

const CLASSIFY = { type: 'object', required: ['cause', 'rationale', 'instructions'],
  properties: { cause: { enum: ['product-bug', 'test-bug', 'environment', 'unclear'] },
                rationale: STR, instructions: STR } }
```

### 3.11 Return value

- **F-TL-R01** The script returns one object:

```js
{
  outcome: 'delivered' | 'review' | 'blocked' | 'escalate',
  key: 'ANT-11',
  preset: 'build',
  stage: 'deliver',                // the stage the item carries once controllerCommands have run
  path: 'trivial' | 'tested' | null,
  testModes: ['unit'],
  stagesRun: ['plan', 'explore', 'implement', 'write-tests', 'run-tests'],
  agents: 5,                       // agent starts in this launch (§1.4)
  fixRounds: 0,
  models: { lead: 'sonnet', implementer: 'sonnet', ... },  // role -> model used this run, all roles
  deliveredBy: 'test-runner' | 'implementer' | null,
  evidence: {                      // per producing role; absent parts omitted
    build:   { by: 'implementer', command, exitCode },
    compile: { by: 'test-writer', command, exitCode },
    tests:   { by: 'test-runner', result, runs: [...] },
    acceptance: { by: 'implementer' | 'test-runner', checks: [...] },  // F-TL-D06
  },
  commits: ['abc1234'],
  branch: 'task-loop-ANT-11',      // the confirmed branch the commits land on; '' before plan resolves it
  placement: { mode: 'branch', branch: 'task-loop-ANT-11', path: '' },  // the resolved placement; path is the worktree directory or ''
  workDir: '.anthill/backlog/work/ANT-11',
  reviewFile: '.anthill/backlog/work/ANT-11/spec.md',  // outcome review
  reason: '…',                                          // outcome blocked
  escalation: { question, context, options, recommendation }, // outcome escalate
  controllerCommands: [            // run in order by the controller on completion (F-TL-H03)
    ['anthill', 'backlog', 'stage', 'ANT-11', 'spec-review', '--by', 'task-loop:ANT-11'],
  ],
  heldClaim: true,                 // false when the run never claimed (F-TL-H04)
  takenOverFrom: '',               // the previous claimant when the plan claim took the item over
  followups: ['…'],
}
```

### 3.12 The script

The script below is normative for control flow; prompt wording may be
tightened in implementation. Role contracts live at the bottom of the
script in `roleContract(role)` (F-TL-A04, not shown here); prompt builders
carry only the per-run facts.

```js
export const meta = {
  name: 'task-loop',
  description: 'Carry one backlog item through plan, research, explore, spec, implement, write-tests and run-tests to delivery, one role agent per stage',
  whenToUse: 'Launched by the delegate skill with {key, preset, ...}; never by hand-written briefs',
  phases: [
    { title: 'Plan' }, { title: 'Research' }, { title: 'Explore' }, { title: 'Spec' },
    { title: 'Implement' }, { title: 'Test' }, { title: 'Deliver' },
  ],
}

// ... schemas from §3.10 ...

const PRESETS = {
  build:    { until: 'end',      research: 'never',  specDepth: 'auto', gates: { research: 'none',     spec: 'none' } },
  spec:     { until: 'spec',     research: 'never',  specDepth: 'full', gates: { research: 'escalate', spec: 'escalate' } },
  research: { until: 'research', research: 'always', specDepth: 'auto', gates: { research: 'escalate', spec: 'escalate' } },
  full:     { until: 'end',      research: 'lead',   specDepth: 'full', gates: { research: 'agent',    spec: 'agent' } },
}
const TESTED = ['unit', 'http', 'unity-play', 'ui-flow']
const MAX_FIX_ROUNDS = 2
// Role → agent type, model, effort (§4.2).
const ROLES = {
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
  if (typeof r.key !== 'string' || !r.key) return { error: 'missing key' }
  const until = r.until || p.until
  if (!['research', 'spec', 'implement', 'end'].includes(until)) return { error: `bad until ${until}` }
  const gates = { ...p.gates, ...(r.gates || {}) }
  for (const g of ['research', 'spec'])
    if (!['none', 'agent', 'escalate'].includes(gates[g])) return { error: `bad gate ${g}=${gates[g]}` }
  const specDepth = r.specDepth || p.specDepth
  if (!['auto', 'full', 'brief'].includes(specDepth)) return { error: `bad specDepth ${specDepth}` }
  return { key: r.key, preset, until, gates, specDepth, research: p.research }
}

// Spec depth for an empty spec slot (F-TL-P02).
const depthFor = (a, s) => a.specDepth !== 'auto' ? a.specDepth : ((s.requirements || s.research) ? 'full' : 'brief')

const a = resolveArgs(args)
if (a.error) return { outcome: 'blocked', key: args && args.key, reason: `bad args: ${a.error}`,
                      heldClaim: false, stage: '', controllerCommands: [], agents: 0 }

let KEY = a.key
const out = { outcome: null, key: KEY, preset: a.preset, stage: '', path: null, testModes: [],
              stagesRun: [], agents: 0, fixRounds: 0, deliveredBy: null, evidence: {}, commits: [],
              followups: [], controllerCommands: [], heldClaim: false, takenOverFrom: '' }
const handle = () => `task-loop:${KEY}`
const dir = () => `.anthill/backlog/work/${KEY}`
const STOP = Symbol('stop')
const stop = (outcome, fields) => ({ [STOP]: true, outcome, ...fields })

async function call(stageName, roleName, facts, schema, phaseTitle) {
  out.agents += 1
  const spec = ROLES[roleName]
  const type = roleName === 'test-runner' && out.testModes.includes('ui-flow') ? 'loop-frontend-tester' : spec.type
  const r = await agent(`${roleContract(roleName)}\n\n${facts}`, {
    agentType: `anthill-claude:${type}`, model: spec.model, effort: spec.effort,
    schema, label: `${stageName} ${KEY}`, phase: phaseTitle })
  out.stagesRun.push(stageName)
  return r
}

// One working stage. Throws a stop on null / blocked / escalate.
async function run(stageName, roleName, prompt, schema, phaseTitle) {
  const r = await call(stageName, roleName, prompt, schema, phaseTitle)
  if (!r) throw stop('blocked', { reason: `${stageName}: agent died` })
  if (roleName === 'implementer' && out.path === 'trivial') recordChecks(r, 'implementer')
  if (r.status === 'blocked') throw stop('blocked', { reason: `${stageName}: ${r.reason}` })
  if (r.status === 'escalate') throw stop('escalate', { escalation: r.escalation, reason: `${stageName}: ${r.reason}` })
  if (r.followups) out.followups.push(...r.followups)
  if (r.commits) out.commits.push(...r.commits)
  return r
}

// F-TL-D06
const failedCheck = r => ((r && Array.isArray(r.acceptanceChecks)) ? r.acceptanceChecks : []).find(c => c.passed !== true)
const checkLine = c => `${c.check}: ${c.command} (exit ${c.exitCode})`
function recordChecks(r, by) {
  if (r && Array.isArray(r.acceptanceChecks)) out.evidence.acceptance = { by, checks: r.acceptanceChecks }
}

function delivered(r, by) {
  const f = failedCheck(r)
  if (f) throw stop('blocked', { reason: `acceptance check failed: ${checkLine(f)}` })
  if (!r || !r.delivery || !r.delivery.ran || r.delivery.exitCode !== 0)
    throw stop('blocked', { reason: `deliver by ${by} failed: ${(r && r.delivery && r.delivery.detail) || 'not run'}` })
  out.deliveredBy = by
  return { ...out, outcome: 'delivered', stage: 'deliver' }
}

async function gate(which, producerRole, ranNow, recordedStage) {
  const mode = a.gates[which]
  const applies = ranNow || recordedStage === which                  // F-TL-G01
  if (!applies || recordedStage === `${which}-review` || mode === 'none') return
  if (mode === 'escalate')
    throw stop('review', { stage: `${which}-review`, reviewFile: `${dir()}/${which}.md` })
  const ph = which === 'research' ? 'Research' : 'Spec'
  const v = await call(`review-${which}`, 'reviewer', reviewPrompt(which), REVIEW, ph)
  if (!v) throw stop('blocked', { reason: `${which} review: agent died` })
  if (v.verdict === 'escalate') throw stop('escalate', { escalation: v.escalation, reason: `${which} review: ${v.summary}` })
  if (v.verdict === 'revise') await run(which, producerRole, revisePrompt(which, v.findings), STAGE, ph)
}

async function runTests(deliver) {
  let r = await call('run-tests', 'test-runner', runTestsPrompt(deliver), RUN_TESTS, 'Test')
  if (!r) throw stop('blocked', { reason: 'run-tests: agent died' })
  if (r.result === 'pass' && failedCheck(r)) r = { ...r, result: 'fail' }   // F-TL-D06
  out.evidence.tests = { by: 'test-runner', result: r.result, runs: r.runs }
  out.evidence.acceptance = { by: 'test-runner', checks: Array.isArray(r.acceptanceChecks) ? r.acceptanceChecks : [] }
  return r
}

try {
  // ---- plan (+ brief spec in the same call) ----
  phase('Plan')
  const plan = await call('plan', 'lead', planPrompt(a), PLAN, 'Plan')
  if (!plan) return { ...out, outcome: 'blocked', reason: 'plan: agent died' }
  KEY = plan.item.id || KEY
  out.key = KEY
  out.heldClaim = plan.claimed
  if (plan.item.claimedByBefore && plan.item.claimedByBefore !== handle()) out.takenOverFrom = plan.item.claimedByBefore
  if (!plan.claimed) return { ...out, outcome: 'blocked', reason: `plan: ${plan.reason}`, stage: plan.item.stage }
  if (plan.status === 'blocked') throw stop('blocked', { reason: `plan: ${plan.reason}` })
  if (plan.missingRecipes.length) throw stop('blocked', { reason: `no test recipe for mode ${plan.missingRecipes.join(', ')}` })
  const s = plan.slots
  const recorded = plan.item.stage
  out.testModes = plan.testModes
  const tested = plan.testModes.some(m => TESTED.includes(m))
  out.path = tested ? 'tested' : 'trivial'
  let ranSpec = false, specRole = 'spec-writer'
  if (!s.spec && plan.wroteBriefSpec) { s.spec = true; ranSpec = true; specRole = 'lead' }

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

  // ---- spec (full depth; brief was written at plan) ----
  if (!s.spec) {
    phase('Spec')
    const depth = depthFor(a, s)
    specRole = depth === 'full' ? 'spec-writer' : 'lead'   // 'lead' only when the plan call failed to write it
    await run('spec', specRole, specPrompt(depth), STAGE, 'Spec')
    s.spec = true; ranSpec = true
  }
  await gate('spec', specRole, ranSpec, recorded)
  if (a.until === 'spec') throw stop('review', { stage: 'spec-review', reviewFile: `${dir()}/spec.md` })

  // ---- implement (delivers on the trivial path) ----
  const implDelivers = !tested && a.until === 'end'
  if (!s.api) {
    phase('Implement')
    const impl = await run('implement', 'implementer', implementPrompt(null, implDelivers), IMPLEMENT, 'Implement')
    out.evidence.build = { by: 'implementer', ...impl.buildGate }
    s.api = true
    if (implDelivers) return delivered(impl, 'implementer')
  }
  if (a.until === 'implement') throw stop('review', { stage: 'implement', reviewFile: `${dir()}/api.md` })
  if (!tested) {                                            // api filled by an earlier launch (F-TL-D05)
    phase('Deliver')
    const d = await run('deliver', 'implementer', deliverOnlyPrompt('implementer'), IMPLEMENT, 'Deliver')
    out.evidence.build = { by: 'implementer', ...d.buildGate }
    return delivered(d, 'implementer')
  }

  // ---- tests (the runner delivers on pass) ----
  phase('Test')
  if (!s.tests) {
    const wt = await run('write-tests', 'test-writer', writeTestsPrompt(null), WRITE_TESTS, 'Test')
    out.evidence.compile = { by: 'test-writer', ...wt.compileGate }
    s.tests = true
  }
  if (s.testReport && plan.testReportResult === 'pass') {    // passed in an earlier launch (F-TL-D05)
    phase('Deliver')
    return delivered(await runTests('from-report'), 'test-runner')
  }
  let report = s.testReport ? { result: plan.testReportResult, fromDisk: true } : await runTests('on-pass')
  while (report.result !== 'pass') {
    if (out.fixRounds >= MAX_FIX_ROUNDS)
      throw stop('escalate', { reason: `tests still failing after ${MAX_FIX_ROUNDS} fix rounds`,
                               escalation: fixLoopEscalation(report) })
    const c = await call('classify', 'lead', classifyPrompt(), CLASSIFY, 'Test')
    if (!c) throw stop('blocked', { reason: 'classify: agent died' })
    if (c.cause === 'environment') throw stop('blocked', { reason: `run-tests environment: ${c.rationale}` })
    if (c.cause === 'unclear') throw stop('escalate', { reason: 'test failure cause unclear', escalation: classifyEscalation(c) })
    out.fixRounds += 1
    if (c.cause === 'product-bug') {
      const impl = await run('implement', 'implementer', implementPrompt(c, false), IMPLEMENT, 'Test')
      out.evidence.build = { by: 'implementer', ...impl.buildGate }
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
```

Notes on the script:

- `planPrompt`, `researchPrompt`, `explorePrompt`, `specPrompt`,
  `implementPrompt(classification, evidence)`, `writeTestsPrompt`,
  `runTestsPrompt(mode)` (`on-pass` | `from-report`),
  `classifyPrompt`, `reviewPrompt`, `revisePrompt`, `fixLoopEscalation`,
  `classifyEscalation` are plain string builders. Each prompt states: the
  key, the handle, the work directory, the stage name to record, the slot
  paths to read (re-read with `anthill backlog work <KEY> --json`), the
  `EVIDENCE: yes|no` line for the implementer, the `MODE` line for the runner, and for fix rounds
  the lead's `instructions`. No prompt restates a role contract.
- `planPrompt(a)` carries the resolved `specDepth`, `until` and the rule of
  F-TL-P02, so the lead writes the brief spec only when the spec slot is
  empty, the depth resolves to `brief` and `until` is not `research`.
- The implementer prompt never contains a test command or a recipe name
  (F-TL-F05); the test-writer prompt never names implementation files beyond
  what `api.md` lists.
- The runner writes `evidence.md` only when `mode` is `on-pass` and its own
  result is `pass`, or in `from-report` mode after re-reading a passing report.
- Function declarations are hoisted. The script uses no `Date`,
  `Math.random` or filesystem API.
- `out.evidence.build` / `.compile` are absent when the slot was filled by an
  earlier launch; the delivering agent reads them from `api.md` /
  `tests.md`, which are the durable source.
- `out.evidence.acceptance` comes from the delivering role's return (the
  implementer on the trivial path, the test-runner on the tested path). On the
  trivial path it is absent when the return carries no `acceptanceChecks`. On
  the tested path `acceptanceChecks` is required on every test-runner return
  (an empty array when the item names none), and each runner return replaces
  `out.evidence.tests` and `out.evidence.acceptance`: no check from an earlier
  fix round survives.
- `facts()` carries `PLACEMENT` in every mode, `CHECKOUT` in every mode that
  has a checkout (`placement.checkout` in `current` and `branch`), and `ROOT`,
  `REPO` and `BRANCH` in worktree mode; the plan prompt carries `CHECKOUT` in
  `current` and `branch` modes. The prompt builders name the work
  directory under `ROOT` in worktree mode; `workDir`, `reviewFile`, the
  escalation contexts and the deliver argv stay relative to the
  installation root, where the controller runs (F-TL-L08).

### 3.13 The plan stage contract (lead)

The plan prompt instructs, in order:

1. `anthill backlog work <KEY> --init --json` — creates the work directory,
   prints item status, stage, claimant, `verify` and slot state. Report the
   claimant as `claimedByBefore` and the stage as read, before any write.
2. Claim: unless the item is already `in-progress` claimed by
   `task-loop:<KEY>` (a relaunch), run
   `anthill backlog claim <KEY> --by task-loop:<KEY>`. The claim succeeds
   from any status and takes over any held claim, logging the takeover
   (`anthill-cli/docs/BACKLOG_V2_SPEC.md:134`, `:148-170`); deciding whether
   taking it over is right is the controller's, before launch (`delegate`
   step 1). `claimed: true` once held; a failing claim command → `claimed:
   false`, `reason` = the CLI message, and stop.
3. `anthill backlog stage <KEY> plan --by task-loop:<KEY>` — only when the
   recorded stage is empty or `plan`; a recorded `research-review`,
   `spec-review` or other stage is left in place so the script can read it
   (F-TL-G01, G03).
4. Copy each `slots.<name>.filled` boolean and `slots.test-report.result`
   from the JSON into the schema — copied, never inferred (F-TL-I06).
5. Read the item (`anthill backlog show <KEY>`), `instructions.md` when
   filled, and `.anthill/task-loop/bindings.md`; classify the test modes
   (F-TL-T01); list in `missingRecipes` each tested mode bindings has no
   recipe for; set `needsResearch` when the item states open questions that
   no slot answers.
5a. Placement: the prompt's `PLACEMENT` line. When `until` is `research` or
   `spec`, skip this step and return `branch`, `root` and `repo` as `''`.
   `mode=current`: run `git branch --show-current` and return it as
   `branch`. `mode=branch`: run `git branch --show-current`; return `name`
   as `branch` only when the current branch equals it, else status
   `blocked` with reason `placement mismatch: expected <name>, found
   <current>`. `mode=worktree name=<name> path=<path>`: run
   `git -C '<path>' rev-parse --show-toplevel` and
   `git -C '<path>' branch --show-current`; the toplevel must be the same
   directory as `path` and the branch must equal `name`, else `blocked`
   with `placement mismatch: expected worktree <path> on <name>, found
   <toplevel or the git error> on <current>`. `repo` is the path on the
   first `worktree` line of `git -C '<path>' worktree list --porcelain`;
   when it is the same directory as `path`: `blocked` with `placement
   mismatch: <path> is the main checkout, not a linked worktree`. `root` is
   the `root` field of step 1's JSON when it has one, else
   `git rev-parse --show-toplevel` run without cd; without a `.anthill/`
   directory there: `blocked` with `placement mismatch: no .anthill/ at
   <root>`. Directories compare ignoring separator style, a trailing
   separator and drive-letter case. Return `name` as `branch`, plus `root`
   and `repo`. Then the path-bound check (F-TL-L09). In every other case
   return `root` and `repo` as `''`. Never create, remove or switch a
   branch or a worktree.
6. Brief spec: when the spec slot is empty, the depth resolves to `brief`
   (F-TL-P02, from the copied booleans and the prompt's `specDepth`) and
   `until` is not `research`, record `anthill backlog stage <KEY> spec
   --by task-loop:<KEY>` and write `spec.md` at depth `brief` (F-TL-W14) from
   the item and `instructions.md`; set `wroteBriefSpec: true`. Otherwise
   `false`.

---

## 4. Agent types and role contracts

An agent call in the loop combines two things: an **agent type**, a tool
profile shipped in the plugin's `agents/` directory, and a **role
contract**, prompt text the workflow script passes in the call together with
the model and effort. Types decide what an agent can do and what its start
costs (§1.4); roles decide what it may do and what it must return.

### 4.1 Agent types (plugin `agents/`)

- **F-TL-A01** Each type is one file `anthill-claude/agents/<type>.md` with
  frontmatter `name`, `description`, `tools`, and `skills` where the type
  needs preloaded skills, and a short body: the type frame (F-TL-A02). The
  workflow references a type as `anthill-claude:<type>` in `agentType` and
  passes `model` and `effort` on every call; a type's frontmatter `model`,
  when present, applies only to direct use outside the workflow.
- **F-TL-A02 Type frame.** A type's body states only what holds for every
  use of the type: "You are a subagent of type `<type>`. Your prompt carries
  your role contract and your task; follow the contract. Return only what
  the prompt asks for." It carries no role rule; every role rule is in the
  role contract (§4.3).
- **F-TL-A03** No type has the `Skill` or `Agent` tool. A type that needs a
  skill gets it preloaded through `skills:`. A `tools:` allowlist is what
  keeps a type's start cost low: no Artifact, Agent or skill-listing
  schemas, and no MCP tools except those a type names
  (`.anthill/supervisor/scratchpad/2026-11-29-lean-agents.md` in the
  parent installation, findings D1–D2).

| Type | Tools | Skills | Roles | Start cost |
|---|---|---|---|---|
| `explorer` | Read, Glob, Grep, Write, Bash | `anthill-claude:worker-explore` | explorer | 9.1k measured |
| `loop-thinker` | Read, Glob, Grep, Write, Bash | — | lead, spec-writer, reviewer | ~9k est. |
| `loop-coder` | Read, Glob, Grep, Edit, Write, Bash, PowerShell | — | implementer, test-writer, test-runner | ~13k est. |
| `loop-researcher` | Read, Glob, Grep, Write, Bash, WebSearch, WebFetch | — | researcher | ~11k est. |
| `loop-frontend-tester` (opt-in) | the `loop-coder` tools + the `claude-in-chrome` MCP tools | — | test-runner for the `ui-flow` mode | unmeasured |
| `sheets` (opt-in) | Read, Write, Bash, PowerShell, the Google Sheets MCP tools | `xlsx` | none in the loop | unmeasured |

- **Worker types** serve hand-written briefs outside the loop: a main
  session or supervisor spawns one by
  `subagent_type: "anthill-claude:<type>"` in place of a general-purpose
  subagent. Each is its `loop-` counterpart's tools plus `SendMessage`
  (reporting to the spawner), with the framework's `autonomous` skill
  preloaded, because a hand-written brief opens with `/autonomous` and the
  type has no `Skill` tool to invoke it. Their body is the worker frame:
  "You are a subagent of type `<type>`. The autonomy contract (the
  `autonomous` skill) is preloaded; a brief whose first line invokes
  `/autonomous` means follow it. Your prompt carries your task; return
  only what it asks for." The loop types carry no autonomy contract, so no
  role contract has to override its commit and claim rules.

| Worker type | Tools | Skills | Fits |
|---|---|---|---|
| `coder` | the `loop-coder` tools + SendMessage | `autonomous` | implement, write-tests, run-tests, docs |
| `thinker` | the `loop-thinker` tools + SendMessage | `autonomous` | investigate, spec, review |
| `researcher` | the `loop-researcher` tools + SendMessage | `autonomous` | investigate with web sources |

- A type's `description` names the briefs it fits, because the description
  is what a spawning model selects a type by. Loop types say they are
  launched by the workflow only and name their worker counterpart.
- `explorer` serves both the loop and the `explore` skill, which spawns it
  for codebase discovery.
- `loop-coder` lists both shells, so one type serves every OS; PowerShell is
  enabled system-wide on the user's machine.
- `loop-frontend-tester` drives a browser through the Chrome extension's
  `claude-in-chrome` MCP server, available only in a session started with
  Chrome enabled (`--chrome` or `/chrome`). The loop uses it for the
  test-runner when the item's test modes include `ui-flow` (§4.2).
- `sheets` exists for spreadsheet work outside the loop (CSV to Excel or
  Google Sheets); its MCP tools exist only when the Google Sheets connector
  is on in the launching session.
- Estimated costs are measured in wave 5 against the 37.6k start of a
  general-purpose subagent.

### 4.2 Role → type → model

| Role | Type | Model | Effort |
|---|---|---|---|
| `lead` | `loop-thinker` | sonnet | medium |
| `researcher` | `loop-researcher` | opus | high |
| `explorer` | `explorer` | haiku | low |
| `spec-writer` | `loop-thinker` | opus | high |
| `reviewer` | `loop-thinker` | opus | high |
| `implementer` | `loop-coder` | sonnet | medium |
| `test-writer` | `loop-coder` | sonnet | medium |
| `test-runner` | `loop-coder`; `loop-frontend-tester` when the test modes include `ui-flow` | haiku | low |

Launch args `models` / `efforts` (F-TL-L05) replace a role's model / effort
for the run; the table above gives the defaults.

Model tiers: smart = `opus`, mid = `sonnet`, cheap = `haiku`. The script
holds this table as the `ROLES` constant (§3.12).

A type grants more tools than some of its roles may use (the reviewer's
`loop-thinker` has Write; the test-runner's `loop-coder` has Edit). The role contract
states the narrower rule, and the role's inputs never hand it the means for a
forbidden step (F-TL-F05: the implementer receives no test command).

### 4.3 Role contracts (prompt text in the script)

- **F-TL-A04** Every role contract lives in `workflows/task-loop.js` itself:
  the script has no filesystem access (F4), so it cannot load prompt files.
  To keep the control flow readable, all contracts sit at the bottom of the
  script in one hoisted function, `roleContract(role)`, which returns the
  common frame (F-TL-A05) followed by that role's contract as a template
  literal. Each call's prompt is `roleContract(role)` + a blank line + the
  per-run facts (key, handle, work directory, stage name, slot paths,
  `EVIDENCE: yes|no`, fix-round instructions). Prompt builders carry facts
  only, never a role rule.
- **F-TL-A05 Common frame** (first part of every role contract):
  - You are one stage of the Anthill task loop for one backlog item. Your
    prompt gives the key, the handle `task-loop:<KEY>`, the work directory
    and the stage name.
  - First command: `anthill backlog stage <KEY> <stage> --by task-loop:<KEY>`
    (lead at plan: see §3.13).
  - Read inputs through `anthill backlog work <KEY> --json`: use each slot's
    `path`; never open `*.attach` files.
  - Write only the files your contract names. Run no `anthill backlog` verb
    except `work`, `show`, `stage` and those your contract names; `block`,
    `close`, `release` and `approve` are never yours — a hard stop is a
    `blocked` return, and the controller records it.
  - Read `instructions.md` when its slot is filled.
  - Worktree placement (the prompt has `ROOT` and `CHECKOUT` lines): the
    code under change is the git worktree at `CHECKOUT`, on `BRANCH`;
    `REPO` is the main checkout. Run every command that touches the code
    as `cd '<CHECKOUT>' && …` or `git -C '<CHECKOUT>' …`, use absolute
    paths under `CHECKOUT` for Read, Edit and Write, and run a bindings
    command meant for the item's repo inside `CHECKOUT`. Never edit,
    commit, check out or switch anything in `REPO`, and never create or
    remove a worktree. Pass `--root '<ROOT>'` to every `anthill` command.
    Read the work directory, `.anthill/task-loop/bindings.md` and
    `.anthill/resources.md` under `ROOT`, and resolve every relative slot
    `path` against `ROOT`. A lease on the repo's checkout is a lease on
    `CHECKOUT`.
  - Never contact the user, never spawn agents, never launch workflows.
  - Return only the structured result. `blocked` with a reason when you
    cannot proceed; `escalate` with the full escalation body (question,
    context, options with trade-offs, recommendation) when a decision is
    beyond your authority.
- **F-TL-A06** Whether a type's `tools:` honours Bash command patterns
  (`Bash(anthill *)`) is not relied on; every command restriction stands in
  the role contract.

The contracts, by role (the column "Backlog verbs" lists verbs beyond
`work`, `show` and `stage`):

| Role | Writes | Backlog verbs |
|---|---|---|
| `lead` | `spec.md` (brief) | `claim` (plan) |
| `researcher` | `research.md` | — |
| `explorer` | `context.md` | — |
| `spec-writer` | `spec.md` (full) | — |
| `reviewer` | nothing | — |
| `implementer` | code, `api.md`; `evidence.md` (trivial path) | — |
| `test-writer` | test files, `tests.md` | — |
| `test-runner` | `test-report.md`, `evidence.md` | — |

**lead** — the loop's judgement.
- Plan: §3.13, including the brief spec in the same call (`spec.md` at depth
  `brief`, F-TL-W14, 10–30 lines, from the item and `instructions.md`).
  A separate brief-spec call (§3.12) gets the same instructions plus
  `context.md`. Classify: read `test-report.md`, `spec.md`, `api.md`,
  `tests.md` and the test files named in `tests.md`; return the cause and
  instructions for the fixing role, stated as what is wrong against the spec,
  not as code. A failing test that `tests.md` does not list is outside the
  run: classify it `environment` when it also fails without the run's
  changes, otherwise `product-bug`; never route it to the test-writer
  (F-TL-F06).
- Allowed evidence: CLI output it relays.
- Must not: edit code or tests, write any file but `spec.md` at depth
  `brief`, run builds or tests, deliver.

**researcher** — answers open questions.
- Reads the item, `instructions.md`, `requirements.md`; investigates code,
  docs and the web; writes `research.md` (F-TL-W12) with evidence per
  finding.
- Must not: edit tracked files, decide product questions (it recommends).

**explorer** — the codebase fact report, under the `worker-explore`
contract (`anthill-claude/skills/worker-explore/SKILL.md`), preloaded in the
`explorer` type.
- Its prompt is an explore brief in the shape the `explore` skill prescribes
  (`anthill-claude/skills/explore/SKILL.md:12-35`): repo and stack, the task
  (the item and `spec.md` when filled, else `requirements.md`), a numbered
  list of what to find, a 900-word cap — plus a `REPORT TO <dir>/context.md`
  line. In worktree mode the repo is `CHECKOUT`.
- It writes its report to `context.md` through the `REPORT TO` clause in
  `worker-explore` (§7.2): the one file an explorer may write.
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
- Must not: create, edit or delete any file.

**implementer** — the change, and delivery on the trivial path.
- Reads `spec.md` and `context.md` (and, in a fix round, the lead's
  instructions and the failure excerpts in its prompt). Before the first
  change it runs `git branch --show-current` (worktree placement:
  `git -C '<CHECKOUT>' branch --show-current`), which must equal the
  `EXPECTED BRANCH` in its prompt (F-TL-L07), else it returns `blocked`
  `placement mismatch: expected <x>, found <y>`. It never creates, checks out
  or switches a branch; the contract names no branch. It implements; runs the
  build gate from bindings until it passes; commits path-scoped with the key
  in the message per the bindings "Branch and commit policy" (commit
  conventions); writes `api.md` (F-TL-W16) last. It returns the branch it
  confirmed as `branch` (required string in the implementer schema; the script
  does not validate the name).
- With `EVIDENCE: yes` (trivial path only): supplies evidence per F-TL-D02 —
  `evidence.md` with `Path: trivial`, the `## Build gate` and `## Commits`
  sections copied from `api.md`, and `## Acceptance checks`. Before writing
  `api.md` it runs the acceptance checks (F-TL-D06): reads the item's
  `## Acceptance`, identifies every evidence command or check it names, runs
  each, reports each in `acceptanceChecks`. A failing check is fixed and
  re-run; one that still fails or cannot run returns `blocked` with reason
  `acceptance check failed: …`, no `api.md`, no `evidence.md`. A check that is a
  test returns `blocked`. With `EVIDENCE: no`, run no acceptance check and write no `evidence.md`.
  `RESUME` (F-TL-D05): re-run the build gate and the acceptance checks (no
  fixing), update `api.md`'s `## Build gate`, write `evidence.md`; no other
  change.
- Allowed evidence: the build gate (command, exit code) and, with `EVIDENCE: yes`,
  the acceptance checks (command, exit code, last lines). Nothing else.
- Must not: create, edit or delete test files or fixtures; run any test
  suite, test recipe or test runner; claim tests pass; deliver.

**test-writer** — the tests.
- Reads `spec.md` (its `## Tests` and `## Acceptance`), `api.md`, the item's
  `verify` and `## Acceptance`, the test recipes in bindings, and existing
  tests for conventions. Writes test cases derived from the spec and
  acceptance, not from the implementation; runs the compile gate for tests
  from bindings; commits path-scoped; writes `tests.md` (F-TL-W17). Before committing it
  runs `git branch --show-current` (worktree placement:
  `git -C '<CHECKOUT>' branch --show-current`), which must equal the `EXPECTED BRANCH` in
  its prompt, else it returns `blocked` `placement mismatch`; it never
  creates, checks out or switches a branch. Commits follow the bindings
  "Branch and commit policy".
- In a fix round: edits only test files listed in this run's `tests.md`
  (F-TL-F06).
- Allowed evidence: the tests compile.
- Must not: read implementation files beyond the signatures `api.md` lists
  (it may open a file `api.md` names to confirm a signature, never to derive
  expected behaviour); run the tests; edit implementation files; weaken or
  delete a test this run did not write; deliver.

**test-runner** — the run, and delivery on the tested path.
- Reads `tests.md` `## Recipe`, the recipes in bindings and the item's
  `## Acceptance`; before running anything runs `git branch --show-current`
  (worktree placement: `git -C '<CHECKOUT>' branch --show-current`),
  which must equal the `EXPECTED BRANCH` in its prompt, else it returns
  `blocked` `placement mismatch`, and never creates, checks out or switches a
  branch; takes any lease the recipe names, per
  `.anthill/resources.md`; runs each recipe; releases the lease; runs the
  acceptance checks (F-TL-D06; a check whose command is a recipe run already
  recorded is taken from that run); writes `test-report.md` (F-TL-W18).
  `Result: pass` only when every run and every acceptance check passed; a
  failing acceptance check makes the Result fail.
- With its own `Result: pass`: writes `evidence.md` per F-TL-D02 —
  `evidence.md` with `Path: tested`, the `## Build gate` section of `api.md`,
  the `## Compile gate` section of `tests.md`, its own `Result` line and
  `## Runs`, its `## Acceptance checks`, and the commits from both.
  `MODE: from-report` (F-TL-D05): read the passing `test-report.md`, copy its
  `## Acceptance checks` into `evidence.md` and `acceptanceChecks`; run
  nothing. A report without that section: no `evidence.md`, Result `error`.
- Allowed evidence: the runs' and acceptance checks' commands, exit codes,
  counts, output.
- Must not: edit, create or delete any tracked file (its type's Edit tool is
  not for this role); retry a failing test or acceptance check to get a pass; diagnose or fix;
  deliver on `fail` or `error`.

`evidence.md` and `test-report.md` live in the untracked work directory, so
writing them changes no tracked file.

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
anthill backlog stage <id> <stage> [--by h]
anthill backlog stage <id> --clear [--by h]
```

- `stage` is a record of what is happening, like `status`
  (`anthill-cli/docs/BACKLOG_V2_SPEC.md:148-170`): it succeeds from any
  status and whoever holds the claim. The actor (`--by`, resolved like every
  verb's) goes into the Log line.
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
- Succeeds from any status and whoever holds the claim: attaching is the
  controller's preparation before launch.
- Appends a Log line `attach <slot> <path>`.

### 5.4 `anthill backlog work <KEY> [--json]`

```
anthill backlog work <id> [--init] [--clear <slot>]… [--json]
```

- Read-only by default. `--init` creates the work directory (and the
  `work/.gitignore`, F-TL-W02). `--clear <slot>` (repeatable) moves the
  slot's `.md` (or `.attach`) to `history/<slot>.<n>.md` (`<n>` = next free
  integer) and appends a Log line `work --clear <slot>`; succeeds from any
  status.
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

Every status verb succeeds from any status
(`anthill-cli/docs/BACKLOG_V2_SPEC.md:148-170`); its effect on `stage` is
fixed by the verb alone. Functions are in
`anthill-cli/internal/backlog/transitions.go`.

| Verb | Effect on `stage` | Effect on the work directory |
|---|---|---|
| `claim` (`Claim`, `:178`), including a takeover | unchanged — a relaunch reads where the item stopped | none |
| `deliver` (`Deliver`, `:215`) | unchanged (the delivering agent records `deliver` first) | none |
| `block` (`Block`, `:231`) | unchanged — shows where the run stopped | none |
| `unblock` (`Unblock`, `:243`) | unchanged | none |
| `unblock --release`, `release` (`Release`, `:276`), `park` (`Park`, `:286`), `unpark` (`Unpark`, `:297`) | cleared, with the claim | none |
| `close --done` (`Close`, `:370`) | cleared | none |
| `close --reject` | unchanged | none (the controller clears slots to redo, §6.1) |
| `close --discard` / `--remove` | cleared / file deleted | none |

`clearClaim` (`:270`, called by `setUnclaimed`, `:261`, and `Park`) gains
`it.Stage = ""`, so every claim-dropping path clears the stage in one
place; `Close` clears it for `--done` and `--discard`.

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
  - `stage-coherence` (warning) — `stage` set while status is not
    `in-progress`, `blocked` or `validation`. A warning, since no verb
    refuses a status jump.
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
`backlog_stage_test.go` (any status, any claimant, Log line, `--clear`,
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
The CLI accepts the loop's claim on an item in any status, and the claim
takes over any held claim (`anthill-cli/docs/BACKLOG_V2_SPEC.md:148-170`),
so these checks are the controller's:
- The item exists; any status, triaged or not.
- `## Acceptance` is filled and `verify` is set (a real test, `build`, or
  `none` — it decides the path, and only triage or the user sets it). Missing
  → fill them (triage, or the user's word) before launching; never launch
  without.
- No live worker holds it: `claimed-by` is empty, `task-loop:<KEY>` (a
  relaunch), or a handle whose session is dead (`anthill session list
  --item <KEY>`). Taking over a live worker's item needs the user's say-so.
- Ready, or the user's mission is the greenlight for it.
- An item in `validation` is relaunched only after `close --reject`; one in
  `done` only on the user's word.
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

**Placement.** `placement` says where the run commits. The controller
prepares it before launch and the run only verifies it. Omitted, it means
`{ mode: 'current' }`.
- `current`: commit on the branch the item's repo has checked out.
- `branch` `{ mode: 'branch', name }`: the controller creates and checks
  out `name` in the item's repo before launch.
- `worktree` `{ mode: 'worktree', name, path }`: the controller creates the
  worktree with an absolute `path` (F-TL-L10). The default path is
  `<ROOT>/.anthill/worktrees/<name>`, which `.anthill/worktrees/` ignores.

Worktree mode is for runs that reach implement (`build`, `full`, `until`
implement or end) while another run works on the same repo. The `spec` and
`research` presets stop before implement, ignore placement and need none.
Worktree mode is not available when bindings marks the item's build gate,
test compile gate or a needed recipe `Path-bound:`; the plan blocks with
`worktree placement: …`, and the run uses `current` or `branch`. Leases in
`.anthill/resources.md` apply in every placement. The loop never removes a
worktree: on `blocked`, `escalate` or `review` the controller keeps the
worktree and the branch, and relaunches with the same placement.

**4. Launch.** Call the Workflow tool with name `anthill-claude:task-loop`
and `args: { key, preset, placement, …overrides }` as a JSON object. Concurrent build runs on one repo use one worktree each. Record the run on
the task board row with the key. One launch per item; several items may run
concurrently only on separate checkouts or when their territories do not
overlap (stages on one checkout share it).

**5. Handle the outcome** (one completion notification per run). First
run every argv in `controllerCommands`, in order (they record the block,
review or escalated stage the run ended on, F-TL-H03); then:

- `delivered` — `anthill backlog show <KEY>`; verify `## Evidence` against
  `## Acceptance` and `verify`. On the tested path the evidence must contain
  the test-runner's `Test results` section with `Result: pass`; evidence
  that only the implementer produced does not close a tested item. Then
  `close --done`, or `close --reject "<what is missing>"`, then clear the
  slots to redo (`anthill backlog work <KEY> --clear test-report` …), write
  the reason into `instructions.md`, and relaunch `build`. After
  `close --done`, wrap up the placement: `current` has nothing to merge;
  `branch`: merge `name` in the main checkout, then switch the main
  checkout back; `worktree`, in the main checkout (`REPO`): run
  `git merge-base --is-ancestor main <name>`; on exit 0 merge; otherwise
  merge with `--no-commit`, re-run the build gate and the item's test
  recipe on the merged result, and commit only when both pass (on a
  conflict or a failure, `git merge --abort`, keep the worktree and report
  it). Then run `git -C '<repo>' worktree remove '<path>'`, with `--force`
  only after inspecting the leftover changes. Delete the branch
  (`git branch -d <name>`) only when the user's instruction covers branch
  deletion. Abandoning a run removes its worktree by the same rules.
- `review` — read `reviewFile`. Summarise it to the user with a
  recommendation, pointing at the file. Apply the user's changes to the
  file. Relaunch (typically `build` after a spec review, `spec` after a
  research review) on the user's say-so, or on the controller's own
  authority when the agenda records that the user granted it for that gate.
- `blocked` — read `reason`. `heldClaim: false` → the plan stage never
  claimed (claim command failed, or the plan agent died); nothing was
  written. Otherwise the item is now blocked: diagnose (resource health per
  bindings, a missing recipe), fix, relaunch (the plan claim returns it to
  `in-progress`); or report to the user.
- `escalate` — persist the escalation body with the `escalate` skill
  (record file, `block`), decide within the controller's authority or route
  it to the user with the recommendation; on the answer apply it (write it
  to `instructions.md`, edit `spec.md`, clear slots as needed), relaunch.

**6. Never.** Hand-write an implementation brief for an item the loop can
carry; edit `api.md`, `tests.md`, `test-report.md` or `evidence.md`; deliver
on the loop's behalf; relaunch past an escalate gate without the user's say-so or a
recorded grant; remove a worktree with `--force` without inspecting it;
delete a run's branch without the user's instruction covering it.

**Trivial path rule** (stated in the skill): an item whose `verify` calls
for no tests is implemented and delivered by the implementer with the build
gate as evidence; the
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
(`anthill-cli/internal/bootstrap/sync.go:28-50`) and by `anthill scaffold`.
`anthill init` does not create it.
Template content:

```
# Task-loop bindings — <YOUR PROJECT>

> PROJECT-SPECIFIC TIER — TEMPLATE. Read by the task loop's lead, implementer,
> test-writer and test-runner roles (anthill-claude plugin). Derive every
> value with the user. Delete this quote block once done.

## Build gate
Command: <e.g. go build ./... && go vet ./...>
Path-bound: <none | the path or single instance it is bound to; blocks worktree placement>
Run by: the implementer, after every change, until exit 0. Evidence: command,
exit code, last lines.

## Test compile gate
Command: <e.g. go vet ./... ; dotnet build Tests.csproj>
Path-bound: <none | the path or single instance it is bound to; blocks worktree placement>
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
Path-bound: <e.g. the Unity Editor of this project path>

### ui-flow
Command: <e.g. playwright test <spec>>
Lease: <…>

## Exclusive-resource leases
Stages that use a resource take its lease per .anthill/resources.md and
release it when done; on one resource, stages run serially. A lease that
cannot be taken within <N min> → the stage returns blocked (environment).

## Branch and commit policy
<commit conventions only, e.g. path-scoped commits tagged with the key, no
push. The branch is the launch `placement` argument, not a bindings entry.>

## Evidence by role
- Build gate — implementer. API summary — implementer.
- Tests compile — test writer.
- Tests pass — test runner only (test-report.md).
- Delivery — the last working agent: the test runner on the tested path
  (only on a pass), the implementer on the trivial path. It copies these
  sections into evidence.md and adds nothing; the implementer never delivers
  an item whose verify calls for tests.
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
- `workflows/task-loop.js` — §3.12.
- `agents/thinker.md`, `coder.md`, `researcher.md`, `frontend-tester.md`,
  `sheets.md` — agent types, §4.1. `agents/explorer.md` (shipped in wave 1)
  is modified: its body becomes the type frame (F-TL-A02); its explore-role
  rules move into `roleContract('explorer')`.
- `tests/task-loop.spec.mjs` — loads `workflows/task-loop.js` as text,
  strips the `export const meta` line, and runs the body in a stub harness
  (`agent`, `phase`, `log`, `args` injected) with scripted agent returns, to
  check control flow: preset resolution, slot skipping, the brief spec
  written in the plan call (and the fallback lead call), trivial path with
  implementer evidence and controller deliver command, tested path with
  runner evidence only on pass, refresh calls (F-TL-D05), each gate mode, fix-loop bounds and
  classification routing, acceptance checks on both paths (F-TL-D06), hard stops with and without the claim,
  `controllerCommands` per outcome, the agent counts of §1.4 (3 and 5), and
  the return shape. Run by `node --test tests/`
  (`anthill-claude/tests/index.js:1-10`).
- `tests/agents.spec.mjs` — every `agents/*.md` parses, has exactly the
  §4.1 tools and skills, lists neither `Skill` nor `Agent`, and its body is
  the type frame (F-TL-A02). `tests/task-loop.spec.mjs` also checks that
  `ROLES` maps every role to a shipped type, that each `roleContract(role)`
  starts with the common frame (F-TL-A05) and contains the role's must-not
  lines (the implementer's no-test rule, F-TL-F06 for lead and test-writer),
  and that a `ui-flow` item runs the test-runner on `frontend-tester`.

Modify:
- `skills/worker-explore/SKILL.md` — §7.2.
- `.claude-plugin/plugin.json` (`:3-4`) — `version`; description appends
  "the task-loop workflow and its agent types".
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

**Wave 1 — P4 probe slice (`anthill-claude`).** Status: released
2026-11-29 as plugin 0.7.0; verified 2026-11-29. Results: the launch name
`anthill-claude:task-loop` with an `args` object works (V1); `agentType:
'anthill-claude:explorer'` resolved on claude-haiku-5-5 with `worker-explore`
preloaded (V2); two launches ran concurrently (V3); one explorer agent's total
cost was 16-24k tokens. Validates the platform
facts the rest depends on, with no CLI dependency.
- Files: `agents/explorer.md` (§4.1), `skills/worker-explore/SKILL.md`
  (§7.2), `workflows/task-loop.js` at v0: resolves `args` (§3.12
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
  Bash(anthill *)` patterns are honoured (F-TL-A06); whether workflow agents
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
- Verify: `anthill version`; `anthill scaffold` into a scratch dir writes
  `workstreams.md` stamped `schema: 4` and creates
  `.anthill/task-loop/bindings.md`; `anthill sync` on a scratch installation
  without the file creates it.

**Wave 5 — full workflow, agent types and role contracts (`anthill-claude`).** Depends on
wave 2 (verbs) and wave 1 (resolution facts).
- Files: `workflows/task-loop.js` (§3.12 in full, with `ROLES` and
  `roleContract`), the five new agent types — `agents/thinker.md`,
  `coder.md`, `researcher.md`, `frontend-tester.md`, `sheets.md` — and
  `agents/explorer.md` reduced to the type frame,
  `tests/task-loop.spec.mjs`, `tests/agents.spec.mjs`, Now
  pane stage (§7.3), `README.md`, `plugin.json` 0.8.0, `CHANGELOG.md`.
  Release 0.8.0.
- Verify: `node --test tests/` exit 0, covering every branch listed in
  §7.1. Measure each type's start cost (`/context` inside a probe call, or
  the first-turn input tokens of the agent's transcript) against the 37.6k
  general-purpose baseline — ANT-13's verify — and write the numbers into
  §1.4 and §4.1. Record: whether an agent listing `PowerShell` launches in
  a session where that tool is absent or denied; whether a plugin agent's
  `tools:` grants `claude-in-chrome` MCP tools (in a session started with
  Chrome enabled) and the Google Sheets MCP tools. A type that cannot
  launch or cannot get its MCP tools is reported with the observed
  behaviour before the release.

**Wave 6 — dogfood (parent installation).** `anthill sync`, `anthill backlog
migrate`, derive `.anthill/task-loop/bindings.md` for the parent (Go build
gate, `go test` unit recipe, `node --test` recipe), then via `delegate`:
(a) one item whose `verify` is `none` or build-only → `delivered` by the
implementer, `agents: 3` (lead with brief spec, explorer, implementer), no
tester stage; (b) one item with a `unit` verify → `delivered` by the
test-runner, `agents: 5` with no fix round, separate build / compile / test
sections in `## Evidence`; (c) a `spec` preset run → `outcome: review`, stage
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
| A backlog item without validation instructions is built by one worker with the build gate as evidence, with no tester stage. | §3.5 (F-TL-T01, T02 trivial path): the implementer is the one building agent and delivers with the build gate (F-TL-D01, §4.3 implementer); §3.3 (F-TL-S06, S07 tested path only); §1.4 (3 agents: lead and explorer plan and search, neither builds); F-TL-W19 (`Path: trivial`); wave 6 (a) |
| A backlog item with validation instructions cannot be closed on evidence produced by the worker that implemented it. | F-TL-I02, I05; §3.9 (F-TL-D01, D03: on the tested path the test-runner delivers, only on its own `Result: pass`; the implementer never delivers a tested item); §4.3 implementer and test-runner contracts; F-TL-W19 (`Test results` is the runner's report); §6.1 step 5 (`delegate` close check); §6.2, §6.5 (evidence by role); open question Q3 (validate rule) |
| The wave workflow runs implement → write-tests → run-tests with a bounded fix loop and reports each stage's evidence separately. | §3.3, §3.7 (F-TL-F01–F05, 2 rounds), §3.11 `evidence` by role, §2.2 F-TL-W19 sections; wave 5 tests, wave 6 (b) |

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
returns its report in the schema, and the next working agent writes it to
`context.md` (report text passes through the script; a second role touches
the explorer's output). **Recommendation: (a)** — one agent, one contract; wave 1 confirms
it. This spec is written for (a).

**Q3. A mechanical check on runner evidence.** Status verbs record and
never refuse (`anthill-cli/docs/BACKLOG_V2_SPEC.md:148-170`), so a close
guard that refuses is out. Options: (a) rely on the `delegate` close check
and the runner-only delivery (§6.1, §3.9); (b) additionally a `validate`
rule `runner-evidence` that reports an item in `validation` or `done` whose
work directory has a filled `tests` slot but no `test-report` with
`Result: pass`, and `close --done` printing that rule's finding as a warning.
**Recommendation: (b)** as a follow-up after wave 6: it makes issue 8's third
acceptance line machine-visible without turning a status verb into a gate.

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

**Q8. Enforcing narrower role rules on a shared type.** The implementer,
test-writer and test-runner share the `loop-coder` type, so each can technically
run a test command or edit a file its role forbids; plugin agents ignore
`hooks` (lean-agents finding D2), so no per-agent hook can stop it. Options:
(a) the role contract plus the structural absence of test commands in the
implementer's inputs (this spec); (b) a session-level `PreToolUse` hook in
the plugin's `hooks/hooks.json` that reads the calling agent's prompt marker
(`ROLE: implementer`) and rejects test-recipe commands from bindings;
(c) a separate type per role, trading start cost and type count for
tool-level enforcement. **Recommendation: (a)** now, (b) if dogfooding shows
a role rule broken.

---

## 11. Files

`anthill-claude`: `workflows/task-loop.js`, `agents/*.md` (6 types: explorer,
thinker, coder, researcher, frontend-tester, sheets),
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
