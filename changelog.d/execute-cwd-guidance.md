---
section: Changed
---

- **`ges_execute`의 `cwd` 설명을 보완했어요.** 실행 중인 세션에 `execute_start`를 다시 부를 때 `cwd`가 필수라는 점과 `execute_task`에는 태스크를 구현한 워크트리를 넘긴다는 점을 도구 설명에서 볼 수 있어요.
  - execute 스킬에는 작업 폴더가 지워졌을 때 `execute_task`가 `cwd`에 따라 `serverError`나 `worktree_not_found`로 돌아온다고 적었어요.
