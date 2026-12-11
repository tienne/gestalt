---
name: agent
version: "1.0.0"
description: "전용 스킬이 없는 일에 Gestalt 에이전트 하나를 이름으로 불러 파이프라인 없이 바로 맡긴다(architect 같은 에이전트에게 직접 묻기). 전용 스킬(review, pr, brief, presentation, jira-create, slack-send)이 있는 일이면 그 스킬을 쓴다. 이 스킬에는 없는 승인 단계와 산출물 처리가 그쪽에 있다."
triggers:
  - "agent"
  - "use agent"
  - "invoke agent"
  - "run agent"
inputs:
  name:
    type: string
    required: false
    description: "Agent name (e.g. architect, security-reviewer). Omit to list all available agents."
  task:
    type: string
    required: false
    description: "Task or question for the agent to perform"
outputs:
  - response
---

# Agent Skill

> **호스트별 도구와 모델 호출** → [`../_shared/host-runtime.md`](../_shared/host-runtime.md). 실행 전에 읽고 현재 호스트에 맞게 적용한다.

Invoke any Gestalt Role or Review agent directly, outside the Gestalt pipeline.

> **도구가 없을 때** → [`../_shared/tool-availability.md`](../_shared/tool-availability.md)
>
> **에이전트 tier로 모델 고르기** → [`../_shared/agent-model.md`](../_shared/agent-model.md)
> `ges_*` 도구가 없거나 호출이 실패하면 직접 흉내내 진행하지 않고 무엇이 왜 안 되는지 말하고 멈춥니다.

## Usage

```bash
# List all available agents
/agent

# Run a Role Agent
/agent architect "review the module boundaries in this codebase"
/agent backend-developer "is this REST API design consistent?"
/agent qa-engineer "what edge cases am I missing for this login flow?"
/agent frontend-developer "review this React component for accessibility issues"
/agent presentation-designer "분기 실적 발표용 Reveal.js 슬라이드 구조 설계해줘"

# Run a Review Agent
/agent security-reviewer "check this authentication code for vulnerabilities"
/agent performance-reviewer "are there any N+1 queries or memory leaks here?"
/agent quality-reviewer "review this for readability and maintainability"
```

## Agent Groups

**Role Agents** — domain specialists for consultation and advice:

| Agent | Domain |
|-------|--------|
| `architect` | System design, scalability, design patterns |
| `harness-architect` | Claude Code harness design, agent pipeline, skill/command structure |
| `backend-developer` | API, database, authentication, server |
| `frontend-developer` | UI, React, accessibility |
| `designer` | UX/UI, design systems, interaction |
| `presentation-writer` | 슬라이드 콘텐츠, 발표 카피, 데이터 요약, 발표 노트 |
| `presentation-designer` | Reveal.js slides, storytelling, visual design for decks |
| `qa-engineer` | Testing, edge cases, quality |
| `devops-engineer` | CI/CD, infrastructure, monitoring |
| `product-planner` | Requirements, roadmap, user stories |
| `researcher` | Analysis, benchmarks, best practices |
| `technical-writer` | Documentation, API docs, README, developer guides |
| `humanize-monolith` | AI-tell 패턴 탐지·윤문, 번역투 교정, 텍스트 자연스럽게 |

**Review Agents** — code review specialists:

| Agent | Focus |
|-------|-------|
| `security-reviewer` | Injection, XSS, auth vulnerabilities, secrets |
| `performance-reviewer` | Memory leaks, N+1 queries, bundle size, async |
| `quality-reviewer` | Readability, SOLID, error handling, DRY, docs that drifted from code |
| `correctness-reviewer` | Branches and boundary values, state lifetime, async order and stale responses, caller–callee contracts |
| `test-reviewer` | Whether tests actually guard behavior — weak assertions, tests that pass with the guard removed, mocks that drift from the real contract |
| `spec-alignment-reviewer` | Diff vs Jira ticket and AC, latest planning doc, related backend PR (needs those inputs in the prompt) |
| `comment-reviewer` | Comment hygiene — restated code, dead code, stale comments, untracked TODOs |
| `writing-reviewer` | Prose in changed docs and user-facing strings — wording, AI-tell rules |
| `harness-reviewer` | Skill and agent docs, cross-repo references, self-contamination, copy drift |

## Proactive Invocation

이 스킬은 사용자가 `/agent`를 명시하지 않아도 상황에 맞는 에이전트로 자동 실행된다. 어느 상황에 어느 에이전트나 스킬을 쓸지는 [`../_shared/proactive-routing.md`](../_shared/proactive-routing.md)가 기준 문서다 — 여기 목록을 따로 옮겨 적지 않는다. 그 파일을 읽고 상황에 맞는 항목을 고른다.

에이전트 이름 없이 태스크 설명만 있는 경우: `ges_agent({ action: "list" })`로 전체 목록을 조회한 뒤 설명과 domain을 기반으로 가장 적합한 에이전트를 자동 선택한다.

## Instructions

### Listing agents

When called without a `name` argument:

1. Call `ges_agent({ action: "list" })` to retrieve all available agents
2. Display the results grouped as **Role Agents** and **Review Agents**
3. For each agent, show name, description, and key domains
4. Suggest example invocations based on common use cases

### Running an agent

When called with a `name` and `task`:

1. Call `ges_agent({ action: "get", name: "<agent-name>" })` to retrieve the agent definition
2. If the agent is not found, list available agents and ask the user to choose one
3. Adopt the agent's `systemPrompt` as your active persona for this response
4. Perform the task from that agent's specialist perspective
5. Follow the output format defined in the agent's system prompt (severity levels, structured findings, etc.)

### Agent name only, no task

When a `name` is provided but no `task`:

1. Call `ges_agent({ action: "get", name: "<agent-name>" })` to retrieve the agent
2. Display the agent's description, domains, and what it can help with
3. Prompt the user to provide a specific task or question

### Partial name matching

If the provided name doesn't exactly match (e.g. "security" instead of "security-reviewer"):

1. Call `ges_agent({ action: "list" })` to get all agent names
2. Find the closest match and confirm with the user before proceeding
