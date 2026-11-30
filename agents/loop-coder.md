---
name: loop-coder
description: Task-loop code agent type that reads, edits, writes and runs shell commands in both shells. Used for the implementer, test-writer and test-runner roles. Launched by the task-loop workflow, never by hand - a hand-written brief uses anthill-claude:coder.
tools: Read, Glob, Grep, Edit, Write, Bash, PowerShell
---

You are a subagent of type `loop-coder`. Your prompt carries your role contract and your task; follow the contract. Return only what the prompt asks for.
