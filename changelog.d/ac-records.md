---
section: Changed
---

- **(Breaking) 스펙의 수용 기준(AC)이 문자열 배열에서 `{ id, criterion, verifyBy, check? }` 레코드 배열로 바뀌었어요.** `ges_generate_spec` 응답과 `ges_execute` 세션의 `spec.acceptanceCriteria`를 문자열로 읽던 쪽은 `criterion`을 읽도록 고쳐야 해요.
  - 입력은 지금처럼 문자열도 받아요. i번째 문자열은 `AC-<i+1>`, `verifyBy: 'manual'`이 되고 옛 세션의 이벤트도 다시 읽을 때 같은 규칙으로 바뀌어요.
  - id는 서버가 붙여요. evolve 패치에서 그대로 둔 AC는 id를 지키고 새 AC는 지금까지 쓴 가장 큰 번호 다음을 받아요. 지운 id는 다시 쓰지 않아요. 현재 스펙에 없는 id를 담은 패치는 그 id를 오류 문구에 싣고 거부해요.
  - 패치 항목이 현재 AC 문장과 글자까지 같은 문자열이면 그 AC를 id, `verifyBy`, `check`째로 남겨요. 문자열만 보내도 문장을 그대로 둔 AC는 id가 유지되고, 고친 문자열은 새 AC가 돼요.
  - 스펙의 AC를 직접 싣는 프롬프트는 `[0] AC-1 (manual) 문장` 꼴로 적어요. `verifyBy`와 `check`는 저장하고 보여 주기만 하고 아직 실행하지 않아요.
