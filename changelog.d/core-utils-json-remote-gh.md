---
section: Changed
---

- **LLM 응답 JSON 읽기와 git remote 주소 파싱, gh CLI 호출을 core 함수로 모았어요(#323).** 겉으로 바뀌는 동작은 없어요.
  - `readLlmJson`과 `readLlmJsonObject`는 `packages/core/src/llm/llm-json.ts`로 옮겼고 explain 심판과 코드 지식 요약도 이 함수로 응답을 읽어요.
  - remote 주소를 읽던 여섯 곳(`normalizeRemoteUrl`, `remoteMatches`, `githubSlugOf`, `parseGitHubRepo`, `resolveRemoteUrl`, `resolveGithubOwner`)은 `packages/core/src/utils/git-remote.ts`의 `parseGitRemote`, `githubRepoOf`, `resolveSshAlias` 위에서 돌아요. 자리마다 받던 주소 범위는 옵션으로 그대로 뒀어요.
  - `gh`를 직접 부르던 세 곳은 `packages/core/src/utils/gh.ts`의 `runGh`를 써요. 타임아웃, 출력 상한, stdio, `GH_PROMPT_DISABLED`는 자리마다 쓰던 값을 그대로 넘겨요.
