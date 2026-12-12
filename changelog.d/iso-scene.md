---
section: Added
---

- **디자인 시스템에 아이소메트릭 장면(`iso-scene`)을 더했어요.** 노드와 연결을 2:1 아이소메트릭으로 그리고 굵은 잉크 외곽의 `dts`, 둥근 면과 안쪽 패널의 `wks` 두 스타일을 그려요. 색은 테마 토큰만 써서 밝은 테마와 어두운 테마에서 같은 코드로 돌아요.
  - 도형 프리셋은 box, slab, cylinder, hex, figure, tower, rack, building, ghost이고 연결 라벨과 흐르는 토큰(봉투, 봉인, 열쇠), 이름표, 지표 카드, 안쪽 패널, 상태(on, warn, pwned, shield, lock)를 단계에 맞춰 바꿔요.
  - 렌더러와 lint가 같은 배치 계산을 써서 없는 노드를 가리키는 연결, 겹치는 노드, 함께 보이는 라벨 겹침을 그리기 전에 잡아요. 관계 그래프 데이터는 `isoFromNodeGraph`로 옮겨요.
  - 카탈로그에 `iso-scene`과 단계 넘기기 조합 `combo-iso-steps`를 올렸고 문서 사이트에서 두 스타일을 함께 보여줘요.
  - 연결 위 토큰이 흐르는 주기로 MotionId `motion-ambient`(3200ms)를 더했어요. 움직임을 줄인 환경에서는 흐르지 않고 상태만 보여요.
