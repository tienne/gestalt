---
section: Fixed
---

- **`execute_start`가 시간 안에 브랜치를 못 읽었을 때 실행 기록에 detached HEAD로 적히던 문제를 고쳤어요.** 브랜치를 읽는 git이 마감 직전에 끊기면 `branch`가 가끔 `null`로 적혔어요. 이제 git이 시간 초과로 끊겼는지를 보고 `branch` 칸을 비워 둬요.
