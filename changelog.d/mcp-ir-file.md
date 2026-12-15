---
section: Changed
---

- **MCP 도구들이 IR JSON 파일을 같은 로더로 읽어요.** prd, onboarding, research, architecture, architecture tour가 파일마다 따로 하던 경로 풀기와 파일 검사, 크기 검사, JSON 파싱을 `src/mcp/tools/ir-file.ts`의 `readIrJson` 하나로 해요. 에러 code와 문구는 도구마다 전과 같아요. repoRoot 밖 경로는 전처럼 onboarding만 막아요.
  - research를 slug로 부르면 저장본도 irPath처럼 파일인지 봐요. 저장본 자리가 폴더면 `IR_NOT_FOUND`로 끝나요. 예전에는 폴더를 그대로 읽으려다 `IR_NOT_JSON`이 났어요. 5MB 상한은 전처럼 irPath에만 걸어요. render가 들여쓰기로 저장해서 저장본은 입력보다 커질 수 있어요.
  - architecture irPath가 폴더면 전처럼 `IR_READ_ERROR`지만 메시지 끝 원인이 `EISDIR` 대신 "파일이 아니다"로 나와요. 없는 파일은 원인 문구가 `open` 대신 `stat` 오류로 나와요. 크기 상한은 여전히 없어요.
  - architecture tour에 `tourDescriptions`를 줬는데 `tour.data.json` 자리가 폴더면 전처럼 `INVALID_INPUT`이지만 원인이 `EISDIR` 대신 "파일이 아니다"로 나와요. 깨진 JSON은 전처럼 파서 에러가 그대로 붙어요.
