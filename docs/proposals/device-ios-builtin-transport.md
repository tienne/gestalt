# iOS 27 이상 실기기의 내장 서비스 통신

**iOS 27 이상 실기기 통신 라이브러리는 `idevice = "=0.1.69"`로 확정했다.** npm에는 브리지 소스와 잠금 파일을 싣고 사용자의 맥에서 `device setup`이 `cargo build --locked`를 실행한다. 기존 페어링을 사용한 USB 시험에서 연결, 화면 읽기, 라벨 탭과 캡처가 통과했다. USB 배포는 제품 빌드와 그 구성의 실기기 시험을 통과한 뒤 결정한다. Wi-Fi 배포는 아래의 [배포 조건](#배포-조건)을 모두 충족할 때까지 보류한다.

2027-01-01에 배포본, 고정 커밋의 소스, 레지스트리와 보안 권고를 확인했다. 대상은 iOS 27 이상 실기기다. iOS 26 이하와 시뮬레이터는 기존 러너를 쓴다.

## 후보 비교

| 후보와 확인한 배포본             | 라이선스와 유지보수                                                      | USB에서 Wi-Fi로 전환                                                                                                                                                        | 판단                                                                                               |
| -------------------------------- | ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| [idevice 0.1.69][i-reg]          | MIT. 2026-12-26 배포, [공식 저장소 커밋][i-rev]과 crate의 소스 커밋 일치 | USB Lockdown에서 RemotePairing 기록 생성, 같은 기록으로 Wi-Fi의 RemotePairing과 RSD 연결. 자동 탐색을 연결하는 코드는 호스트가 갖춰야 한다. IP와 광고된 포트 직접 지정 가능 | 채택. 필요한 통신 기능을 골라 빌드하고 Rust 브리지와 TypeScript 사이의 경계를 작게 둘 수 있다      |
| [pymobiledevice3 11.85.1][p-reg] | GPL-3.0-or-later. 2026-12-31 배포, [공식 태그 커밋][p-rev] 확인          | USB로 기록 생성, Bonjour에서 기록에 맞는 기기 탐색, 주소와 포트 직접 지정, 사용자 공간 터널까지 구현                                                                        | Wi-Fi 비교 기준. 별도 Python 환경과 의존성 고정이 필요하고 통합 배포 전에 라이선스 검토가 필요하다 |
| [go-ios 1.3.2][g-reg]            | MIT. 2026-08-11 [공식 릴리스][g-rel]. 이 버전의 코드 기준                | USB 터널과 RSD 직접 주소 연결은 있다. USB로 만든 RemotePairing 기록을 써서 iPhone에 케이블 없이 다시 붙는 전체 경로는 확인하지 못했다                                       | 보류. USB 통신 후보로는 쓸 수 있으나 iOS 27 화면 조작과 Wi-Fi 근거가 부족하다                      |

아래 경로는 각 후보의 표에 적은 버전 기준이다. 코드가 있다는 판정은 서비스를 부르는 경로를 읽었다는 뜻이다.

| 기능               | idevice                                                                                                                                                                                                                                                                                     | pymobiledevice3                                                                                                                                                            | go-ios                                                                                                                                                                               |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| USB 페어링 및 터널 | [`usbmuxd/mod.rs`][i-usb]가 로컬 usbmuxd에서 기기와 Lockdown 기록을 읽고 쓴다. [`services/lockdown.rs`][i-lock]가 페어링과 세션을 열고 [`core_device_proxy.rs`][i-proxy]가 CDTunnel을 연다. [`remote_pairing/lockdown.rs`][i-rpl]가 이미 신뢰된 USB에서 Wi-Fi용 기록을 만들 경로를 제공한다 | [`lockdown.py`][p-lock]과 [`remote/tunnel_service.py`][p-tunnel]에 USB 페어링과 CoreDeviceProxy, `RemotePairingLockdownService`가 있다                                     | [`ios/pair.go`][g-pair]가 Lockdown 신뢰 기록을 만들고 [`ios/tunnel/tunnel_lockdown.go`][g-usb]가 터널을 연다. [`userspace_tunnel.go`][g-user]로 OS 가상 인터페이스 없이 붙을 수 있다 |
| 구조화된 화면 읽기 | [RSD][i-rsd]로 서비스 포트를 찾고 [DTX][i-dtx]의 통신을 쓸 수 있다. `remoteAXService`의 트리 요청과 디코더는 crate에 없다                                                                                                                                                                   | [`services/accessibilityaudit.py`][p-ax]가 기존 Audit 서비스의 포커스와 속성, 이벤트를 읽는다. Audit 순회로 전체 iOS 27 트리와 좌표가 보장되지는 않는다                    | [`ios/accessibility/accessibility.go`][g-ax]가 기존 Audit 서비스의 DTX 채널을 연다. iOS 27 `remoteAXService`용 전체 트리 구현은 찾지 못했다                                          |
| 탭                 | [`core_device/hid.rs`][i-hid]에 좌표 터치와 버튼이 있다. [고정 커밋의 HID 예제][i-hid-tool]는 입력 전에 화면 공유 세션을 연다. 라벨 찾기와 AX 동작 선택은 별도 구현이다                                                                                                                     | [`remote/core_device/hid_service.py`][p-hid]에 좌표 터치, [같은 파일의 `touch_session`][p-hid]에 화면 공유를 여닫는 경로가 있다. Audit의 `perform_press`는 포커스 기반이다 | [`accessibility_control.go`][g-focus]에서 Audit 포커스 이동과 활성화를 다룬다. [`ios/coredevice`][g-core] 및 명령에서 iOS 27 HID 좌표 입력 경로는 찾지 못했다                        |
| 글 입력            | [HID 예제][i-hid-tool]가 ASCII를 키 사용 코드와 키 조합으로 매핑한다. [`pasteboard_service.rs`][i-paste]에는 클립보드 읽기와 쓰기가 있다. 한글 입력은 붙여넣기 동작과 원래 클립보드 복원까지 실기기 검증이 필요하다                                                                         | [HID][p-hid]와 [`cli/developer/core_device.py`][p-core-cli]의 ASCII 경로를 확인했다. 한글 입력은 확인하지 않았다                                                           | [`ios/pasteboard`][g-paste]에 클립보드 접근이 있다. 포커스된 필드에 임의 텍스트를 입력하는 내장 HID 경로는 찾지 못했다                                                               |
| 캡처               | [`screencaptureservices.rs`][i-capture]의 CoreDevice 스냅샷과 [DVT `screenshot.rs`][i-dvtshot]에서 이미지 바이트를 받는다. 화면 스트림은 [별도 서비스][i-display]다                                                                                                                         | [CoreDevice 화면 캡처][p-shot]와 [DVT 스크린샷][p-dvtshot]의 서비스 호출이 있다                                                                                            | [`ios/instruments/screenshot.go`][g-shot]의 DTX 채널에서 스크린샷을 읽는다                                                                                                           |

### Apple 공개 문서와 내장 프로토콜

- Apple은 Xcode 27 Device Hub에서 페어링한 실기기의 화면을 보고 입력을 보내는 기능을 문서화했다. [Xcode 27 릴리스 노트][apple-release]에는 네트워크 페어링도 있다. [XCUIAutomation][apple-ui]은 UI 테스트에서 요소를 읽고 조작하는 공개 API다. [Device Hub 안내][apple-hub]가 설명하는 GUI 동작에는 외부 CLI에서 화면 트리를 받을 프로그래밍 계약이 제시되어 있지 않다.
- [공개 AX 구현][ax-session]은 `com.apple.accessibility.axAuditDaemon.remoteAXService`에 DTX로 연결해 전면 앱의 요소와 하위 요소, 라벨, 프레임을 읽고 AX Press를 보내는 코드다. [연결부][ax-connect]는 RSD가 알려 준 포트를 연다. 구현 주석에 특정 iOS 27.2.1 실기기 관찰이 있으며 [별도 프로젝트의 iOS 27.2 기록][loupe]에는 macOS CoreDevice 경로가 권한 오류로 거절된 사례도 있다. 같은 서비스라도 DDI, 호스트의 연결 경로와 OS 소버전에 따라 결과가 갈릴 수 있다.
- 화면 읽기의 합격 기준은 라벨과 트리 관계, 가능한 경우 화면 좌표를 받아 공통 트리로 바꾸는 것이다. 캡처 성공, 영상 수신, Audit 포커스 이동만으로 이 기준을 충족했다고 보지 않는다. 라벨 탭은 AX Press 또는 검증된 프레임의 HID 동작이 실제 UI를 바꿨을 때 통과다. 한글 입력, iPad, 회전, 키보드와 시스템 알림은 별도로 확인한다.

## Wi-Fi, 페어링 기록과 권한

**idevice.** 처음 케이블을 꽂아 사람이 기기에서 맥을 신뢰한 뒤, Lockdown USB 서비스가 RemotePairing 기록을 따로 만든다. [`rp_pairing_file.rs`][i-rpfile]는 앱이 지정한 경로에서 기록을 읽고 쓴다. [`peer_device.rs`][i-peer]는 `_remotepairing._tcp` 광고를 저장된 `alt_irk`와 대조하는 함수가 있다. Bonjour 탐색은 호스트에서 묶어야 한다. Apple의 `_apple-mobdev2._tcp`와 [`mdns.rs`][i-mdns]는 별도의 Wi-Fi Lockdown 탐색 방식이다.

무선 연결은 광고에서 찾은 IP와 **RemotePairing 제어 포트**로 나간다. [`remote_pairing/mod.rs`][i-rp]에서 저장 기록으로 Pair Verify를 한 뒤 임시 데이터 포트를 요청하고 [`remote_pairing/tunnel.rs`][i-tun]에서 그 포트로 TLS-PSK/CDTunnel을 연다. RSD와 서비스 연결은 사용자 공간의 [jktcp][i-stack] 안에서 이루어진다. 직접 지정할 때도 IP와 제어 포트가 필요하며 IPv6 링크 로컬이면 인터페이스 범위까지 필요하다. 터널 안의 RSD 주소와 포트를 최초 연결에 쓸 수는 없다. USB는 로컬 `/var/run/usbmuxd`, Wi-Fi는 지정한 기기의 두 TCP 연결을 사용한다. 여기에는 커널 TUN이나 관리자 권한이 필요 없다. crate의 원격 usbmuxd, 서버, 클라우드, TSS 관련 기능은 선택 범위에서 뺀다.

**pymobiledevice3.** [Bonjour][p-bon]와 [`get_remote_pairing_tunnel_services`][p-tunnel]가 기록과 광고를 매칭한다. [`userspace_tunnel.py`][p-userspace]는 주소를 직접 받을 수 있다. Lockdown과 RemotePairing 기록은 [`pair_records.py`][p-record]와 [`save_pair_record`][p-tunnel]를 거쳐 사용자 페어링 디렉터리에 저장되고 macOS 시스템 기록도 접근 경로에 따라 읽는다. 사용자 공간 터널이면 일반 권한으로 실행된다. 커널 TUN 경로는 관리자 권한이 필요하고 macOS의 Apple `remoted` 연결을 쓰는 경로도 있어 Xcode와 동시 사용을 따로 확인해야 한다. 원격 RSD와 터널에 네트워크로 접속하며 CLI의 DDI 준비 동작은 [이미지 마운터][p-ddi]와 Apple 쪽 서명 서비스 연결을 추가로 쓸 수 있다.

**go-ios.** 기존 USB 신뢰 기록은 [`pair_read.go`][g-read]/[`pair_save.go`][g-save]가 usbmuxd로 접근한다. [`pairrecord.go`][g-rpfile]은 별도 RemotePairing 기록 폴더를 받는다. [`ManualPairAndConnectToTunnel`][g-tun]은 RSD 주소로 나가 구형 페어링 경로와 QUIC 터널을 연다. [Darwin TUN][g-root]은 root를 요구하고 구형 경로에서는 `remoted` 중단을 안내한다. [RSD 직접 주소 옵션][g-rsd]과 USB 사용자 공간 터널은 각각 있지만 해당 태그에서 USB로 만든 기록에 맞는 iPhone을 Bonjour로 골라 케이블 없이 자동으로 다시 연결하는 흐름은 찾지 못했다.

**제품의 연결 규칙 제안**

- 같은 LAN에서도 게스트망 또는 AP 격리, VLAN/멀티캐스트 차단, 로컬 네트워크 권한, 방화벽, 잠금과 신뢰 철회로 실패할 수 있다. 직접 주소는 탐색이 막힐 때만 도움이 된다. 기기까지 TCP가 막히면 USB가 필요하다. 포트를 고정하거나 넓은 주소 범위를 스캔하지 않는다.
- 기존 기록으로만 찾고 연결한다. 자동 탐색의 TXT 일치는 검색 필터다. 직접 주소 입력 시에도 제품은 대상 신원을 같은 신뢰 기준으로 확인해야 한다. 저장된 페어링 기록으로 상대 기기의 신원을 검증할 수 있는지와 Wi-Fi 실기기 동작은 아직 확인하지 않았다. 제품의 Wi-Fi 경로는 [배포 조건](#배포-조건)을 충족한 뒤 연다. 직접 주소 시험은 본인이 관리하는 격리망의 시험기에서만 한다. [고정 버전의 RemotePairing API][i-rp]
- USB를 먼저 시도하고 사용한 연결 방식을 결과에 표시한다. 연결에 실패하면 이유와 함께 케이블이 필요한지 안내한다. Wi-Fi만 남았으면 USB 러너로 내려가지 않는다. 탭이나 입력을 보낸 뒤 응답을 잃었으면 먼저 화면을 다시 읽는다.
- Wi-Fi 기록은 별도 사용자 디렉터리 `0700`과 파일 `0600`으로 보호한다. 기존 시스템 기록, 기기 식별자, 토큰, 캡처를 로그나 PR에 넣지 않는다. 초기 페어링은 사람이 승인하고 무선 재접속은 새 페어링으로 넘어가지 않는다. 기기나 맥에 외부 접속을 허용하는 상시 리스너를 두지 않는다.

## 의존성과 공개 보안 권고

2027-01-01에 [OSV 쿼리 API][osv]로 이름과 버전을 대조했다. 이 조회는 패키지와 버전이 공개 권고의 대상과 일치하는지 확인했다. 해당 기능에서 취약한 코드를 호출하는지나 다른 취약점이 있는지는 확인하지 않았다.

- **idevice**의 [feature 의존성][i-cargo] 중 `tokio`, `plist`, `serde`, `sirocco`, `ns-keyed-archive`가 I/O와 포맷을 처리한다. Apple Silicon 시험의 `Cargo.lock`에서 확인한 주요 버전은 `jktcp 0.1.8`, `sirocco 0.4.3`, `ns-keyed-archive 0.1.5`, `rustls 0.23.49`, `ring 0.17.14`, `idevice-srp 0.6.0`, `ed25519-dalek 3.0.0`, `x25519-dalek 3.0.0`, `chacha20poly1305 0.10.1`, `rsa 0.9.10`이다. 전체 잠금과 그래프는 외부 시험의 `Cargo.lock`, `cargo-metadata.json`에 남긴다. 조회한 crates.io 패키지 155개 중 `rsa 0.9.10`이 [RUSTSEC-2023-0071 / CVE-2023-49092][rsa]와 일치했다. 보안 권고의 패치 범위는 `0.10.0` 이상이다. 아래 표는 확정 버전에서 기능별로 어떤 버전이 포함되는지 보여 준다.
- **pymobiledevice3**의 [빌드 및 런타임 목록][p-deps]에 `cryptography`, `qh3`, `pytun-pmd3`, `pmd-pytcp`, `bytestruct`, `developer_disk_image`, `Pillow`가 있다. Python 3.13 / Apple Silicon wheel로 해석한 97개 중 `Pillow 13.0.0`이 [GHSA-rr9w-vmjp-9cg9][pillow]와 일치했다. 다른 Python 버전에서는 의존성 버전을 다시 고정하고 조회한다. 이 비교에서 Python 패키지를 실행하지 않았다.
- **go-ios**의 [go.mod][g-mod]에 `quic-go 0.59.1`, `x/crypto 0.52.0`, `x/net 0.55.0`, `gvisor`, `water`, `wintun`, `zeroconf`, `howett.net/plist`가 있다. 모듈과 명시 의존성 43개 중 `x/crypto`, `x/net`, `x/mod`, `x/text`에 권고가 일치했다. 예로 [GO-2026-5932][go-crypto], [GO-2026-5026][go-net], [GO-2026-6179][go-mod], [GO-2026-5970][go-text]가 있다. Go 툴체인 표준 라이브러리와 실행 경로까지 감사한 결과는 아니다.

### USB와 Wi-Fi의 Cargo 의존성

2027-01-01에 Apple Silicon 대상으로 `cargo tree --locked`를 실행했다. [공개 레지스트리][i-index]에서 확인한 이후 정식 배포본은 없다. 아래 구성은 시험에 쓰던 service feature를 유지하고 `default-features = false`를 지정했다. `pair`와 `remote_pairing`만 각각 빼거나 켰다. [고정 버전 Cargo.toml][i-cargo]

| 빌드 범위                                      | feature                          | `rsa`                |
| ---------------------------------------------- | -------------------------------- | -------------------- |
| macOS에서 이미 신뢰한 기기의 USB 연결          | `pair`, `remote_pairing` 제외    | 의존성 그래프에 없음 |
| USB에서 새 Lockdown 페어링을 라이브러리로 처리 | USB 구성에 `pair` 추가           | `0.9.10`             |
| USB 신뢰 뒤 Wi-Fi에 다시 연결                  | USB 구성에 `remote_pairing` 추가 | `0.9.10`             |

이 표는 빌드에 포함되는 의존성을 확인한 결과다. 이 표의 USB 제품 구성으로 실기기에 연결할 수 있는지와 권고 대상 코드가 실제로 실행되는지는 확인하지 않았다.

### 배포 조건

USB는 macOS에서 이미 신뢰한 기기를 대상으로 한다. npm에 실린 브리지 소스와 잠금 파일로 `device setup`이 `cargo build --locked`를 실행할 수 있어야 한다. 제품 빌드의 USB 구성에 `rsa`가 없는지 확인한다. 이 구성으로 USB 실기기 시험을 통과한 뒤 배포를 결정한다.

Wi-Fi 배포에는 다음 세 가지가 모두 필요하다.

- Bonjour로 찾거나 주소를 직접 입력했을 때 저장된 페어링 기록으로 상대 기기의 신원을 확인한다.
- 케이블을 뺀 iOS 27 이상 실기기에서 화면 읽기, 라벨 탭, 입력, 캡처를 확인한다.
- [공개 보안 권고][rsa]를 해소한 의존성을 고정한다.

## TypeScript에 연결하는 방법

| 방식                                       | 사용자가 준비할 것                                                                                                                  | 배포와 운영                                                                                                                                                                                           |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rust 보조 실행 파일을 사용자의 맥에서 빌드 | macOS, 호환 Xcode와 DDI, Rust/Cargo 안정 버전, 네이티브 링커와 C 컴파일러. 시험은 Rust 1.94.1. 첫 빌드는 Cargo 레지스트리 접근 필요 | 채택. npm에 브리지 소스와 잠금 파일을 싣는다. 사용자가 실행한 `device setup`에서 `cargo build --locked`를 실행한다. 결과는 npm 트리 밖 Gestalt 캐시에 둔다. `doctor`에서 빌드 유무와 버전을 점검한다. |
| 사용자 쪽에서 Node-API 애드온을 빌드       | 위 도구에 더해 Node-API 바인딩과 네이티브 빌드 체인                                                                                 | 소스 배포는 가능하다. 플랫폼별 `.node` 로드, Tokio와 Node 이벤트 루프 연결, 네이티브 오류가 Node 프로세스를 종료할 때의 경계를 관리해야 한다.                                                         |
| Python 또는 Go 보조 실행 파일              | 고정 Python 가상환경 또는 Go 툴체인과 정확한 모듈 버전                                                                              | 프로세스 분리는 가능하다. 이 설계에서는 Python 배포 검토 범위와 Go의 미확인 기능 범위가 더 크다.                                                                                                      |

Gestalt만 아는 실행 파일 경로로 `spawn`하고 셸을 거치지 않는다. stdio로 버전이 있는 구조화 메시지를 주고받고 연결이 필요한 묶음에서는 한 프로세스와 한 터널을 유지한다. 단일 기기와 요청에 제한을 두고 종료 시 연결을 정리한다. Rust 쪽의 책임은 기기 식별과 세션, RSD/RemoteXPC/DTX 송수신, 전송 바이트와 오류까지다. Gestalt의 TypeScript 드라이버가 AX 요청과 응답 해석, 공통 트리, 라벨 선택, 좌표와 입력 동작, 재시도 여부, 러너 전환을 맡는다. 화면 값과 캡처는 로그 대신 호출 결과의 기존 정책을 따른다. 시험에서 쓴 AX 참고 구현은 제품 의존성에 포함하지 않는다.

현행 [패키지의 `postbuild`](../../package.json)는 `packages/device/native`를 복사한다. 빌드 캐시는 이 복사 경로 밖에 둔다. [`verify:device-artifacts`](../../scripts/verify-device-artifacts.ts)는 패키지에 실릴 경로에서 서명된 앱, 인증서, 키, 프로파일과 팀 식별자를 막는다. 새 브리지에서는 `cargo target`, 실행 파일, `.node`, 페어링 파일까지 pack 목록에 없음을 검사에 명시한다. 전역 도구 설치나 npm 설치 훅에서 빌드할 필요가 없다.

## 실기기와 모의 환경에서 확인할 것

| 확인 항목                                                                       | 기기 없는 시험 또는 시뮬레이터                                                                                                                             | iOS 27 이상 실기기                                                                           |
| ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| 외부 시험의 버전 고정, 빌드, 명령 인자                                          | 레포 밖 Rust 시험의 잠금 파일로 Apple Silicon 빌드, 도움말과 유효하지 않은 입력 시험                                                                       | 필요 없음                                                                                    |
| 제품 USB 빌드                                                                   | npm 패키지의 소스와 잠금 파일로 `device setup`이 `cargo build --locked`를 실행하고 USB 구성에 `rsa`가 없는지 확인한다. 구현 뒤 확인할 항목이다             | 필요 없음                                                                                    |
| 공통 트리와 드라이버 선택                                                       | AX/서비스 응답 fixture로 트리 변환, 라벨 없음·중복, iOS 27 이상 실기기 우선 선택과 USB 하위 전환을 확인할 수 있다. 시뮬레이터는 기존 러너 경로 확인에 쓴다 | 실제 AX 서비스 노출과 값, 앱과 OS 소버전 차이 확인                                           |
| 기존 USB 신뢰 기록, DDI, USB RSD                                                | 소스에서 호출 경로 확인                                                                                                                                    | 별도 시험의 USB 연결은 통과. 제품 USB 구성은 확인 전                                         |
| 화면 읽기, 라벨 탭, 글 입력, 캡처                                               | 입력 검증과 이미지 응답 형식은 fixture로 확인할 수 있다                                                                                                    | 별도 시험에서 USB 읽기, AX 라벨 탭, 캡처 통과. 입력과 제품 구성은 확인 전                    |
| RemotePairing 기록 생성, USB 제거 뒤 Wi-Fi, Bonjour 차단과 직접 주소, 신뢰 철회 | 정상·실패 응답과 시간 제한은 모의 연결로 확인할 수 있다                                                                                                    | 아직 확인하지 않음. 자동 탐색과 직접 주소 각각에서 저장 기록으로 상대 기기의 신원을 확인한다 |

별도 시험은 `idevice` 0.1.69를 빌드하고 USB와 직접 주소 Wi-Fi에 같은 RSD 점검, AX 읽기와 라벨 탭, PNG 캡처 명령을 제공한다. AX는 [별도 클라이언트 `ictl-ax`][ax-session]로 확인할 수 있게 했다. 시험용 `ictl-ax`의 매니페스트에서 crates.io에 배포된 `idevice` 0.1.69의 `dvt` 기능을 지정했다. 포크에만 있는 생성자를 사용할 수 없어 시험용 `ictl-ax`의 `dtx.rs`에서 헤더를 구성했다. 이 헤더는 DTX 응답에 값을 실을 때 쓴다. Apple Silicon 맥에서 `cargo build --frozen`, `cargo test --frozen`의 테스트 3개와 `--help`를 확인했다. 이 조합을 사용한 USB 실기기 시험은 아래와 같다.

### USB 실기기 시험 결과

2027-01-01에 iOS 27.0.1이 설치된 iPhone 15 Pro를 USB로 연결했다. 기존에 신뢰한 기기에서 설정 앱을 열고 위 시험 도구로 확인했다.

| 항목               | 결과                                                                                                                    |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| 연결과 서비스 조회 | 통과. AX, Capture, Display, Universal HID 서비스가 RSD에 표시됐다                                                       |
| 화면 읽기          | 통과. 성공한 읽기에서는 요소 15~16개를 받았다. 명령 전체에 0.3~0.4초가 걸렸다. 캡처와 라벨, 위치를 눈으로 대조했다      |
| 라벨 탭            | 통과. 배터리 항목에 AX Press를 한 번 보낸 뒤 하위 화면으로 바뀐 것을 다시 읽어 확인했다. 명령 전체에 약 0.36초가 걸렸다 |
| 캡처               | 통과. 1179×2556 PNG를 받았다                                                                                            |
| 글 입력, Wi-Fi     | 아직 확인하지 않음                                                                                                      |

이 시험에서 사용한 별도 도구에는 `remote_pairing`이 포함돼 있다. 위의 USB 제품 구성과 npm에 실을 소스로 빌드하는 경로는 따로 확인한다.

태스크 26과 27에는 다음 관찰을 반영한다.

- 앱을 연 지 약 3초 뒤에 처음 읽었을 때 한 번 빈 트리가 나왔다. 바로 다시 읽으니 요소가 나왔다. 원인은 확인하지 않았다. 빈 트리는 횟수를 제한해 다시 읽는다.
- 검색 화면에서 `visible`이 참이어도 `frame`이 없거나 좌표가 모두 0인 요소가 있었다. 좌표 탭 후보에서 뺀다. 화면 아래로 가려진 요소는 목록에 들어오지 않았으므로 사용자가 해당 요소를 누르려면 먼저 스크롤할 수 있어야 한다.
- 스위치(`role 40`)의 라벨에는 켜짐 또는 꺼짐이 표시되지 않았다. 시험 도구가 상태 값을 출력하지 않은 경우와 서비스에 값이 없는 경우를 나눠 확인한다. 확인 전에는 라벨에서 상태를 추정하지 않는다.
- 시험 중 USB 연결이 여러 번 끊기면서 `the selected device is not on USB` 오류가 났다. 원인은 확인하지 않았다. 연결이 끊겼음을 결과에 표시하고 케이블을 확인하도록 안내한다. 입력이나 탭을 보낸 뒤 응답이 없으면 화면을 먼저 확인한다.

## 후속 결정과 다음 변경 파일

`idevice` 0.1.69와 사용자 쪽 Rust 빌드는 확정했다. USB와 Wi-Fi를 모두 쓸 수 있는 상황에서 어떤 연결을 먼저 시도할지 정해야 한다. 주소 직접 입력과 연결 방식 표시 여부도 제품 정책으로 남아 있다. 실기기에서 AX 트리 또는 Wi-Fi 신뢰 조건이 안 맞으면 구현 범위를 다시 정한다. 좌표 OCR이나 Wi-Fi 없이 출시하려면 합격 기준을 바꾸는 결정을 먼저 받는다.

| 태스크 | 변경 위치                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 25     | `packages/device/src/device/ios/builtin-transport.ts`, `packages/device/native/ios-transport/`(제안), `packages/device/tests/unit/device/ios-builtin-transport.test.ts`, `THIRD_PARTY_NOTICES`, 배포 및 `scripts/verify-device-artifacts.ts`. 제품 패키지에서 잠금 파일을 사용한 `device setup` 빌드와 USB 의존성 구성을 확인한다. 별도 npm 의존성을 채택하면 루트와 device의 `package.json`, `pnpm-lock.yaml`을 함께 맞춘다 |
| 26     | `packages/device/src/device/ios/`의 `builtin-driver.ts`, `builtin-tree.ts`, `builtin-doctor.ts`와 `packages/device/tests/unit/device/ios-builtin-driver.test.ts`, `packages/device/tests/fixtures/ios-builtin/`                                                                                                                                                                                                              |
| 27     | `packages/device/src/device/`의 `driver-select.ts`, `default-drivers.ts`, `setup.ts`, `doctor.ts`와 `packages/device/tests/unit/device/driver-select.test.ts`. `ios/devices.ts`의 `localNetwork` 분기는 세 가지 [Wi-Fi 배포 조건](#배포-조건)을 충족한 뒤 iOS 27 이상 내장 경로를 연다. 기존 러너는 실기기에 USB로만 연결한다. `local-transport.ts`는 `usbmux.ts`의 `usbDeviceId`를 호출해 USB로 연결된 기기를 찾는다        |
| 28     | `docs/device.md`, `plugin/skills/device/SKILL.md`, `plugin/skills/device/references/tools.md`, `tests/unit/skills/device-skill-table.test.ts`, `changelog.d/device-ios-builtin.md`                                                                                                                                                                                                                                           |

[i-reg]: https://crates.io/crates/idevice/0.1.69
[i-index]: https://index.crates.io/id/ev/idevice
[i-rev]: https://github.com/jkcoxson/idevice/commit/a4a31b1f1e0406dd2c8f4236fb797a35cc434bd3
[i-cargo]: https://docs.rs/crate/idevice/0.1.69/source/Cargo.toml
[i-usb]: https://docs.rs/crate/idevice/0.1.69/source/src/usbmuxd/mod.rs
[i-lock]: https://docs.rs/crate/idevice/0.1.69/source/src/services/lockdown.rs
[i-proxy]: https://docs.rs/crate/idevice/0.1.69/source/src/services/core_device_proxy.rs
[i-rpl]: https://docs.rs/crate/idevice/0.1.69/source/src/remote_pairing/lockdown.rs
[i-rsd]: https://docs.rs/crate/idevice/0.1.69/source/src/services/rsd.rs
[i-dtx]: https://docs.rs/crate/idevice/0.1.69/source/src/services/dvt/remote_server.rs
[i-hid]: https://docs.rs/crate/idevice/0.1.69/source/src/services/core_device/hid.rs
[i-hid-tool]: https://github.com/jkcoxson/idevice/blob/a4a31b1f1e0406dd2c8f4236fb797a35cc434bd3/tools/src/hid.rs
[i-paste]: https://docs.rs/crate/idevice/0.1.69/source/src/services/core_device/pasteboard_service.rs
[i-capture]: https://docs.rs/crate/idevice/0.1.69/source/src/services/core_device/screencaptureservices.rs
[i-dvtshot]: https://docs.rs/crate/idevice/0.1.69/source/src/services/dvt/screenshot.rs
[i-display]: https://docs.rs/crate/idevice/0.1.69/source/src/services/core_device/display_stream/client.rs
[i-rpfile]: https://docs.rs/crate/idevice/0.1.69/source/src/remote_pairing/rp_pairing_file.rs
[i-peer]: https://docs.rs/crate/idevice/0.1.69/source/src/remote_pairing/peer_device.rs
[i-mdns]: https://docs.rs/crate/idevice/0.1.69/source/src/mdns.rs
[i-rp]: https://docs.rs/crate/idevice/0.1.69/source/src/remote_pairing/mod.rs
[i-tun]: https://docs.rs/crate/idevice/0.1.69/source/src/remote_pairing/tunnel.rs
[i-stack]: https://docs.rs/crate/idevice/0.1.69/source/src/tcp/mod.rs
[p-reg]: https://pypi.org/project/pymobiledevice3/11.85.1/
[p-rev]: https://github.com/doronz88/pymobiledevice3/commit/ed9401bafa90be61151dcde72234bd6fa7388f64
[p-deps]: https://github.com/doronz88/pymobiledevice3/blob/v11.85.1/pyproject.toml
[p-lock]: https://github.com/doronz88/pymobiledevice3/blob/v11.85.1/pymobiledevice3/lockdown.py
[p-tunnel]: https://github.com/doronz88/pymobiledevice3/blob/v11.85.1/pymobiledevice3/remote/tunnel_service.py
[p-userspace]: https://github.com/doronz88/pymobiledevice3/blob/v11.85.1/pymobiledevice3/remote/userspace_tunnel.py
[p-bon]: https://github.com/doronz88/pymobiledevice3/blob/v11.85.1/pymobiledevice3/bonjour.py
[p-record]: https://github.com/doronz88/pymobiledevice3/blob/v11.85.1/pymobiledevice3/pair_records.py
[p-ddi]: https://github.com/doronz88/pymobiledevice3/blob/v11.85.1/pymobiledevice3/services/mobile_image_mounter.py
[p-ax]: https://github.com/doronz88/pymobiledevice3/blob/v11.85.1/pymobiledevice3/services/accessibilityaudit.py
[p-hid]: https://github.com/doronz88/pymobiledevice3/blob/v11.85.1/pymobiledevice3/remote/core_device/hid_service.py
[p-core-cli]: https://github.com/doronz88/pymobiledevice3/blob/v11.85.1/pymobiledevice3/cli/developer/core_device.py
[p-shot]: https://github.com/doronz88/pymobiledevice3/blob/v11.85.1/pymobiledevice3/remote/core_device/screen_capture_service.py
[p-dvtshot]: https://github.com/doronz88/pymobiledevice3/blob/v11.85.1/pymobiledevice3/services/dvt/instruments/screenshot.py
[g-reg]: https://pkg.go.dev/github.com/danielpaulus/go-ios@v1.3.2
[g-rel]: https://github.com/danielpaulus/go-ios/releases/tag/v1.3.2
[g-mod]: https://github.com/danielpaulus/go-ios/blob/v1.3.2/go.mod
[g-pair]: https://github.com/danielpaulus/go-ios/blob/v1.3.2/ios/pair.go
[g-read]: https://github.com/danielpaulus/go-ios/blob/v1.3.2/ios/pair_read.go
[g-save]: https://github.com/danielpaulus/go-ios/blob/v1.3.2/ios/pair_save.go
[g-usb]: https://github.com/danielpaulus/go-ios/blob/v1.3.2/ios/tunnel/tunnel_lockdown.go
[g-user]: https://github.com/danielpaulus/go-ios/blob/v1.3.2/ios/tunnel/userspace_tunnel.go
[g-tun]: https://github.com/danielpaulus/go-ios/blob/v1.3.2/ios/tunnel/tunnel.go
[g-rpfile]: https://github.com/danielpaulus/go-ios/blob/v1.3.2/ios/tunnel/pairrecord.go
[g-root]: https://github.com/danielpaulus/go-ios/blob/v1.3.2/ios/tunnel/tunnel_darwin.go
[g-rsd]: https://github.com/danielpaulus/go-ios/blob/v1.3.2/main.go
[g-ax]: https://github.com/danielpaulus/go-ios/blob/v1.3.2/ios/accessibility/accessibility.go
[g-focus]: https://github.com/danielpaulus/go-ios/blob/v1.3.2/ios/accessibility/accessibility_control.go
[g-core]: https://github.com/danielpaulus/go-ios/tree/v1.3.2/ios/coredevice
[g-paste]: https://github.com/danielpaulus/go-ios/tree/v1.3.2/ios/pasteboard
[g-shot]: https://github.com/danielpaulus/go-ios/blob/v1.3.2/ios/instruments/screenshot.go
[apple-release]: https://developer.apple.com/documentation/xcode-release-notes/xcode-27-release-notes
[apple-ui]: https://developer.apple.com/documentation/xcuiautomation
[apple-hub]: https://developer.apple.com/documentation/xcode/interacting-with-your-app-in-device-hub
[ax-session]: https://github.com/Derrors/iphone-control/blob/92c5ab3ff2f2e7ed28a0e35acf3bf3b4f5ce12be/crates/ictl-ax/src/session.rs
[ax-connect]: https://github.com/Derrors/iphone-control/blob/92c5ab3ff2f2e7ed28a0e35acf3bf3b4f5ce12be/crates/ictl-device/src/ax.rs
[loupe]: https://github.com/bmcreations/loupe/blob/main/docs/ios.md
[osv]: https://google.github.io/osv.dev/post-v1-querybatch/
[rsa]: https://rustsec.org/advisories/RUSTSEC-2023-0071.html
[pillow]: https://github.com/advisories/GHSA-rr9w-vmjp-9cg9
[go-crypto]: https://pkg.go.dev/vuln/GO-2026-5932
[go-net]: https://pkg.go.dev/vuln/GO-2026-5026
[go-mod]: https://pkg.go.dev/vuln/GO-2026-6179
[go-text]: https://pkg.go.dev/vuln/GO-2026-5970
