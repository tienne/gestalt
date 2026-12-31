4번은 기획 자료 기록이 생기기 전에 멈춘 실행이다. **묻지 않는다.** 기획 자료는 리뷰를 막지 않고([`spec-inputs.md`](../../review/references/spec-inputs.md) 첫머리) 이 스킬은 시작할 때 코드 실행 여부를 묻고 나면 ⓒ 전까지 크리티컬 멈춤에서만 묻는다.

1. `gestalt review-loop rounds --branch "$(git rev-parse --abbrev-ref HEAD)"` 응답의 `dir`에서 `spec-version.json`을 읽는다. `review`의 1.65단계가 로컬 PR 리뷰에서 읽은 기획서를 남긴 파일이다. `planSource`가 있으면 그 값 한 줄로 `spec-sources`를 쓰고 한 줄 알린다
   ```
   기획 자료 기록이 없어서 직전 리뷰가 읽은 기획서({planSource})를 이어 쓸게요. 티켓은 브랜치 이름과 PR 제목에서 다시 찾아요. 슬랙 스레드 링크는 리뷰 기록에 안 남겨요. 다시 주실 때는 기획서({planSource})도 함께 적어 주세요.
   ```
2. 파일이 없거나 `planSource`가 비었으면 빈 `spec-sources`를 쓰고 한 줄 알린다
   ```
   1라운드에 받은 기획 자료 기록이 없어요. 남은 라운드는 브랜치 이름과 PR 제목의 티켓으로만 대조해요. 기획서나 슬랙 스레드 링크가 있으면 다시 부를 때 같이 주세요.
   ```

`planSource`는 `review`가 사용자가 준 경로나 링크만 읽고 남긴 값이라 그대로 옮겨도 된다. 티켓 키는 그 파일에 없지만 `review`가 브랜치 이름에서 다시 찾는다.
