---
section: Added
---

- **레포 온보딩 화면을 그리는 `ges_onboarding` 도구를 더했어요.** 세션이 레포를 읽고 쓴 `onboarding.json`을 서버가 검사하고 HTML 한 장으로 그려요. 서버는 LLM을 부르지 않아서 같은 IR이면 같은 HTML이 나와요.
  - 액션은 `guide`, `validate`, `render` 셋이에요. 결과는 `.gestalt/onboarding/<slug>/`에 `onboarding.json`과 `index.html`로 남아요.
  - 장면은 무엇을 하나, 어떻게 도나, 왜 이렇게 만들었나, 기능, 어디서 시작하나, 명령, 근거 순으로 정해져 있어요. 기능마다 흐름, 예시, 이유, 더 보기 네 단계를 이 순서로 설명해요. 레포마다 바뀌는 건 글과 그림, 기능 수예요.
  - 개발자 말과 비개발자 말을 둘 다 싣고 화면 토글이나 주소의 `?reader=`로 한쪽을 골라 봐요.
  - lint가 근거 없이 확인했다고 적은 설명, 순서가 틀린 기능 단계, 카탈로그에 없는 그림 id, 그림 데이터 오류를 막아요. 근거를 확인하지 않은 설명에는 "확인 안 됨"이 붙어요.
- **렌즈 lint의 스테퍼와 시퀀스 모양 검사를 렌즈 밖에서도 부를 수 있게 뺐어요.** 온보딩 lint가 같은 기준으로 보도록 `stepperShapeChecks`와 `sequenceShapeChecks`로 내보냈고 렌즈 lint 결과는 그대로예요.
- **투어 틀에서 보는 사람에 따라 한쪽 칸을 숨기는 CSS를 값 목록을 받아 만들도록 바꿨어요.** `sideOnlyCss`가 받은 값끼리 서로 숨기는 규칙을 만들어서 온보딩은 developer와 nontech를 넘겨요. 투어 HTML은 한 바이트도 안 바뀌어요.
