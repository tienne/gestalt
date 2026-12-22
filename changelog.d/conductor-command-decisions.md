---
section: Added
---

- **컨덕터 tick이 승인을 기다리는 AC 검사 명령을 `decisions`로 알려요.** 주문이 없거나 컨덕터 없이 execute를 돌렸어도 실려요. `gestalt conductor wait`는 처음 보는 결정이 있을 때만 `decisions` 이유로 깨워요.
- **`gestalt conductor decision resolve <id> --approve|--reject`를 더했어요.** 결과는 `gestalt commands approve`, `reject`와 같아요. 이미 처리된 결정이면 아무것도 바꾸지 않고 종료 코드 0으로 알려요. 워커 세션과 봇 채팅에서는 거절해요.
