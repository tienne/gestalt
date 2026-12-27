# 단계별로 내는 계획 (`plan_step`)

`plan_step`으로 몇 단계를 낸 세션을 이어 가거나 `plan_rewound`를 받았을 때의 절차다. 새 세션은 [`plan_submit`](../SKILL.md#action별-사용법)으로 낸다. 중간까지 낸 세션에 `plan_submit`을 부르면 앞서 낸 단계를 버리고 새 계획을 받는다.

## 제출

```json
{ "action": "plan_step", "sessionId": "...", "stepResult": { "principle": "figure_ground", "classifiedACs": [...] } }
```

→ `{ status, sessionId, stepsCompleted, isLastStep, executeContext?, dependencyWarnings?, message }`

- 남은 단계의 추론은 서브에이전트 하나에 맡긴다. 그 단계의 `executeContext`(`systemPrompt`, `planningPrompt`, `spec`, `previousSteps`)를 넘긴다. 모델과 폴백은 [본문](../SKILL.md#reasoning-model-서브에이전트로-플래닝-추론)과 같다.
- 단계 순서는 서버가 강제한다. closure만 뒤 단계를 낸 뒤에도 다시 낼 수 있다.
- closure 단계와 마지막 단계 응답에는 의존 경고(`dependencyWarnings`)가 실릴 수 있다. 경고가 없으면 필드가 아예 없다. 있으면 [의존 경고 고치기](./dependency-warnings.md)를 본다.
- 네 단계를 다 내면 `status: "planning_complete"`가 온다. `plan_complete`로 확정한다.

## DAG가 무효일 때 — closure로 되감기

순환은 closure 단계 `atomicTasks`의 `dependsOn`에서 생긴다. continuity만 다시 내서는 못 고친다. 그래서 `dagValidation.isValid: false`를 보고하거나 서버가 순환이나 충돌을 찾으면 `plan_step`(continuity)과 `plan_complete` 둘 다 계획을 확정하지 않는다. 대신 세션을 figure_ground까지만 남기고 되감은 뒤 이렇게 돌려준다.

```json
{
  "error": "Dependency DAG is invalid (...)",
  "status": "plan_rewound",
  "sessionId": "...",
  "rewoundToStep": 2,
  "hasCycles": true,
  "cycleDetails": ["Cycle detected involving tasks: task-0 → task-1"],
  "conflictDetails": [],
  "executeContext": { "currentStage": "빠진 요구사항 채우기", "stepNumber": 2, "...": "..." },
  "nextAction": "plan_step"
}
```

- `cycleDetails`와 `conflictDetails`를 보고 문제가 된 태스크의 `dependsOn`을 고친다.
- 응답의 `executeContext`로 closure부터 다시 낸다. 그다음 proximity와 continuity를 차례로 다시 제출한다.
- `isValid: false`를 그대로 두고 continuity만 다시 내면 또 되감긴다. 호출자 보고가 무효여도 막는다.
- 이 응답에는 `error` 필드가 함께 실린다. `plan_complete`나 `execute_start`로 넘어가지 않는다.
- 되감은 뒤의 closure 프롬프트에는 순환 정보도 직전 `atomicTasks`도 없다. 서브에이전트로 다시 낼 때는 응답의 `cycleDetails`와 `conflictDetails`, 직전에 제출한 `atomicTasks`를 함께 넘기고 순환을 만든 `dependsOn`을 고치라고 적는다.
- 같은 세션에서 `plan_rewound`를 연속 두 번 받으면 closure를 다시 제출하지 않고 본문대로 사용자에게 묻는다.

## 진행 패널

`plan_step` 응답을 받을 때마다 `TaskUpdate`로 현재 Planning 단계를 바꾼다.

```
description: "Planning 중 | 단계 {stepsCompleted}/4 | {executeContext.currentStage}"
```

응답에 `dependencyWarnings`가 있으면 description 끝에 ` | 의존 경고 {dependencyWarnings.length}개`를 붙인다.

`plan_rewound`를 받으면 `stepsCompleted`가 없으므로 이렇게 바꾼다.

```
description: "Planning 되감김 | 단계 {rewoundToStep - 1}/4 | {executeContext.currentStage}"
```
