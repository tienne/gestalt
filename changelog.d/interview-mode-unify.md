---
section: Added
---

- **normal 모드 인터뷰와 스펙에도 passthrough에만 있던 기능을 붙였어요.** API 키를 넣고 client를 `both`로 둔 normal 모드에서 빠져 있던 것들이에요.
  - `ges_interview`의 `compress`를 쓸 수 있어요. `compressedSummary`를 넘기면 그대로 남기고 생략하면 서버가 LLM으로 요약해요. 압축할 차례가 되면 `respond` 응답에 `needsCompression`이 붙어요.
  - `start`가 프로젝트 메모리의 지난 스펙을 첫 질문 프롬프트에 붙이고 응답에 `memoryInjected`와 `priorContext`를 실어요.
  - `ges_generate_spec`이 `text`와 `template`을 받아 인터뷰 없이 스펙을 만들어요. 프롬프트는 passthrough 텍스트 경로와 같아요.
  - 만든 스펙을 `.gestalt/memory.json`에 남겨요. CLI `gestalt spec`도 같이 남겨요.
- **`ges_status` 응답 필드를 두 모드의 상위 집합으로 맞췄어요.** passthrough 인터뷰 상세에 `summary`, `forcedComplete`, `contradictions`, `rounds`가 붙고 목록에 `hasContradictions`가 붙어요. 실행 세션 목록은 두 모드 모두 `summary`, `currentStep`, `hasPlan`, `evaluateStage`, `evolveStage`, `lateralPersonas`, `updatedAt`을 실어요.
  - spec 스킬이 `ges_status({ sessionId })`에서 읽는 `forcedComplete`가 passthrough에서 빠져 있던 것도 이걸로 채워졌어요.
