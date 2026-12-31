# 2단계: Spec

이 단계를 마치면 인터뷰의 Q&A 전체를 Execute가 실행할 수 있는 Spec JSON으로 변환할 수 있어요.

인터뷰가 끝나면 수십 개의 Q&A 라운드를 하나의 구조화된 스펙으로 결정화(crystallize)해요. Spec은 Execute·Evaluate·Evolve 전 과정에서 기준점(ground truth)으로 사용해요.

---

## 게슈탈트 원리 적용

Spec 생성은 **유사성(Similarity)** 원리가 주도해요.

인터뷰 라운드들을 읽고 반복되는 패턴을 찾아 일관된 구조로 통합해요. 도메인이 달라도 같은 패턴(예: "관리자만 가능")은 하나의 constraint로 묶어요. 인터뷰 전반을 분석한 결과는 `gestaltAnalysis`에 원리별 발견 사항과 신뢰도로 기록해요.

---

## Spec 스키마

```typescript
interface Spec {
  goal: string;                        // 핵심 목표 (단일 문장)
  constraints: string[];               // 기술적·비즈니스 제약조건
  acceptanceCriteria: {                // 완료 기준 (검증 가능한 항목)
    id: string;                        // AC-1 꼴, 서버가 붙인다
    criterion: string;
    verifyBy: 'test' | 'command' | 'manual';
    check?: string | { run: string; judge: 'exit-code' | 'human' };  // test면 문자열, command면 객체, manual이면 없음
    humanEye?: true;                   // 사람이 봤다고 답해야 평가가 성공한다. manual만
  }[];
  ontologySchema: {
    entities: {                        // 도메인 주요 개체
      name: string;
      description: string;
      attributes: string[];
    }[];
    relations: {                       // 개체 간 관계
      from: string;
      to: string;
      type: string;
    }[];
  };
  gestaltAnalysis: {                   // 원리별 발견사항
    principle: 'closure' | 'proximity' | 'similarity' | 'figure_ground' | 'continuity';
    finding: string;
    confidence: number;               // 0~1
  }[];
  bugfix?: boolean;                    // 버그 수정 스펙. true면 execute가 재현 태스크를 맨 앞에 둔다
  metadata: {
    specId: string;
    interviewSessionId: string;
    resolutionScore: number;
    generatedAt: string;
  };
}
```

소스: `packages/engine/src/spec/schema.ts`

---

## 수용 기준(AC) 레코드

`acceptanceCriteria`는 문장만 담던 `string[]`에서 레코드 배열로 바뀌었어요. 저장하고 돌려주는 Spec은 늘 레코드 배열이에요. `ges_generate_spec` 응답의 `spec`과 `ges_execute` 세션의 `spec`이 그래요. AC를 문자열로 읽던 호출자는 `criterion`을 읽도록 고쳐야 해요.

| 필드 | 설명 |
|:---|:---|
| `id` | `AC-1` 꼴(`/^AC-[1-9]\d{0,14}$/`)이에요. 서버가 붙이고 Evolve 패치를 거쳐도 그대로예요 |
| `criterion` | 완료 기준 문장 |
| `verifyBy` | 확인 방법이에요. `test`는 자동 테스트, `command`는 셸 명령, `manual`은 사람 판단이에요. 빼면 `manual`이에요 |
| `check` | `verifyBy`에 따라 모양이 달라요. 아래 표에 있어요 |
| `humanEye` | `true`면 사람이 직접 보고 맞다고 답해야 평가가 성공해요. `manual`에만 써요([사람 확인](./04-evaluate.md#사람-확인-humaneye)) |

| `verifyBy` | `check` | 예 |
|:---|:---|:---|
| `test` | 테스트 파일과 이름 패턴을 담은 문자열 | `"tests/auth.test.ts > 만료 토큰은 401"` |
| `command` | `{ run, judge }`. `run`은 한 줄짜리 셸 명령이고 500자까지예요. `judge`가 `exit-code`면 종료 코드 0을 통과로 보고 `human`이면 사람이 출력을 읽고 판정해요 | `{ run: "pnpm build", judge: "exit-code" }` |
| `manual` | 없음 | |

입력으로는 옛 문자열도 받아요. Spec 전체를 받는 자리(`ges_generate_spec`과 `ges_execute` `start`의 `spec.acceptanceCriteria`)는 이렇게 정규화해요.

- i번째 문자열은 `{ id: "AC-<i+1>", criterion, verifyBy: "manual" }`이 돼요.
- id 없는 레코드도 순번 id `AC-<i+1>`을 받아요. 그 번호를 다른 항목이 이미 썼으면 배열에서 쓴 가장 큰 번호 다음 번호를 받아요.
- id를 직접 실으면 꼴이 맞아야 하고 겹치면 안 돼요. 어기면 검증에서 거절해요. 보통은 id를 빼고 서버에 맡기면 돼요.
- 문자열 AC로 저장된 옛 세션은 다시 불러올 때 같은 순번 규칙으로 id를 받아요.

`verifyBy`와 `check`가 어긋난 입력은 거절하거나 고쳐서 저장해요. `ges_generate_spec`은 거절할 때 `Spec validation failed`로 시작하는 오류를 돌려줘요. 고쳤을 때는 응답의 `warnings`에 AC id와 고친 내용을 실어요. 고친 게 없으면 `warnings`가 없어요.

| 입력 | 결과 |
|:---|:---|
| AC 배열이 비었음 | 거절 |
| `test`인데 `check`가 없거나 빈 문자열이거나 객체임 | 거절 |
| `command`인데 `check`가 없거나 `run`이 비었음 | 거절 |
| `test`의 `check`나 `command`의 `run`에 줄바꿈, 제어문자, 눈에 안 보이는 문자(ESC, U+202E, U+3164, 이모지에 붙는 U+FE0F 등)가 있음 | 거절. 화면에 보이는 명령과 실제로 실행할 명령이 달라질 수 있어요 |
| `command`의 `run`에 일반 공백이 아닌 공백(U+00A0, U+3000 등)이 있음 | 거절. 화면에는 공백으로 보여도 셸은 거기서 단어를 나누지 않아요 |
| `run`이 500자를 넘음 | 거절 |
| `judge`가 `exit-code`나 `human`이 아님 | 거절. 입력 스키마에서 걸려서 오류 문구가 달라요 |
| `command`의 `check`가 문자열임 | `{ run: <문자열>, judge: "exit-code" }`로 저장하고 알려요 |
| `command`의 `check`에 `judge`가 없음 | `judge: "exit-code"`로 저장하고 알려요 |
| `test`나 `command`에 `humanEye`가 있음 | 거절. `verifyBy`를 `manual`로 바꾸거나 `humanEye`를 빼야 해요 |
| `verifyBy`가 없음(문자열 AC 포함) | `manual`로 저장하고 알려요 |
| `manual`인데 `check`가 있음 | `check`를 지우고 저장한 뒤 알려요 |

`ges_execute` `start`도 같은 규칙으로 거절하고 고치지만 응답에 `warnings`는 없어요. 이미 저장된 Spec을 읽을 때는 거절하지 않아요. `command`의 문자열 `check`는 `{ run, judge: "exit-code" }`로 읽고 규칙에 안 맞는 AC는 `manual`로 읽어요. `manual`이 아닌 AC에 붙은 `humanEye`는 버려요.

스펙의 AC를 직접 싣는 프롬프트에는 `[0] AC-1 (manual) 만료 토큰은 401`처럼 순번과 id, 확인 방법을 한 줄에 실어요. `check`가 있으면 `[1] AC-2 (command: pnpm build) 빌드가 통과한다`처럼 괄호 안에 같이 보여요. `judge`가 `human`이면 `(command: pnpm demo, judge: human)`처럼 덧붙여요. `humanEye` AC는 줄 끝에 `[사람 확인]`이 붙어요. AC를 태스크로 나누는 closure 프롬프트에는 아직 AC 문장만 실어요. Evolve 패치에서 id를 어떻게 다루는지는 [MCP 레퍼런스의 AC 패치 규칙](./mcp-reference.md#evolve_patch--ac-패치-규칙)을 보세요.

> 📝 **Note:** `command` AC는 Evaluate에서 명령 결과로 판정해요. 서버는 믿는 명령만 호스트에게 돌리라고 요청해요([command AC 검사](./04-evaluate.md#command-ac-검사)).

---

## 처리 흐름 (Passthrough 모드)

Passthrough 모드는 2-Call 패턴으로 동작해요.

```
// Call 1: Spec 생성 컨텍스트 요청
ges_generate_spec({ sessionId: "<id>" })
→ specContext 반환 (systemPrompt, specPrompt, allRounds)

// Call 2: caller가 Spec JSON 생성 후 제출
ges_generate_spec({
  sessionId: "<id>",
  spec: {
    goal: "...",
    constraints: ["..."],
    acceptanceCriteria: [
      { criterion: "...", verifyBy: "test", check: "tests/auth.test.ts > 만료 토큰은 401" },
      { criterion: "...", verifyBy: "command", check: { run: "pnpm build", judge: "exit-code" } },
      { criterion: "...", verifyBy: "manual" },
      { criterion: "...", verifyBy: "manual", humanEye: true }
    ],
    ontologySchema: { entities: [...], relations: [...] },
    gestaltAnalysis: [{ principle: "closure", finding: "...", confidence: 0.9 }]
  }
})
→ Zod 검증 후 최종 Spec 반환 (고쳐서 저장한 AC가 있으면 warnings도 함께)
```

---

## MCP 액션 요약

| 호출 | 설명 |
|:---|:---|
| `ges_generate_spec({ sessionId })` | Call 1: specContext 반환 |
| `ges_generate_spec({ sessionId, spec })` | Call 2: Spec 검증·저장 후 최종 Spec 반환 |
| `ges_generate_spec({ sessionId, force: true })` | 해상도 미달이어도 강제 생성 |
| `ges_generate_spec({ sessionId, spec, bugfix: true })` | 버그 수정 스펙으로 표시해 저장 |

---

## 설계 결정

**왜 2-Call로 나눴나요?**

Passthrough 모드에서 서버는 LLM을 직접 호출하지 않아요. Call 1에서 인터뷰 전체 내용과 시스템 프롬프트를 caller에게 전달해요. caller가 Spec JSON을 만들어 Call 2에서 제출하면, 서버는 Zod 스키마로 검증만 해요.

**왜 `goal`을 단일 문장으로 제한하나요?**

`goal`은 Evolve 단계에서 변경이 금지되는 L4 계층이에요. 명확하고 단일한 목표가 있어야 Execute와 Evaluate 전 과정의 일관성을 보장할 수 있어요. 목표가 모호하면 평가에서 `goalAlignment`를 매길 기준이 흔들려요.

**왜 `ontologySchema`를 포함하나요?**

Execute 단계에서 태스크가 올바른 도메인 개념을 다루는지 확인하는 기준이 돼요. Evolve 단계에서 L3(ontology) 패치를 적용할 때도 현재 ontology를 기준점으로 삼아요.

**생성에 실패하면 어떻게 되나요?**

JSON 파싱 오류 또는 Zod 검증 실패 시 최대 3회 재시도해요. 3회 모두 실패하면 `SpecGenerationError`를 반환해요.

**`force` 파라미터는 언제 쓰나요?**

해상도가 기준값(`interview.resolutionThreshold`, 기본 0.8) 미만이어도 `force: true`를 전달하면 강제로 Spec을 생성해요. 인터뷰를 충분히 진행했는데 점수가 기준값에 간신히 못 미치는 경우에 사용해요.

---

## 소스 코드 참조

| 파일 | 역할 |
|:---|:---|
| `packages/engine/src/spec/schema.ts` | Zod 스키마 정의 |
| `packages/engine/src/spec/passthrough-generator.ts` | `PassthroughSpecGenerator` — 2-Call 패턴 |
| `packages/engine/src/spec/generator.ts` | Normal 모드 Spec 생성 (자체 LLM 호출) |
| `packages/engine/src/spec/extractor.ts` | LLM 응답에서 JSON 추출 + 파싱 |
| `packages/engine/src/spec/acceptance-criteria.ts` | AC 입력 스키마, Evolve 패치 머지 |
| `packages/core/src/core/acceptance-criteria.ts` | AC 정규화, 프롬프트 한 줄 표기 |
| `src/mcp/tools/spec-passthrough.ts` | MCP 핸들러 |
