---
section: Fixed
---

- **아이소메트릭 장면에서 라벨이 움직이는 패킷과 배지를 가리지 않아요.** 패킷이 흐르는 선의 라벨은 선 옆으로 비켜 놓고, 태그는 같은 노드의 상태 배지와 띄워요.
  - 장면 lint가 라벨이 배지를 가리면 `badge-overlap`, 패킷을 가리면 `packet-overlap` 경고를 내요. 온보딩에서는 `ISO_SCENE_BADGE_OVERLAP`, `ISO_SCENE_PACKET_OVERLAP` 경고로 나오고 생성은 막지 않아요.
  - 문서 사이트의 장애 회고 예제는 1200px 창에서 가로로 스크롤되지 않아요.
