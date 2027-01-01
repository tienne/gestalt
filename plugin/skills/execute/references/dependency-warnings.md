# 의존 경고 고치기 (`dependencyWarnings`)

경고는 계획을 막지 않는다. 같은 경고가 또 왔을 때와 확정한 뒤의 처리는 [본문](../SKILL.md#의존-경고를-받았을-때)에 있다.

| `kind` | 뜨는 조건 | 함께 오는 필드 |
| --- | --- | --- |
| `linear_plan` | 태스크가 8개 이상이고 크리티컬 패스가 전체 태스크의 80%를 넘는다 | `criticalPath`, `totalTasks` |
| `unsupported_dependency` | 두 태스크가 다 `files`를 밝혔는데 겹치는 파일이 없고 `uses`도 앞 태스크 파일을 가리키지 않는다. 코드 그래프가 있으면 앞 태스크 파일의 영향 범위에 이 태스크 파일이 드는지도 본다. 앞 태스크 `files`가 `[]`면 `reason`이 적혀 있는지만 본다 | `taskId`, `dependsOn` |

- 경고마다 `message`를 읽고 그 `dependsOn`을 다시 본다. 앞 태스크가 만든 것을 안 쓰면 뺀다. 쓰면 `dependencyEvidence.uses`에 그 파일 경로를 적는다. 앞 태스크 `files`가 `[]`면 `uses`로는 경고가 안 풀리니 `dependencyEvidence.reason`에 무엇을 넘겨받는지 적는다.
- 버그 수정 스펙의 재현 태스크를 향한 `dependsOn`은 빼지 않는다. 재현 태스크의 `files`에 테스트 파일이 있으면 `uses`에 그 경로를 적는다. `files`가 `[]`면 `uses`는 `[]`로 두고 `reason`에 재현 결과를 넘겨받는다고 적는다.
- 버그 수정 스펙의 [판정 태스크](./bugfix-repro.md#판정-태스크)가 다른 수정 태스크에 거는 `dependsOn`도 빼지 않는다. 그 태스크들이 고친 코드에 재현 테스트를 돌리는 것이라 `uses`에 고친 파일 경로를 적는다.
- `plan_submit`으로 냈으면 고친 계획 전체를 `plan_submit`으로 다시 낸다. 태스크를 더하거나 뺐으면 그룹과 `dagValidation`도 맞춘다. 고칠 게 없으면 `plan_complete`를 불러 그대로 확정한다.
- `plan_step`으로 냈으면 `stepResult.principle`을 `closure`로 두고 `plan_step`을 다시 낸다. proximity나 continuity를 낸 뒤여도 된다. 서버가 세션을 figure_ground와 새 closure만 남기고 되감으므로 proximity와 continuity를 다시 낸다.
- 새로 낸 closure가 검증에서 떨어지면 되감지 않는다. 앞서 낸 단계는 그대로 남는다.
- 서브에이전트로 다시 낼 때는 `dependencyWarnings`와 직전에 낸 계획(`plan_step`이면 `atomicTasks`)을 함께 넘긴다. 프롬프트에는 경고가 안 실린다.
- 경고가 맞지 않으면 고치지 않고 넘어간다. 정말 순서대로만 할 수 있는 작업도 있다.
- `files`가 없는 옛 계획은 근거 판단을 건너뛰고 일렬 경고만 받는다. 코드 그래프가 없으면 그래프 확인만 건너뛴다.
