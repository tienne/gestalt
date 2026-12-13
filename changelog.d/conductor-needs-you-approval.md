---
section: Fixed
---

- **운영 봇 채팅이 게이트마다 Needs you 항목을 만들어 승인을 받아요.** 머지 승인, 파일 중첩, 리뷰 수동 전환, 배포 요청이 열리면 컨덕터 스킬이 `orca bot item add`로 항목을 만들거나 이미 연결된 항목을 다시 쓰고 `chat-offer --item`으로 연결한 뒤 `orca bot item set --status needs-you`로 binding을 실은 질문을 달아요. 전에는 이 단계가 없어 운영자에게 채팅 문구만 안내했어요.
  - `trusted-chat` 안내 문구가 Needs you 버튼과 한 줄 답을 먼저 알리고 `<ID> 승인해줘` 채팅 문구는 대체 경로로 뒤에 둬요.
  - `chat-offer`를 항목 없이 부르면 출력의 `itemHint`가 항목을 만들어 `--refresh --item`으로 연결하라고 알려요.
  - 새 운영 채팅으로 인계한 뒤에는 열린 게이트마다 새 채팅의 항목을 만들어 다시 연결하고 질문을 다시 달아요.
