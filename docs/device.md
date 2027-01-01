# 기기 제어 (`gestalt device`)

Android와 iOS의 실기기, 에뮬레이터, 시뮬레이터 화면을 읽고 누르는 도구다. 같은 일을 터미널에서는 CLI `gestalt device`로, 에이전트는 MCP 도구 [`ges_device`](./mcp-reference.md#ges_device)로 한다.

iOS는 시뮬레이터와 USB로 연결한 아이패드(iOS 26.0.1), 아이폰(iOS 27.0.1)에서 확인했다. 실기기는 각각 한 대씩 확인했고 Wi-Fi 연결은 지원하지 않는다. 실기기에서 안 되면 [device 스킬](../plugin/skills/device/SKILL.md)의 표에 있는 다른 도구를 쓴다.

직접 만든 이유와 정한 것은 [설계 문서](./proposals/device-control.md)에 있다.

- 화면을 이미지가 아니라 요소 목록(라벨, 값, 역할, 좌표)으로 읽는다.
- 누른 뒤에는 화면을 다시 읽어 결과에 같이 싣는다.
- 남의 앱을 조사할 때는 개인정보를 가짜 값으로 바꾼 캡처만 남긴다.
- 사용 통계를 보내지 않는다. 기기와 이 컴퓨터 밖으로 나가는 통신이 없다. 다만 iPhone과 iPad 실기기용 러너를 빌드할 때는 Xcode가 서명하려고 애플 서버와 통신한다.

## 도구는 버튼을 막지 않는다

결제, 예약 확정, 삭제, 게시 버튼도 확인 없이 바로 누른다. 시키지 않은 버튼을 누르지 않는 규칙은 device 스킬에만 있고 도구가 강제하지 않는다. 에이전트가 지시를 잘못 알아들으면 눌릴 수 있으므로 실제 돈이 나가는 계정은 붙이지 않는 편이 안전하다. 무엇을 눌렀는지는 결과에 라벨과 좌표로 남는다.

## 준비

| 필요한 것 | 언제 필요한가 |
| --- | --- |
| `adb`(Android SDK `platform-tools`) | Android를 쓸 때. `ANDROID_HOME`, `ANDROID_SDK_ROOT`, 기본 설치 위치, `PATH`에서 찾는다 |
| USB 디버깅을 켠 기기나 떠 있는 에뮬레이터 | Android를 쓸 때 |
| build-tools 30 이상, platforms `android-26` 이상, JDK 11 이상 | Android 보조 앱을 깔 때 |
| macOS와 Xcode 16 이상, iOS 15.0 이상 시뮬레이터나 기기 | iOS를 쓸 때 |
| 애플 계정과 개발 팀 ID, USB로 연결한 기기 | iOS 실기기를 쓸 때. 팀 ID는 [`~/.gestalt/device.json`](./configuration.md#기기-제어-gestaltdevicejson)에 적는다 |
| macOS와 `swift` | 개인정보를 가린 캡처를 찍을 때 |

연결을 점검한다.

```bash
gestalt device list
gestalt device doctor --platform android
gestalt device doctor --platform ios
```

### Android 보조 앱

보조 앱은 화면을 빠르게 읽고 한글을 넣어 주는 작은 앱이다. 아래 명령이 이 컴퓨터에서 소스를 빌드해 기기에 깐다.

```bash
gestalt device setup --platform android
```

보조 앱이 없어도 읽고 누르고 캡처할 수 있다. 화면을 느리게 읽고 한글 입력이 `helper_required`로 실패할 뿐이다. 이때 `doctor`는 `보조 앱` 단계만 실패로 적고 종료값 1로 끝난다. `adb`와 `기기 연결` 단계가 통과했으면 그대로 써도 된다. 컴퓨터를 바꾸면 셋업을 다시 한다. 빌드 순서와 통신 방식은 [네이티브 소스 안내](../packages/device/native/README.md)에 있다.

### iOS 러너

러너는 iOS 화면을 읽고 누르는 프로그램이다. iOS에서는 러너 없이 아무 화면도 읽을 수 없다. 아래 명령이 이 컴퓨터에서 소스를 빌드한다.

```bash
gestalt device setup --platform ios --target simulator
gestalt device setup --platform ios --target real
```

시뮬레이터용은 애플 계정 없이 빌드된다.

**실기기용은 애플 계정에 흔적을 남긴다.** Xcode가 자동 서명하면서 그 기기를 개발 팀에 등록하고 러너의 앱 ID를 만든다. 팀 기기 자리와 앱 ID 개수에는 한도가 있으니 팀 계정이면 먼저 확인한다. 프로파일을 직접 지정하면 Xcode가 등록하지 않는다. 무료 계정으로 서명한 러너는 7일 뒤 만료되고 셋업을 다시 해야 한다.

#### 러너를 이어 쓴다

러너가 뜨는 데 10초에서 1분 넘게 걸린다. CLI는 명령마다 프로세스가 끝나므로 매번 새로 띄우면 탭 한 번에 그만큼 기다려야 한다. 그래서 첫 명령이 띄운 러너를 켜 두고 다음 명령이 이어 쓴다. `gestalt device`와 `ges_device`가 같은 러너를 쓴다.

- 5분 동안 쓰지 않으면 러너가 스스로 꺼진다.
- 바로 끄려면 `gestalt device stop`을 부른다. `--device`를 주면 그 기기의 러너만, `--target simulator`나 `--target real`을 주면 그 종류의 러너만 끈다. 둘 다 빼면 켜 둔 러너를 모두 끄므로 다른 작업이 쓰던 러너도 꺼진다.
- 러너가 뜨는 중이나 그 러너를 띄운 명령이 도는 중에 Ctrl+C를 누르면 러너도 꺼진다. 앞선 명령이 띄운 러너를 이어 쓰던 중이면 남아 있다.
- 기기마다 하나만 뜬다. 명령을 동시에 불러도 같은 러너를 쓴다.
- 셋업을 다시 해서 러너가 바뀌면 다음 명령이 새 러너를 띄운다.

이어 쓰려면 다음 명령이 포트와 세션 토큰을 알아야 한다. 이 둘을 `~/.gestalt/cache/device/ios-sessions/` 아래 파일에 적는다. 폴더는 0700, 파일은 0600이라 이 컴퓨터의 다른 사용자는 읽지 못한다. 토큰은 같은 폴더에 생기는 xcodebuild 결과 묶음에도 적힌다. 러너가 꺼지면 폴더째 지운다. 토큰은 띄울 때마다 새로 만들고 gestalt는 명령줄과 로그에 적지 않는다.

시뮬레이터에는 이 컴퓨터의 `127.0.0.1`로 연결한다. 실기기에는 macOS에 든 `usbmuxd`로 USB를 거쳐 연결한다. Wi-Fi로만 이어진 기기는 아직 쓸 수 없다. 러너는 기기 자신의 `127.0.0.1`에만 포트를 열어서 같은 Wi-Fi의 다른 기기는 접속할 수 없다.

## 명령

| 명령 | 하는 일 |
| --- | --- |
| `list` | 붙어 있는 기기와 못 쓰는 이유를 보여준다 |
| `read` | 화면 요소를 읽는다 |
| `tap [label]`, `tap --at x,y` | 라벨이나 좌표로 한 번 누른다 |
| `input <text>` | 포커스된 칸에 글자를 넣는다 |
| `swipe --from x,y --to x,y` | 민다. `--duration <ms>`로 시간을 정한다 |
| `back` | 뒤로 간다 |
| `launch <appId>` | 앱을 연다. Android는 패키지 이름, iOS는 번들 ID를 준다 |
| `capture` | 스크린샷을 찍는다. `--out <path>`가 없으면 임시 폴더에 남긴다 |
| `dnd <on\|off\|status>` | 방해 금지 켜기, 켜기 전 상태로 되돌리기, 상태 읽기. iOS는 바꾸지 못한다 |
| `stop` | 켜 둔 iOS 러너를 끈다 |
| `setup --platform <android\|ios>` | Android는 보조 앱을 깔고 iOS는 러너를 빌드만 한다 |
| `doctor --platform <android\|ios>` | 연결과 셋업 상태를 점검한다 |

모든 명령에 아래 옵션을 붙일 수 있다.

| 옵션 | 뜻 |
| --- | --- |
| `--device <id>` | `list`가 보여준 기기 id. 쓸 수 있는 기기가 둘 이상이면 꼭 필요하다. 꺼진 시뮬레이터는 `list`에 안 나온다. iOS의 `setup`과 `doctor`에서는 비워 두고 `--target real`이나 `--target simulator`로 고른다. 기기가 여럿이라고 실패하면 메시지에 나온 id를 준다 |
| `--platform <android\|ios>` | 플랫폼으로 좁힌다. `setup`과 `doctor`에는 꼭 필요하다 |
| `--target <real\|emulator\|simulator>` | 기기 종류로 좁힌다 |
| `--json` | 결과를 JSON으로 낸다 |

기기가 하나뿐이면 지정하지 않아도 그 기기로 간다. 실기기를 꽂아 둔 채 에뮬레이터를 쓰려면 `--device`를 붙인다. Android 기기와 켜진 iOS 시뮬레이터가 함께 있을 때도 골라야 한다. 플랫폼마다 하나씩이면 `--platform`으로 충분하다.

### 예시

```bash
gestalt device launch com.android.settings --device emulator-5590
gestalt device tap "Search settings" --device emulator-5590
gestalt device input "한글 wifi" --device emulator-5590
```

화면은 요소마다 한 줄로 나온다. 앞에서부터 가운데 좌표, 역할, 라벨, 값이다. 이 좌표를 `tap --at`에 그대로 쓴다.

```text
com.google.android.settings.intelligence  1080x2400 portrait  요소 23개
63,213  button  "Back"
530,213  text_field  "Search settings"  값 "한글 wifi"
```

라벨은 화면의 라벨과 똑같아야 한다. 같은 라벨이 떨어진 자리에 여러 개 있으면 누르지 않고 좌표를 알려준다.

iOS도 같은 꼴로 나온다. 다른 점은 아래와 같다.

- 좌표 단위가 픽셀이 아니라 포인트다. 캡처 이미지는 픽셀이라 이미지에서 잰 좌표를 그대로 쓰면 다른 곳이 눌린다.
- 화면 키보드에 덮인 요소는 목록에서 뺀다. 제목 줄처럼 키보드가 아닌 것에 가려진 요소는 그대로 나올 수 있다.
- 설정 앱처럼 한 줄에 든 글자와 스위치가 라벨이 같을 때가 있다. 이때는 역할을 보고 좌표로 누른다.
- 글자는 포커스된 칸에만 들어간다. 칸을 고르지 않고 `input`을 부르면 `rejected`로 실패한다.
- iPad에서 앱을 창으로 띄우면 누르기와 밀기를 거절한다. 전체 화면으로 바꾼 뒤 다시 한다.

## 결과 읽는 법

| `status` | 뜻 | 다음에 할 일 | CLI 종료값 |
| --- | --- | --- | --- |
| `done` | 기기가 동작을 받았다 | 다시 읽은 화면에서 기대한 대로 바뀌었는지 본다 | 0 |
| `not_sent` | 기기에 안 보냈거나 기기가 거절했다 | 이유를 고쳐 다시 부른다 | 1 |
| `unknown` | 보냈는데 기기가 받았는지 모른다 | 다시 보내기 전에 `read`로 화면을 확인한다 | 2 |

도구는 어떤 경우에도 같은 조작을 스스로 다시 보내지 않는다. 라벨로 누른 뒤 화면이 그대로면 몇 번 더 읽는다. 그래도 같으면 경고를 붙인다. 좌표로 누르거나 밀 때는 한 번만 다시 읽는다.

iOS에서 `input` 결과가 `done` 또는 `unknown`이면 같은 화면이 2초 동안 이어질 때까지 최대 5초간 다시 읽는다. 키보드가 입력 중 잠시 사라졌다 다시 나타날 수 있다. 키보드가 닫힌 채로 화면이 안정되면 그 화면을 돌려준다. 5초는 호스트가 응답을 기다리는 한도다. 러너가 이미 시작한 읽기는 기기에서 끝날 때까지 진행된다. 한도에 닿으면 경고를 붙인다. 읽은 화면이 있으면 마지막 화면을 싣는다. 입력 상태와 실패 사유는 그대로다.

iOS에서 `back` 전후의 화면이 같으면 `warnings`에 안내를 싣는다. CLI 종료값은 위 표를 따른다. 안내를 받으면 화면을 다시 읽고 앱의 뒤로 가기나 닫기 버튼이 보이는지 확인한다.

Ctrl+C를 누르거나 터미널을 닫으면 원본 캡처와 그 명령이 띄운 세션을 치운 뒤 130으로 끝난다. 그 전에 보낸 조작은 취소되지 않는다. `setup`과 `doctor`는 바로 끝난다.

### 자주 나오는 실패

| `failReason.code` | 원인 | 고치는 방법 |
| --- | --- | --- |
| `tool_missing` | `adb`나 빌드 도구를 못 찾았다. iOS는 Xcode를 못 찾았거나 실행이 안 되거나 버전이 낮다 | Android는 SDK를 깔고 `ANDROID_HOME`이나 `PATH`를 맞춘다. iOS는 Xcode 16 이상을 깐다. `DEVELOPER_DIR`을 정했으면 그 경로를 확인한다. 자세한 원인은 메시지를 본다 |
| `device_not_found` | 조건에 맞는 기기가 없다 | `list`로 id와 연결을 확인한다. iOS 시뮬레이터는 켜져 있어야 한다 |
| `app_not_found` | 열려는 앱이 기기에 없다 | 패키지 이름이나 번들 ID를 확인하고 앱을 깐다 |
| `device_unavailable` | 기기가 있지만 못 쓰는 상태다 | Android는 `list`가 보여주는 이유를 본다. 디버깅 허용 창이 떠 있을 때가 많다. iOS는 "기기 상태" 단계에 나온 이유를 본다. Wi-Fi로만 이어진 iPhone이면 케이블로 연결한다 |
| `helper_required` | Android에서는 보조 앱 없이 한글을 넣으려 했다. iOS는 러너나 앱 ID가 없거나 러너의 서명이 만료됐다 | `setup`을 한다. 만료됐는데 프로파일을 직접 지정했으면 [`~/.gestalt/device.json`](./configuration.md#기기-제어-gestaltdevicejson)에서 새 프로파일로 바꾼 뒤에 한다 |
| `invalid_input` | 라벨이 없거나 여러 곳에 있다. 기기를 골라야 할 때도 나온다. iOS는 개발 팀이나 프로파일이 없거나 `device.json`의 값이 틀렸을 때도 나온다 | 메시지에 나온 라벨이나 좌표, 기기 id로 다시 부른다. iOS 서명 때문이면 메시지를 따라 [`~/.gestalt/device.json`](./configuration.md#기기-제어-gestaltdevicejson)을 고친다 |
| `connection_failed` | 러너나 보조 앱과의 연결이 끊겼다 | 메시지를 보고 `doctor`로 점검한다. iOS는 `gestalt device stop --device <id>`로 러너를 끄고 다시 한다 |
| `timeout` | 정한 시간 안에 안 끝났다. iOS 러너가 제때 안 떴거나 떠 있는 러너가 답하지 않을 때, `adb`나 Xcode 명령이 오래 걸릴 때 나온다 | `status`가 `unknown`이면 조작이 됐을 수도 있으니 다시 하기 전에 `read`로 화면부터 본다. iOS 기기가 잠겨 있으면 잠금을 푼다. 러너가 답하지 않으면 `gestalt device stop --device <id>`로 끄고 다시 한다 |
| `rejected` | 기기나 애플이 요청을 거절했다. iOS에서 입력할 칸을 고르지 않았을 때도 나온다. iOS에서 기기가 개발 팀에 등록돼 있지 않거나 러너의 앱 ID를 다른 팀이나 앱이 이미 쓰고 있을 때도 나온다 | 메시지의 안내를 따른다 |
| `unsupported` | 이 기기나 환경에서 안 되는 동작이다 | 메시지의 안내를 따른다 |

## research 캡처

남의 앱을 조사할 때 쓰는 캡처다. 이름과 전화번호, 주소 같은 개인정보를 같은 꼴의 가짜 값으로 바꾼 사본만 남긴다.

```bash
gestalt device capture --research --slug coupon-box --capture-id home
```

- 사본은 `.gestalt/research/<slug>/captures/<captureId>.png`에 저장된다. `slug`와 `captureId`는 소문자와 숫자, `-`로 64자까지다. 다른 레포에 두려면 `--repo-root`를 준다.
- 사본 경로 다음 줄에 `pii: replaced`(가짜 값으로 바꿨다)나 `pii: none`(바꿀 것을 못 찾았다)을 찍는다.
- 같은 `captureId`의 사본이 이미 있으면 덮어쓰지 않고 거절한다. 다시 찍을 때는 새 id를 준다.
- 원본은 성공하든 실패하든 지우고 결과에도 원본 경로를 싣지 않는다.
- 가리지 못하면 이미지를 남기지 않고 이유만 알린다. macOS가 아니거나 `swift`가 없을 때도 그렇다.
- 가짜 값은 프로세스마다 새로 정한다. 같은 사람을 여러 캡처에서 같은 이름으로 보려면 서버가 계속 떠 있는 `ges_device`를 쓴다.

개인정보가 다 가려진다는 보증은 아니다.

- 라벨 없는 이름처럼 못 찾는 것이 있다. 공유하기 전에 사본을 눈으로 확인한다.
- `read`와 조작 결과에 실리는 화면 글자는 바꾸지 않는다. 에이전트가 쓰면 그대로 LLM에 넘어간다.
- `--research` 없이 찍은 캡처는 가리지 않은 원본이다.

## 방해 금지

알림이 화면 위에 뜨면 엉뚱한 곳을 누를 수 있다. 작업을 시작할 때 켜고 끝나면 되돌린다.

```bash
gestalt device dnd on
gestalt device dnd off
```

`off`는 무조건 끄는 것이 아니라 켜기 전 상태로 되돌린다. 원래 켜져 있었으면 켜진 채로 둔다. 되돌릴 상태는 파일에 적어 두므로 터미널을 새로 열어도 된다. 자동으로 꺼지지 않으니 작업이 끝나면 꼭 `off`를 부른다. 지원하지 못하는 기기면 직접 켜 달라는 안내가 나온다.

iOS는 `on`과 `off` 모두 `not_sent`로 끝나고 직접 켜 달라고 안내한다. iOS에는 다른 프로그램이 집중 모드를 바꾸는 공개된 방법이 없다. 제어 센터를 열어 누르는 방법은 사람마다 버튼 자리가 달라 믿을 수 없다. 시뮬레이터의 제어 센터에는 집중 모드 버튼이 없어서 시험도 못 했다.

## 고칠 때

코드는 `packages/device`에 있다. CLI와 MCP는 `DeviceService` 하나를 같이 쓴다. 개인정보를 가리는 코드는 `packages/viewer`에 있다. `packages/device`는 이 코드를 직접 부르지 못하므로 `src/mcp/tools/device-redactor.ts`가 이어 준다([모듈 경계](./module-boundaries.md)).
