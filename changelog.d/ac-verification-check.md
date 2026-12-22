---
section: Changed
---

- **스펙의 수용 기준(AC)에 검증 방법이 실려요.** 스펙 생성 프롬프트가 AC마다 `test`, `command`, `manual` 가운데 하나를 고르게 하고 `command` AC의 `check`는 `{ run, judge }`로 저장해요. `judge`는 `exit-code`나 `human`이에요.
  - **(Breaking)** `check` 없는 `test`와 `command` AC, 비었거나 500자를 넘는 `run`, 줄바꿈이나 제어문자, 눈에 안 보이는 문자가 든 `check`, 일반 공백이 아닌 공백이 든 `run`, 빈 AC 배열은 이제 거절해요. evolve 패치도 같은 `check` 규칙으로 보고 새 AC나 `manual` AC에 `verifyBy` 없이 `check`만 보내면 거절해요.
  - 문자열로 보낸 `command`의 `check`, 빠진 `verifyBy`와 `judge`, `manual` AC에 달린 `check`는 고쳐서 저장하고 `ges_generate_spec` 응답의 `warnings`에 AC id와 함께 알려요.
  - 이미 저장된 스펙과 세션은 거절하지 않고 계속 읽어요. `command`의 문자열 `check`는 `{ run, judge: 'exit-code' }`로, 규칙에 안 맞는 AC는 `manual`로 읽어요.
  - 아직 명령을 실행하거나 판정하지는 않아요.
