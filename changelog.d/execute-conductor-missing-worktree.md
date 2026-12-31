---
section: Changed
---

- **컨덕터 세션의 예외를 execute 스킬과 MCP 레퍼런스에 적었어요.** 이 세션에서는 계획에 기록된 체크아웃이 지워졌거나 지워진 폴더를 `cwd`로 넘기면 `execute_task`와 `evolve_re_execute`가 `serverError`나 `worktree_not_found`, `worktree_missing` 대신 `error`와 `nextStep`으로 거절돼요.
