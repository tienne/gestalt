---
section: Added
---

- **레포 온보딩 화면을 만드는 `onboarding` 스킬을 더했어요.** 세션이 문서, 커밋, PR, 코드를 읽어 `onboarding.json`을 쓰고 `ges_onboarding`이 검사해 그리면 브라우저로 열어 줘요. 사용법과 화면 구성은 `docs/onboarding.md`에 있어요.
  - 검사는 최대 세 번 돌고 근거를 확인하지 못한 설명에는 "확인 안 됨"이 붙어요.
  - 비개발자 쪽으로 열 때는 `render` 응답의 `htmlUrl`에 `?reader=nontech`를 붙여서 경로에 `#`이나 `%`가 있어도 주소가 깨지지 않아요. Windows와 WSL, `htmlUrl`이 없는 옛 서버에서는 `htmlPath`를 열고 화면 토글로 바꿔요.
  - `docs/choosing-skills.md`와 README 스킬 표에도 올렸어요.
- **라우팅에서 `architecture`와 `onboarding`을 갈라 놓았어요.** 온보딩 화면 요청은 `onboarding`으로, 읽을 파일 순서를 보여 주는 코드 투어는 `architecture`로 가요.
  - `architecture`의 "온보딩 투어 그려줘" 트리거를 지웠어요. 코드 투어는 "코드 투어 그려줘"나 "읽을 파일 순서 투어 그려줘"로 불러요.
- **`lens-reader` 에이전트가 스테퍼의 `sides`와 시퀀스의 `loops`를 안내하게 했어요.** 선택 단계로 갈라졌다 돌아오는 흐름과 되풀이되는 구간을 그림 데이터에 담도록 알려 줘요.
