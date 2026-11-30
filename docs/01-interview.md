# 1단계: Interview

이 단계를 마치면 요구사항의 명확도를 수치로 확인하고, 스펙 생성 전 해상도(Resolution Score)가 기준값(`interview.resolutionThreshold`, 기본 0.8) 이상임을 보장할 수 있어요.

Interview는 하나의 토픽으로 시작해서 여러 라운드의 Q&A를 거치며 해상도가 기준값 이상이 될 때까지 질문을 이어가요. 해상도가 충분하지 않은 채로 스펙을 만들면 Execute 단계에서 태스크 충돌이 발생해요.

---

## 게슈탈트 원리 적용

라운드 단계에 따라 적용하는 원리가 달라요.

| 라운드 | 페이즈 | 원리 | 목적 |
|:---:|:---:|:---:|:---|
| 1–3 | early | **폐쇄성** | 목표 완전 정의 — 말하지 않은 부분 채우기 |
| 4 | mid | **근접성** | 관련 요구사항 그룹핑 |
| 5 | mid | **유사성** | 반복 패턴·공통 모듈 발견 |
| 6 | mid | **근접성** | 구조화 심화 |
| 7 | mid | **유사성** | 패턴 심화 |
| 8 | mid | **근접성** | 구조화 마무리 |
| 9+ | late | **전경과 배경** | MVP 범위·우선순위 결정 |
| 언제든 | — | **연속성** | 모순 감지 시 즉시 override |

라운드 번호만 보지 않고 **가중 영향도**를 계산해서 가장 취약한 차원을 먼저 공략해요.

```
1. 연속성 Override
   hasContradictions === true → 무조건 연속성 (모순 해결 우선)

2. Weakest Dimension
   impact = (1 - clarity) × weight
   clarity < 0.5인 차원 중 impact가 가장 큰 원리 선택

3. Phase Default
   위 두 조건에 해당 없으면 라운드 번호 기반 기본값
```

소스: `packages/core/src/gestalt/principles.ts`

---

## 해상도(Resolution Score)

각 라운드 응답 후 4개(Brownfield는 5개) 차원을 0~1로 평가해요.

| 차원 | 매핑 원리 | Greenfield 가중치 | Brownfield 가중치 |
|:---|:---:|:---:|:---:|
| goalClarity | 폐쇄성 | 0.40 | 0.30 |
| constraintClarity | 근접성 | 0.25 | 0.20 |
| successCriteria | 유사성 | 0.20 | 0.15 |
| priorityClarity | 전경과 배경 | 0.15 | 0.15 |
| contextClarity | 연속성 | — | 0.20 |

```
overall = Σ(clarity_i × weight_i) - continuityPenalty
```

- `overall ≥ 기준값` → `isReady = true` → 인터뷰 종료 가능. `interview.rescore`가 `gate`면 다시 채점까지 통과해야 해요
- `overall < 기준값` → 다음 라운드 계속

### Continuity 페널티

모순이 감지되면 overall에서 페널티를 차감해요. 모순이 해소되지 않으면 해상도가 기준값에 도달하기 어렵게 설계했어요.

```
penalty = 0.05 + 0.10 × min(contradictions / 3, 1)

모순 0개 → 0
모순 1개 → ≈ 0.083
모순 3개+ → 0.15 (최대)
```

소스: `packages/core/src/gestalt/analyzer.ts`, `packages/engine/src/interview/resolution.ts`

---

## 처리 흐름 (Passthrough 모드)

Passthrough 모드에서는 서버가 LLM을 직접 호출하지 않아요. 질문 생성과 점수 계산은 caller(Claude Code 등)가 담당해요.

```
// Step 1: 인터뷰 시작
ges_interview({ action: "start", topic: "..." })
→ sessionId, gestaltContext 반환 (systemPrompt, questionPrompt, currentPrinciple)

// Step 2: caller가 systemPrompt + questionPrompt로 질문을 생성해요

// Step 3: 질문·응답 제출 (isReady === true까지 반복)
ges_interview({ action: "respond", generatedQuestion: "...", response: "...", resolutionScore?: {...} })
→ 다음 gestaltContext + 현재 resolutionScore 반환

// Step 4: 인터뷰 완료 (isReady === true일 때만)
ges_interview({ action: "complete", sessionId: "..." })
→ 완료 상태 반환 (forced: false)

// 기준값 미만에서 사용자가 직접 끝내기로 한 경우
ges_interview({ action: "complete", sessionId: "...", force: true })
→ 완료 상태 반환 (forced: true)
```

> 점수가 없거나 기준값 미만이거나 `gate`에서 다시 채점을 통과하지 못한 세션은 `complete`가 거절돼요. `force`는 사용자가 넘어가자고 직접 말했을 때만 넘겨요. 15라운드를 다 채운 경우에도 먼저 물어봐요. 에이전트가 혼자 정하면 안 돼요. 이렇게 끝낸 세션은 `ges_generate_spec`에도 `force`를 따로 넘겨야 Spec이 나와요.

> Passthrough 모드의 해상도 점수는 호스트 LLM이 매겨서 넘긴 값이에요. 서버는 답변이 하나도 없는 세션에 기준값 이상 점수가 들어오는 것만 거절해요. 답변이 하나라도 있으면 그 점수가 맞는지까지는 확인하지 않아요. 기준값 관문이 막는 건 점수 없이 끝내는 길이지 점수를 부풀려 신고하는 길은 아니에요.

> `generatedQuestion`은 respond 시 **필수**예요. 서버가 질문 히스토리를 기록하는 데 사용해요.

---

## MCP 액션 요약

| 액션 | 필수 파라미터 | 반환 |
|:---|:---|:---|
| `start` | topic, cwd? | sessionId, gestaltContext |
| `respond` | sessionId, generatedQuestion, response | gestaltContext, resolutionScore |
| `score` | sessionId, resolutionScore? | scoringPrompt 또는 점수 반영 |
| `complete` | sessionId, force? | 완료 상태, forced |

---

## 설계 결정

**왜 라운드별 원리를 고정하지 않나요?**

가중 영향도(`(1 - clarity) × weight`)가 더 취약한 차원을 동적으로 공략해요. 라운드 6이어도 goalClarity가 0.3이면 근접성 대신 폐쇄성을 우선해요. 라운드 기반 기본값은 어떤 차원이 취약한지 정보가 없을 때의 fallback이에요.

**왜 모순을 최우선으로 처리하나요?**

모순이 있는 채로 스펙을 생성하면 Execute 단계에서 태스크 충돌이 발생해요. Continuity 페널티가 해상도를 낮게 유지해서 인터뷰가 강제로 이어지도록 설계했어요.

**Brownfield와 Greenfield의 가중치 차이는 왜 있나요?**

새 프로젝트(Greenfield)는 목표와 범위를 명확히 하는 게 최우선이라 폐쇄성(0.40)이 높아요. 기존 시스템(Brownfield)은 기존 코드와의 일관성(연속성, 0.20)이 추가로 중요해요.

---

## 소스 코드 참조

| 파일 | 역할 |
|:---|:---|
| `packages/core/src/gestalt/principles.ts` | `selectNextPrinciple()`, `findWeakestDimension()` |
| `packages/core/src/gestalt/analyzer.ts` | `computeResolutionScore()`, `computeContinuityPenalty()` |
| `packages/engine/src/interview/resolution.ts` | `ResolutionScorer` — LLM 호출 및 점수 파싱 |
| `packages/engine/src/interview/passthrough-engine.ts` | Passthrough 모드 Interview 핸들러 |
| `packages/engine/src/interview/session.ts` | 세션 상태 관리 |
| `packages/core/src/core/constants.ts` | 가중치, 페널티, 임계값 상수 |
