---
section: Added
---

- **Android 기기를 직접 읽고 조작하는 `gestalt device`를 더했어요(#412).** 화면 읽기와 라벨로 누르기, 글자 입력, 스와이프, 앱 열기, 캡처, 방해 금지까지 외부 조작 도구 없이 돼요. 에이전트는 같은 기능을 MCP 도구 `ges_device`로 써요. iOS는 아직 안 돼요.
  - `gestalt device setup --platform android`를 하면 한글도 넣을 수 있어요. 보조 앱은 내 컴퓨터에서 빌드하고 서명해요.
  - research 캡처는 개인정보를 가짜 값으로 바꾼 사본만 남기고 원본은 지워요. macOS에서만 돼요.
  - 결제나 삭제 버튼도 막지 않고 눌러요. 대신 device 스킬이 시키지 않은 결제와 예약 확정, 삭제, 게시 앞에서 멈춰요.
