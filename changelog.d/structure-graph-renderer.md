---
section: Added
---

- **구조 그림에 관계 그래프 렌더러(`structure-graph`)를 더했어요.** 묶음을 경계 상자로 그리고 묶음 사이 의존이나 참조를 화살표로 이어요. 같은 묶음 쌍의 관계는 화살표 하나로 합치고 `×N`을 달아요.
  - `gestalt structure render`와 `ges_blick` `open_projection`에서 렌더러를 비우면 모델을 보고 골라요. 포함이 아닌 관계가 있으면 `structure-graph`, 없으면 예전처럼 `structure-groups`나 `structure-columns`예요.
  - 그림이 캔버스를 넘으면 변경이 적은 묶음부터 접고 한 층이 길면 몇 줄로 나눠 세워요.
  - 배치는 GitHub Next Projections(MIT)의 graph 렌더러를 참고했어요.
