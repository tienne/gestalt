---
section: Removed
---

- `execute_task`가 결과 문장을 목표, 제약, 온톨로지와 견줘 내던 드리프트 점수와 `retrospectiveContext`, `Drift threshold exceeded` 경고를 없앴어요. 태스크 대부분이 임계값을 넘어 경고로 쓸 수 없었고 응답만 길어졌어요. `driftScore`에는 바뀐 파일이 보고와 계획에서 벗어난 비율인 `code`만 남아요
- `evolve_patch`는 바뀐 AC, 채우지 못한 AC, 온톨로지 변경에 걸린 태스크와 그 뒤에 의존하는 태스크만 다시 돌려요. 제약만 바꾼 패치는 채우지 못한 AC가 없으면 다시 돌릴 태스크가 없어요. 이때 응답이 이유를 알려 주고 코드를 고쳐야 하는 제약은 AC에도 적으라고 안내해요
- `ges_status`와 `ges_execute`의 `status` 응답에서 `driftAlerts`를 뺐어요
- `execute.driftThreshold`와 `GESTALT_DRIFT_THRESHOLD`는 더는 쓰지 않아요. 설정에 남아 있어도 그대로 읽혀요
- 패키지에서 `DRIFT_WEIGHTS`, `DriftDimension`, `RetrospectiveResult` export를 뺐어요. `DriftScore` 타입은 `taskId`만 필수이고 옛 점수 칸은 선택 필드로 바뀌었어요
