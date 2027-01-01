---
section: Added
---

- **`gestalt device`와 `ges_device`로 iOS 화면을 읽고 조작해요.** Android에서 쓰던 명령 그대로 라벨로 누르고 한글을 넣고 캡처해요. iOS 26과 27 시뮬레이터, USB로 연결한 iOS 26.0.1 아이패드에서 확인했어요. 아이폰과 iOS 27 이상 실기기에서는 아직 확인하지 않았어요.
  - 첫 명령이 띄운 러너를 다음 명령이 이어 써서 두 번째부터 빨라요. 5분 동안 안 쓰면 스스로 꺼지고 `gestalt device stop`으로 바로 끌 수 있어요.
  - 실기기 셋업에서 자동 서명하면 그 기기가 개발 팀에 등록되고 계정에 앱 ID가 생겨요.
  - 방해 금지는 iOS에서 바꾸지 못해서 직접 켜 달라고 안내해요.
  - Android 기기와 켜진 iOS 시뮬레이터가 함께 있으면 `--device`나 `--platform`으로 골라야 해요.
- **device 스킬이 iOS에서도 `gestalt device`를 먼저 골라요.** 실기기에서 안 되면 iOS 27 이상은 `iph`, 26 이하는 mobile-mcp를 쓰라고 안내해요. 반복 실행할 QA 흐름과 시뮬레이터 녹화는 그대로 idb와 Maestro를 써요.
