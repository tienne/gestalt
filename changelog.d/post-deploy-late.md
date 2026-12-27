---
section: Added
---

- **첫 배포 정산이 끝난 주문에 온 배포도 컨덕터가 운영 상태를 확인해요.** `done`이 된 주문에 `deploy report --env stage`나 `--env prod`를 남기면 다음 tick이 그 환경을 확인해요.
  - 주문 상태와 지라는 바꾸지 않아요. `status`는 `--all` 없이는 `done` 주문을 숨기니 진행은 `order show <id>`로 보세요.
  - 확인 중이거나 알림의 답이 아직 반영되지 않은 주문은 `order remove`와 보관이 거절돼요.
