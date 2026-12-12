---
section: Fixed
---

- **review-loop와 ship이 2라운드부터 기획서를 review에 안 넘기던 문제를 고쳤어요.** 라운드마다 review 0단계 3번에 직전 라운드 요약만 실어서 `spec-alignment-reviewer`가 2라운드부터 기획서 없이 빠지거나 티켓만 보고 돌았어요.
  - 호출 문장에서 받은 티켓 키, 기획서 경로나 링크, 백엔드 PR 주소를 상태 자리의 `spec-sources`에 남기고 라운드마다 3번 답에 `기획 자료:` 줄로 다시 실어요. PR 본문이나 커밋 메시지에서 찾은 링크는 넣지 않아요.
  - 재개로 들어왔는데 기록이 없으면 묻지 않고 review가 직전 라운드에 남긴 `spec-version.json`의 `planSource`를 이어 써요. 그것도 없으면 티켓만으로 대조한다고 한 줄 알려요.
