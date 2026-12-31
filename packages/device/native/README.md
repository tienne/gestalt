# 기기에 까는 프로그램의 소스

`gestalt device`가 기기에 까는 프로그램을 소스로만 두는 폴더다. 빌드한 앱과 서명 키는 레포에도 npm 패키지에도 넣지 않는다. 사용자가 셋업할 때 자기 컴퓨터에서 빌드하고 서명한다.

| 폴더 | 하는 일 |
|---|---|
| `android-helper/` | Android에서 화면을 빠르게 읽고 한글을 입력하는 보조 앱 |
| `ios-runner/` | iOS에서 화면을 읽고 조작하는 러너. 지금은 셋업이 빌드까지만 하고 `gestalt device`의 조작 명령에는 아직 연결하지 않았다 |

## 배포와 빌드 위치

- 이 폴더는 `pnpm build`의 postbuild가 `dist/packages/device/native/`로 그대로 복사해 npm 패키지에 싣는다.
- 빌드 결과는 `~/.gestalt/cache/device/native/<이름>/<버전>/`에 생긴다. `GESTALT_HOME`을 정했으면 그 아래다.
- 버전은 소스 내용으로 만든 해시다. 소스를 한 글자라도 고치면 다음 셋업이 다시 빌드해서 깐다. 점으로 시작하는 파일과 `.md`는 해시에 들어가지 않는다.
- `pnpm build` 끝에서 `verify:device-artifacts`가 배포 파일에 서명된 앱, 인증서와 키, 프로파일, 팀 ID가 섞였는지 본다. 하나라도 있으면 빌드가 실패한다.

## Android 보조 앱

### 필요한 도구

gradle은 쓰지 않는다. 외부 의존성이 없는 작은 앱이라 Android SDK와 JDK에 든 명령만으로 빌드된다. gradle을 쓰면 바이너리인 래퍼를 레포에 넣거나 사용자가 gradle을 따로 깔아야 한다.

| 도구 | 버전 | 찾는 자리 |
|---|---|---|
| Android SDK build-tools | 30 이상 | `ANDROID_HOME`, `ANDROID_SDK_ROOT`, OS별 기본 설치 위치 |
| Android SDK platforms | `android-26` 이상 | 위와 같다 |
| Android SDK platform-tools(`adb`) | 정해 둔 버전 없음 | 위와 같다. 없으면 `PATH` |
| JDK | 11 이상 | `JAVA_HOME`, macOS의 `java_home`과 Android Studio에 든 JDK, `PATH` |

여러 버전이 깔려 있으면 build-tools와 platforms는 정식 버전 중 가장 새것을 쓴다. platforms는 `android-35`나 `android-36.1` 같은 폴더가 정식이다. 하나도 없을 때만 `android-35-ext15` 같은 확장판을 쓴다. JDK는 `javac -version`이 실제로 도는 첫 번째 것을 쓴다.

### 빌드 순서

`packages/device/src/device/android/helper-build.ts`의 `buildAndroidHelper()`가 아래 순서로 돌린다.

1. `aapt2 link`로 매니페스트를 묶는다. 버전 이름에 소스 해시를 넣는다.
2. `javac`로 Java 소스를 컴파일한다.
3. `d8`로 dex를 만들어 apk에 넣는다.
4. `zipalign`으로 정렬한다.
5. `apksigner`로 서명한다.

서명 키는 처음 빌드할 때 `keytool`로 만들어 `~/.gestalt/cache/device/native/android-helper/signing/`에 둔다. 이 키를 지우면 다음 빌드에서 새 키가 생긴다. 기기에 깔린 앱과 서명이 달라지므로 셋업이 기기의 보조 앱을 지우고 다시 깐다. 보조 앱은 저장하는 데이터가 없다.

### 기기에서 하는 일

- Android 8.0(API 26) 이상에서 돈다. 요청하는 권한은 없다.
- `adb shell am instrument`로 띄울 때만 돌고 끝나면 프로세스가 남지 않는다. 5분 동안 접속이 없으면 스스로 끝난다.
- 네트워크 포트를 열지 않는다. 유닉스 소켓을 열고 컴퓨터가 `adb forward`로 연결한다.
- adb로 온 연결인지 보고 요청마다 세션 토큰을 확인한다. 토큰은 띄울 때마다 새로 만들고 `adb shell`의 표준 입력으로 넘긴다.
- 컴퓨터도 요청을 보내기 전에 상대를 확인한다. 연결할 때마다 임의의 값을 보낸다. 보조 앱이 토큰으로 계산한 HMAC-SHA256 값을 돌려줘야 요청을 보낸다. 다른 앱이 같은 자리에서 기다리고 있어도 토큰과 입력할 글을 받지 못한다.

컴퓨터는 보조 앱을 띄우기 전에 기기에 깔린 apk의 SHA-256을 자기가 빌드한 파일과 견준다. 다르거나 빌드한 파일이 없으면 띄우지 않고 셋업을 안내한다. 패키지 이름과 버전은 다른 앱도 똑같이 적을 수 있어서다. 컴퓨터마다 빌드한 파일이 다르므로 컴퓨터를 바꾸면 셋업을 한 번 다시 해야 한다.

### 소스를 고칠 때

`Protocol.java`의 형식 버전과 요청 이름, 실패 코드는 `packages/device/src/device/local-transport.ts`, `android/helper-client.ts`의 상수와 같아야 한다. 한쪽만 고치면 `packages/device/tests/unit/device/android-helper-client.test.ts`가 실패한다.

이 테스트는 Java를 컴파일하지 않는다. 소스를 고쳤으면 에뮬레이터에 직접 빌드해 깔아 본다.

## iOS 러너

XCUITest로 도는 Swift 프로그램이다. iOS에서 다른 앱의 화면을 읽고 누르려면 UI 테스트로 떠 있어야 한다. 그래서 타깃이 둘이다.

| 타깃 | 하는 일 |
|---|---|
| `GestaltDeviceRunner` | UI 테스트를 띄우려면 있어야 하는 빈 앱 |
| `GestaltDeviceRunnerUITests` | 요청을 받아 화면을 읽고 조작하는 UI 테스트. `testServe` 하나가 세션 하나다 |

### 필요한 도구

| 도구 | 버전 | 찾는 자리 |
|---|---|---|
| Xcode | 16 이상 | `DEVELOPER_DIR`, `xcode-select`가 가리키는 곳, `/Applications`와 `~/Applications`의 `Xcode*.app` |
| 시뮬레이터나 기기 | iOS 15.0 이상 | Xcode에서 받은 iOS 런타임, 이 컴퓨터에 연결한 기기 |

`xcode-select`가 명령줄 도구만 가리켜도 설치된 Xcode를 찾아서 쓴다. 찾은 경로는 그때 띄운 명령에만 넘기고 시스템 설정은 바꾸지 않는다. 여러 개가 깔려 있으면 정식 버전 중 가장 새것을 쓰고 무엇을 골랐는지 알린다.

### 빌드 순서

`packages/device/src/device/ios/runner-build.ts`의 `buildIosRunner()`가 아래 순서로 돌린다.

1. 소스를 캐시 안의 작업 폴더로 복사한다. 설치된 패키지 폴더에는 아무것도 쓰지 않는다.
2. `xcodebuild build-for-testing`으로 빌드한다. 팀 ID와 앱 ID, 프로파일은 이때 인자로만 넘긴다. 프로젝트 파일에는 적혀 있지 않다.
3. 결과를 `simulator-<Xcode 빌드 번호>-<아키텍처>/`나 `device-<Xcode 빌드 번호>-<서명 설정 해시>/`로 옮기고 작업 폴더를 지운다.

시뮬레이터용은 애플 계정과 서명 설정 없이 빌드된다. 실기기용은 사용자 홈의 [`~/.gestalt/device.json`](../../../docs/configuration.md#기기-제어-gestaltdevicejson)에 적은 값으로 서명한다. 프로파일이 만료되면 셋업이 다시 빌드한다.

### 기기에서 하는 일

- `xcodebuild test-without-building`으로 띄울 때만 돈다. `close` 요청을 받거나 5분 동안 접속이 없으면 스스로 끝난다.
- 기기 자신의 `127.0.0.1`에만 포트를 연다. 같은 와이파이에 있는 다른 기기는 접속할 수 없다.
- 요청마다 세션 토큰을 확인한다. 토큰과 포트는 `TEST_RUNNER_GESTALT_TOKEN`, `TEST_RUNNER_GESTALT_PORT` 환경변수로 받는다. 명령줄에 적으면 같은 컴퓨터의 다른 사용자도 볼 수 있다.
- Android 보조 앱처럼 컴퓨터가 요청을 보내기 전에 토큰으로 계산한 HMAC-SHA256 값을 먼저 돌려준다.
- 입력한 글을 실행 로그와 결과 묶음에 남기지 않는다. 화면에 보이는 비밀번호 칸의 값은 트리에서 `••••••`로 바꾼다.
- 시스템 알림이 떠 있으면 앱 대신 알림을 읽고 누른다. XCTest가 알림을 스스로 닫는 기능은 꺼 둔다.

좌표 단위는 포인트이고 지금 화면 방향의 왼쪽 위가 0,0이다. 캡처는 같은 방향의 픽셀 PNG다.

앞에 떠 있는 앱을 찾고 글을 넣을 때 XCTest의 공개되지 않은 이름을 쓴다. 그 이름이 없는 Xcode에서는 마지막에 연 앱을 앞에 있는 앱으로 보고, 글은 공개된 `typeText`로 넣는다. 이때는 넣은 글이 실행 로그에 남는다.

### 소스를 고칠 때

`RunnerProtocol.swift`의 형식 버전과 요청 이름, 실패 코드, 환경변수 이름은 `packages/device/src/device/local-transport.ts`, `ios/runner-protocol.ts`의 상수와 같아야 한다. 한쪽만 고치면 `packages/device/tests/unit/device/ios-runner-build.test.ts`가 실패한다.

이 테스트는 Swift를 컴파일하지 않는다. 소스를 고쳤으면 iOS 26 이하와 27 이상 시뮬레이터에 하나씩 직접 띄워 본다.

Xcode로 프로젝트를 열어 서명 팀을 고르면 `project.pbxproj`에 팀 ID가 적힌다. 커밋하기 전에 되돌린다. 남아 있으면 `verify:device-artifacts`가 빌드를 멈춘다.
