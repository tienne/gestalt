---
section: Added
---

- **`evaluate`가 채점자에게 건넬 `evaluatorPacket`을 돌려줘요.** 구조 검사를 통과한 Call 2 응답에 스펙 목표와 제약, AC 목록, 바뀐 파일, 검사 결과, 채점 규칙이 모여 있어요. execute 스킬은 이것만 서브에이전트에 건네 채점을 맡겨요.
  - 구현한 쪽이 보고한 `taskResults`는 `contextualContext`와 평가 프롬프트에서 빠졌어요. 응답의 `contextualContext.taskResults`를 읽던 코드가 있으면 고쳐 주세요.
  - 바뀐 파일은 200개까지 실어요. 실행을 시작한 커밋 기록이 없으면 직전 커밋과 작업 트리의 파일만 싣고 `changedFilesError`에 일부만 담겼다는 이유를 적어요. git을 쓸 수 없거나 시작 커밋과 비교할 수 없으면 목록을 비우고 이유를 적어요. 어느 쪽이든 Call 2는 성공해요.
- **누가 채점했는지 평가 결과에 남아요.** Call 3의 `evaluationResult.grader`에 `subagent`나 `same_session`을 적으면 서버가 `selfGraded`를 정해 응답과 `ges_status`에 실어요. `same_session`에는 이유를 적어야 해요.
  - `grader` 없이 부르는 옛 호출도 오류 없이 되고 `selfGraded: true`로 남아요. 이 칸이 생기기 전의 평가는 `ges_status`에서 `null`이에요.
  - 서버는 선언을 그대로 기록하고 정말 따로 채점했는지는 확인하지 않아요. 점수와 성공 여부에도 영향을 주지 않아요.
  - `evidence_rejected`를 받고 다시 낼 때는 `grader`도 다시 실어야 해요.
