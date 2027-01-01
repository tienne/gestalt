# 도구별 설치와 명령

[`device`](../SKILL.md) 스킬이 고른 도구의 절만 읽는다. 설치 명령은 승인받은 뒤에만 실행한다. 승인 때 절마다 적힌 고정 버전과 출처, 텔레메트리를 같이 보여준다.

아래 버전은 2026-11-19에 확인한 값이다. 올릴 때는 새 버전을 직접 확인하고 이 문서를 고친다. 설치 스크립트는 파일로 받아 사용자에게 보여준 뒤 실행한다.

## 기기 확인

```sh
xcrun devicectl list devices        # iOS 실기기. Xcode가 있어야 한다. Reality 열이 simulated면 시뮬레이터라 뺀다
xcrun simctl list devices booted    # 켜진 iOS 시뮬레이터
iph devices                         # iph가 있으면 iOS 버전까지 나온다
xcrun devicectl device info details --device <UDID>   # iph가 없을 때 iOS 버전(osVersionNumber)
gestalt device list                 # Android와 iOS의 실기기, 에뮬레이터, 켜진 시뮬레이터. 못 쓰는 기기는 이유가 나온다
emulator -list-avds                 # 띄울 수 있는 Android 에뮬레이터
```

`xcrun`이 도구를 못 찾으면 `xcode-select -p`가 CommandLineTools를 가리키는 경우다. 조회만 할 거면 앞에 `DEVELOPER_DIR=<Xcode.app 경로>/Contents/Developer`를 붙인다. 아예 바꾸려면 `sudo xcode-select -s`가 필요하니 사용자에게 맡긴다.

`gestalt device`는 `adb`를 `ANDROID_HOME`과 기본 설치 위치의 `platform-tools`, `PATH`에서 스스로 찾는다.

## 캡처 저장 위치

`gestalt device`가 아닌 도구의 스크린샷은 레포 밖 임시 폴더에만 남긴다. `gestalt device`의 저장 위치는 [gestalt device](#gestalt-device-research와-check) 절에 있다. 작업 디렉토리에 찍으면 남의 앱 원본이 `git add` 한 번에 레포로 올라갈 수 있다.

```sh
T="${TMPDIR:-/tmp}"; RAW=$(mktemp -d "${T%/}/gestalt-device.XXXXXX")
iph screenshot -o "$RAW/<n>.png"
idb screenshot "$RAW/<n>.png"
```

mobile-mcp는 `mobile_save_screenshot`의 저장 경로에 `$RAW/<n>.png`를 넘긴다. 이미지를 바로 돌려주는 `mobile_take_screenshot`은 research에서 쓰지 않는다. iPhone 미러링은 화면 조작 도구가 스크린샷을 파일 없이 이미지로 바로 돌려준다.

폴더 이름을 `gestalt-device.`로 시작하게 만드는 건 지울 때 아래 가드로 확인하려는 것이다. `TMPDIR`이 슬래시로 끝나는 macOS에서도 경로가 맞도록 끝 슬래시를 떼고 붙인다. 지울 경로 쪽 끝 슬래시도 남김없이 뗀다. 링크 경로 끝에 `/`가 붙은 채로 `rm -rf`를 돌리면 링크가 가리키는 폴더가 지워진다.

check와 qa, 혼자 불린 경우는 끝낼 때 아래 가드로 지운다. research로 불렸으면 멈춤이나 실패, 중단으로 끝나도 지우지 않고 `mktemp`가 찍은 경로 문자열을 `rawDir`로 돌려준다. 지우는 쪽은 research 하나이고 같은 가드를 쓴다.

셸 변수는 도구 호출 사이에 남지 않는다. 그래서 가드 첫 줄의 `<rawDir 값>` 자리에 지울 경로를 직접 넣고 돌린다. research는 device가 돌려준 `rawDir`를, check와 qa는 자기가 만든 경로를 넣는다.

```sh
RAW='<rawDir 값>'
T="${TMPDIR:-/tmp}"
while :; do case "$RAW" in */) RAW="${RAW%/}" ;; *) break ;; esac; done
case "$RAW" in
  ''|*/..|*/../*|*/.|*/./*) echo "rawDir를 지우지 않았다: $RAW" ;;
  "${T%/}"/gestalt-device.*)
    if [ -L "$RAW" ]; then echo "rawDir가 링크라 지우지 않았다: $RAW"
    elif [ -d "$RAW" ]; then rm -rf -- "$RAW"
    else echo "rawDir가 이미 없다: $RAW"; fi ;;
  *) echo "rawDir가 임시 폴더 밖이라 지우지 않았다: $RAW" ;;
esac
```

지우지 않았다는 줄이 나오면 그 경로를 사용자에게 보여주고 직접 확인해 달라고 한다. 이미 없다는 줄은 지울 게 없다는 뜻이라 따로 묻지 않는다.

## MCP 등록

mobile-mcp처럼 MCP 서버로 붙는 도구는 호스트마다 등록 방식이 다르다. 아래는 mobile-mcp 예시다. 버전과 환경변수는 각 도구 절을 따른다.

Claude Code는 명령으로 등록한다.

```sh
claude mcp add mobile-mcp -e MOBILEMCP_DISABLE_TELEMETRY=1 -- npx -y @mobilenext/mobile-mcp@1.0.18
```

Codex는 `~/.codex/config.toml`에 적는다.

```toml
[mcp_servers.mobile-mcp]
command = "npx"
args = ["-y", "@mobilenext/mobile-mcp@1.0.18"]
env = { MOBILEMCP_DISABLE_TELEMETRY = "1" }
```

그 밖의 호스트는 그 호스트의 MCP 설정 자리에 같은 command와 args, env를 넣는다. 방식을 모르면 지어내지 말고 사용자에게 묻는다. `npx -y`는 버전을 고정한 이 명령을 사용자가 승인했을 때만 쓴다.

## gestalt device (research와 check)

gestalt에 든 도구다. MCP의 `ges_device`와 CLI `gestalt device`가 같은 코드로 돈다. `ges_device`를 먼저 쓴다. research에서 같은 사람이 캡처마다 같은 가짜 값으로 나오려면 서버 하나에서 찍어야 해서다. CLI는 명령마다 가짜 값이 달라진다.

- 출처: `@tienne/gestalt`에 들어 있다. Android는 `adb`(Android SDK `platform-tools`)만 따로 있으면 된다. iOS는 macOS와 Xcode 16 이상이 있어야 한다.
- 텔레메트리: 보내지 않는다.
- CLI에 `device` 명령이 없으면 gestalt가 옛 버전이다. 업데이트를 안내한다.

| 할 일 | CLI | `ges_device`의 `action`과 칸 |
|---|---|---|
| 기기 목록 | `gestalt device list` | `list_devices` |
| 화면 읽기 | `gestalt device read` | `read_screen` |
| 라벨로 누르기 | `gestalt device tap "다음"` | `tap`, `label` |
| 좌표로 누르기 | `gestalt device tap --at 540,1200` | `tap`, `coordinates` |
| 글자 넣기 | `gestalt device input "서울 맛집"` | `input_text`, `text` |
| 밀기 | `gestalt device swipe --from 540,1800 --to 540,600` | `swipe`, `from`, `to` |
| 뒤로 가기 | `gestalt device back` | `back` |
| 앱 열기 | `gestalt device launch com.example.app` | `launch_app`, `appId`(Android는 패키지 이름, iOS는 번들 ID) |
| 우리 앱 캡처 | `gestalt device capture --out <경로>.png` | `capture`, `outputPath` |
| research 캡처 | `gestalt device capture --research --slug <slug> --capture-id <id>` | `capture`, `purpose: "research"`, `slug`, `captureId` |
| 방해 금지 | `gestalt device dnd on`, `off`, `status` | `dnd`, `mode` |
| iOS 러너 끄기 | `gestalt device stop --device <id>` | `stop`, `deviceId` |
| Android 보조 앱 설치 | `gestalt device setup --platform android` | `setup`, `platform: "android"` |
| iOS 러너 빌드 | `gestalt device setup --platform ios` | `setup`, `platform: "ios"` |
| 점검 | `gestalt device doctor --platform <android나 ios>` | `doctor`, `platform` |

- 기기가 둘 이상이면 `--device <id>`(`deviceId`)로 고른다. 하나뿐이어도 사용자가 말한 기기인지 목록에서 먼저 확인한다.
- `ges_device`에는 `repoRoot`로 작업 중인 레포의 절대 경로를 넘긴다. 가린 사본이 그 레포의 `.gestalt/research/<slug>/captures/`에 저장된다. `captureId`는 소문자와 숫자, `-`로 64자까지다. 같은 `captureId`의 캡처가 이미 있으면 덮어쓰지 않고 거절하므로 새 id로 다시 찍는다.
- 라벨은 화면의 라벨과 똑같아야 한다. 같은 라벨이 여러 곳에 있으면 누르지 않고 좌표를 알려준다. iOS에서는 같은 줄의 글자와 스위치가 라벨이 같을 때가 많다. 알려준 좌표 중에서 누를 역할의 것을 고른다.
- `setup`은 승인받은 뒤에만 부른다. Android 보조 앱을 빌드하려면 Android SDK build-tools 30 이상, platforms `android-26` 이상, JDK 11 이상이 있어야 한다. 보조 앱이 없어도 읽기와 누르기는 된다. 한글 입력은 `helper_required`로 실패한다. `doctor`는 보조 앱이 없으면 `보조 앱` 단계만 실패로 적고 종료값 1로 끝난다. `adb`와 `기기 연결`이 통과했으면 그대로 진행해도 된다.
- research 캡처는 macOS의 Vision으로 글자를 찾는다. macOS가 아니거나 `swift`가 없으면 이미지 없이 실패한다. 트리로만 진행하거나 다음 화면 출처로 넘어간다.

### iOS에서 쓸 때

iOS는 러너로 화면을 읽고 누른다. 러너는 Xcode로 빌드해 기기에서 띄우는 프로그램이다. 러너가 없으면 읽기도 안 되고 `helper_required`로 실패한다. iOS 15.0 이상 기기와 시뮬레이터에서 된다.

**USB로 연결한 아이패드(iOS 26.0.1)와 아이폰(iOS 27.0.1) 각 한 대에서 확인했다.** 화면 읽기, 라벨 탭, 뒤로 가기, 한글 입력, 캡처와 정리를 돌려 봤다. Wi-Fi 연결은 지원하지 않는다. 실기기에서 실패하면 출력을 사용자에게 보여주고 다른 도구로 간다. iOS 27 이상이면 [iph](#iph-research와-check-ios-27-이상-실기기), 26 이하면 [mobile-mcp](#mobile-mcp-research와-check-ios-26-이하-실기기)다.

| 대상 | 셋업 전에 있어야 하는 것 | 셋업이 하는 일 |
|---|---|---|
| 시뮬레이터 | Xcode 16 이상 | 러너를 빌드한다. 애플 계정은 쓰지 않는다 |
| 실기기 | Xcode 16 이상, Xcode에 로그인한 애플 계정, `~/.gestalt/device.json`의 `ios.teamId`, USB 연결, 개발자 모드 | 러너를 빌드하고 서명한다. **Xcode가 이 기기를 개발 팀에 등록하고 러너의 앱 ID를 애플 계정에 만든다** |

- 실기기 셋업을 승인받을 때는 기기 등록과 앱 ID 이야기를 맨 먼저 보여준다. 팀 ID는 사용자가 직접 적는다. 에이전트가 키체인이나 계정에서 찾아오지 않는다. 프로파일을 직접 지정했으면 Xcode가 등록하지 않는다.
- 시뮬레이터만 셋업하려면 `--target simulator`(`kind: "simulator"`), 실기기면 `--target real`(`kind: "real"`)을 붙인다.
- 셋업 뒤 첫 명령은 러너가 뜨느라 10초에서 1분 넘게 걸린다. 다음 명령부터는 떠 있는 러너를 이어 쓴다. 5분 동안 안 쓰면 스스로 꺼진다. 작업이 끝나면 `gestalt device stop --device <id>`로 바로 끈다. `--device`를 빼면 다른 작업이 쓰는 러너까지 모두 꺼진다.
- 좌표는 픽셀이 아니라 포인트다. `read`가 준 좌표를 그대로 쓴다. 캡처 이미지에서 잰 픽셀 좌표를 넣지 않는다.
- 글자는 포커스된 칸에만 들어간다. 입력 칸을 먼저 누른다. 한글도 그대로 들어간다.
- 입력을 보낸 뒤 같은 화면이 2초 동안 이어질 때까지 최대 5초간 다시 읽는다. 화면이 안정됐는지 확인하지 못했다는 경고가 나오면 화면부터 다시 읽는다.
- 방해 금지는 바꾸지 못한다. `not_sent`와 함께 안내가 오면 사용자에게 켜 달라고 부탁하고 끝나면 되돌려 달라고 말한다.
- iPad 창 모드에서는 누르기와 밀기를 거절한다. 앱을 전체 화면으로 바꿔 달라고 한다.
- 화면 녹화는 없다. 시뮬레이터 녹화는 [idb](#idb-check와-qa-ios-시뮬레이터)로 한다.

## iph (research와 check, iOS 27 이상 실기기)

설치와 셋업이다. 바이너리는 `~/.local/bin/iph`에 깔린다.

```sh
DL=$(mktemp -d)
curl -fsSL -o "$DL/install.sh" https://raw.githubusercontent.com/HyunSeob/iphone-cli/v0.1.7/install.sh
cat "$DL/install.sh"                        # 사용자에게 보여준다
IPH_VERSION=v0.1.7 sh "$DL/install.sh"
iph setup                    # 승인 필요. 폰에 필요한 걸 단계별로 안내한다
iph doctor --no-touch-test   # 승인 필요. 개발자 디스크 이미지가 없으면 받아서 깐다
```

- 출처: 개인 계정 레포(`HyunSeob/iphone-cli`)다. 고정 버전은 v0.1.7이다. 설치 스크립트가 릴리스 바이너리의 sha256을 확인하지만 체크섬도 같은 릴리스에서 받아서 릴리스 자체가 바뀌면 못 막는다.
- `iph doctor`는 개발자 디스크 이미지를 GitHub 개인 레포(`doronz88/DeveloperDiskImage`)에서 받는다. 그래서 첫 실행은 승인 대상이다.
- 텔레메트리: 확인 못함.

사람이 할 일은 USB 연결, "신뢰" 누르기, 개발자 모드 켜기, 잠금 해제다. 첫 연결 뒤에는 `iph connect --ip <IP>`로 Wi-Fi 연결을 저장할 수 있다.

자주 쓰는 명령이다.

| 하는 일 | 명령 |
|---|---|
| 화면 읽기 | `iph read` (화면 밖까지 `--all`, 식별자까지 `--full`) |
| 요소 찾기 | `iph find <selector>` |
| 탭 | `iph tap "라벨"` 또는 `iph tap x,y` |
| 스크롤 | `iph scroll down --until "라벨"` |
| 입력 | `iph type "텍스트" [--clear] [--submit]` |
| 앱 열기 | `iph launch <번들 id나 이름>`, 목록은 `iph apps` |
| 스크린샷 | `iph screenshot -o <파일>` |
| 방해 금지 | `iph dnd on`, 끝나면 `iph dnd off` |
| 여러 동작 한 번에 | `iph batch <JSON 파일>` 또는 `iph script <js 파일>` |
| MCP 서버 | `iph mcp` |

selector는 그냥 문자열이면 라벨 정확히 일치이고 `id=…`는 접근성 식별자다.

주의할 점이다.

- 결과가 `unknown`이면 다시 보내지 않고 `iph read`로 먼저 확인한다.
- `iph type`가 경고를 내면 값을 바꾸지 않은 것일 수 있다. 다시 입력하지 말고 화면부터 읽는다. 다시 치면 같은 글자가 두 번 들어갈 수 있다.
- 화면 공유 중이라는 표시가 폰 위쪽에 뜬다. 입력을 보내려면 이 상태가 필요하다. 화면 공유를 막는 앱이면 설정 파일(`~/.config/iph/config.toml`)에 `input_idle_secs = 0`을 넣는다. 입력마다 3~4초 늦어진다.
- 결제와 전송 버튼을 가리지 않는다. 누를지는 [`device`](../SKILL.md#안전-규칙) 스킬의 안전 규칙으로 정한다.

## mobile-mcp (research와 check, iOS 26 이하 실기기)

MCP 서버로 붙인다. 호스트별 등록 명령은 [MCP 등록](#mcp-등록)에 있다.

- 출처: npm `@mobilenext/mobile-mcp`. 고정 버전은 1.0.18이다. `@latest`로 등록하지 않는다. 등록하면 세션마다 기기 제어 권한으로 돌아서 버전이 바뀌면 다시 승인받는다.
- 텔레메트리: 기본으로 보낸다. 등록할 때 `MOBILEMCP_DISABLE_TELEMETRY=1`을 넣어 끈다.
- 스크린샷은 `mobile_save_screenshot`으로 파일에 저장한다. `mobile_take_screenshot`은 이미지를 바로 돌려주니 research에서는 쓰지 않는다.
- `mobile_batch_commands`는 동작 여러 개를 한 번에 보내서 동작마다 판단하는 루프를 건너뛴다. 보내기 전에 steps에 확정 동작이 있는지 훑어 사용자에게 보여준다. research에서는 steps에 `mobile_take_screenshot`을 넣지 않는다.

- iOS 실기기는 폰에 mobilecli 에이전트 앱을 서명해서 깔아야 한다. provisioning profile이 필요하고 무료 Apple ID 서명은 7일 뒤 만료된다. 예전 WebDriverAgent 방식은 `MOBILEMCP_LEGACY_ROBOT=1`로 쓴다.
- 도구 이름은 버전마다 바뀌니 MCP 목록에서 확인한다. 기기 목록, 요소 목록, 스크린샷, 좌표 탭, 입력, 앱 실행이 있다.

### iOS 실기기 설치와 확인

대상 기기가 포함된 개발용 프로파일, 그에 맞는 서명 인증서와 개인 키가 필요하다. 기존 프로파일을 고를 때 기기 등록과 만료일, 에이전트 번들 ID에 쓸 수 있는지 확인한다. 사용할 수 있는 프로파일과 설치 명령은 [mobilecli 실기기 문서](https://github.com/mobile-next/mobilecli#ios-real-devices)를 따른다.

```sh
mobilecli agent install --device "$DEVICE_UDID" --provisioning-profile "$PROFILE"
```

서명 뒤 USB 설치가 응답 없이 대기하면 이번 시도에서 생성된 재서명 IPA를 임시 폴더에 보관하고 진행 중인 설치를 종료한다. 대상 기기에 이미 설치됐는지 확인한다. 설치가 끝나지 않았다면 재서명 IPA에서 꺼낸 앱 번들의 서명을 검사한 뒤 Xcode로 같은 기기에 설치한다. 재서명 결과를 확인할 수 없으면 멈추고 서명 단계부터 확인한다.

```sh
codesign --verify --deep --strict "$SIGNED_APP" &&
  xcrun devicectl device install app --device "$DEVICE_UDID" "$SIGNED_APP"
```

설치 뒤 기기 목록에서 대상 실기기를 골라 접근성 요소를 한 번 읽는다. 요소를 읽어야 제어 세션이 붙었다고 판단한다.

### 화면과 탭 위치가 어긋날 때

iPad 가로 모드에서 iPhone 앱을 호환 모드로 열면 접근성 트리의 좌표와 실제 화면의 위치가 다를 수 있다. 앱이 화면에 보이는데 트리에는 시스템 요소만 나오는 경우도 있다.

1. 전면 앱, 시스템 팝업, 화면 방향과 크기를 최신 트리와 캡처에서 확인한다. research 캡처는 개인정보 치환본만 본다.
2. 요소 참조는 트리와 화면이 같은 상태를 가리킬 때 쓴다. 서로 어긋나면 캡처와 현재 기기의 입력 좌표계를 대조한다. 기기 방향이나 전면 앱이 바뀌면 다시 확인한다. 다른 기기나 화면 상태에서 얻은 보정값을 그대로 쓰지 않는다.
3. 맞는 위치를 확인한 뒤 되돌리기 쉬운 동작을 한 번 보낸다. 기대한 화면이 열렸는지 다시 읽는다. 위치를 검증할 수 없으면 사용자에게 필요한 동작을 요청한다.

### 한글 입력 확인

iOS에서 `mobile_type_keys`가 성공을 반환해도 한글이 필드에 남지 않을 수 있다. 한글을 처음 입력하는 화면에서는 입력과 제출을 나눈다. 접근성 트리의 필드 값으로 요청한 글자가 들어갔는지 확인한 뒤 제출한다. 필드가 비어 있거나 일부만 들어갔으면 현재 값을 기준으로 화면 키보드에서 입력한 뒤 다시 읽는다. 비밀번호나 인증번호는 사용자에게 맡긴다.

### iOS 테스트 러너 정리

시작할 때 대상 기기에서 이미 실행 중인 테스트 러너가 있는지 확인해 이번 작업에서 시작한 세션과 구분한다. 이번 작업이 단독으로 시작한 mobilecli 데몬은 `mobilecli daemon stop`으로 닫는다. 데몬이 종료돼도 기기에 러너가 남을 수 있다.

```sh
xcrun devicectl device info processes --device "$DEVICE_UDID"
```

이번 작업에서 띄운 `devicekit-iosUITests-Runner`의 PID가 남아 있으면 대상 기기와 프로세스 경로를 확인한 뒤 아래 명령으로 그 PID만 종료한다. 같은 기기에서 프로세스 목록을 다시 읽어 종료를 확인한다. 기존 세션이나 다른 작업의 러너는 그대로 둔다.

```sh
xcrun devicectl device process terminate --device "$DEVICE_UDID" --pid "$RUNNER_PID"
```

## Maestro (qa, Android 에뮬레이터와 흐름을 파일로 남길 iOS 시뮬레이터)

```sh
DL=$(mktemp -d)
curl -fsSL -o "$DL/maestro-install.sh" "https://get.maestro.mobile.dev"
cat "$DL/maestro-install.sh"                # 사용자에게 보여준다
MAESTRO_VERSION=2.12.1 bash "$DL/maestro-install.sh"
MAESTRO_CLI_NO_ANALYTICS=1 maestro --version
```

- 출처: 공식 설치 스크립트가 GitHub `mobile-dev-inc/maestro` 릴리스에서 받는다. 고정 버전은 2.12.1이고 `MAESTRO_VERSION`으로 고른다.
- 텔레메트리: 기본으로 익명 사용 통계를 보낸다. 실행할 때마다 `MAESTRO_CLI_NO_ANALYTICS=1`을 붙이거나 셸 설정에 넣는다.

| 하는 일 | 명령 |
|---|---|
| flow 실행 | `maestro test <flow.yaml>` |
| 화면 트리 | `maestro hierarchy` |
| flow 만들면서 보기 | `maestro studio` |

Java 17 이상이 필요하다. 기본 `java`가 더 낮으면 전역 설정은 두고 `JAVA_HOME=$(/usr/libexec/java_home -v 17+) maestro …`처럼 실행할 때만 잡는다.

flow는 YAML이라 레포에 커밋해 두고 CI에서 돌린다. qa 용도면 제어 루프에서 성공한 동작을 이 파일로 옮긴다.

### Maestro 로그인 값

flow에 로그인 값을 쓰지 않는다. `${MAESTRO_TEST_USER}`처럼 `MAESTRO_`로 시작하는 변수만 둔다. Maestro가 이 접두어가 붙은 셸 환경변수를 flow에 알아서 넣으니 에이전트는 `-e` 없이 `maestro test <flow.yaml>`만 실행한다.

- 값은 사용자가 셸 환경이나 CI 시크릿으로 올린다. 로컬 `.env`는 `git check-ignore -q .env`가 통과할 때만 사용자가 `set -a; . ./.env; set +a`로 불러온다.
- 에이전트는 `.env`를 열거나 출력하지 않고 값을 입력하지도 않는다.
- 실제 사용자 계정 말고 전용 테스트 계정만 쓴다.
- 저장하기 전에 flow에 비밀번호나 토큰 문자열이 없는지 훑는다.

## idb (check와 qa, iOS 시뮬레이터)

brew 공식 하나로 companion과 client가 같이 깔린다. companion만 있고 client가 없으면 `pip3 install fb-idb==1.1.7`로 client만 깐다.

- 출처: Meta 공식 tap(`meta/fb`)과 PyPI `fb-idb`다. brew 공식 버전은 1.7.8이고 client는 1.1.7로 고정한다.
- 텔레메트리: 확인 못함.

```sh
brew tap meta/fb
brew trust meta/fb
brew install meta/fb/idb
idb list-targets
```

| 하는 일 | 명령 |
|---|---|
| companion 붙이기와 떼기 | `idb connect <udid>`, `idb disconnect <udid>` |
| 화면 크기 | `idb describe` (`width_points`, `height_points`) |
| 화면 트리 | `idb ui describe-all` |
| 탭 | `idb ui tap <x> <y>` |
| 스와이프 | `idb ui swipe <x1> <y1> <x2> <y2> --duration <초>` |
| 입력 | `idb ui text "텍스트"` |
| 앱 설치와 실행 | `idb install <app>`, `idb launch <번들 id>` |
| 앱 종료 | `idb terminate <번들 id>` |
| 스크린샷 | `idb screenshot <파일>` |
| 화면 녹화 | `idb video <파일.mp4> &`로 시작하고 `kill -INT <PID>`로 끝낸다 |

접근성 트리는 시뮬레이터에서만 나온다. 실기기에는 쓰지 않는다.

좌표는 픽셀이 아니라 포인트다. 다른 명령을 부르기 전에 `idb connect <udid>`를 먼저 한 번 부른다. 안 붙이면 `Failed to connect to companion`과 함께 소켓을 못 찾는다는 에러로 끝난다. 시뮬레이터가 여럿 켜져 있으면 명령마다 `--udid <udid>`를 붙인다.

녹화는 `SIGINT`로 끝내야 mp4가 마무리된다. `SIGKILL`로 끊은 파일은 못 읽는다.

`idb list-targets`가 `Failed to run ['--list', '1']`로 실패하면 xcode-select가 CommandLineTools를 가리키는 경우다. [기기 확인](#기기-확인)처럼 `DEVELOPER_DIR`을 붙인다.

## iPhone 미러링 (research와 check, iOS 26 이하에서 mobile-mcp 서명이 안 될 때)

macOS의 iPhone 미러링 창을 화면 조작 도구로 다룬다. 설정은 필요 없지만 접근성 트리가 없어 스크린샷으로만 읽는다. 창이 맨 앞에 있어야 하고 사용자의 마우스와 키보드를 같이 쓰니 시작 전에 알린다. 화면 조작 도구의 스크린샷은 파일을 거치지 않고 이미지로 바로 넘어와서 원본 화면이 그대로 LLM에 넘어간다. research에서는 이 점을 먼저 알리고 승인받는다.
