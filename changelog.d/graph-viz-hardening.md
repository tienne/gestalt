---
section: Security
---

- **graph-viz 서버와 화면을 다른 로컬 뷰어와 같은 방식으로 막았어요.** `/api/graph`의 `Access-Control-Allow-Origin: *`를 지우고 Host와 Sec-Fetch-Site 검사, nosniff 같은 보안 헤더, 핸들러 예외 처리를 붙였어요.
  - 노드 `doc`에 `</script>`가 있으면 인라인 스크립트가 끊기던 문제를 core의 `jsonForScript`로 막았어요.
  - Ctrl+C로 끌 때 서버 close가 실패해도 프로세스가 끝나요.
