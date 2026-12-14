---
section: Changed
---

- **HTML 문서 뼈대와 meta CSP를 design-system 한 곳에서 만들어요.** `ui/csp.ts`(`sha256Base64`, `cspHash`, `cspHashes`, `cspNonce`, `buildCsp`, `cspMeta`)와 `ui/document.ts`(`htmlDocument`)를 새로 두고 architecture, onboarding, PRD 뷰어, 요약 보관함, blick, explain-view, 합친 뷰어 페이지, 컨덕터 스냅샷이 이걸 써요. 화면마다 따로 두던 sha256 해시 계산과 정책 문자열 조립을 걷어 냈어요.
  - 정책의 지시문과 출처는 그대로예요. 넓힌 지시문은 없어요.
  - `htmlDocument`로 뼈대를 찍는 화면은 CSP meta가 charset 바로 뒤(explain-view는 generator meta 바로 뒤)에 와요. blick, explain-view, 합친 뷰어, PRD 뷰어는 viewport meta와 순서가 바뀌었어요. 컨덕터 스냅샷은 전처럼 viewport 뒤예요.
  - PRD 뷰어와 요약 보관함은 뼈대 태그 사이 줄바꿈이 빠졌고 요약 보관함의 viewport content는 쉼표 뒤에 공백이 붙었어요(`width=device-width, initial-scale=1`). 브라우저가 그리는 화면은 같아요.
  - 응답 헤더로 내는 CSP는 보관함(`LIBRARY_CSP`)만 옮겼어요. 영상 요약(`DIGEST_CSP`)과 컨덕터, 로컬 PR, peer 서버의 헤더 CSP는 아직 직접 조립해요.
  - onboarding의 head 스크립트는 viewport meta 앞에서 viewport와 title 뒤로 옮겼어요. 여전히 head 안이라 첫 화면 전에 돌아요.
