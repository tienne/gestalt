---
section: Added
---

- **실행한 스펙이 머지된 뒤 어떻게 됐는지 모아 볼 수 있어요.** 기본 브랜치의 커밋을 스펙에 잇고 로컬 PR의 리뷰 수치, 되돌린 커밋 수, 재작업 후보 수를 `.gestalt/outcomes.json`에 적어요. `gestalt outcome collect`로 모으고 `gestalt outcome show`로 봐요.
  - 마지막 머지 뒤 14일 동안 들어온 커밋까지 세어 줘요. 기간은 `gestalt.json`의 `outcome.reworkWindowDays`나 `--window`로 바꿔요.
  - 커밋에 스펙 줄이 없고 로컬 PR로도 못 찾으면 시각과 파일로 추정해서 `inferred`로 표시해요. 추정한 연결과 재작업 후보는 틀릴 수 있어요.
  - 숫자만 모으고 리뷰어 이름과 코멘트 내용은 안 남겨요. `git fetch`는 하지 않아서 받아 둔 커밋까지만 봐요.
- **`execute_start`를 부르면 앞선 스펙들의 결과를 자동으로 모아요.** 그만큼 응답이 최대 3초쯤 늦어질 수 있어요. 실패해도 실행은 그대로 이어져요. 끄려면 `gestalt.json`에 `"outcome": { "autoCollect": false }`를 넣어요. 자세한 내용은 `docs/outcome.md`에 있어요.
