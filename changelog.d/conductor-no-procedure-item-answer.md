---
section: Added
---

- **처리 절차가 없는 게이트도 운영 봇 채팅의 Orca 항목 답으로 닫아요.** `bot gate`가 `no-procedure` 게이트를 읽어 `item-answer` 채널과 선택지(사유의 `(1)`, `(2)` 항목이나 `처리했어요`)를 줘요. `bot item-decide`는 답 본문을 `gate resolve --answer`와 같은 길로 워커에 전해요.
  - 승인 규칙은 그대로 두고 따로 둔 목록(`BOT_ANSWER_GATE_TYPES`)으로 다뤄요. 서명 정책 레포와 정책 파일을 못 읽은 경우는 운영자 터미널로 보내요. 거절과 `<ID> 승인해줘` 채팅 문구는 받지 않아요.
