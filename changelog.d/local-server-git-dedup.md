---
section: Changed
---

- **로컬 서버와 git 호출을 core 함수로 모았어요.** 동작은 그대로이고 같은 코드를 여러 벌 고칠 일이 줄었어요.
  - 로컬 PR 웹, 아키텍처 라이브, digest 뷰어, peer 뷰어가 core `local-server.ts`의 서버 골격(`createLocalServer`, `isLocalHost`, `isLocalOrigin`, `safeDecode`, `listenLocalInRange`, `readLocalJsonBody`, `sendRewrittenHtmlFile`)을 써요. 포트와 CSP, Host 검사, Origin 검사, 쿠키 토큰은 서버마다 그대로예요.
  - 로컬 PR 웹의 모든 응답에 공용 보안 헤더(`nosniff`, `X-Frame-Options: DENY` 등)가 붙어요.
  - git을 직접 부르던 30개 파일이 core `runGit`, `tryGit`, `spawnGit`을 써요. `maxBuffer`를 따로 안 주던 호출은 출력 상한이 Node 기본값 1MB에서 64MB로 올라가요. 호출마다 따로 준 상한은 그대로예요. stdio를 안 주던 호출은 git의 stderr를 터미널에 흘리지 않고 에러에만 실어요.
