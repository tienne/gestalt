---
section: Fixed
---

- **`blick`, `conductor browse`, `pr serve`, `digest serve`가 포트가 겹쳐 안 뜨던 경우를 고쳤어요.** 빈 포트를 먼저 확인하고 서버를 띄우던 사이에 다른 프로세스가 그 포트를 가져가면 `EADDRINUSE`로 실패했어요. 이제 서버를 바로 띄워 보고 포트가 차 있으면 다음 번호로 넘어가요. `digest serve --port`로 정한 포트는 전처럼 옮기지 않아요.
