---
section: Changed
---

- **코드 그래프와 구조 추출기에 남아 있던 중복을 정리했어요.** 추출 결과와 그래프 출력은 그대로예요.
  - tsconfig paths와 package.json `imports`의 키 고르기(정확 일치 먼저, 그다음 `*` 앞 접두가 가장 긴 키)를 `ts-path-pattern.ts` 하나로 모았어요. 코드 그래프 해석기와 구조 추출기의 `pathAliasCandidates`가 같이 써요.
  - 구조 묶음의 괄호 깊이 루프를 `parsers.ts`의 `splitTopLevel`(꺾쇠 옵션)과 `bracketDepth`로 모았어요.
  - github-actions, workspace-deps, plugin-assets, mcp-tools, ts-public-api 추출기가 `StructureBuilder`로 항목과 관계를 만들어요.
  - TypeScript 플러그인이 노드 중복을 배열 탐색 대신 id 집합으로 확인해요.
