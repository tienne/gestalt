---
section: Added
---

- **온보딩 화면에서 입체 장면 그림(`iso-scene`)을 고를 수 있어요.** 노드 그래프 데이터를 그대로 받고 노드마다 도형(`shape`)과 아이콘(`glyph`)을 더 적어 서버, DB, 사람을 모양으로 구분해요.
  - 좌표를 입체 칸으로 반올림해 노드가 바닥에서 겹치면 `ISO_SCENE_OVERLAP` 오류, 라벨이 겹치면 `ISO_SCENE_LABEL_OVERLAP` 경고로 알려요.
