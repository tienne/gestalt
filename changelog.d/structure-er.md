---
section: Added
---

- **DB 스키마를 ER 그림으로 그리는 `structure-er` 렌더러가 생겼어요.** 테이블마다 카드 하나에 칸과 타입을 적고 `PK`, `FK`, `UK`를 달아요. 외래키는 FK 칸에서 대상 테이블의 PK 칸으로 선을 긋고 enum 타입 칸은 enum 카드까지 점선으로 이어요. DB 스키마 추출기는 `--renderer`를 비워도 이 그림으로 그려요.
