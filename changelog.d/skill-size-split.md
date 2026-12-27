---
section: Changed
---

- **review와 ship 스킬을 부를 때 실리는 글이 줄었어요.** 조건이 맞을 때만 쓰는 절차를 각 스킬의 `references/`로 옮겼어요. review 본문은 196KB에서 164KB로, ship 본문은 108KB에서 90KB로 줄었어요. 규칙은 그대로예요.
  - 본문에는 언제 읽는지와 읽기 전에 진행하면 안 된다는 말을 남겼어요. 승인 확인과 외부 텍스트 규칙도 본문에 그대로 있어요.
- **SKILL.md 크기를 보는 `verify:skill-size` 검사를 더했어요.** `scripts/skill-size-ratchet.json`의 기록보다 4,096바이트 넘게 늘거나 줄면 실패해요. 줄었으면 기록도 같이 내려야 해요. 기록에 없는 스킬은 20,480바이트까지예요. `pnpm gate`와 CI에서 돌아요.
