---
section: Added
---

- **온보딩 화면 맨 앞에 기능 지도를, 기능마다 부품 칩 표를 더했어요.** IR에 선택 칸 세 개(`repo.kind`, `map.groups`, 기능의 `facts`)가 생겼고, 비우면 화면은 예전 그대로예요.
  - `map.groups`는 기능을 하는 일로 1~8묶음으로 나눠요. 카드를 누르면 첫 기능 설명으로, 기능 이름을 누르면 그 기능 설명으로 가요.
  - `facts`는 기능 하나를 이루는 도구, 코드, 남는 것 같은 부품을 칸별 칩으로 보여 줘요. 근거가 없는 칩에는 "확인 안 됨"이 붙고 비개발자 쪽에서도 숨기지 않아요.
  - `repo.kind`(harness, web-app, library, cli, generic)마다 기본 칸 네 개가 정해져 있어서 `facts.columns`를 비우면 그 칸을 써요.
  - 묶음과 칩이 가리키는 기능 id, 근거 id, 칸 key가 없으면 `validate`가 `INVALID_ONBOARDING`과 경로를 돌려줘요.
  - 온보딩 스킬 안내에 묶음 나누는 법, kind 판정, 칸 늘리는 법, example 단계의 stepper와 why 단계의 설계 이유 그림, 한 문장에 식별자를 다섯 개 이상 늘어놓지 않는 규칙을 적었어요.
