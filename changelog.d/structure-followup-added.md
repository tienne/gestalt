---
section: Added
---

- **구조 비교에 기본 위험 규칙을 더했어요.** 공개 API 삭제, DB 칸 삭제, 라우트 삭제를 `high`로, 패키지 의존과 DI 방향이 뒤집힌 걸 `medium`으로 잡아요. 규칙 파일에 `risks` 절이 있으면 기본 규칙을 통째로 그 절로 바꾸고 `risks: []`면 꺼요.
  - 위험 식에서 `change.family`(추출기 묶음)와 `change.reversed`(의존 방향 역전)를 읽을 수 있어요.
- **`ts-public-api`가 인터페이스와 객체 타입 별칭의 필드를 `ts-field` 항목으로 따로 내요.** 선택 필드를 더한 건 안 깨지는 변경으로, 필수 필드 추가와 필드 삭제, 선택 여부 변경은 공개 API 깨짐으로 봐요.
- **TypeORM, Sequelize, Mongoose 스키마 추출기(`typeorm-schema`, `sequelize-schema`, `mongoose-schema`)를 더했어요.** 소스를 구문 트리로만 읽어서 신뢰가 필요 없어요.
- **`gestalt structure trust list`와 `gestalt structure trust revoke <id>`를 더했어요.** 이 레포에 기억한 사용자 추출기, 툴체인 추출기, 렌더러(`renderer:<id>`) 신뢰를 지금 지문과 같은지 함께 보여주고 하나씩 지워요.
