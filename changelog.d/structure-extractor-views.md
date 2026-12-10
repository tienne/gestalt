---
section: Added
---

- **추출기 다섯 개에 맞춘 구조 그림 렌더러가 생겼어요.** 런타임 보안 정책(`tetragon-policies`)은 정책마다 규칙 표로(`structure-policy`), 에이전트 워크플로(`github-agentic-workflows`)는 칩 카드로(`structure-chips`), 코드 통계(`code-statistics`)는 가로 막대로(`structure-bars`), 명령 출력(`command-output`)은 줄 단위 diff로(`structure-text-diff`), 레포 지도(`repository-map`)는 원 안에 원을 담는 그림으로(`structure-packing`) 그려요. 이 추출기들은 `--renderer`를 비워도 이 그림으로 그려요.
  - 입력이 커도 정해 둔 개수까지만 그리고 나머지는 세어서 적어요. `structure-text-diff`는 항목 하나에 120줄까지 적고 넘친 줄은 `… 지운 줄 N개 더`, `… 추가한 줄 N개 더`로 세요. `structure-packing`은 한 부모 아래 원을 80개까지 그리고 나머지는 `외 N개` 원 하나로 합쳐요. 원이 3,000개를 넘으면 작은 잎부터 부모마다 묶고 부모 사슬이 120단을 넘으면 그 아래를 `외 N개` 원 하나로 합쳐요.
