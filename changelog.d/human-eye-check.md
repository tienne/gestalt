---
section: Added
---

- **사람이 직접 봐야 하는 AC를 `humanEye: true`로 표시할 수 있게 했어요.** 다른 조건을 다 채워도 사람이 봤다고 답하기 전에는 `evaluate`가 성공 대신 `awaiting_human_check`를 돌려줘요. `manual` AC에만 쓸 수 있어요.
  - 답은 평가한 세션에서 `humanVerdicts`로 내거나 `gestalt conductor decision resolve <id> --approve|--reject`로 내요. 거절하면 그 AC가 미충족으로 바뀌고 Evolve로 이어져요. 컨덕터에서 답하면 워커에 답을 반영하라고 알려요.
  - 평가에서 `humanEye` AC가 하나라도 미충족이면 점수를 채웠어도 성공으로 치지 않고 Evolve로 가요. 사람이 승인하지 않은 AC는 Evolve 패치로 빼거나 표시를 없앨 수 없어요.
  - 고쳐서 다시 평가하면 앞서 받은 답은 무효가 되고 새로 물어요. 커밋만 늘었으면 답을 그대로 두고 확인한 커밋을 기록해요.
  - 응답과 컨덕터 tick의 `decisions`에 `human-eye-check`이 명령 승인과 함께 실려요. tick에서는 `owner`로 어느 주문의 확인인지 볼 수 있어요.
  - 컨덕터는 답이 없거나 거절된 주문의 머지 승인을 막아요. PR 올리기와 리뷰는 그대로 진행돼요. 버린 평가 세션의 확인은 `decision resolve <id> --discard`로 지워요.
