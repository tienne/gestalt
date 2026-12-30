---
section: Added
---

- **컨덕터를 맡은 Orca 봇의 채팅에서도 파일을 직접 고치면 막아요.** 거절하면서 주문으로 넣는 방법을 알려 줘요. 봇의 기억과 보고서가 있는 봇 폴더에는 그대로 쓸 수 있어요. Claude Code로 도는 봇은 플러그인만 업데이트하면 돼요.
  - Codex로 도는 봇은 `codex plugin add gestalt-write-guard@gestalt`로 따로 설치하고 `/hooks`에서 승인한 뒤 봇 채팅을 다시 시작해야 막혀요. 승인하기 전에는 안 막아요.
  - `gestalt conductor allow-edits`가 봇 채팅에서도 동작해요. 그 채팅이 tick이나 wait를 새로 부르면 다시 막혀요.
