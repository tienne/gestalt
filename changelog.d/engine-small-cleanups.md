---
section: Changed
---

- **interview와 execute 세션 코드에서 따로 적던 값을 한 곳으로 모았어요.** 동작은 그대로예요.
  - 인터뷰 흐름이 이벤트를 쓰고 읽을 때 `'interview'`를 직접 적지 않고 `INTERVIEW_AGGREGATE_TYPE`을 써요.
  - 실행 세션을 새로 만들 때와 이벤트로 다시 복원할 때 초기 세션 객체를 `createInitialExecuteSession` 하나로 만들어요. 새로 만든 세션의 `createdAt`과 `updatedAt`은 같은 시각이에요.
