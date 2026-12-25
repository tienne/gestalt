---
section: Changed
---

- **완료 보고를 태스크마다 잡은 기준점과 견주고 보고나 계획에 없는 변경은 이유를 물어요.** 기준점은 태스크가 처음 착수 가능해진 때의 git 작업 트리예요.
  - 앞 태스크가 바꾼 파일만 `artifacts`에 내던 호스트는 이제 `unchanged`로 돌려보내져요. 지금 태스크가 바꾼 파일을 적고 바꾼 파일이 없으면 `noCodeChange: true`로 내세요.
  - `evolve_re_execute`의 `completed`도 대조해요. 재실행에 맞지 않는 `artifacts`를 내던 호스트는 빈 목록까지 포함해 돌려보내져요. 바꿀 파일이 없던 재실행은 `noCodeChange: true`로 내세요.
  - `artifacts`나 계획의 `files`에 없는 파일이 바뀌었으면 `reasonRequired`로 돌려줘요. 그 파일을 `artifacts`에 넣고 `fileReasons`에 이유를 한 줄씩 적어 다시 내면 받아요. 사람 승인은 필요 없어요.
  - 함께 열려 있던 다른 태스크가 바꿨을 수 있는 파일은 이유를 묻지 않고 `attribution: "shared"`로 알려요.
  - 이유가 빠져 돌려보낸 것도 연속 실패로 한 번 세요.
  - 견주지 않을 경로는 `execute.changeCheckIgnore`에 적어 커밋해 두세요.
  - 예전처럼 실행 시작 시점 하나와만 견주고 이유를 안 물으려면 `execute.taskBaseline`이나 `GESTALT_TASK_BASELINE`을 `session`으로 두세요. 이때도 재실행에 빈 `artifacts`만 내면 돌려보내요.
