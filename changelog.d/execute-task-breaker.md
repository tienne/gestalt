---
section: Added
---

- **같은 태스크가 연속으로 실패하면 서버가 막고 사람에게 물어요.** 기본 3번이에요. 거기에 의존하는 태스크는 기다리고 상관없는 태스크는 계속 돌아요.
  - `execute_task`의 `failed`와 `verification_failed`, `evolve_re_execute`의 `failed`를 세요. 서버의 git 오류(`serverError: true`)는 안 세요. 같은 태스크가 `completed`로 기록되면 0으로 돌아가요.
  - 응답에 `taskAttempts`, `blockedTasks`, `waitingOnBlockedTaskIds`가 실리고 `decisions`에 `blocked-task`가 올라와요. 답은 `gestalt conductor decision resolve <id> --choose <retry|manual|skip|abort>`로 해요.
  - 막힌 태스크가 남아 있으면 평가 점수가 넘어도 성공이 아니에요.
  - 막힌 태스크에 받은 답은 평가 응답과 종료 사유가 정해진 세션의 모든 응답에서 `personDecidedTasks`에 태스크, 선택, 답한 폴더와 함께 실려요. `status`에는 세션의 차단 기준 `taskBreakerThreshold`가 실려요.
  - 알림 이벤트 `task_blocked`를 더했어요.
  - 기준은 `execute.taskBreakerThreshold`나 `GESTALT_TASK_BREAKER_THRESHOLD`로 바꾸고 `0`이면 꺼요.
