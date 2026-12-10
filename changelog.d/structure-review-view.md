---
section: Changed
---

- **구조 그림을 리뷰용으로 바꿨어요.** `gestalt structure render`와 `ges_blick` `open_projection`에 `--base`를 주면 바뀐 항목과 영향 받는 항목(관계로 바로 이어진 항목), 그 부모만 묶음 카드(`structure-groups`)로 그리고 나머지는 개수만 세요.
  - 안 바뀐 항목까지 전부 보려면 CLI는 `--all`, MCP는 `all: true`를 줘요. 한 시점 그림과 `--all`은 예전처럼 `structure-columns`로 그려요.
  - 묶음 머리에 `+추가 ~수정 -삭제 영향` 개수를 적고 이름은 자르지 않아요. 바뀐 항목과 영향 받는 항목이 8개를 넘는 묶음은 접은 채로 대표 세 줄과 `외 N개`만 그려요.
- **`renderer-scenarios` 추출기가 테스트 fixture를 기본으로 안 읽어요.** 다른 추출기와 같은 기본 제외 목록을 걸어요. fixture 아래 시나리오가 필요하면 등록 파일에서 `exclude`를 덮어써요.
