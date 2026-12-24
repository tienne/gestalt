---
section: Changed
---

- **실패한 태스크에 의존하는 태스크는 이제 기다려요.** 아직 안 막힌 `failed` 태스크는 착수 목록에 남아 다시 나오고 뒤 태스크는 그게 끝난 뒤에 나와요.
  - `skipped`는 끝난 것으로 쳐서 뒤 태스크가 이어져요.
  - `execute.taskBreakerThreshold`를 `0`으로 두면 예전처럼 골라요.
