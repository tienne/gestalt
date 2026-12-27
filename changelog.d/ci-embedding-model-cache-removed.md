---
section: Removed
---

- CI에서 임베딩 모델을 받아 캐시하던 단계와 `scripts/ci-embedding-model.ts`를 없앴어요. 텍스트 드리프트 점수를 없앤 뒤로 이 모델이 있어야 통과하는 테스트가 없어요. 메모리 검색과 지식베이스는 지금처럼 모델을 써요
