---
section: Added
---

- **`gestalt device setup`이 iOS 러너를 빌드해요(#443).** 아이폰 화면을 읽고 조작할 프로그램을 사용자 컴퓨터에서 빌드해 캐시에 둬요. 시뮬레이터용은 애플 계정 없이 되고 실기기용은 `~/.gestalt/device.json`에 적은 팀으로 서명해요. iOS 화면을 조작하는 명령은 다음 변경에서 연결해요.
  - `xcode-select`가 명령줄 도구를 가리켜도 설치된 Xcode를 찾아서 써요.
  - 서명이 안 되면 팀이나 프로파일, 기기 등록, 앱 ID, 만료 중 무엇 때문인지 나눠서 알려줘요.
- **배포 검사가 타입을 적은 팀 ID 표기도 잡아요(#443).** `verify:device-artifacts`가 이름과 값 사이에 `String!`이나 `string | null`, `Optional[str]` 같은 타입을 적은 팀 ID를 지나치던 문제를 고쳤어요.
