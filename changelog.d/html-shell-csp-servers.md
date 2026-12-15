---
section: Changed
---

- **응답 헤더 CSP와 남은 HTML 뼈대도 design-system 빌더로 만들어요.** 영상 요약(`DIGEST_CSP`), 컨덕터, 로컬 PR, peer 서버의 헤더 CSP를 `buildCsp`와 `cspNonce`로 조립해요. peer 뷰어, 로컬 PR 웹, 컨덕터 결과 화면(서버와 파일), 코드 그래프와 진화 화면, research 리포트, 영상 요약 리포트, 시각 시스템 문서 사이트는 `htmlDocument`로 뼈대를 찍어요.
  - 헤더 CSP 네 곳은 지시문 순서와 해시 순서까지 이전 문자열과 같아요. 넓힌 지시문은 없고 코드 그래프 화면에는 전처럼 CSP를 안 실어요.
  - research와 영상 요약 리포트는 렌더 결과가 이전과 바이트 단위로 같아요.
  - peer 뷰어, 로컬 PR 웹, 컨덕터 결과 화면은 테마 부트 스크립트가 style 앞으로 옮겨졌어요. 여전히 head 안이라 첫 화면 전에 돌아요.
  - 컨덕터 결과 파일은 CSP meta가 viewport meta 앞으로 옮겨졌어요.
  - 로컬 PR 웹과 코드 그래프, 진화 화면은 doctype과 charset이 소문자로 바뀌고 viewport의 `initial-scale=1.0`이 `1`로 바뀌었어요. 문서 사이트는 viewport 쉼표 뒤에 공백이 붙고 color-scheme meta가 title 뒤로 옮겨졌어요. 진화 화면 title의 세션 id는 이스케이프해서 넣어요.
  - `htmlDocument`에 `viewport` 옵션을 더했어요. 영상 요약 리포트가 `viewport-fit=cover`를 이 옵션으로 넘겨요.
