---
section: Changed
---

- **작업 폴더가 지워진 컨덕터 세션의 응답을 execute 스킬에 적었어요.** 이때는 `execute_task`와 `evolve_re_execute`가 `serverError`나 `worktree_not_found`, `worktree_missing` 대신 `error`와 `nextStep`으로 거절돼요.
