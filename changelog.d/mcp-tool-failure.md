---
section: Changed
---

- **MCP 도구들이 실패 응답을 같은 헬퍼로 만들어요.** 응답 꼴과 에러 code, 문구는 그대로예요.
  - passthrough 도구 일곱 개(prd, onboarding, digest, architecture, research, architecture tour, blick 투영)가 파일마다 따로 두던 `fail`과 실패 타입을 `src/mcp/tools/tool-failure.ts` 하나로 써요. blick 투영만 `errors` 배열 없이 `code`와 `message`를 바로 싣는 꼴도 그대로예요. digest처럼 같은 code로 메시지를 여러 개 싣는 자리는 `failEach`를 써요.
  - `formatError` 세 벌을 하나로 합쳤어요. 도구 열 개(peer, review, benchmark, agent, sync-kb, search-kb, generate-kb, pr, spec, execute)가 손으로 쓰던 `{ error }` 문자열도 같은 함수로 만들어요. 들여쓰기와 `error` 뒤에 붙는 칸의 순서는 자리마다 전과 같아요.
