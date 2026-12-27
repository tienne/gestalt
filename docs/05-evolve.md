# 5단계: Evolve

이 단계를 마치면 Evaluate 미달 원인을 진단하고, Spec 수정 또는 관점 전환으로 실행 결과를 성공 기준까지 끌어올릴 수 있어요.

Evaluate가 성공 임계값에 미달하면 Evolve가 시작돼요. 실패 원인에 따라 세 가지 흐름 중 하나로 분기해요.

- **Flow A — Structural Fix**: 빌드·린트·테스트가 실패한 경우
- **Flow B — Contextual Evolution**: 구조는 통과했지만 요구사항 충족이 부족한 경우
- **Flow C — Lateral Thinking**: 반복 시도에도 개선이 없는 경우

각 흐름은 처방을 적용한 뒤 re-evaluate로 수렴을 시도해요.

---

## 게슈탈트 원리 적용

Evolve는 전체 5원리를 동적으로 조합해서 작동해요.

- **폐쇄성**: 미완성 구현의 빈틈을 찾아 채워요 (Flow A)
- **연속성**: Spec과 구현의 흐름 단절을 감지하고 수정해요 (Flow B)
- **다중안정성(Multistability)**: 막혔을 때 다른 각도로 문제를 재구성해요 (Flow C)

---

## Flow A: Structural Fix

Evaluate Structural Stage가 실패하면 진입해요.

```
// Step 1: Fix 컨텍스트 요청
ges_execute({ action: "evolve_fix", sessionId: "<id>" })
→ fixContext 반환 (systemPrompt, fixPrompt, 실패한 명령어 목록)

// Step 2: Fix 결과 제출
ges_execute({
  action: "evolve_fix",
  sessionId: "<id>",
  fixTasks: [
    {
      taskId: "fix-001",
      failedCommand: "pnpm build",
      errorOutput: "Cannot find module 'zod'",
      fixDescription: "pnpm add zod 실행으로 의존성 추가",
      artifacts: ["package.json", "pnpm-lock.yaml"]
    }
  ]
})
→ re-evaluate 준비 완료

// Step 3: Re-evaluate (사람이 결과를 보고 답할 수 있으면 humanPresent: true도 싣기)
ges_execute({ action: "evaluate", sessionId: "<id>" })
```

최대 **3회** 재시도할 수 있어요. 초과하면 `terminationReason: 'hard_cap'`으로 종료돼요.

---

## Flow B: Contextual Evolution

Structural은 통과했지만 Contextual 점수가 미달이면 진입해요.

### Spec 수정 가능 범위

Spec은 4개 계층으로 나뉘어요. 계층마다 수정 가능 범위가 달라요.

| 계층 | 대상 | 수정 범위 |
|:---:|:---|:---|
| **L1** | `acceptanceCriteria` | 추가 · 수정 · 삭제 모두 가능 |
| **L2** | `constraints` | 추가 · 수정 · 삭제 모두 가능 |
| **L3** | `ontologySchema` | 추가 · 변경만 허용, **삭제 금지** |
| **L4** | `goal` | **변경 금지** |

소스: `packages/engine/src/execute/spec-patch-validator.ts`

`acceptanceCriteria`는 패치 뒤의 목록 전체를 보내요. 남기거나 고친 AC에는 id를 싣고 새 AC에는 id를 빼요. 자세한 규칙은 [AC 패치 규칙](./mcp-reference.md#evolve_patch--ac-패치-규칙)을 보면 돼요.

```
// Step 1: Evolution 컨텍스트 요청
ges_execute({ action: "evolve", sessionId: "<id>" })
→ evolveContext 반환 (현재 점수, 미충족 AC)
  stagnation/oscillation 감지 시 → lateralContext 반환 (Flow C 자동 분기)
  hard_cap/caller 종료 시 → terminateReason 반환

// Step 2: Spec Patch 제출
ges_execute({
  action: "evolve_patch",
  sessionId: "<id>",
  specPatch: {
    acceptanceCriteria: [  // 패치 뒤의 목록 전체. 빠진 AC는 지워진다
      { id: "AC-1", criterion: "수정된 문장" },
      { criterion: "새로운 AC", verifyBy: "manual" }
    ],
    constraints: ["성능 요구사항 추가"],
    ontologySchema: { entities: [...], relations: [...] }  // 선택
  }
})
// 스펙은 맞고 코드만 덜 됐으면 specPatch: {} 로 낸다
→ impactedTaskIds + reExecuteContext 반환

// Step 3: 영향받은 태스크 재실행 (allTasksCompleted === true까지 반복)
ges_execute({
  action: "evolve_re_execute",
  sessionId: "<id>",
  reExecuteTaskResult: {
    taskId: "task-003",
    status: "completed",
    output: "...",
    artifacts: ["src/auth.ts"]
  }
})

// Step 4: Re-evaluate (사람이 결과를 보고 답할 수 있으면 humanPresent: true도 싣기)
ges_execute({ action: "evaluate", sessionId: "<id>" })
```

스펙은 맞는데 코드가 덜 됐으면 `specPatch`를 `{}`로 내세요. 직전 평가에서 충족되지 않은 AC의 태스크가 재실행 대상으로 잡혀요. `reExecuteContext.taskPrompt`에는 그 태스크가 맡은 AC의 문장과 빠진 점, 실패한 명령과 종료 코드, 출력이 실려요.

다시 돌릴 태스크가 없으면 `impactedTaskIds`가 빈 배열로 오고 `nextAction`이 `evaluate`예요. 이때는 Step 3을 건너뛰고 다시 평가하세요. 단, 응답에 아래 필드가 있으면 `hint`대로 먼저 처리하세요. 두 필드는 해당하는 AC가 있을 때만 와요.

| 필드 | 뜻 | 할 일 |
|------|------|------|
| `unclaimedAcIds` | 더했거나 고쳤거나 충족되지 않았는데 계획에 맡은 태스크가 없는 AC | 재실행하는 태스크 중 맞는 곳에서 구현해요. 맞는 태스크가 없으면 직접 구현한 뒤 평가해요 |
| `waitingAcIds` | 사람의 명령 승인이나 판정, [사람 확인](./04-evaluate.md#사람-확인-humaneye)을 기다리느라 재실행 대상에서 뺀 AC | 명령 승인을 기다리면 승인이나 거절 답을 받은 뒤 평가해요. 판정을 기다리면 결과를 볼 사람이 있을 때 `humanPresent: true`로 평가해서 `humanChecks`로 답을 받아요. 사람이 없으면 기다리지 않고 평가해요. 사람 확인을 기다리던 AC는 다시 평가하면 새로 물어요 |

성공 기준을 넘겼거나 이미 종료된 세션은 충족되지 않은 AC가 있다는 이유로 다시 열지 않아요. 바꾼 AC나 온톨로지에 걸려 다시 돌릴 태스크가 있으면 그런 세션도 다시 열려요. 다시 돌릴 태스크가 없는 패치를 넣으면 `nextAction`이 오지 않고 `evaluate`도 거절돼요.

최대 **3회** 반복할 수 있어요. 초과하면 Flow C로 자동 분기돼요.

### 재실행 대상 고르기

AC를 바꾼 패치는 바뀐 AC의 id를 `SpecDelta.acChanges`에 남기고 이걸로 다시 돌릴 태스크를 골라요. 직전 평가에서 충족되지 않은 AC도 패치가 바꿨는지와 상관없이 함께 봐요. 다시 평가하기 전에 패치를 여러 번 냈으면 직전 평가 뒤에 바뀐 AC를 모두 봐요. `modified`는 id가 같고 `criterion`, `verifyBy`, `check`, `humanEye` 가운데 하나가 바뀐 AC예요.

| AC | 다시 돌리는 태스크 |
|------|------|
| `removed`, `modified`에 든 AC | 그 AC가 `sourceACIds`에 든 태스크 |
| 직전 평가에서 충족되지 않은 AC | 그 AC가 `sourceACIds`에 든 태스크. 명령 검사가 실패한 AC와 호스트가 미충족으로 낸 AC가 다 들어가요 |
| `added`에 들었거나 맡은 태스크가 계획에 없는 AC | AC에 연결된 태스크 전부. 어느 태스크가 맡을지 몰라 좁히지 않아요. 지우기만 한 AC는 구현할 것이 없어서 넓히지 않아요 |
| 사람의 명령 승인이나 판정, 사람 확인을 기다리는 AC | 고르지 않고 `waitingAcIds`로 알려요. 사람이 거절한 명령이나 사람 확인은 답이 나온 것이라 미충족이면 골라요 |
| `acChanges`가 없는 옛 기록 | AC에 연결된 태스크 전부 |

온톨로지를 바꿨으면 AC와 상관없이 `isImplicit` 태스크도 골라요. 위 표와 온톨로지 변경으로 고른 태스크에 의존하는 태스크는 늘 함께 골라요. 제약만 바꾼 패치는 어느 태스크에 걸리는지 알 수 없어 충족되지 않은 AC가 없으면 아무 태스크도 고르지 않아요. 제약 때문에 다시 돌려야 할 태스크가 있으면 그 내용을 AC에도 적어 주세요. 새 AC로 더하면 AC에 연결된 태스크가 전부 다시 돌아요. 범위를 좁히려면 맡은 태스크가 있는 기존 AC의 문장에 넣어 주세요.

---

## Flow C: Lateral Thinking

Stagnation 또는 Oscillation이 감지되면 Evolve에서 자동 분기해요. 게슈탈트 심리학의 확장 개념에서 가져온 4가지 Persona가 각기 다른 관점으로 Spec을 재구성해요.

### Stagnation 패턴과 Persona 매핑

| 패턴 | 감지 조건 | Persona | 전략 |
|:---|:---|:---|:---|
| `spinning` | hard_cap 도달 | **Multistability** | 같은 요소를 다른 각도로 재해석해요 |
| `oscillation` | 점수가 up/down 반복 | **Simplicity** | 요구사항을 단순화해 핵심만 남겨요 |
| `no_drift` | delta ≈ 0, 변화 없음 | **Reification** | 암묵적으로 빠진 조각을 명시적으로 채워요 |
| `diminishing_returns` | delta 점점 감소 | **Invariance** | 성공한 패턴을 다른 영역에 복제해요 |

소스: `packages/core/src/resilience/types.ts`, `packages/core/src/resilience/lateral.ts`

```
// Flow B의 evolve 호출에서 stagnation 감지 시 자동 반환
ges_execute({ action: "evolve", sessionId: "<id>" })
→ { status: "lateral_thinking", lateralContext: { persona, pattern, systemPrompt, lateralPrompt } }

// Lateral Result 제출 (Persona 관점으로 specPatch 생성)
ges_execute({
  action: "evolve_lateral_result",
  sessionId: "<id>",
  lateralResult: {
    persona: "multistability",
    specPatch: {
      acceptanceCriteria: [
        { id: "AC-1", criterion: "재구성된 문장" },
        { criterion: "새로운 AC", verifyBy: "manual" }
      ],
      constraints: ["..."]
    },
    description: "관점 전환 설명"
  }
})
→ evolve_patch와 같은 응답. 다시 돌릴 태스크가 없을 때의 status만 lateral_patch_applied

// 재실행: evolve_re_execute 재사용
// Re-evaluate: evaluate 재사용

// 점수 미달 시 다음 Persona 요청
ges_execute({ action: "evolve_lateral", sessionId: "<id>" })
→ 다음 lateralContext 반환
  모든 Persona 소진 시 → { status: "awaiting_human", gate, ... } 반환
  사람 확인을 기다리는 중이면 → { status: "awaiting_human_check", waitingAcIds, ... } 반환
```

### Human Escalation — 사람 판단 게이트

4개 Persona를 모두 소진해도 성공하지 못하면 세션을 끝내지 않고 `awaiting_human` 상태로 멈춰요. 막힌 지점을 사람이 판단할 게이트로 열어 응답에 실어 보내요.

```typescript
interface EscalationContext {
  triedPersonas: LateralPersonaName[];
  bestScore: number;
  lastEvaluationResult: EvaluationResult;
  suggestions: string[];             // 아직 못 푼 문제
  blockedTask?: { taskId: string; title: string };
  recommendedSolutions: string[];    // 권장 해결책 3개, 각각 대응하는 gate_resolve optionId를 적어요
}
```

```
→ {
    status: "awaiting_human",
    gate: { gateId, question, options, context: { blockedTask, triedPersonas, bestScore, unresolved } },
    escalationContext,
    nextAction: "gate_resolve",
    nextActionParams: { sessionId, gateResolution: { gateId } }
  }
```

게이트가 열려 있는 동안 세션의 `terminationReason`은 비어 있고 `.gestalt/active-session.json`도 남아 있어요. `status`, `resume`, `gate_resolve`, `evolution_viz` 말고는 모든 액션이 거절돼요.

사람이 고른 답은 `gate_resolve`로 넘겨요. `decision`과 `rationale`은 둘 다 필수예요.

```
ges_execute({
  action: "gate_resolve",
  sessionId: "<id>",
  gateResolution: { gateId: "<gateId>", optionId: "patch_spec", decision: "...", rationale: "..." }
})
```

| `optionId` | 세션 | 다음 액션 |
|:---|:---|:---|
| `patch_spec` | `executing`으로 돌아가요 | `evolve_patch` (Flow B) |
| `manual_task` | `executing`으로 돌아가요 | 사람이 태스크를 처리한 뒤 `evaluate` |
| `restart` | `failed` / `human_escalation`으로 종료돼요 | 더 잘게 쪼갠 새 스펙으로 `start` |
| `abort` | `failed` / `human_escalation`으로 종료돼요 | 없음 |

이어가도 진화 이력과 이미 써본 persona 기록은 그대로 남아요. 그래서 다음 평가가 한 번만 성공 기준에 못 미쳐도 persona를 되풀이하지 않고 곧바로 다시 사람에게 물어요.

어느 선택지든 결정은 `.gestalt/memory.json`의 `architectureDecisions`에 `[Escalation:<optionId>] <decision>` 꼴로 쌓여요. 다음 인터뷰에 이 기록이 주입되니 같은 지점에서 다시 막힐 때 참고가 돼요. 요청과 응답 전체는 [`docs/mcp-reference.md`](./mcp-reference.md#gate_resolve--사람-판단-게이트-해소)를 참고하세요.

---

## 종료 조건

| 조건 | 트리거 |
|:---|:---|
| `success` | overallScore ≥ 0.85 AND goalAlignment ≥ 0.80 AND 실패한 명령 검사 없음 AND `humanEye` AC는 모두 사람이 승인 AND 막힌 태스크 없음 AND 막힘이 풀렸으면 재평가까지 마침 |
| `stagnation` | 연속 2회 delta < 0.05 |
| `oscillation` | 연속 2회 점수 up/down 반복 |
| `hard_cap` | Structural Fix 3회 OR Contextual Evolution 3회 초과 |
| `caller` | Caller가 직접 종료 요청 |
| `blocked_task_abort` | [막힌 태스크](./03-execute.md#연속-실패-차단)에서 사람이 실행 종료를 선택 |
| `human_escalation` | Lateral 4개 Persona 소진 후 게이트에서 `restart`나 `abort`를 고름 |

명령 검사에 실패한 AC가 남아 있으면 `success`로는 끝나지 않아요. 다른 종료 조건은 그대로라 `hard_cap`이나 `stagnation`으로는 끝날 수 있어요.

소스: `packages/engine/src/execute/termination-detector.ts`

Caller가 직접 종료하려면 아래 액션을 사용해요.

```
ges_execute({ action: "evolve", sessionId: "<id>", terminateReason: "caller" })
```

---

## Spec History

각 Evolution 세대마다 Spec 스냅샷과 delta를 기록해요.

```typescript
interface EvolutionGeneration {
  generation: number;
  specSnapshot: Spec;
  specDelta: SpecDelta;    // 이전 세대와의 차이
  evaluationResult: EvaluationResult;
  terminationReason?: TerminationReason;
}

interface SpecDelta {
  fieldsChanged: string[];
  similarity: number;
  generation: number;
  acChanges?: { added: string[]; removed: string[]; modified: string[] }; // AC id
}
```

evolve와 lateral 프롬프트의 미충족 AC 줄은 평가 결과의 `acId`로 현재 스펙에서 문장을 찾아 적어요. 평가한 뒤 지운 AC는 `AC-2 (removed from the spec)`로 적어요.

---

## MCP 액션 요약

| 액션 | 설명 |
|:---|:---|
| `evolve_fix` | Structural Fix 컨텍스트 요청 (Call 1) 또는 Fix 결과 제출 (Call 2) |
| `evolve` | Contextual Evolution 컨텍스트 요청 + Stagnation 감지 시 자동 분기 |
| `evolve_patch` | Spec Patch 제출 → 영향 태스크 식별 |
| `evolve_re_execute` | 영향받은 태스크 재실행 결과 제출 |
| `evolve_lateral` | 다음 Lateral Persona 요청 |
| `evolve_lateral_result` | Lateral Spec Patch 제출 |

---

## 설계 결정

**왜 L4(goal)는 절대 변경하지 못하나요?**

goal은 Spec의 존재 이유예요. 구현이 어렵다고 목표를 바꾸면 사용자가 처음에 원했던 것과 다른 결과물이 나와요. AC, constraint, ontology는 모두 goal을 달성하기 위한 수단이에요. 수단이 어렵다면 수단을 바꿔야지, 목적을 바꾸면 안 돼요.

**왜 Oscillation을 Stagnation과 구분하나요?**

두 패턴은 원인이 달라요. Oscillation(점수 반복)은 Spec 안에 서로 충돌하는 요구사항이 있다는 신호예요. 이 경우 단순화(Simplicity)가 처방이에요. Stagnation(점수 정체)은 빠진 요소가 있거나 방향이 틀렸다는 신호예요. 이 경우 재해석(Multistability)이나 빈틈 채우기(Reification)가 처방이에요.

**왜 Caller 종료를 명시적으로 지원하나요?**

Passthrough 모드에서 Caller가 전체 흐름을 제어해요. Caller(Claude Code 등)가 "이제 충분해요" 또는 "사용자가 요청을 취소했어요"라고 판단할 때 강제 종료할 수 있어야 해요.

---

## 소스 코드 참조

| 파일 | 역할 |
|:---|:---|
| `packages/engine/src/execute/passthrough-engine.ts` | Evolve 전체 흐름 핸들러 |
| `packages/engine/src/execute/spec-patch-validator.ts` | L1~L4 계층 검증 |
| `packages/engine/src/execute/spec-patch-applier.ts` | Spec 패치 적용 + Jaccard delta 계산 |
| `packages/engine/src/execute/impact-identifier.ts` | 영향받은 태스크 식별 |
| `packages/engine/src/execute/termination-detector.ts` | 종료 조건 감지 (success/stagnation/oscillation/hard_cap) |
| `packages/core/src/resilience/lateral.ts` | Lateral Thinking Persona 시스템 |
| `packages/core/src/resilience/stagnation-detector.ts` | Stagnation 패턴 분류 |
| `packages/core/src/resilience/types.ts` | `STAGNATION_PERSONA_MAP`, `LateralPersonaName` |
| `packages/core/src/core/constants.ts` | `EVOLVE_MAX_STRUCTURAL_FIX`, `EVOLVE_MAX_CONTEXTUAL`, 임계값 |
