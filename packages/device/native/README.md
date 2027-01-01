# 기기 제어용 프로그램의 소스

`gestalt device`가 기기를 제어할 때 쓰는 프로그램의 소스를 둔다. 빌드한 실행 파일과 앱, 서명 키는 레포와 npm 패키지에서 뺀다. 사용자가 자기 컴퓨터에서 빌드하고, 기기에 까는 앱은 필요한 경우 서명한다.

| 폴더              | 하는 일                                                                              |
| ----------------- | ------------------------------------------------------------------------------------ |
| `android-helper/` | Android에서 화면을 빠르게 읽고 한글을 입력하는 보조 앱                               |
| `ios-runner/`     | iOS에서 화면을 읽고 조작하는 러너. 셋업은 빌드까지 하고 첫 조작 명령이 기기에 띄운다 |
| `ios-transport/`  | macOS에서 실행하는 iOS 내장 서비스 USB 브리지                                        |

## 배포와 빌드 위치

- 이 폴더는 `pnpm build`의 postbuild가 `dist/packages/device/native/`로 그대로 복사해 npm 패키지에 싣는다.
- 빌드 결과는 `~/.gestalt/cache/device/native/<이름>/<버전>/`에 생긴다. `GESTALT_HOME`을 정했으면 그 아래다.
- 버전은 소스 내용으로 만든 해시다. 소스를 한 글자라도 고치면 다음 셋업이 다시 빌드한다. Android 보조 앱은 기기에 깔기까지 하고 iOS 러너는 빌드만 한다. 점으로 시작하는 파일과 `.md`는 해시에 들어가지 않는다.
- `pnpm build` 끝에서 `verify:device-artifacts`가 배포 파일에 서명된 앱, 인증서와 키, 프로파일, 팀 ID, 페어링 기록과 Rust 빌드물이 섞였는지 본다. 하나라도 있으면 빌드가 실패한다.

## Android 보조 앱

### 필요한 도구

gradle은 쓰지 않는다. 외부 의존성이 없는 작은 앱이라 Android SDK와 JDK에 든 명령만으로 빌드된다. gradle을 쓰면 바이너리인 래퍼를 레포에 넣거나 사용자가 gradle을 따로 깔아야 한다.

| 도구                              | 버전              | 찾는 자리                                                          |
| --------------------------------- | ----------------- | ------------------------------------------------------------------ |
| Android SDK build-tools           | 30 이상           | `ANDROID_HOME`, `ANDROID_SDK_ROOT`, OS별 기본 설치 위치            |
| Android SDK platforms             | `android-26` 이상 | 위와 같다                                                          |
| Android SDK platform-tools(`adb`) | 정해 둔 버전 없음 | 위와 같다. 없으면 `PATH`                                           |
| JDK                               | 11 이상           | `JAVA_HOME`, macOS의 `java_home`과 Android Studio에 든 JDK, `PATH` |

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

| 타깃                         | 하는 일                                                                    |
| ---------------------------- | -------------------------------------------------------------------------- |
| `GestaltDeviceRunner`        | UI 테스트를 띄우려면 있어야 하는 빈 앱                                     |
| `GestaltDeviceRunnerUITests` | 요청을 받아 화면을 읽고 조작하는 UI 테스트. `testServe` 하나가 세션 하나다 |

### 필요한 도구

| 도구              | 버전          | 찾는 자리                                                                                        |
| ----------------- | ------------- | ------------------------------------------------------------------------------------------------ |
| Xcode             | 16 이상       | `DEVELOPER_DIR`, `xcode-select`가 가리키는 곳, `/Applications`와 `~/Applications`의 `Xcode*.app` |
| 시뮬레이터나 기기 | iOS 15.0 이상 | Xcode에서 받은 iOS 런타임, 이 컴퓨터에 연결한 기기                                               |

`xcode-select`가 명령줄 도구만 가리켜도 설치된 Xcode를 찾아서 쓴다. 찾은 경로는 그때 띄운 명령에만 넘기고 시스템 설정은 바꾸지 않는다. 앱 폴더에서 찾았는데 여러 개면 정식 버전 중 가장 새것을 쓴다. 무엇을 골랐는지는 늘 알린다.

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
- 본 요청을 받기 전에 러너가 토큰을 안다는 것을 먼저 보인다. 컴퓨터가 보낸 임의의 값을 토큰으로 계산한 HMAC-SHA256 값을 돌려준다. Android 보조 앱과 같은 방식이다.
- 입력한 글을 실행 로그와 테스트 결과 파일(`.xcresult`)에 남기지 않는다. 예외는 아래 [공개되지 않은 이름](#공개되지-않은-이름)에 있다. 화면에 보이는 비밀번호 칸의 값은 트리에서 `••••••`로 바꾼다.
- 시스템 알림이 떠 있으면 앱 대신 알림을 읽고 누른다. XCTest가 알림을 스스로 닫는 기능은 꺼 둔다. 끄는 것은 [공개되지 않은 이름](#공개되지-않은-이름)이 있는 Xcode에서만 된다.

좌표 단위는 포인트이고 지금 화면 방향의 왼쪽 위가 0,0이다. 캡처는 같은 방향의 픽셀 PNG다. 트리의 `width`와 `height`는 앱 창이 아니라 화면 전체 크기다. iPad에서 앱을 창으로 띄우면 둘이 다르다.

- iPad 창 모드에서는 트리 좌표가 창의 왼쪽 위부터 시작한다. 그런데 XCTest는 누를 자리를 화면 기준으로 센다. 다른 곳이 눌리지 않게 탭과 밀기, 뒤로 가기를 거절한다. 읽기와 캡처, 글 넣기는 된다.
- 시작과 끝이 같은 밀기는 그 자리를 정한 시간만큼 누른다. Android와 같다.
- 글을 넣은 직후에는 앱이 아직 다 그리지 않았을 수 있다. 바로 읽은 트리에 글이 일부만 보이면 다시 읽는다.

### 공개되지 않은 이름

아래 일을 할 때 XCTest와 iOS의 공개되지 않은 이름을 쓴다. 앞에 떠 있는 앱을 찾을 때, 글을 넣을 때, 알림을 스스로 닫는 기능을 끌 때(`setDoesNotHandleUIInterruptions`), 조작 앞뒤의 대기를 끌 때(`setCurrentInteractionOptions`), 시뮬레이터에 앱이 깔렸는지 볼 때(`LSApplicationWorkspace`)다. 그 이름이 없는 Xcode나 iOS에서는 이렇게 달라진다.

- 마지막에 연 앱을 앞에 있는 앱으로 본다.
- 알림을 스스로 닫는 기능을 못 꺼서 알림의 버튼이 저절로 눌릴 수 있다.
- 글은 공개된 `typeText`로 넣는다. 넣은 글이 실행 로그에 남으므로 비밀번호 칸에는 넣지 않고 거절한다.
- 조작 앞뒤로 앱이 멈추기를 기다린다. 계속 움직이는 화면에서는 1분씩 걸릴 수 있다.
- 시뮬레이터에 없는 앱을 열라고 하면 바로 거절하지 못한다. XCTest가 5분 넘게 기다리고 그동안 다른 요청도 못 받는다.

### 소스를 고칠 때

`RunnerProtocol.swift`의 형식 버전과 요청 이름, 실패 코드, 환경변수 이름은 `packages/device/src/device/local-transport.ts`, `ios/runner-protocol.ts`의 상수와 같아야 한다. 한쪽만 고치면 `packages/device/tests/unit/device/ios-runner-build.test.ts`가 실패한다.

이 테스트는 Swift를 컴파일하지 않는다. 소스를 고쳤으면 iOS 26 이하와 27 이상 시뮬레이터에 하나씩 직접 띄워 본다.

Xcode로 프로젝트를 열어 서명 팀을 고르면 `project.pbxproj`에 팀 ID가 적힌다. 커밋하기 전에 되돌린다. 남아 있으면 `verify:device-artifacts`가 빌드를 멈춘다.

## iOS 내장 서비스 USB 브리지

macOS에서 이미 신뢰한 기기를 UDID로 지정하면 로컬 USB 연결 서비스에서 기존 신뢰 기록을 읽는다. 그 연결에서 CoreDeviceProxy 터널을 열고 RSD로 서비스 목록을 읽는다. 기기에는 앱을 설치하지 않는다.

`packages/device/src/device/ios/builtin-build.ts`의 `buildIosBuiltinTransport()`가 Cargo 잠금 파일로 빌드한다. Cargo와 Rust 도구 체인을 먼저 설치해야 한다. 빌드 작업 폴더는 Gestalt 캐시에 두고, 성공한 실행 파일만 소스 해시 아래 남긴다. `builtin-transport.ts`는 이 실행 파일을 셸 없이 띄워 버전이 있는 JSON 줄로 요청을 주고받는다.

한 연결에서 요청은 한 번에 하나를 보낸다. RSD 목록을 읽고 이름으로 채널을 연다. DTX처럼 호출자가 프레임을 처리하는 서비스는 raw 채널을 쓰고, RemoteXPC 채널은 타입을 지정한 값을 보내고 선택한 스트림에서 binary plist를 받는다. 화면 해석과 조작은 TypeScript 드라이버에서 처리한다. USB 터널 쓰기가 실패하면 해당 세션의 송신을 중단한다. 요청이 실행됐는지 확인할 수 없으면 `unknown`으로 돌려주고 같은 세션의 다음 요청은 보내기 전에 거절한다. 조작 뒤 실행 여부를 알 수 없으면 화면을 먼저 확인한다.

기기 없이 확인하려면 `CARGO_TARGET_DIR`를 소스 밖 임시 폴더로 정하고 `cargo test --locked`를 실행한다. 빌드에 쓰는 `idevice` 버전과 기능은 `ios-transport/Cargo.toml`에 고정했다. 제품 브리지의 실기기 검증은 아직 하지 않았다.
