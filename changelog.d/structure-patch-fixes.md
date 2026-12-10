---
section: Fixed
---

- **`structure diff`가 새 MCP 도구나 새 인터페이스 아래의 필수 칸을 공개 API 깨짐으로 세던 문제를 고쳤어요(#289).** 같은 비교에서 부모 도구나 인터페이스가 새로 생겼으면 그 아래 필수 칸 추가는 나머지로 세요. 있던 도구나 인터페이스에 필수 칸을 더하면 그대로 깨짐이에요.
- **`frontend-routes`가 라우트를 읽는 코드 자신을 `unresolved:` 라우트로 뽑던 문제를 고쳤어요(#289).** `path` 키가 있어도 `element`가 JSX나 컴포넌트 참조이거나 `children`이 라우트 배열일 때만 라우트 객체로 봐요. 추출기 버전이 2로 올라 캐시를 새로 만들어요.
- **`structure render --open`이 `--out`을 무시하고 `.gestalt/structure/renders`에 PNG를 쓰던 문제를 고쳤어요(#289).** `--open`과 같이 줘도 `--out` 경로에 쓰고 Blick 화면 상태에도 그 경로를 실어요.
- **`ges_architecture candidates`가 sources 패턴에 맞는 커밋 수로만 순위를 매기던 문제를 고쳤어요(#289).** 걸린 추출기만 커밋과 첫 부모를 비교해 구조 변경 수를 세요. 구조를 안 바꾼 커밋은 근거에서, 변경이 없는 추출기는 후보에서 빼요. 순위는 구조 변경 수 합(`changeCount`)이 먼저예요. 매니페스트 버전과 `.mcp.json` 버전 핀만 올린 범프 커밋도 `releaseCommitsSkipped`로 빠져요. `gestalt setup`의 후보 출력도 구조 변경 수를 보여 줘요.
