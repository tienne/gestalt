---
section: Added
---

- **컨덕터로 등록된 세션이 파일 편집 도구로 코드를 고치려 하면 막아요.** 컨덕터가 급할 때 코드를 직접 고쳐 버리는 실수를 막으려고 Claude Code 훅을 더했어요. 거절되면 주문으로 넣는 방법을 알려 줘요. gestalt 홈과 임시 폴더, 스크래치 폴더, Claude 자동 메모리와 계획 폴더에는 그대로 쓸 수 있고 서브에이전트의 편집도 안 막아요. 사용자가 컨덕터 세션에서 직접 고치라고 할 때는 `gestalt conductor allow-edits`로 풀고 tick이나 wait를 새로 부르면 다시 막혀요. 아예 끄려면 `GESTALT_CONDUCTOR_WRITE_GUARD=0`이나 `~/.gestalt/conductor.json`의 `"writeGuard": false`를 써요. Bash로 고치는 건 막지 않아요.
