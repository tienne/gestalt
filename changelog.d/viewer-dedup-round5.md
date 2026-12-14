---
section: Changed
---

- **viewer에 남아 있던 중복을 정리했어요.** 화면과 저장 파일 내용은 그대로예요.
  - 영상 요약과 PRD, 온보딩, 리서치 저장소가 `shared/slug-store.ts`의 `SlugDirStore`를 같이 써요. slug 규칙은 `shared/slug.ts` 하나로 모았고 `digest/schema-base`의 `SLUG_PATTERN`은 다시 내보내요.
  - 윤문 되돌려 넣기의 공통 검사(같은 경로 두 번, 모르는 경로, 원문이 바뀜, 빈 글, 표시 불일치)를 `shared/prose.ts`로 옮겼어요. 리서치는 digest를 import하지 않아요.
  - 영상 요약과 PRD lint의 이슈 타입을 `shared/lint-issue.ts`의 `LintIssue` 하나로 모았어요. 옛 이름은 별칭으로 남겼어요.
  - 글자 폭 어림을 design-system `visual/text-width.ts`로, 소수 둘째 자리 반올림을 `visual/round.ts`로 모았어요. 부르는 쪽이 계수를 넘겨서 폭 값은 그대로예요.
  - 리서치 저장소가 상대 경로로 받은 repoRoot를 절대 경로로 풀어서 써요.
