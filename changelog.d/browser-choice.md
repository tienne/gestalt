---
section: Added
---

- **브라우저를 다루는 스킬이 같은 순서로 도구를 골라요.** 캡처(`capture`)와 업로드(`upload`), 녹화(`record`)마다 순서를 두고 pr, review, 수정 전 캡처가 모두 `plugin/skills/_shared/browser-choice.md`를 따라요. 기본은 캡처와 업로드가 aside 다음 chrome-devtools, 녹화는 chrome-devtools예요. research의 웹 캡처도 같은 순서를 따라요.
  - orca 브라우저는 캡처와 올리기, 녹화(webm)가 다 되는 걸 확인해서 순서에 넣어 쓸 수 있어요.
- **브라우저 순서를 직접 정할 수 있어요.** 레포 `gestalt.json`의 `browser`나 사용자 전역 `~/.gestalt/browser.json`에 용도별 순서를 적으면 돼요. 사용자 파일이 앞서고 적지 않은 용도는 기본값을 써요. `ges_status`가 합친 순서를 돌려줘요.
