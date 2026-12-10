---
section: Changed
---

- **릴리스가 CHANGELOG를 changelog.d 조각으로 조립해요.** gestalt-release 스킬 2.5단계가 `pnpm changelog:assemble <버전>`으로 조각을 새 버전 항목으로 합치고 조각 파일을 지워요.
  - 조각이 하나도 없으면 멈추고 사용자에게 물어요. 이어 가기로 하면 커밋 본문으로 조각을 만든 뒤 조립해요. `CHANGELOG.md`에 손으로 끼워 넣는 경로는 없앴어요.
  - `--date`를 빼면 UTC 날짜가 찍혀서 로컬 날짜를 넘기게 했어요.
- **changelog.d 조각만 바뀐 PR은 CI가 전체를 돌지 않아요.** `scripts/ci-plan.ts`가 changelog.d 바로 아래 md를 문서로 분류해요. 조각 형식은 affected에서도 늘 도는 build의 `verify:changelog`가 봐요.
