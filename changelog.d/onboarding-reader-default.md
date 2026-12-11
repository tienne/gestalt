---
section: Changed
---

- **온보딩 화면을 WSL과 Windows에서도 고른 독자 쪽으로 바로 열어요.** 스킬이 고른 독자를 IR의 `reader`에 넣고 주소에는 `?reader=`를 붙이지 않아요. Windows의 기본 핸들러가 file 주소의 쿼리를 브라우저에 온전히 넘기지 않아서 토글을 눌러야 했던 자리예요. `ges_onboarding` render 응답에는 HTML에 박힌 독자 값 `reader`를 더했어요.
