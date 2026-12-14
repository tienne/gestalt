---
section: Changed
---

- **HTML 문서 뼈대와 meta CSP를 design-system 한 곳에서 만들어요.** `ui/csp.ts`(`sha256Base64`, `cspHash`, `cspHashes`, `cspNonce`, `buildCsp`, `cspMeta`)와 `ui/document.ts`(`htmlDocument`)를 새로 두고 architecture, onboarding, PRD 뷰어, 요약 보관함, blick, explain-view, 합친 뷰어 페이지, 컨덕터 스냅샷이 이걸 써요. 화면마다 따로 두던 sha256 헬퍼 여덟 벌과 정책 문자열 조립을 걷어 냈어요.
  - 정책의 지시문과 출처는 그대로예요. 넓힌 지시문은 없어요.
  - CSP meta는 이제 어느 화면이든 charset 바로 뒤에 와요. blick, explain-view, 합친 뷰어, PRD 뷰어는 viewport meta와 순서가 바뀌었어요.
  - onboarding의 head 스크립트는 title 뒤로 옮겼어요. 여전히 head 안이라 첫 화면 전에 돌아요.
