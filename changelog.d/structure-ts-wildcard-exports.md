---
section: Added
---

- **ts-public-api 추출기가 package.json exports의 와일드카드 항목을 따라가요.** `"./src/*"`로만 내보내는 core와 design-system, engine의 이름이 공개 API에 나와요.
  - 패턴에 맞는 소스 파일마다 진입점(`@gestalt/core/src/llm/llm-json.ts` 같은 것)을 하나씩 만들고 `pattern` 속성에 exports 키를 담아요.
  - Node 규칙대로 더 구체적인 키나 `null` 대상이 먼저 맞으면 그 파일은 빼요. 테스트와 목, 스토리 파일, 내보내는 이름이 없는 파일도 빼요. 대상에 `*`가 둘 이상인 항목은 지원하지 않아요.
  - 추출기 version을 5로 올렸어요. 커밋 시점 캐시는 새로 뽑고 기존 항목은 그대로라 adopt해 둔 스냅샷과 비교하면 추가로만 나와요.
