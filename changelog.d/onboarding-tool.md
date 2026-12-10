---
section: Added
---

- **레포 온보딩 화면을 그리는 `ges_onboarding` 도구를 더했어요.** 세션이 레포를 읽고 쓴 `onboarding.json`을 서버가 검사하고 HTML 한 장으로 그려요. 서버는 LLM을 부르지 않아서 같은 IR이면 같은 HTML이 나와요.
  - 액션은 `guide`, `validate`, `render` 셋이에요. 결과는 `.gestalt/onboarding/<slug>/`에 `onboarding.json`과 `index.html`로 남아요.
  - 무엇을 하나, 어떻게 도나, 왜 이렇게 만들었나, 어디서 시작하나 네 질문과 기능별 흐름, 예시, 이유, 더 보기 네 단계로 장면 순서가 정해져 있어요. 레포마다 바뀌는 건 글과 그림, 기능 수예요.
  - 개발자 말과 비개발자 말을 둘 다 싣고 화면 토글이나 주소의 `?reader=`로 한쪽을 골라 봐요.
  - lint가 근거 없이 확인했다고 적은 설명, 순서가 틀린 기능 단계, 카탈로그에 없는 그림 id, 그림 데이터 오류를 막아요. 근거를 확인하지 않은 설명에는 "확인 안 됨"이 붙어요.
- **렌즈의 스테퍼와 시퀀스 모양 검사를 밖에서도 불러요.** `stepperShapeChecks`와 `sequenceShapeChecks`로 뺐고 렌즈 lint 결과는 그대로예요.
- **투어 틀의 보는 사람 CSS를 값 목록으로 만들어요.** `sideOnlyCss`가 받은 값끼리 서로 숨기는 규칙을 만들어요. 투어 HTML은 한 바이트도 안 바뀌어요.
