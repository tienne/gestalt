---
section: Added
---

- **움직임 녹화가 iOS 시뮬레이터에서도 돌아요.** `platform`이 `ios`인 움직임 쌍은 mobile-mcp로 시뮬레이터 화면을 녹화해 웹과 같은 webp 변환을 거쳐 전후 표에 붙여요.
  - 같은 `steps`를 iOS 도구 호출로 옮겨요. `scroll`은 스와이프, `tap`은 접근성 라벨로 찾은 요소 누르기, `wait`는 대기예요.
  - 수정 전 앱은 base 워크트리에서 `xcodebuild`로 다시 빌드해요. 빌드가 5분을 넘기거나 실패하면 이미지로 대체하고 끝나면 빌드 결과물째 워크트리를 지워요.
  - mobile-mcp가 연결돼 있지 않으면 `녹화 도구 없음: mobile-mcp`로 이미지 대체해요.
