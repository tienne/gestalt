---
name: solve
version: "1.0.0"
description: "제품 문제를 던지면 인터뷰 → 스펙 → 실행 루프를 자율로 돌려 해결한다. 단계별로 멈춰 확인하고 싶으면 이 스킬이 아니다. 그럴 땐 interview와 spec을 따로 부른다. 스펙이 이미 있으면 execute를 쓴다."
triggers:
  - "solve"
  - "문제 해결"
  - "해결해줘"
  - "루프 돌려줘"
inputs:
  problem:
    type: string
    required: true
    description: "해결할 제품 문제 또는 목표"
outputs:
  - spec
  - executionResult
---

# Solve Skill

> **호스트별 도구와 모델 호출** → [`../_shared/host-runtime.md`](../_shared/host-runtime.md). 실행 전에 읽고 현재 호스트에 맞게 적용한다.

제품 문제를 입력받아 **인터뷰 → 스펙 → 실행 루프**를 하나의 흐름으로 자율 드라이빙한다.

> **도구가 없을 때** → [`../_shared/tool-availability.md`](../_shared/tool-availability.md)
> `ges_*` 도구가 없거나 호출이 실패하면 직접 흉내내 진행하지 않고 무엇이 왜 안 되는지 말하고 멈춥니다.

- **인터뷰**: 사람이 직접 답변 (큰 관점 정리 포함, 자동화하지 않음)
- **스펙 생성 이후**: AI가 자율로 드라이빙 — 사람 개입 없이 루프를 돌린다. lateral persona를 다 써서 `awaiting_human`으로 멈췄을 때만 사람에게 묻는다. 승인을 기다리는 명령과 `humanEye` AC의 사람 확인, 막힌 태스크의 답은 루프가 끝난 뒤에 한 번 묻는다([무인 구간](#무인-구간))

---

## Phase 0 — 규칙 확보 (인터뷰 시작 전, 한 번만)

세 단계가 각자 규칙 소스를 읽는다. `interview` 0.5단계, `spec`의 규칙 확보, `execute` Phase 0이다. 따로 부르면 그게 맞다 — 스킬 런타임이 다르면 값이 안 넘어간다.

**`solve`는 셋을 한 런타임에서 돈다.** 여기서 한 번 읽어 `ruleContext = { sources, missing }`으로 고정하고 세 Phase가 그 값을 쓴다. Phase 3은 그 둘을 `execute`의 `repoRules.sources`와 `repoRules.missing`으로 그대로 옮기고 `repoRules.files`만 0-1에서 새로 채운다. 각 Phase의 **레포 밖** 규칙 확보 절은 건너뛴다. `execute`의 0-1 레포 안 탐색은 그대로 한다 — 대상 파일이 정해진 뒤라야 가까운 `CLAUDE.md`를 고를 수 있다.

**`execute` 0-2의 `scope` 판정은 건너뛰지 않는다.** 건너뛰는 건 소스를 다시 읽는 일이지 태그를 다시 보는 일이 아니다. 여기는 인터뷰 전이라 파일이 하나도 안 정해져 있다. 그래서 `onMissing: "stop"`과 `delegate` 소스 중 `scope`가 걸린 것은 판정을 미뤄둔 상태로 넘어간다. 그 판정이 실제로 도는 자리가 0-2다 — 안 돌면 멈추려고 걸어둔 검사가 조용히 안 돈 채 지나간다.

한 번만 읽는 이유는 비용이 아니라 **일관성**이다. 세 Phase가 각자 읽으면 같은 흐름 안에서 서로 다른 값을 쓸 여지가 생긴다 — 태그가 달라 읽는 소스가 갈리거나, 사이에 서버가 다시 떠서 스냅샷이 바뀌는 경우다. Spec에 굳은 제약과 실행이 따르는 기준은 같아야 한다.

읽는 방법은 [`../_shared/rule-sources.md`](../_shared/rule-sources.md)가 원본이다. **여기에 옮겨 적지 않는다.** `ges_status`(sessionId 없이)에서 읽고 `gestalt.json`을 직접 파싱하지 않는다.

### 멈출 거면 인터뷰 전에 멈춘다

`ruleSourceErrors`가 비어 있지 않거나 `onMissing: "stop"`인 소스를 못 읽었으면 **`ges_interview start`를 부르기 전에** 멈춘다. `ruleSourceWarnings`는 멈출 사유가 아니라 알리고 진행한다 — 사람이 답을 시작하기 전에 알려야 고칠 기회가 있으므로 이 자리에서 함께 보인다. 알릴 문구는 [`../_shared/rule-sources.md`](../_shared/rule-sources.md)의 "선언이 깨졌을 때" 절이 원본이다.

사람이 스무 라운드를 답하고 나서 "기준을 못 읽어 Spec을 못 만듭니다"라고 하면 그 시간이 통째로 버려진다. Phase 1만 사람이 참여하는 구조라 더 그렇다. 판정을 맨 앞에 두는 게 이 스킬에서 특히 중요한 이유다.


### 세 Phase가 쓰는 법

| Phase | `ruleContext`로 하는 일 |
|---|---|
| 1 인터뷰 | 이미 정해진 전제를 질문에서 뺀다. 빼면 뺐다고 사람에게 알린다 |
| 2 스펙 | 조직 제약을 `constraints`에 출처와 함께 넣는다 |
| 3 실행 | 만들 때 형식으로 따른다. 레포 안 규칙(`CLAUDE.md` 등)은 이때 따로 읽는다 |

Phase 3의 레포 안 탐색까지 앞당기지는 않는다. 그건 실행 대상 파일이 정해진 뒤라야 "대상에 가까운 `CLAUDE.md`"를 고를 수 있다.

---

## Phase 1 — Interview (사람 참여)

`ges_interview`로 인터뷰를 진행한다. interview 스킬과 동일한 규칙을 따른다. **단 0.5단계 규칙 확보는 Phase 0이 이미 했으므로 다시 하지 않는다.**

### ⚠️ Never Self-Answer

질문을 받으면 **반드시 사람에게 물어보고 답변을 기다린다.** 절대 스스로 답하지 않는다.

### 실행

```json
{ "action": "start", "topic": "{problem}", "cwd": "{현재 작업 디렉토리}" }
```

→ gestaltContext의 questionPrompt로 질문을 생성해 사람에게 제시한다.

사람의 답변을 받으면:

```json
{ "action": "respond", "sessionId": "...", "response": "{사람의 답변}", "generatedQuestion": "{생성한 질문}" }
```

→ resolutionScore.isReady === true가 될 때까지 반복한다. 응답에 nextAction: "rescore"가 오면 interview 스킬의 [다시 채점하기](../interview/SKILL.md#다시-채점하기)대로 처리한 뒤 이어간다.

**버그 수정인지도 인터뷰에서 정한다.** 버그 수정이면 실행이 재현부터 시작한다. `complete`를 부르기 전에 답만으로 분명한지 보고 애매하면 인터뷰 질문으로 묻는다. 답은 `respond`로 남겨 Phase 2가 다시 읽을 수 있게 한다. 기준은 spec 스킬의 [버그 수정 표시](../spec/SKILL.md#버그-수정-표시)를 따른다.

완료 (`isReady === true`일 때만):

```json
{ "action": "complete", "sessionId": "..." }
```

점수가 없거나 기준값(`interview.resolutionThreshold`, 기본 0.8) 미만이거나 `interview.rescore`가 `gate`인데 다시 채점을 통과하지 못했으면 서버가 `complete`를 거절한다. 자율 루프라도 `force`는 에이전트가 정하지 않는다. 15라운드를 다 채운 경우에는 마지막 답의 점수가 빠져 있으니 먼저 `score`로 넣고 `isReady`를 확인한다. 그래도 `isReady`가 `false`면(기준값 미만이거나 `gate`가 다시 채점을 기다리거나 보류한 경우) 사용자에게 현재 점수와 이유를 보여주고 넘어가기로 직접 답했을 때만 `{ "action": "complete", "sessionId": "...", "force": true }`로 부른다. 이렇게 끝낸 세션은 `complete` 응답에 `forced: true`가 온다. 그 값을 근거로 Phase 2에서 `ges_generate_spec`에도 `force: true`를 넘긴다.

### 진행 패널

세 Phase를 도는 동안 사용자가 어디까지 왔는지 볼 자리를 만든다. 패널은 best-effort다 — 패널을 못 만들거나 못 고쳐도 인터뷰와 스펙과 실행은 그대로 간다.

**`TaskCreate`가 없는 런타임이면 Phase가 바뀔 때마다 한 줄로 대신 알린다.** 이 도구는 호스트가 주는 것이라 없는 런타임이 있다. 없다고 멈추지 않는다.

인터뷰 시작 시 `TaskCreate`로 패널 생성:
```
subject: "Solve: {problem 앞 40자}"
description: "Phase 1/3 — 인터뷰 중 | 라운드 1"
activeForm: "인터뷰 진행 중"
```

각 라운드 후 `TaskUpdate`:
```
description: "Phase 1/3 — 인터뷰 중 | 라운드 {N} | 해상도: {score}"
```

완료 시:
```
description: "Phase 1/3 — 인터뷰 완료 | 해상도: {finalScore}"
```

---

## 무인 구간

Phase 2부터 루프가 끝날 때까지는 무인으로 본다. 사용자가 채팅을 보고 있어도 같다.

- evaluate Call 1에서 `humanPresent`를 뺀다. 재평가도 같다.
- `ges_generate_spec`, `start`, `execute_task`, `resume`, evaluate, evolve 계열 응답에 `decisions`나 `decisionsError`가 실려도 멈추거나 묻지 않고 넘어간다. 실행 도중 태스크가 막혀도 그 자리에서 묻지 않고 남은 태스크를 계속한다.
- 버그 수정 스펙에서 재현이 안 돼도 멈추거나 묻지 않는다. 시도한 내용과 `미증명`을 남기고 수정을 계속한다([규칙](../execute/references/bugfix-repro.md)).
- 루프가 끝나면 [완료 보고](#완료-보고)에서 마지막 응답의 `decisions`를 [`../_shared/pending-decisions.md`](../_shared/pending-decisions.md)대로 한 번만 묻는다. `decisionsError`가 있으면 대기 목록을 못 읽었다고 한 번만 알린다.
- evaluate가 `awaiting_human_check`를 돌려주면 스펙의 `humanEye` AC를 사람이 봐야 끝난다. `evolve`를 부르지 않고 루프를 끝낸 뒤 [완료 보고](#완료-보고)에서 묻는다. 답을 받기 전에는 성공으로 보고하거나 머지하지 않는다.
- evaluate가 `nextAction: "resume"`을 돌려주면 [막힌 태스크](../execute/SKILL.md#막힌-태스크)의 답을 기다려야 한다. `evolve`를 부르지 않고 루프를 끝낸 뒤 [완료 보고](#완료-보고)에서 묻는다. 답이 나기 전에는 `resume`을 부르지 않고 성공으로 보고하지 않는다.
- `awaiting_human`은 예외다. 이때는 [사람에게 묻고 기다린다](#사람-판단-대기-awaiting_human).

---

## Phase 2 — Spec 생성 (자율)

인터뷰 완료 직후 자동으로 스펙을 생성한다. 사람에게 묻지 않는다. 응답에 `decisions`나 `decisionsError`가 실려도 [무인 구간](#무인-구간) 규칙대로 넘어간다.

```json
{ "sessionId": "...", "cwd": "{현재 작업 디렉토리}" }
```

(`ges_generate_spec` MCP 도구 호출)

인터뷰에서 버그 수정으로 정했으면 모든 `ges_generate_spec` 호출(`spec`을 내는 두 번째 호출 포함)에 최상위 인자로 `bugfix: true`를 넣고 스펙을 저장한 응답(`status: "generated"`)의 `spec.bugfix`가 `true`인지 확인한다. `true`가 아니어도 묻지 않고 이어 가고 완료 보고에 적는다. 버그 수정으로 정하지 않았으면 넣지 않는다. 여기서는 묻지 않는다. 인터뷰 기록을 봐도 애매하면 빼고 [완료 보고](#완료-보고)에 버그 수정으로 표시하지 않았다고 적는다.

→ spec 객체를 받아 다음 단계로 전달한다.

### 진행 패널 업데이트

```
description: "Phase 2/3 — 스펙 생성 중"
activeForm: "스펙 생성 중..."
```

완료 시:
```
description: "Phase 2/3 — 스펙 완료 | AC {N}개"
```

---

## Phase 3 — Execute 루프 (자율)

스펙을 받아 실행 → 평가 → 개선 루프를 자율로 드라이빙한다. **사람 개입 없이 루프를 돈다.** 예외는 lateral persona를 다 써서 세션이 사람 판단을 기다릴 때 하나다 (→ [사람 판단 대기](#사람-판단-대기-awaiting_human)). `humanPresent`와 `decisions`는 execute 스킬의 규칙 대신 [무인 구간](#무인-구간)을 따른다.

execute 스킬의 전체 파이프라인(Planning → Execution → Evaluate → Evolve)을 그대로 따른다. 단, 각 단계 사이에서 사람에게 확인을 구하지 않는다.

### 진행 패널 업데이트

**Phase 1에서 만든 taskId를 그대로 쓴다.** `execute` 스킬은 자기 `TaskCreate`로 실행 패널을 따로 만들지만 여기서는 그 절을 건너뛴다 — 한 흐름인데 패널이 둘로 갈라지면 사용자가 어느 쪽을 봐야 하는지 모른다.

Execute 시작 시:
```
description: "Phase 3/3 — 실행 루프 시작"
activeForm: "계획 수립 중..."
```

루프를 돌 때마다:
```
description: "Phase 3/3 — Generation {N} | 점수: {score}"
activeForm: "{현재 단계: 실행 중 / 평가 중 / 개선 중}"
```

### 종료 조건

| 조건 | 대응 |
|------|------|
| `success` (score ≥ 0.85, goalAlignment ≥ 0.80, 실패한 명령 검사 없음, `humanEye` AC에 미충족 없음, 남은 사람 확인 없음, 막힌 태스크 없음, 막힘이 풀렸으면 그 뒤에 다시 평가했음) | 루프 종료 → 완료 보고 |
| `awaiting_human_check` (`humanEye` AC의 사람 확인만 남음) | 루프 종료 → 완료 보고에서 묻고 답을 반영한다. 거절이면 `evolve`로 루프를 이어간다 |
| `awaiting_human` (lateral 4개 소진) | 루프를 멈추고 사람에게 묻는다 → `gate_resolve` → `nextAction`대로 이어간다 (아래 참고) |
| `human_escalation` (사람이 `restart`나 `abort`를 고름) | 루프 종료 → 막힌 지점과 시도한 접근법 보고 |
| 막힌 태스크만 남음 (`nextAction: "resume"`) | 루프 종료 → 완료 보고에서 `decisions`를 묻는다. 답이 나면 `resume`으로 이어간다. 답이 나기 전에는 성공으로 보고하지 않는다 |
| `blocked_task_abort` (사람이 막힌 태스크에서 실행 종료를 고름) | 루프 종료 → 막힌 태스크와 `personDecidedTasks` 보고 |
| `caller` (사용자가 명시적으로 중단) | 즉시 종료 |
| `caller` (사람이 건너뛴 태스크의 AC만 미충족. `nextActionParams.terminateReason: "caller"`) | 패치를 만들지 않고 그 인자로 `evolve`를 불러 끝낸다 → 완료 보고. 성공이 아니다 |

### 사람 판단 대기 (`awaiting_human`)

lateral persona 4개를 다 써도 점수가 안 오르면 세션은 끝나지 않고 `awaiting_human`으로 멈춘다. 여기는 인터뷰와 같다. **반드시 사람에게 묻고 답을 기다린다.** 스스로 고르지 않는다.

1. `gate.question`과 막힌 지점(`gate.context`)을 보여주고 `gate.options`를 선택지로 띄운다.
2. 고른 선택지와 함께 결정과 이유를 한 줄씩 받는다. 비어 있으면 서버가 거절한다. 대신 채우지 않는다 — 그대로 Memory에 남는 말이다.
3. `ges_execute { action: "gate_resolve", sessionId, gateResolution: { gateId, optionId, decision, rationale } }`를 부른다.
4. `patch_spec`이면 `evolve_patch`로, `manual_task`면 사람이 처리한 걸 확인하고 `evaluate`로 루프를 이어간다. `restart`나 `abort`면 세션이 종료되니 루프를 끝내고 아래 에스컬레이션 보고를 한다.

자세한 흐름은 execute 스킬의 Flow D와 같다.

### 완료 보고

루프 종료 시 사람에게 결과를 보고한다. 버그 수정 스펙이면 어떻게 끝났든 재현 결과를 한 줄 넣고 재현이 `미증명`이면 시도한 내용도 적는다. 재현됐으면 고친 뒤 재현 테스트 결과도 한 줄 넣는다. 그 테스트가 아직 실패하면 평가가 성공으로 끝났어도 성공으로 보고하지 않고 버그가 남았다고 실패한 단언과 함께 적는다. `bugfix: true`로 냈는데 스펙에 표시가 안 남았으면 재현 태스크 없이 진행했다고 적는다.

**성공 시:**
- 달성한 AC 목록
- 최종 점수 (overallScore, goalAlignment)
- 생성된 아티팩트 목록
- `personDecidedTasks`가 있으면 태스크, 선택, `answeredFrom`을 그대로 보여 주고 직접 답한 것이 맞는지 확인받는다
- 사람 답을 기다리는 결정(마지막 응답의 `decisions`). 있으면 보고 끝에 묻는다
- 대기 목록을 못 읽은 이유(마지막 응답의 `decisionsError`). 있을 때만

**사람 확인이 남았을 때 (`awaiting_human_check`):**
- 위 성공 시 항목. 다만 성공이 아니라 사람 확인을 기다린다고 적는다
- `humanEyeChecks`의 AC 문장과 볼 수 있는 자리. 보고 끝에 묻고 execute 스킬의 [사람 확인 대기](../execute/SKILL.md#사람-확인-대기-awaiting_human_check)대로 답을 낸다. 사람에게 직접 받은 답이면 `humanPresent: true`를 싣는다. 컨덕터 워커 세션이면 묻지 않는다. 답을 내도 서버가 쓰지 않으니 기다리는 AC만 적는다. 같은 확인이 `decisions`에도 실리니 한 번만 묻는다
- 답이 없으면 기다리는 AC를 적고 끝낸다. 대신 답하지 않는다

**막힌 태스크만 남았을 때 (`nextAction: "resume"`):**
- 성공이 아니라 막힌 태스크의 답을 기다린다고 적는다
- 막힌 태스크와 미충족 AC
- `blockedTaskWarnings`가 있으면 그대로 알린다
- `personDecidedTasks`가 있으면 태스크, 선택, `answeredFrom`을 그대로 보여 주고 직접 답한 것이 맞는지 확인받는다
- 마지막 응답의 `decisions`. 보고 끝에 [`../_shared/pending-decisions.md`](../_shared/pending-decisions.md)대로 묻는다. 처리 절차는 execute 스킬의 [막힌 태스크](../execute/SKILL.md#막힌-태스크)를 따른다
- 대기 목록을 못 읽은 이유(마지막 응답의 `decisionsError`). 있을 때만

**건너뛴 태스크나 실행 종료로 끝났을 때 (`caller`, `blocked_task_abort`):**
- 성공이 아니라고 적는다
- `caller`면 건너뛴 태스크와 미충족 AC, `blocked_task_abort`면 막힌 태스크
- `personDecidedTasks`의 태스크, 선택, `answeredFrom`. 그대로 보여 주고 직접 답한 것이 맞는지 확인받는다
- 사람 답을 기다리는 결정(마지막 응답의 `decisions`). 있으면 보고 끝에 묻는다
- 대기 목록을 못 읽은 이유(마지막 응답의 `decisionsError`). 있을 때만

**에스컬레이션 시:**
- 막힌 지점
- 시도한 Lateral Persona 목록
- 현재까지의 최고 점수
- `personDecidedTasks`가 있으면 태스크, 선택, `answeredFrom`을 그대로 보여 주고 직접 답한 것이 맞는지 확인받는다
- 사람이 힌트를 줄 수 있는 포인트 제시
- 사람 답을 기다리는 결정(마지막 응답의 `decisions`). 있으면 보고 끝에 묻는다
- 대기 목록을 못 읽은 이유(마지막 응답의 `decisionsError`). 있을 때만

### 진행 패널 최종 업데이트

```
status: "completed"
description: "완료 | score: {overallScore} | alignment: {goalAlignment} | generation: {N}"
```

에스컬레이션 시:
```
status: "completed"
description: "에스컬레이션 | 최고 점수: {bestScore} | {시도한 persona 목록}"
```

막힌 태스크의 답을 기다릴 때:
```
status: "completed"
description: "미완료, 답 대기 | 막힌 태스크: {taskId 목록}"
```

건너뛴 태스크나 실행 종료로 끝났을 때:
```
status: "completed"
description: "실패 | {caller 또는 blocked_task_abort} | {건너뛰었거나 막힌 taskId 목록}"
```

---

## 전체 흐름 요약

```
/solve "제품 문제"
    ↓
[Phase 0] 규칙 확보 — 한 번만, 멈출 거면 여기서
    ↓ 자동
[Phase 1] 인터뷰 — 사람이 답변, 해상도가 기준값에 닿을 때까지
    ↓ 자동
[Phase 2] 스펙 생성 — AI 자율
    ↓ 자동
[Phase 3] 실행 루프 — AI 자율
  execute → evaluate → evolve → re-execute → evaluate → ...
    ↓
  success → 완료 보고
  awaiting_human → 사람에게 묻고 gate_resolve → 이어가거나 종료
  human_escalation (restart/abort) → 막힌 지점 보고
  nextAction: resume (막힌 태스크) → 완료 보고에서 묻고 답이 나면 resume
  caller (건너뛴 태스크의 AC만 미충족) → 건너뛴 태스크 보고
  blocked_task_abort → 막힌 태스크 보고
```

인터뷰에서 사람과 큰 관점을 충분히 정리한 뒤, 그 이후는 AI가 목표를 향해 스스로 루프를 돈다.
