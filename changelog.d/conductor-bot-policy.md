---
section: Security
---

- **봇 채팅은 서명 승인 정책을 채팅 승인으로 풀지 못해요.** `bot approval-policy`가 `signed`인 값을 `trusted-chat`으로 바꾸는 요청을 봇 채팅에서 거절해요. 푸는 쪽은 봇 채팅이 아닌 운영자 터미널에서 바꾸고 출력의 `changedBy`는 `terminal`이에요. 항목으로 받는 정책 변경은 `signed`로 조이는 것뿐이에요.
