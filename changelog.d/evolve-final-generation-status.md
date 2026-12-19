---
section: Fixed
---

- **evolve로 재실행한 뒤 재평가가 끝나도 `ges_status`가 재실행 중으로 보이던 문제를 고쳤어요(#346).** evolve_patch나 evolve_lateral_result 뒤 재평가가 성공해서 세션이 completed가 되면 `evolveStage`가 `re_executing`으로 남아 있었어요. 이제 평가가 끝나는 자리에서 `null`로 돌아가요.
  - 이벤트를 다시 읽어 세션을 만드는 방식이라 이미 저장된 세션도 다음 조회부터 `null`로 보여요.
  - `evolution.scoreProgression`과 `evolution.summary`에 마지막 세대의 평가 점수가 빠지던 것도 고쳤어요. 진화 이력은 패치 직전에만 쌓여서 패치 없이 끝난 세대가 안 보였어요. 이제 평가가 끝난 현재 세대를 끝에 붙여요. 패치한 뒤 재평가 전에는 붙이지 않아요.
