---
section: Fixed
---

- **확정 계획으로 받은 주문에도 지라 키와 유형을 저장해요.** `order add --prepared-plan`이 `--issue-key`와 `--issue-type`을 아무 말 없이 버려서 지라 상태가 안 바뀌고 배포 뒤 확인도 안 돌았어요.
  - `plan submit`도 두 옵션을 받아 운영 채팅에 보내는 접수 명령에 실어요. 두 옵션은 같이 줘야 하고 하나만 주면 접수하기 전에 거절해요.
  - 이미 받은 주문에 저장된 값이 요청과 다르면 `accepted` 대신 `issue_mismatch`와 함께 주문 ID와 저장된 값을 알려 줘요.
