---
section: Added
---

- **컨덕터 주문마다 워커의 모델과 effort를 정할 수 있어요.** `gestalt conductor order add`에 `--model`과 `--effort`를 주면 오르카 워커는 `worker-start` 인자로, git 워크트리와 서브에이전트는 `hostActions`로 받아요. 재개할 때도 같은 값으로 떠요.
  - 사용자가 모델을 말하지 않으면 컨덕터 세션이 난이도를 보고 골라 바로 적용하고 이유를 남겨요. `--model-source`와 `--model-reason`으로 저장해요.
  - 잘못된 모델 이름이나 haiku에 준 effort, claude가 아닌 에이전트에 준 모델과 effort는 주문을 넣을 때 거절해요. 그래도 오르카가 거절하면 이유를 적은 확인 자리를 하나 열고 멈춰요.
  - `status`와 `order show`, `browse`, 오르카 플러그인에 `요청한 모델`로 보여요. 값을 안 정한 주문은 전과 똑같이 돌아요.
