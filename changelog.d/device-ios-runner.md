---
section: Added
---

- **`gestalt device`와 `ges_device`로 iOS 화면을 읽고 조작해요.** Android에서 쓰던 명령 그대로 라벨로 누르고 한글을 넣고 캡처해요. iOS 26과 27 시뮬레이터에서 확인했어요. 아이폰과 아이패드 실기기는 USB로 연결하는 코드까지 넣었지만 아직 실제 기기에서 확인하지 않았어요.
  - 첫 명령이 띄운 러너를 다음 명령이 이어 써서 두 번째부터 빨라요. 5분 동안 안 쓰면 스스로 꺼지고 `gestalt device stop`으로 바로 끌 수 있어요.
  - 방해 금지는 iOS에서 바꾸지 못해서 직접 켜 달라고 안내해요.
  - Android 기기와 켜진 iOS 시뮬레이터가 함께 있으면 `--device`나 `--platform`으로 골라야 해요.
- **`gestalt device setup --platform ios`가 iOS 러너를 빌드해요(#443).** 아이폰 화면을 읽고 조작할 프로그램을 사용자 컴퓨터에서 빌드해 캐시에 둬요. 시뮬레이터용은 애플 계정 없이 되고 실기기용은 `~/.gestalt/device.json`에 적은 팀으로 서명해요. 실기기용을 자동 서명하면 그 기기가 개발 팀에 등록되고 계정에 앱 ID가 생겨요.
  - `xcode-select`가 명령줄 도구를 가리켜도 설치된 Xcode를 찾아서 써요.
  - 서명이 안 되면 팀이나 프로파일, 기기 등록, 앱 ID, 만료 중 무엇 때문인지 나눠서 알려줘요.
- **device 스킬이 iOS에서도 `gestalt device`를 먼저 골라요.** 실기기에서 안 되면 iOS 27 이상은 `iph`, 26 이하는 mobile-mcp를 쓰라고 안내해요. 반복 실행할 QA 흐름과 시뮬레이터 녹화는 그대로 idb와 Maestro를 써요.
- **배포 검사가 타입을 적은 팀 ID 표기도 잡아요(#443).** `verify:device-artifacts`가 이름과 값 사이에 `String!`이나 `string | null`, `Optional[str]` 같은 타입을 적은 팀 ID를 지나치던 문제를 고쳤어요.
