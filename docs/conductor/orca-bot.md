### Orca 봇 운영과 인계

운영자 터미널에서 Orca 봇과 채팅을 확인하고 상태 저장소의 운영권을 등록한다. 등록하기 전에 기존 컨덕터의 마지막 tick과 `hostActions`를 마친다.

```sh
orca bot list --json
orca bot chats --bot Conductor --json
gestalt conductor bot bind --bot Conductor --chat <채팅-ID>
gestalt conductor status --json
```

`conductor.botOwner`에 봇과 채팅 ID가 표시된다. 등록된 채팅만 같은 저장소의 tick과 wait를 돌릴 수 있다. 등록한 때부터 이 채팅의 파일 편집도 막힌다([봇 채팅의 파일 편집 차단](./session.md#봇-채팅의-파일-편집-차단)). 운영을 넘기려면 인계 메모를 받은 새 채팅이 준비됐는지 확인한 뒤 터미널에서 `gestalt conductor bot bind --bot Conductor --chat <새-ID> --from-chat <기존-ID>`를 호출한다. 대상 확인, tick 잠금 또는 기존 ID 비교에서 실패하면 운영권은 그대로다. 성공하면 기존 채팅의 감시를 끈다. 터미널 운영으로 복귀하려면 `gestalt conductor bot release --from-chat <현재-ID>`로 등록을 해제한다. 운영 채팅에서 사람이 요청하면 같은 일을 항목 승인을 받아 할 수도 있다([운영 봇 항목으로 운영권 작업](#운영-봇-항목으로-운영권-작업)).

Orca의 `bot new-chat`은 기존 홈을 닫는다. 운영을 이어가면서 홈을 교체하려면 별도 채팅으로 먼저 운영권을 넘긴다. 새 홈이 열려 준비된 뒤 별도 채팅에서 다시 운영권을 넘긴다.

운영권을 가진 봇 채팅의 컨덕터는 감시 주기마다 `gestalt conductor bot needs-you --json`으로 그 봇의 Needs you 항목을 읽는다. tick을 처리한 뒤에 부르고 wait가 `timeout`으로 끝난 차례에도 부른다. 내부에서는 `orca bot item list --status needs-you`를 `--bot` 없이 불러 지금 채팅의 봇 항목을 모두 받는다. `nextCursor`가 있으면 다섯 페이지까지 이어 읽고 전체 10초가 지나면 멈춘다. 어느 쪽이든 덜 읽었으면 `truncated`가 붙는다. 둘째 페이지부터 호출이 실패해도 앞에서 읽은 항목은 남기고 `truncated`로 끝낸다. 제목과 질문은 제어 문자를 걷어내고 한 줄로 접어 싣는다.

게이트 안내(`chat-offer --item`)나 항목 답 승인(`item-decide`)에 쓴 항목은 `bot gate` 안내와 겹친다. 이런 항목은 `items`에서 빼고 `gateItems`에 번호만 남긴다. 닫힌 게이트에 쓴 항목도 뺀다. 빼는 기준은 Orca 응답의 봇 id로 게이트에 기록된 항목 번호뿐이다. 질문의 바인딩 줄(`gestalt/orca-item/v1`로 시작하는 JSON 배열)은 승인 질문과 `gate list`에 그대로 보여서 다른 항목에 복사해 붙일 수 있으므로 근거로 쓰지 않는다. 그래서 승인 질문 항목은 게이트가 아직 번호를 기록하지 않았으면 `items`에 그대로 나온다. Orca 응답에 봇 id가 없을 때도 모든 항목이 `items`에 나온다. 마지막 활동에서 60분이 지난 항목은 `stale`이 true다. 처음 알릴 때 이미 `stale`이면 '오래 대기'를 붙여 한 번만 알리고 알린 뒤에 `stale`로 바뀐 항목만 한 번 더 알린다. 게이트를 가리는 데는 상태 파일에 남은 게이트만 쓴다. 보관으로 옮긴 주문의 게이트에 쓴 항목은 Orca에서 아직 Needs you면 `items`에 다시 나온다.

봇 채팅이 아니거나 Orca CLI가 없거나 호출이 실패하면 `skipped`(`not-bot-chat`, `no-orca`, `orca-failed`)를 싣고 종료 코드 0으로 끝나 감시를 막지 않는다. `orca-failed`의 `detail`에는 Orca 종료 코드와 stderr 첫 줄이 붙는다. 이 명령은 읽기만 하고 운영권을 묻지 않는다. tick 안에 넣지 않은 건 Orca 호출이 길어지면 tick 잠금도 그만큼 길어져서다. 플러그인 호스트 API의 `agents.list`와 `agent.status.changed`는 터미널 pane만 다루고 봇은 채팅으로 돌아서 이 경로로는 Needs you를 감지하지 못한다.

#### 정기 자동화와 운영권을 함께 인계

운영자 터미널에서 `orca bot chats --bot <봇> --json`, `orca automations list --json`, `orca automations show <자동화-ID> --json`으로 두 채팅과 기존 정기 자동화를 찾는다. 새 채팅이 인계 메모를 받았는지 확인한 뒤 기존 채팅의 마지막 tick과 후속 작업을 마친다. 다음 명령에 정기 점검의 기존 ID를 지정하고 미리보기에 나온 현재 책임 채팅, 자동화 대상, 주기와 다음 실행을 확인한다.

```sh
gestalt conductor bot handoff --bot Conductor --from-chat <기존-ID> --chat <새-ID> \
  --automation <자동화-ID> --request <고유-요청-ID>
```

인계하려면 같은 명령에 미리보기의 `--approve <승인값>`을 한 번 붙인다. 승인은 상태 저장소, 운영권 리비전, 두 채팅, 자동화 ID와 설정에 묶인다. 다른 저장소나 설정이면 새 미리보기가 필요하다. 완료 결과에 책임 채팅과 자동화 대상, Orca가 보고한 다음 정기 실행 시각이 나온다. 실제 예약 실행은 예정 시각 이후 `orca automations runs --id <자동화-ID> --json`에서 확인한다. `--json` 출력과 `gestalt conductor status --json`의 `conductor.botHandoff`에서 같은 요청을 추적할 수 있다.

- Orca 1.4.269의 공개 CLI는 명시적으로 채팅 ID가 지정된 활성 봇 일정에 `orca automations edit <자동화-ID> --runs-in chat:<새-ID>`를 지원한다. 이 명령은 같은 ID와 실행 이력을 보존한다. 설정은 `show`로 변경 전후를 대조한다. 기존 자동화를 조회하고 편집할 수 있는 해당 로컬 Orca의 운영자 권한이 필요하다. 설치된 플러그인 호스트 API의 `automation.update`는 대상 채팅 변경을 지원하지 않아 운영자 터미널에서 인계한다.
- 진행 중인 요청은 기존 운영 채팅에 책임을 둔다. Orca 쪽만 이동한 상태라면 다음 정기 실행이 새 채팅에서 tick을 시도해도 완료 전에는 거절된다. 현재 책임 채팅에서 수동 점검을 이어간다. 결과에 나온 재개 단계를 확인한 뒤 같은 요청 ID와 승인값으로 다시 실행한다. 먼저 옮겨진 자동화를 이어받을 때도 운영권을 기록하기 직전에 새 채팅이 열려 있는지 다시 확인한다.
- Orca 호출 전에 중단되면 같은 요청과 승인값으로 이어간다. `--cancel`은 자동화 일정과 기존 책임 채팅을 번갈아 조회한다. 조회한 대상이나 설정이 달라지거나 책임 채팅 수신을 확인할 수 없으면 취소를 보류한다. 정상 결과의 `cancelScope: gestalt`는 로컬 요청 취소를 뜻한다. `orcaVerification: observed`는 Orca 일정과 채팅을 각각 관찰했다는 뜻이다. 외부 상태의 일치는 각 조회 시점에 확인한 범위까지만 보장한다.
- 첫 인계의 공유 예약은 저장소, 요청 ID, 승인 스냅샷을 대조한 뒤 해당 요청의 해제 기록으로 옮긴다. 이 이동 후 로컬 취소 기록을 저장하기 전에 프로세스가 종료되면 같은 승인값으로 `--cancel`을 다시 실행한다. 해제 기록에도 같은 대조를 적용한다. 기록이 다르면 취소를 보류하고 현재 예약과 운영권을 보존한다. 일치하면 로컬 요청만 정리하므로 그사이 다른 저장소가 예약이나 인계를 끝냈어도 그 저장소의 예약과 Orca 일정은 보존된다. Orca 상태를 새로 조회하지 않은 복구는 `orcaVerification: not-checked`로 표시한다. 복구 뒤 기존 운영권 해제나 새 인계를 진행할 수 있다.
- 취소 대기 기록만 있고 그 요청의 공유 예약과 해제 기록이 모두 없으면 수동 확인이 필요하다. 공개 버전 0.160.0과 0.160.1은 취소 대기 기록을 만들지 않는다. 해제 기록 없이 예약을 삭제하던 개발 빌드의 기록은 자동으로 복구할 수 없다. 운영자에게 요청 ID, 결과에 표시된 책임 채팅과 운영권 리비전, 현재 Orca 일정 ID와 대상을 함께 전달한다. 해당 요청의 정상 해제 기록을 백업에서 확인해 복원했다면 원래 승인으로 취소를 재시도할 수 있다.
- 호출을 시작한 뒤 이 편집의 Orca 응답을 받지 못하면 `reconcile-edit` 상태에 남는다. 다른 편집이나 늦게 반영된 편집이 같은 대상을 가리킬 수 있다. 응답을 확인할 때까지 운영권 이전, 재편집, 취소 확정은 보류된다. `automations show`는 현재 설정, `automations runs`는 일정 실행 이력을 조회한다. Orca 1.4.269의 공개 명령과 플러그인 API에는 설정 편집의 잃어버린 응답을 회수할 조회가 없다. Gestalt 편집 시도 ID는 로컬 기록을 찾을 때 쓴다.
- 응답이 계속 없으면 Orca 운영자와 [Orca 공식 지원 채널](https://github.com/stablyai/orca#community--support)에 조사에 필요한 정보를 전달한다. Orca 버전, 자동화 ID, 요청 ID, 편집 시도 ID, 요청 UTC 시각, 현재 책임 채팅과 조회된 자동화 대상이 필요하다. 요청 시각은 `conductor status --json`의 `botHandoff.editDispatchedAt`에 실린다.
- Orca 응답이 확인된 요청을 복구하려면 수동 변경 전에 승인 명령에 `--cancel`을 붙여 현재 상태를 확인한다. 자동화가 새 채팅에 있고 기존 채팅이 메일을 받을 수 있으면 운영자 터미널에서 `orca automations edit <자동화-ID> --runs-in chat:<기존-ID>`를 실행한다. `show`로 대상과 설정이 돌아왔는지 확인한 뒤 같은 `--cancel` 명령으로 취소를 확정한다.
- 같은 OS 계정에서 로컬 Orca를 쓰는 저장소들은 사용자 홈의 `.gestalt/orca-handoffs`에서 자동화별 잠금과 담당 저장소 기록을 공유한다. 다른 저장소가 먼저 맡은 자동화라면 `coordinate` 단계에 저장소 경로와 요청 ID가 나온다. 해당 저장소의 요청을 이어서 처리한다. 첫 인계를 취소하면 담당 기록도 비워진다.
- 대상 없는 홈 채팅 설정, 새 대화에서 실행되는 자동화, 닫힌 대상, 일시 중지 또는 편집 권한이 없는 경우에는 Orca에서 해당 조건을 확인한다. 공유 잠금은 Gestalt 인계 명령을 조정한다. Orca CLI의 채팅과 일정 조회는 각각의 응답 시점만 확인할 수 있다. Orca 화면과 별도 CLI에서 한 변경은 이 잠금의 보호 범위 밖에 있다.

#### 봇 채팅에서 게이트 승인

봇 채팅에서 승인을 받아 닫는 게이트는 머지 승인(`merge`), 파일 중첩(`file-overlap`), 리뷰 수동 전환(`review-manual-switch`), 배포 요청(`deploy-request`), 슬랙 게시(`slack-post`) 다섯이다. 승인과 거절이 워커에 주는 뜻은 패널이나 `gate resolve`로 닫을 때와 같다. 배포 요청은 [운영 채팅의 배포 요청](./jira-deploy.md#운영-채팅의-배포-요청)에서 따로 다룬다. 처리 절차가 없는 게이트(`no-procedure`)와 인터뷰 질문(`interview`)은 승인이 아니라 Orca 항목 답으로 닫고 [처리 절차가 없는 게이트와 인터뷰 질문의 항목 답](#처리-절차가-없는-게이트와-인터뷰-질문의-항목-답)에서 다룬다. 운영 배포 결정과 레포를 알 수 없는 게이트(주문 없이 쓴 슬랙 게시는 빼고)는 운영자 터미널이나 패널에서 처리한다. 봇이 못 닫는 게이트나 없는 게이트를 `bot gate`, `bot decide`, `chat-offer`로 부르면 이 구분(승인을 받아 닫는 다섯, 항목 답으로 닫는 둘, 그 밖은 터미널이나 패널)을 한 줄로 알려 주고 거절한다.

슬랙 게시 게이트는 `bot gate`가 초안 본문을 `draft`에 실어 준다. `draft.channel`과 `draft.threadTs`가 올릴 자리이고 `draft.text`가 본문이다. 4000자를 넘으면 앞부분만 싣고 `truncated: true`와 초안 파일 경로(`file`)를 붙인다. 승인하면 잘린 뒷부분까지 올라가므로 봇과 `bot reattach`는 맥락 글의 본문 앞에 잘렸다는 안내와 초안 파일 경로를 싣고 본문 뒤에 `(이하 생략)`을 붙인다. 초안 파일이 없거나 게이트를 열 때 기록한 해시와 다르면 `text` 없이 `changed: true`만 싣는다. 봇은 Needs you 항목의 맥락 글에 이 본문을 그대로 넣고 승인과 거절 버튼으로 질문을 단다. `changed`면 본문을 보여 주지 말고 초안이 바뀌었다고만 알린다. 이때 승인해도 다음 tick은 바뀐 본문을 올리지 않고 그 본문으로 새 게이트를 연다. 주문 없이 쓴 슬랙 게시 게이트는 맞춰 볼 레포가 없어 기본 정책(`defaultApprovalPolicy`)을 따른다. `trusted-chat`이면 버튼이나 한 줄 답으로 닫고 `signed`면 기본 키(`"*"`) 아래 등록한 승인자의 서명 두 줄 답으로 닫는다. 기본 키에 승인자가 없으면 레포가 있는 게이트처럼 승인자가 준비되지 않은 것으로 본다(`approverReady: false`). 이때 `bot gate` 응답의 `repo`는 `null`이다. 주문으로 열렸는데 주문 기록이 사라져 레포를 모르는 슬랙 게시는 이전처럼 터미널로 넘긴다.

`bot gate`는 응답에 지금 정책과 환경에서 실제로 게이트를 닫는 채널 하나를 `channel`로 싣는다. `kind`는 `orca-item`(공식 Orca 증빙이 있어 Needs you 버튼으로 답함), `trusted-chat`(Orca 항목의 버튼이나 한 줄 답, 항목에 답하기 어려우면 대체 경로로 운영 채팅에 `<ID> 승인해줘`), `signed`(Orca 항목에 서명 두 줄 답), `item-answer`(처리 절차가 없는 게이트와 인터뷰 질문에서 항목 버튼이나 직접 쓴 답), `signed-answer`(같은 답 게이트에서 첫 줄은 답, 마지막 줄은 서명인 항목 답), `terminal`(운영자 터미널), `unavailable`(PR이 걸린 게이트인데 GitHub를 못 읽어 지금은 승인을 받을 수 없음) 중 하나이고 `instruction`이 사용자에게 전할 문장이다. `itemApproval`은 Orca 항목의 버튼이나 한 줄 답이 승인으로 받아들여지는지이며 `orca-item`과 `trusted-chat`, `item-answer`에서 `true`다. `signed-answer`는 서명 줄이 있어야 받으므로 `false`다. 봇은 이 채널 하나만 처음부터 안내한다. `chat-offer` 출력에도 같은 꼴의 `channel`이 실린다. `channel`과 `approvalPolicy`가 다르게 읽히면 `channel`을 따른다.

`gestalt conductor bot gate <게이트-ID>`는 게이트 유형, 레포, 사유와 refs, 승인과 거절에 서명할 문자열(`messages`), Orca 항목 질문에 실을 줄(`orcaItem.binding`)을 반환한다. 머지 게이트면 PR 주소와 GitHub에서 확인한 HEAD, 검사 결과도 싣는다. 승인자는 본인 기기에서 해당 문자열에 서명한다.

```sh
gestalt conductor bot decide <게이트-ID> --decision approved --signer <승인자-ID> --signature <base64>
```

상태 저장소의 `bot-policy.json`에 레포별 Ed25519 공개키를 PEM SPKI 형식으로 등록한다. 머지 승인자는 `mergeApprovers`, 그 밖의 게이트(파일 중첩, 리뷰 수동 전환, 슬랙 게시, 처리 절차가 없는 게이트, 인터뷰 질문) 승인자는 `gateApprovers`에 둔다. 두 칸의 모양은 같다. 레포 키는 소문자 `owner/name`이고 주문 없이 쓴 슬랙 게시처럼 레포가 없는 게이트의 승인자는 기본 키 `"*"` 아래에 둔다. 개인키는 승인자가 보관한다. OpenSSL 3에서 `openssl genpkey -algorithm Ed25519 -out approver.key`와 `openssl pkey -in approver.key -pubout`으로 키를 만들 수 있다. 승인 또는 거절에 해당하는 문자열을 개행 없이 파일에 저장해 서명한다.

```sh
jq -jr .messages.approved gate.json > decision.txt
openssl pkeyutl -sign -rawin -inkey approver.key -in decision.txt | openssl base64 -A
```

거절할 때는 `messages.rejected`와 `--decision rejected`를 사용한다. 머지 문자열은 이전과 같은 `gestalt/merge-approval/v1`이다. 파일 중첩은 `gestalt/gate-approval/v1`을 사용한다. 재리뷰의 `gestalt/review-approval/v1`에는 게이트와 레포 외에 승인자가 본 PR, HEAD와 base 브랜치가 들어간다. 세 값 중 하나가 달라졌으면 다시 조회해 새 문자열에 서명한다. 게이트 내용이나 PR HEAD가 바뀌면 새 문자열에 서명한다. 머지는 잠금을 잡은 뒤 GitHub HEAD를 한 번 더 읽어 서명한 HEAD와 다르면 닫지 않는다. 승인된 HEAD는 워커에게 전달된다. 패널에서 먼저 처리했거나 답을 다시 보냈으면 이미 기록된 결정을 보여 준다. 접수 응답과 이후 `bot gate` 조회에는 결정 ID(`decisionId`), 접수 시각(`receivedAt`), 게이트 반영(`gateApplication`, `appliedAt`), 전달 ID(`deliveryId`)와 다음 조치가 표시된다. 접수와 게이트 반영은 한 기록으로 남는다. 기존 머지 게이트의 서명 문자열은 그대로 둔다. 머지와 재리뷰는 서명을 접수할 때 확인한 HEAD와 base 브랜치를 전달 전에 다시 대조한다. 파일 중첩은 두 워크트리에서 전체 겹침을 다시 읽고 달라졌으면 현재 범위로 다시 묻는다. 접수 뒤 재리뷰 범위가 바뀌면 PR 감시에서 올린 주문 없는 게이트에도 현재 HEAD와 base로 새 질문을 낸다. 새 질문을 기록할 때 기존 결정의 효력도 끝난다. PR 범위가 원래대로 돌아와도 새 질문에 서명해야 한다.

| 전달 상태                | 다음 조치                                                                                                               |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| `pending`, `failed`      | 다음 tick이 같은 결정으로 대상 확인과 전달을 다시 시도한다                                                              |
| `unknown`                | Orca 응답을 잃었으면 다음 tick이 같은 전달 ID로 결과를 확인한다. 워커가 종료됐으면 워커 보고와 대조한다                 |
| `host-action`            | 호스트 워커는 `worker decision`으로 결정과 처리 기록을 조회한다. 처리 결과를 확인했으면 `--report <결과-참조>`를 붙인다 |
| `superseded`             | 달라진 범위를 확인하고 새 결정을 접수한다                                                                               |
| `delivered`, `no-worker` | 전달이 끝났거나 받을 워커가 없다. 전달 성공만으로 워커 작업을 확인할 수는 없다                                          |

호스트 워커가 조회한 시각은 `hostOfferedAt`에 남는다. 응답을 잃으면 같은 전달 ID로 다시 조회한다. 이미 실행한 작업이 있는지 결과를 대조한 뒤 이어서 처리한다. `processing: reported`는 워커가 결과 참조를 남겼다는 뜻이다. Orca의 전달 응답만 있으면 작업 결과는 `unknown`이다. 전달 결과 확인을 기다리는 동안 워커 정리를 보류한다.

`itemReport`는 판단, 접수 시각, 전달 상태와 다음 조치를 사람이 읽을 수 있게 적은 글이다.

##### 승인자가 등록되지 않았을 때

`bot gate`는 응답에 `approverReady`를 싣는다. 상태 저장소에 `bot-policy.json`이 없거나, 레포가 `mergeApprovers`와 `gateApprovers` 어디에도 없거나, 다른 유형 칸에만 있으면 `false`다. 정책 파일을 JSON으로 읽지 못해도 `false`다. 승인자는 쓸 수 있는 값만 센다. Ed25519 공개키 PEM 문자열만 센다. 이전 설정의 `webauthn` 객체는 무시하고 함께 등록된 Ed25519 승인자와 다른 정책은 그대로 사용한다. 지원되는 공개키가 없는 레포는 승인자가 없는 것으로 본다. 서명 정책 레포면 이때 서명 문자열(`messages`)과 `orcaItem`을 싣지 않고 이유(`approverGap`: `no-policy`, `unreadable`, `no-repo`, `no-type-approvers`)와 안내 문장(`guidance`), 운영자 터미널에서 닫을 명령(`terminal.approved`, `terminal.rejected`)을 준다. 봇은 서명을 요청하지 않고 `guidance`를 그대로 전한다. 이 자리는 승인자 키가 없어 생기는 일이라 항목 답으로는 풀 수 없다. 대신 `itemNotice`에 이유(`reason`)와 승인자 키를 만드는 명령(`register`), 공개키 PEM을 넣을 자리(`policyPath`)를 실어 준다. 봇은 게이트마다 Orca 항목을 만들어 맥락 글에 이 안내를 싣고 질문(`--ask`)과 선택지는 달지 않는다. 운영자는 승인자를 등록하고 다시 `bot gate`를 읽거나 터미널 명령으로 닫는다. 정책 파일을 읽지 못한 경우(`unreadable`)는 등록으로 풀리지 않아 `itemNotice`를 싣지 않는다. 승인자를 등록하는 CLI는 따로 없다. 서명 정책 자체를 바꾸는 일이라 운영자가 정책 파일을 직접 고친다. `bot gate`가 이 안내를 주는 건 서명 정책(`signed`) 레포뿐이다. 운영 채팅 문구로 승인하는 레포(`trusted-chat`)에서 `approverReady`는 서명 경로를 함께 쓸 수 있는지만 뜻한다. `false`여도 터미널 명령을 싣지 않고 채팅 승인 절차를 안내한다. 서명 문자열은 빠지지만 항목 한 줄 답에 쓸 `orcaItem`은 싣는다. 정책 파일이 없어도 기본값이 채팅 문구 승인이라 같은 안내를 준다. 정책 파일이 깨졌으면 기본값으로 채팅 승인을 열지 않고 `unreadable` 터미널 안내를 준다. PR이 걸린 게이트인데 GitHub를 못 읽으면 채팅 승인 레포의 `bot gate`는 `orcaItem`과 `messages`, `evidence`를 빼고 `channel.kind`를 `unavailable`로, `evidenceError`에 이유를 싣는다. 이때는 `chat-offer`와 항목 답도 같은 조회에 막히므로 봇은 이유만 알리고 다음 tick 뒤 `bot gate`를 다시 읽는다. 서명 정책 레포는 HEAD 없이 서명 문자열을 만들 수 없어 `bot gate`가 오류로 끝난다.

```text
acme/app 레포에는 파일 겹침 게이트를 닫을 승인자가 등록되지 않았어요. 터미널에서 `gestalt conductor gate resolve <게이트-ID> --approve`(거절은 --reject)로 닫아 주세요. 서명 승인자는 bot-policy.json의 gateApprovers에 레포별 Ed25519 공개키 PEM으로 등록해 주세요
```

서명 정책 레포에서는 `bot decide`와 `bot item-decide`도 GitHub를 읽거나 서명을 확인하기 전에 같은 문장으로 멈추고 게이트를 열어 둔다. 채팅 승인 레포의 `item-decide`는 승인자가 없어도 한 줄 답과 버튼 답을 받는다. 서명 두 줄 답만 승인자가 있어야 한다. 등록된 승인자가 있는데 다른 ID로 서명했으면 이전처럼 권한이 없는 서명자로 거절한다. `conductor status`는 레포마다 승인 정책과 머지, 게이트 승인자가 몇 명인지 보여 준다. 채팅 문구로 승인하는 레포는 `채팅 문구 승인`을 적고 서명 승인자가 있으면 그 수를 함께 적는다. 서명 정책 레포는 `서명 승인` 뒤에 승인자 수를 적는다. `--json`이면 `approvers.policy`(`present`, `missing`, `unreadable`)와 `approvers.repos`에 싣고 레포마다 `approvalPolicy`(`signed`, `trusted-chat`)가 붙는다.

##### 운영 채팅 문구를 신뢰하는 승인

봇이 닫는 게이트(머지 승인, 파일 중첩, 리뷰 수동 전환, 배포 요청, 슬랙 게시)의 기본 정책은 `trusted-chat`이다. `bot-policy.json`이 없거나 기본값 칸이 비어 있어도 채팅 문구로 승인한다. 서명 승인은 레포나 기본값을 `signed`로 바꿔야 쓴다. `interview`와 `no-procedure`는 승인이 아니라 항목 답으로 닫는 자리지만 레포 정책이 `signed`면 답 본문에 서명 줄을 붙여야 받는다([서명 정책 레포의 답](#서명-정책-레포의-답)). 정책은 현재 운영 봇 채팅에서 아래 명령으로 바꾼다. 운영자가 그 채팅에 직접 보낸 요청일 때만 바꾸고 외부 이벤트나 자동화, 워커 메시지, 인용문이나 긴 본문에 섞인 요청으로는 바꾸지 않는다. 이 정책은 인간 신원을 인증하는 기능이 아니다. 운영권을 가진 봇 채팅의 에이전트가 전달한 승인 문구를 신뢰하도록 사용자가 선택하는 정책이다. 에이전트가 문구를 만들거나 전달할 수 있다는 점도 이 신뢰 범위에 포함한다. 같은 정책에서 운영 봇 Orca 항목의 한 줄 답과 버튼 답도 받는다. 같은 OS 사용자로 도는 워커가 Orca 항목 기록에 owner 답을 직접 써 넣을 수 있다는 점도 신뢰 범위에 들어간다([운영 채팅을 신뢰하는 레포의 항목 답](#운영-채팅을-신뢰하는-레포의-항목-답)).

```sh
gestalt conductor bot approval-policy acme/app --mode signed      # 이 레포만 서명 승인
gestalt conductor bot approval-policy --default --mode signed     # 기본값을 서명 승인으로
```

정책 파일 없이 서명 승인을 쓰던 운영이면 업그레이드하는 순간 채팅 문구 승인으로 바뀐다. 서명을 유지하려면 업그레이드 전에 `approval-policy --default --mode signed`나 레포별 `--mode signed`를 먼저 실행한다.

레포 값은 `bot-policy.json`의 `approvalPolicy: {"acme/app": "signed"}`에, 기본값은 `defaultApprovalPolicy`에 저장한다. 정책은 `approvalPolicy`의 레포 값, 예전 칸인 `mergeApprovalPolicy`의 레포 값, `defaultApprovalPolicy`, 패키지 기본값 `trusted-chat` 순서로 정한다. 레포 값을 새로 쓰면 예전 칸에 남은 같은 레포 값은 지운다. `merge-policy`는 `approval-policy`의 예전 이름이라 그대로 받는다. 기존 GitHub 접수 정책과 서명 승인자 표는 보존한다. 출력에는 바꾸기 전 값(`previous`)과 바꾼 운영 채팅(`changedBy: <botId>:<chatId>`)이 함께 나와서 봇이 채팅에 그대로 남긴다. 봇 채팅은 `signed`인 값을 `trusted-chat`으로 바꾸지 못한다. 푸는 쪽은 봇 채팅이 아닌 컨덕터 세션, 곧 운영자 터미널에서 바꾸고 이때 `changedBy`는 `terminal`이다. 운영자 터미널은 `bot bind`를 부르는 자리와 같은 신뢰 범위다. `--mode signed`로 바꾸면 준비해 둔 채팅 승인도 거절한다. 잘못된 정책 값은 오류로 알린다. 봇 채팅과 운영자 터미널은 `ORCA_AGENT_SESSION_ID`와 `ORCA_AGENT_SESSION_TOOL_TOKEN`이 있는지로만 가른다. 봇 채팅의 에이전트가 이 두 환경 변수를 지우고 부르면 터미널로 보여 정책을 풀 수 있다. 그래서 이 구분은 실수를 막는 장치이고 같은 OS 사용자로 도는 적대적인 호출자를 막는 경계는 아니다. `bot bind`와 `bot release`, `bot handoff`, `gate resolve`도 같은 판별을 쓴다. 경계로 삼으려면 터미널 판별을 환경 변수가 아닌 다른 수단으로 바꾸는 일을 따로 정해야 한다. `bot gate`와 `conductor status`는 운영 채팅을 신뢰하는 정책인지 표시하며 서명 승인자가 없다는 이유로 터미널 승인을 요구하지 않는다. `bot gate`는 항목 질문에 실을 `orcaItem`(binding과 `승인`, `거절` 선택지)을 GitHub를 못 읽은 때를 빼고 준다. 서명 승인자가 등록된 레포라면 서명 문자열도 함께 줘서 기존 서명 경로를 그대로 쓸 수 있다.

먼저 열린 게이트를 사용자에게 안내할 때 대상을 고정한다. 머지 승인과 PR이 연결된 리뷰 수동 전환은 PR과 HEAD까지 고정한다. 머지 승인은 draft가 아닌 열린 PR, 리뷰 수동 전환은 연결된 PR이 열려 있어야 안내한다. 파일 중첩과 PR이 연결되지 않은 리뷰 수동 전환은 PR 없이 게이트 내용과 담당 워커만 고정한다. 운영 봇은 이때 같은 채팅의 Orca 항목을 반드시 함께 연결한다. 이 게이트에 연결된 항목이 없으면 `orca bot item add`로 먼저 만든다(순서는 [Orca 항목 답으로 게이트 승인](#orca-항목-답으로-게이트-승인)).

```sh
gestalt conductor bot chat-offer <게이트-ID> --item 42
```

출력의 게이트 유형(`type`)과 사용할 ID(`commands`)를 사용자에게 보여 준다. `--item`으로 항목을 연결했으면 출력에 그 항목 번호와 질문 재료(`orcaItem.item`, `binding`, `options`)가 실린다. 봇은 이 재료로 그 항목에 Needs you 질문을 단다. 운영자에게는 항목의 버튼이나 한 줄 답을 먼저 안내하고 채팅 문구는 대체 경로로 뒤에 알린다. 항목 없이 안내하면 출력에 `itemHint`가 실린다. 항목을 만들고 `--refresh --item <번호>`로 다시 연결하라는 문장이다. binding은 안내 때 고정한 HEAD와 base, 승인 대상 해시로 만든다. PR이 걸린 게이트면 PR 전체 URL과 HEAD도 함께 보여 주고 PR이 없는 게이트면 사유(`reason`)와 관련 항목(`refs`)으로 무엇을 승인하는지 보여 준다. 예전에 닫힌 게이트와 겹치는 주문 ID나 항목 번호는 이 게이트 하나로 좁혀지지 않으므로 목록에서 빠지고 게이트 ID만 남는다. 사용자는 **`<ID> 승인해줘`** 한 줄만 입력한다. ID는 Orca 항목 번호, 컨덕터 주문 ID, 게이트 ID 중 하나이며 별도 접두어나 확인코드는 없다. 운영 봇은 직접 받은 메시지 전체를 다음 명령에 넘긴다.

```sh
gestalt conductor bot chat-decide --message "42 승인해줘"
```

ID는 세 종류를 동시에 정확히 조회한다. 한 게이트로 좁혀지면 승인하고 여러 후보면 후보마다 PR과 게이트 ID를 보여 주며 다시 묻는다. 바로 다시 보낼 문구(`command: <게이트-ID> 승인해줘`)는 이 채팅에서 안내했고 안내 뒤 대상이 그대로인 열린 후보에만 붙는다. `command`가 없는 후보에는 `reason`이 붙고 `pr`에는 지금 연결된 PR이 실린다. 닫혔거나 `reason`이 `unavailable`인 후보는 연결된 PR을 확인하지 않아 `pr`이 없다. 이 채팅에서 한 옛 안내의 PR은 `pr`과 다르거나 `pr`이 없을 때만 `offeredPr`로 따로 준다. `reason`이 `no-offer`면 이 채팅에서 안내한 적이 없으니 `chat-offer`로 안내한다. `stale`(안내 뒤 PR HEAD나 base, 게이트 범위, 워커가 바뀜)과 `other-chat`(인계 전 채팅에서 안내함)은 변경을 확인하고 `chat-offer --refresh`로 다시 안내한다. `policy-off`는 그 레포가 서명 승인을 쓰도록 설정된 경우라 `bot gate`를 다시 읽어 응답의 `channel` 하나로 안내한다. `unavailable`은 레포를 알 수 없거나 PR이 연결되지 않았거나 PR이 주문 레포와 다른 경우라 주문의 레포와 PR 연결을 확인한다. 후보들의 이유가 하나로 모이면 `guidance`가 그 할 일을 알려 주고 서로 다르면 후보의 `reason`을 보고 하나를 고르라고 한다. 열린 후보를 안내하거나 다시 안내할 때는 사용자가 고른 게이트 하나만 안내하고 새 승인을 받는다. 닫힌 후보(`closed`)만 남았으면 후보마다 결정 상태를 확인하라고 한다. 접두어 검색이나 열린 후보 우선 선택은 하지 않는다. 없는 ID는 상태를 안내하고 이미 종료한 게이트는 기존 결정과 전달 상태를 돌려준다. 같은 승인 재요청은 결정과 전달 ID를 새로 만들지 않는다. 이 경로로 승인할 수 있는 것은 봇이 승인을 받아 닫는 게이트(`BOT_GATE_TYPES`)다. 채팅 문구로는 승인만 한다. 거절은 Orca 항목의 한 줄 답이나 버튼, 기존 서명, 터미널 경로를 쓴다. 파일 중첩 게이트를 승인하면 겹친 채로 진행한다.

안내는 상태 로그에 저장하므로 재시작해도 같은 대상에 결속된다. `bot gate`와 `status` 조회는 안내를 갱신하지 않는다. `chat-offer`를 다시 실행해도 기존 안내를 반환한다. PR HEAD나 base, 게이트 범위, 담당 워커가 바뀌면 옛 안내로 승인할 수 없다. 게이트 범위는 게이트 ID와 유형, 연 시각, 레포, 주문 범위, 연결된 PR, payload의 범위 값(파일 중첩 상대와 파일 목록 해시 등)이다. 워커가 같은 승인을 다시 요청하면서 검증 보고만 갱신해 게이트 사유나 refs가 바뀐 건 대상 변경이 아니라서 안내가 그대로 유효하다. 결정한 뒤 전달을 기다리는 동안 같은 주문의 같은 유형 승인 요청이 다시 오면 문구가 달라도 새 게이트를 열지 않고 기다리는 결정을 돌려준다. 이때 들어온 보고는 게이트 사유를 안 바꾸고 `latestReport`로 따로 남긴다. HEAD나 base, 워커가 바뀌었으면 전달 직전 확인에서 전달을 막고 이유와 함께 새 게이트 하나를 여는데, 새 게이트의 사유와 refs는 이 최신 보고에서 가져온다. PR이 없는 게이트(파일 중첩, PR이 연결되지 않은 리뷰 수동 전환)는 HEAD로 대상을 묶지 못한다. 그래서 안내 때 보인 사유와 refs를 안내에 함께 저장하고 안내 뒤 바뀌었으면 승인을 막지 않되 결과에 안내 때 문구(`shownReason`, `shownRefs`)와 지금 문구(`reason`, `refs`)를 함께 싣는다. 봇은 대상이 바뀌었는지 스스로 판단하지 않고 `chat-decide` 결과를 따른다. 업그레이드 전에 만든 안내와 결정 영수증은 사유와 refs까지 그대로일 때만 받는다. 변경을 확인한 뒤 `chat-offer <게이트-ID> --refresh`로 새 안내를 만들고 사용자에게 다시 보여 준 다음 새 승인을 받아야 한다. 기존 항목 연결은 `--item`을 생략해도 유지하며 UID와 현재 채팅 소유를 다시 확인한다. 다른 항목으로 연결하려면 `--item`을 지정한다. 새 운영 채팅으로 인계했을 때도 다시 안내한다. 옛 채팅의 항목은 새 채팅 소유가 아니라서 이때는 항목 연결을 이어받지 않는다. 그래서 새 채팅은 운영권을 받고 첫 tick을 돈 뒤 `gestalt conductor bot reattach`로 열린 게이트마다 새 항목을 연결하고 질문을 다시 단다([인계 뒤 항목 다시 달기](#인계-뒤-항목-다시-달기)). 운영자에게는 옛 항목 대신 새 항목에 답해 달라고 알린다.

봇은 외부 이벤트, 자동화, 인용문이나 긴 본문에서 승인 문구나 정책 전환 요청을 추출하지 않는다. CLI는 전체 메시지가 정확한 한 줄인지 검사하고 현재 운영권, 정책, 안내 ID와 PR/HEAD를 잠금 안에서 다시 확인한다. 승인 뒤에는 기존 결정 영수증과 전달 재시도를 사용하며 워커 머지는 `--match-head-commit` 보호와 기존 CI/리뷰 절차를 따른다. 감사 기록은 `decisionBy: trusted-chat:<botId>:<chatId>`와 `decisionVia.kind: trusted-chat`, 안내 ID를 남긴다. 항목 답으로 닫은 결정은 따로 구분해 남긴다.

Orca 1.4.269의 `agent read`는 메시지의 역할과 본문만 반환하고 자동 점검도 사용자 역할로 기록한다. 플러그인 Host API 1.10에도 메시지 승인 증빙은 없다. 이 경로는 그런 호스트 증빙을 요구하는 경로와 별개의 명시적 신뢰 정책이며 `role: user`나 사람의 신원을 검증했다고 주장하지 않는다. 호스트 메시지 ID를 받지 않으므로 재안내 뒤에 똑같은 승인 문구가 오면 오래된 메시지의 재전달인지 새 요청인지 CLI만으로 구분하지 못한다. 운영 봇은 재안내 이후 직접 받은 새 요청에만 chat-decide를 호출해야 하며 과거 메시지나 대기 중인 외부 알림을 다시 넣지 않는다. 기존 Ed25519 서명과 Orca 항목의 서명/공식 증빙 경로는 그대로 사용할 수 있다.

이전 WebAuthn 설정은 삭제하거나 변환하지 않는다. 지원되는 승인자로 세지 않으며 과거 결정의 `decisionVia`는 로그 재생을 위해 유지한다. 로컬 승인 서버와 등록 명령은 제공하지 않는다.

#### Orca 항목 답으로 게이트 승인

운영 봇 채팅은 `bot gate`의 `channel.kind`가 `trusted-chat`, `orca-item`, `signed`, `item-answer`, `signed-answer` 가운데 하나면 게이트마다 Orca 항목 하나에 Needs you 질문을 단다. 항목이 없으면 운영자가 Needs you 목록에서 게이트를 못 보고 채팅 문구 경로만 남아서 이 단계는 필수다. `unavailable`에서는 항목을 만들지 않는다. `terminal`은 `itemNotice`가 실렸을 때만 항목을 만들어 맥락 글에 등록 안내를 싣고 질문은 달지 않는다.

1. 항목을 정한다. 이 게이트에 이미 연결된 항목이 있으면 다시 쓴다. 단 `item-cleanup`의 `reused`에 실린 항목은 이미 닫혔으니 다시 쓰지 않고 새로 만든다. `trusted-chat`이면 `bot gate`의 `chatApproval`이 지금 채팅의 안내이고 `item`이 있을 때 그 번호다. PR이 걸린 게이트면 `orca bot item list --link <PR 전체 URL> --json`으로 이 채팅의 열린 항목이 그 PR을 이미 다루는지도 본다. 없으면 `orca bot item add --title "<제목>" --link <PR 전체 URL> --json`으로 만든다. PR이 없는 게이트는 `--link`를 뺀다.
2. `trusted-chat`이면 `gestalt conductor bot chat-offer <게이트-ID> --item <번호>`로 항목을 게이트에 연결한다. 이미 안내했는데 항목이 없거나 다른 항목이면 `--refresh`를 붙인다. 다른 채널(`orca-item`, `signed`, `item-answer`, `signed-answer`, `itemNotice`를 실은 `terminal`)은 `gestalt conductor bot item-attach <게이트-ID> --item <번호>`로 연결한다. `item-attach`는 채널을 보지 않고 봇이 닫는 게이트면 다 받는다. 연결해 둬야 게이트가 닫힌 뒤 [항목 정리](#닫힌-게이트의-항목-정리)가 이 항목을 찾는다.
3. 질문을 단다. 재료는 `trusted-chat`이면 `chat-offer` 출력의 `orcaItem`, 그 밖에는 `bot gate`의 `orcaItem`이다. 맥락 글에 사유와 근거를 싣고 서명 문자열(`messages`)이 있으면 함께 싣는다. `orcaItem.binding`은 맥락 글의 맨 끝 줄에 한 줄로 그대로 둔다. 질문 재료의 `orcaItem.bindingPlacement`에도 같은 안내가 실린다. Gestalt는 맥락 글의 마지막 비지 않은 줄만 binding으로 읽는다. 맥락 글 중간에는 워커가 쓴 사유와 초안 본문이 실려서 거기 심은 binding 꼴의 줄이 다른 게이트나 운영권 작업의 승인으로 쓰이지 않게 하려는 것이다. 워커 글에 `gestalt/orca-item/v1`이나 `gestalt/orca-ops/v1`이 든 줄은 앞에 `> `를 붙여 옮긴다. binding에 따옴표가 섞여 있어 맥락 글은 파일로 넘긴다.

```sh
orca bot item set <항목-번호> --status needs-you --comment-file <맥락 파일> --ask "<한 줄 질문>?" --option 승인 --option 거절
```

`--option`은 `orcaItem.buttonApproval.enabled`가 켜졌을 때만 `orcaItem.options` 그대로 단다. Orca에서 Needs you는 맥락 글(`--comment`) 하나에 질문(`--ask`, 140자 안의 한 줄이고 물음표로 끝남)과 선택지 버튼(`--option`)을 붙인 댓글이다. 버튼을 누르거나 직접 쓴 답은 일반 owner 댓글로 남고 항목은 In progress로 옮겨진다. 새 질문 묶음은 답하지 않은 이전 질문을 대신한다(Orca CLI `orca bot item set --help`, 2026-12-13 확인). binding은 맥락 글의 마지막 줄과 정확히 같아야 받으므로 앞뒤에 다른 글자를 붙이지 않는다. binding이 바뀌면 같은 항목에 질문을 다시 단다. 운영 채팅을 신뢰하는 레포(`trusted-chat`)는 GitHub를 읽었으면 선택지가 켜져 있고 운영자는 버튼이나 `승인`, `거절` 한 줄로 답한다. 서명 정책 레포(`signed`)에서는 공식 Orca 증빙이 없으면 항목에 두 줄로 서명 답을 단다.

```text
승인
서명 <승인자-ID> <base64>
```

Orca가 답을 알려 주면 봇은 메일에 적힌 항목 번호와 질문, 답 이벤트 ID로 아래 명령을 부른다.

```sh
gestalt conductor bot item-decide <게이트-ID> --item <항목-번호> --question <질문-이벤트> --answer <답-이벤트>
```

Gestalt는 봇이 옮겨 적은 말 대신 `orca bot item show`로 Orca가 저장한 항목을 직접 읽는다. 먼저 항목이 등록된 운영 봇과 채팅의 것인지 본다. 질문은 그 봇이 쓴 것이어야 하고 맥락 글의 마지막 줄이 지금 게이트의 `binding` 줄이어야 한다. 맥락 글은 질문 이벤트의 `data.ask.context`에서 읽고 `data.ask`가 없는 이벤트면 `data.text`에서 읽는다. Orca 1.4.324는 `data.text` 끝에 질문 문구와 선택지를 덧붙이므로 `data.ask`가 있으면 `data.text`에서 binding을 찾지 않는다. 질문 문구나 선택지에 적힌 binding은 받지 않는다. `data.ask`가 있는데 모양을 읽을 수 없으면 답을 받지 않고 오류로 알린다. 질문과 답 사이에 `data.ask`를 읽을 수 없는 댓글이 있으면 더 새 질문으로 센다. `binding` 줄에는 게이트 ID, 유형, 연 시각, 레포가 들어가고 머지면 PR과 HEAD, 재리뷰면 PR과 HEAD 및 base 브랜치, 그리고 승인 대상 해시가 들어간다. 답은 질문 뒤에 사람(`owner`)이 단 것이어야 하고 둘 사이에 더 새 게이트 질문이 없어야 한다. 승인 대상 해시는 주문 범위와 PR, 담당 워커(ID, 종류, 핸들), 게이트 payload의 범위 값으로 만든다. 질문을 단 뒤 담당 워커가 바뀌거나 파일 중첩 재보고로 payload가 바뀌면 binding이 달라져 이전 질문의 답은 받지 않는다. 그때는 `bot gate`가 주는 새 binding으로 질문을 다시 단다. 그다음 서명 두 줄 답이면 `bot decide`와 같은 승인자 서명 검사를, 채팅 승인 레포의 한 줄 답이면 아래 신뢰 정책을 거쳐 게이트를 닫고 항목, 질문, 답 이벤트를 `decisionSource`로 남긴다. 같은 답이 다시 오면 `alreadyResolved`와 `sameAnswer: true`로 기존 결정을 돌려준다. 다른 경로로 먼저 닫혔으면 `sameAnswer: false`다.

Orca 1.4.269의 공식 CLI에서 `bot item show`로 항목과 이벤트를 읽을 수 있다. 답 이벤트에는 `actor.kind: owner`와 질문을 가리키는 `data.answers`가 있다. 이 필드로는 승인자의 신원을 확인할 수 없다. 해당 버전의 항목 CLI와 응답 구현, 플러그인 호스트 API에서 승인 증빙 발행, 조회, 발행 키 확인 기능을 찾지 못했다. 서명 정책 레포에서 `bot gate`는 버튼 승인을 비활성으로 표시하고 그 이유를 `orcaItem.buttonApproval.diagnostic`에 싣는다. 이런 레포는 클릭만 한 답을 받으면 게이트를 열어 둔다. [Orca 1.4.269 항목 CLI](https://github.com/stablyai/orca/blob/v1.4.269/src/cli/specs/bot-items.ts), [Orca 1.4.269 항목 답 기록](https://github.com/stablyai/orca/blob/v1.4.269/src/main/bots/bot-items-owner.ts)

설치된 Orca 1.4.269의 소스와 실제 항목 기록을 대조한 결과는 아래와 같다(2026-11-26 확인).

- Needs you 선택지 버튼과 직접 쓴 답은 둘 다 `bots.items.owner.comment` 하나로 저장된다. 버튼은 선택지 이름을 `text`에 넣을 뿐이고 어느 선택지를 눌렀는지 따로 남지 않는다. 데스크톱 답에는 `requestId`가, 페어링한 폰 답에는 `actor.device`가 붙는다. 그래서 Gestalt는 버튼과 직접 답을 같은 규칙으로 읽는다. 한 줄 답은 `승인`, `거절`, `approved`, `rejected` 중 하나와 정확히 같아야 한다.
- `data.answers`는 클라이언트가 보낸 값이 아니다. 항목이 Needs you이고 마지막 질문을 봇이 썼을 때 Orca가 저장하면서 채운다. 한 줄 답은 `answers`가 그 질문 이벤트를 가리킬 때만 받는다. 항목 아무 데나 단 댓글이나 다른 질문에 단 답, 인용을 붙인 답은 받지 않는다. 서명 두 줄 답도 `answers`가 있으면 같은 질문일 때만 받는다. 이 검사는 다른 질문에 단 답을 거르는 확인일 뿐 승인 근거가 아니다.
- owner 이벤트를 쓰는 RPC는 에이전트 CLI 호출을 전송 계층의 호출자 구분으로 거절한다. 하지만 이벤트는 서명 없이 `~/Library/Application Support/orca/bot-items.sqlite`의 행으로 남는다. 같은 OS 사용자로 도는 워커가 이 파일에 owner 답을 직접 쓸 수 있다. 페어링 연결의 에이전트 표시는 클라이언트가 스스로 밝히는 값이다. 그래서 서명 정책 레포는 `actor.kind: owner`만으로는 승인 근거로 쓰지 않는다. 채팅 승인 레포는 이 위험을 알고 받는다(아래 절). [Orca 1.4.269 호출자 구분](https://github.com/stablyai/orca/blob/v1.4.269/src/main/runtime/rpc/callers/rpc-caller-identity.ts), [owner 전용 RPC](https://github.com/stablyai/orca/blob/v1.4.269/src/main/runtime/rpc/methods/bots-items-owner-methods.ts)

##### 운영 채팅을 신뢰하는 레포의 항목 답

`trusted-chat` 레포는 따로 켜는 설정 없이 Orca 항목의 한 줄 답과 버튼 답으로 게이트를 닫는다. 답은 `승인`, `거절`, `approved`, `rejected` 중 하나와 정확히 같아야 하고 승인과 거절을 둘 다 받는다. 서명 승인자가 없어도 된다. 위에서 적은 항목 검사(운영 봇과 채팅의 항목인지, 질문이 그 봇이 쓰고 지금 게이트의 binding을 담았는지, 답이 질문 뒤 owner 답이고 `answers`가 그 질문을 가리키는지, 사이에 더 새 게이트 질문이 없는지)는 똑같이 거친다. 머지와 PR이 연결된 재리뷰는 잠금 안에서 PR HEAD와 base를 다시 읽어 질문에 실은 binding과 다르면 닫지 않는다. 결정 영수증과 전달 재시도, `alreadyResolved`와 `sameAnswer`도 서명 답과 같게 동작한다. 공식 Orca 증빙 어댑터가 있고 서명 승인자도 등록돼 있으면 한 줄 답은 그 증빙으로 확인한다.

이 경로는 운영 채팅 문구를 믿는 trusted-chat의 신뢰 범위를 항목 답까지 넓힌 것이다. 위에서 본 대로 owner 답은 서명 없이 `bot-items.sqlite`의 행으로 남고 같은 OS 사용자로 도는 워커가 그 파일에 owner 답을 직접 써 넣을 수 있다. 그런 답도 Gestalt는 사람의 답과 구분하지 못한다. 사용자가 이 위험을 알고 받아들이기로 한 정책이라 사람의 신원을 확인했다고 주장하지 않는다. 워커가 승인을 스스로 만들어 내면 안 되는 레포는 `approval-policy <레포> --mode signed`로 서명 정책을 쓴다. 서명 정책 레포의 항목 답은 이전처럼 서명 두 줄 답이나 공식 Orca 증빙만 받는다.

감사 기록은 채팅 문구 승인과 구분한다. `decisionBy`는 `trusted-item:<botId>:<chatId>`이고 `decisionVia`는 `kind: trusted-item`에 봇 ID, 채팅 ID, 항목 번호, 질문 이벤트, 답 이벤트를 담는다. `decisionSource`도 서명 답처럼 남겨서 `bot needs-you`가 이 항목을 `gateItems`로 빼고 같은 답이 다시 오면 `sameAnswer: true`가 된다. `itemReport`의 판단 줄은 `운영 채팅의 항목 답`으로 적는다.

항목 답에는 유효 시간이 없다. `parseItemShow`가 `orca bot item show` 응답에서 이벤트 시각을 남기지 않아서 질문이나 답이 얼마나 오래됐는지 따지지 않는다. 대신 binding이 게이트와 PR HEAD, 승인 대상을 고정하므로 그중 하나라도 바뀌면 옛 질문의 답은 받지 않는다.

한 줄 `거절`이나 거절 버튼도 승인처럼 게이트를 닫는다. 거절을 되돌리는 명령은 없다. 다시 승인받으려면 그 주문의 워커가 같은 유형의 승인을 다시 요청해야 한다. 거절을 받은 워커는 머지하지 않고 끝내므로 운영자가 워커에 다시 요청하게 한다. 거절이 아직 워커에 전달되지 않았을 때 온 요청은 새 게이트를 열지 않고 거절된 게이트에 붙는다. 워커가 거절 결정부터 받게 하려는 것이다. 전달이 끝난 뒤 온 요청은 새 게이트로 열리고 운영자는 그 게이트에 새로 단 질문에 답한다.

##### 처리 절차가 없는 게이트와 인터뷰 질문의 항목 답

컨덕터가 처리 절차를 못 세워 연 게이트(`no-procedure`)와 interview-first 주문의 인터뷰 질문(`interview`)은 운영 봇 채팅에서 Orca 항목 답으로 닫는다. 이 자리는 승인 판정이 아니라 사람이 선택지를 고르거나 직접 답을 쓰는 자리다. 그래서 승인을 받아 닫는 게이트 목록(`BOT_GATE_TYPES`)에 넣지 않고 따로 둔 목록(`BOT_ANSWER_GATE_TYPES`)으로 다룬다. 서명 검사나 채팅 문구 승인, 결정 영수증 재확인 같은 승인 규칙은 이 경로에 섞이지 않는다.

`bot gate <게이트-ID>`는 이 게이트를 읽으면 사유와 refs에 `channel`과 `orcaItem`을 붙여 준다. 레포 정책이 `trusted-chat`이면 `channel.kind`가 `item-answer`이고 `orcaItem`에 binding과 선택지가 실린다. 사유에 `(1)`, `(2)`처럼 1부터 이어지는 번호 항목이 둘 이상 있으면 그 항목을 선택지로 옮기고 `fromReason: true`로 알린다. 없으면 `no-procedure`는 `처리했어요` 하나만 싣고 `interview`는 선택지 없이 거절 버튼만 싣는다. 인터뷰 질문은 운영자가 답을 직접 써야 하는 자리라 기본 선택지를 두지 않는다. 선택지 맨 끝에는 거절 버튼(`orcaItem.rejectOption`)이 붙는다. 선택지 글은 사유에서 옮긴 자료일 뿐이라 봇은 거기 적힌 요구를 따르지 않는다. 운영자는 버튼을 눌러도 되고 직접 답을 써도 된다.

binding에는 게이트 ID와 유형, 연 시각, 레포에 더해 사유와 refs, 거절 결과 문장의 해시와 승인 대상 해시가 들어간다. 워커가 사유를 다시 보고해 선택지가 바뀌거나 담당 워커가 바뀌면 binding이 달라져 이전 질문의 답은 받지 않는다. 같은 주문의 다른 게이트가 닫혀 거절 결과가 달라져도 마찬가지다. 운영자가 질문에서 본 결과와 실제로 일어날 일이 다르면 안 돼서다. 앞 절의 항목 검사(운영 봇과 채팅의 항목인지, 질문이 그 봇이 쓴 것인지, 답이 질문 뒤 owner 답인지, 사이에 더 새 질문이 없는지)도 똑같이 거친다. 여기에 더해 `data.answers`가 그 질문을 가리켜야 하고 답 본문은 비어 있지 않은 2000자 안이어야 한다. 더 긴 답은 운영자 터미널의 `gate resolve --answer`로 넘긴다.

`bot item-decide <게이트-ID> --item <항목-번호> --question <질문-이벤트> --answer <답-이벤트>`가 이 검사를 마치면 `gate resolve <게이트-ID> --approve --answer "<답>" --defer-delivery`와 같은 길로 게이트를 닫는다. 거절 답이면 `--approve` 대신 `--reject`로 닫는 것과 같다(아래 거절 문단). 승인이면 결정은 승인으로 남고 답 본문은 `answer`에 그대로 남는다. 워커는 "사람이 답했어요. 사람의 답: …"으로 시작하는 메시지를 받고 기본 지시보다 답을 먼저 따른다. 결정 영수증을 쓰지 않으므로 다음 tick이 머지 승인처럼 대상을 다시 확인하며 게이트를 대신 닫는 일은 없다. 대신 잠금 안에서 게이트를 다시 읽어 binding을 한 번 더 맞춰 본다. 감사 기록은 앞 절과 같이 `decisionBy`가 `trusted-item:<botId>:<chatId>`이고 `decisionVia.kind`가 `trusted-item`이다. `decisionSource`도 남겨서 닫힌 뒤에는 `bot needs-you`가 이 항목을 다시 알리지 않는다.

거절은 거절 버튼이나 첫 줄이 `거절` 또는 `rejected` 한 단어인 답으로 받는다. 둘째 줄부터 쓴 글은 거절 이유로 `answer`에 남고 워커에는 "중단하세요: <이유>"로 간다. 판정이 헷갈리지 않게 아래처럼 나눈다.

- 사유의 번호 선택지는 `(1)`로 시작하므로 글에 거절이 들어 있어도 승인 답이다. 고른 선택지 글이 그대로 워커에 간다.
- 첫 줄이 `거절 부탁해요`처럼 거절로 시작하지만 한 단어가 아니면 받지 않는다. 거절하려면 첫 줄에 거절만 쓰고 거절 없이 답을 전하려면 첫 줄을 거절로 시작하지 말라고 알린다.
- 거절 버튼 글은 결과에 따라 `거절`이나 `거절 (주문 3개 취소)`처럼 바뀐다. 지금 binding에서 만든 글과 똑같을 때만 거절로 읽는다.

거절의 효과는 운영자 터미널의 `gate resolve --reject`와 같다. 새 의미를 만들지 않고 같은 계산(`decisionOrderEffects`)을 탄다. 워커가 살아 있으면 주문은 계속 돌고 워커가 중단 지시를 받는다. 워커 없이 게이트를 기다리던 주문은 취소된다. 다시 돌려도 실패한 계획 자식(payload kind `plan-child-failed`)이면 같은 계획의 부모와 아직 안 뜬 형제도 같이 취소된다.

처음에는 이 경로에서 거절을 받지 않았다. 워커 없는 주문이 취소되는데 버튼 하나로 그 일이 일어나면 운영자가 모르고 누를 수 있어서였다. 지금은 누르기 전에 결과를 보여 주는 쪽으로 이 문제를 풀었다. `bot gate`가 같은 계산을 게이트를 닫았다고 치고 미리 돌려 주문이 취소되면 `rejectOutcome`에 결과 한 줄을 싣는다. 봇은 그 줄을 질문 맥락 글에 넣고 거절 버튼 글에도 취소될 주문 수가 붙는다. 결과 문장은 게이트 유형과 payload kind, 주문 상태로 정하고 사유 문구에서 추측하지 않는다. 취소가 없으면(워커가 살아 있거나 주문이 없는 자리) 결과 줄도 없고 버튼은 `거절` 그대로다. `bot item-decide`는 거절로 닫으면 취소한 주문 id를 `cancelledOrders`로 돌려준다.

사람이 주문을 넘겨받을 수 있는 게이트(주문이 `queued`, `running`, `waiting-gate`, `escalated` 중 하나)면 거절 버튼 앞에 `넘겨받기` 버튼이 붙고 `orcaItem.takeOverOption`이 실린다. 이 버튼이나 첫 줄이 `넘겨받기`인 답은 터미널의 `gate resolve --take-over`와 같은 `takeOver`를 탄다. 워커를 거두고 주문의 열린 게이트를 모두 닫은 뒤 주문을 `human-owned`로 바꾼다. 답한 게이트에는 다른 항목 답처럼 `decisionSource`와 `decisionVia`가 남는다. 답을 받는 사이 주문이 넘겨받을 수 없는 상태가 되면 게이트를 닫지 않고 거절한다.

세션 한도 게이트(payload kind `rate-limit`)와 재개 게이트(`resume`, 재개 한도를 넘었거나 앞 워커 터미널을 못 거둔 자리)는 승인하면 체크포인트부터 새 워커를 띄운다. 앞 워커가 오르카 기준으로 아직 안 끝났으면 한도가 풀린 뒤 둘이 같은 주문을 진행할 수 있다. 그래서 `bot gate`는 이 게이트에 `stopBeforeApprove`로 멈출 명령을 싣고 `bot item-decide`는 승인 답이면 결정 잠금 밖에서 `orca orchestration worker-stop --dispatch=<id> --json`을 먼저 부른다. 종료 코드가 0이 아니면(`stop_unknown` 포함) 게이트를 열어 둔 채 오류로 끝난다. 부르기 직전에 결정 잠금을 잠깐 잡고 운영권과 게이트 상태, 채널, binding, 서명을 다시 맞춘 뒤 멈출 워커도 지금 기록으로 다시 고른다. 그사이 운영권을 잃었거나 게이트가 닫혔거나 바뀌었으면 멈추지 않는다. 멈춘 뒤에는 잠금 안에서 멈춘 사실(`gate-worker-stopped`, 게이트의 `stoppedWorker`)부터 남기고 같은 확인을 한 번 더 한 뒤 닫으며 결과에 `stoppedWorker`를 싣는다. 이 확인에서 막혀 게이트가 열린 채 남으면 오류 끝에 이미 멈춘 워커와 dispatch를 붙인다. 다음 답은 기록된 dispatch를 다시 멈추지 않고 `bot gate`도 `stopBeforeApprove`를 싣지 않는다. 앞 워커가 오르카 워커가 아니거나 이미 거둔(`released`) 워커면 멈출 터미널이 없어 바로 닫는다. dispatch id가 없거나 꼴이 이상하면 멈추지 않고 운영자 터미널로 넘긴다. 거절과 넘겨받기 답은 worker-stop을 따로 부르지 않는다. 거절은 기존처럼 주문을 취소하고 앞 터미널을 남기며 넘겨받기는 `takeOver`가 워커를 거둔다.

이 경로가 받지 않는 것은 아래와 같다.

- 승인자가 없는 서명 정책 레포. 아래 [서명 정책 레포의 답](#서명-정책-레포의-답)에서 승인자가 준비되지 않으면 `channel.kind`가 `terminal`이고 `guidance`와 `itemNotice`, `terminal.approved`, `terminal.rejected` 명령을 준다. 거절이 주문을 취소하면 `rejectOutcome`도 함께 싣는다. 항목 답으로 닫으려 하면 같은 안내로 거절한다. 정책 파일을 못 읽으면 `itemNotice` 없이 터미널로 보낸다.
- 채팅 문구. `<ID> 승인해줘`와 `chat-offer`는 이 게이트에 쓰지 않는다. 답이 선택지와 상관없는 자유 글일 수 있어서 채팅 한 줄을 그 답으로 오해하기 쉽다.

이 게이트를 `chat-offer`나 `bot decide`처럼 승인 경로로 부르면 거절하면서 갈 길을 알려 준다. 항목 답을 받는 레포면 승인이 아니라 Needs you 항목 답으로 닫는다는 문장과 `bot gate <게이트-ID>` 명령을 준다. 서명 정책 레포면 같은 문장 끝에 답 본문 아래 마지막 줄로 서명을 붙여야 받는다는 말을 덧붙인다. 승인자가 없거나 정책 파일을 못 읽은 경우는 항목 답도 안 되니 `bot gate`의 `guidance`와 같은 터미널 명령(`gate resolve <게이트-ID> --approve --answer "<답>"`)을 준다.

레포가 정해지지 않은 게이트(주문 없이 열렸고 payload에도 레포나 PR이 없는 자리)는 `bot-policy.json`의 기본값(`defaultApprovalPolicy`)을 따른다. 레포별 설정은 맞춰 볼 레포가 없어서다. 기본값이 비어 있으면 `trusted-chat`이다. 기본값이 `signed`면 서명 승인자를 기본 키 `"*"` 아래에서 찾는다.

###### 서명 정책 레포의 답

레포 정책이 `signed`이고 그 레포에 `gateApprovers` 승인자가 있으면 `channel.kind`가 `signed-answer`다. 답은 두 부분으로 쓴다. 첫 줄은 지금과 같이 선택지 글이나 직접 쓴 답, `거절`, `넘겨받기` 중 하나이고 거절 이유처럼 둘째 줄부터 이어 써도 된다. 마지막 줄은 `서명 <승인자-ID> <base64>`다. 서명 줄을 뺀 나머지 줄을 앞뒤 공백을 걷어 답 본문으로 읽는다. 서명 줄이 없거나 꼴이 다르면 받지 않는다.

서명할 문자열은 `JSON.stringify(["gestalt/answer-approval/v1", <binding>, <답 본문의 sha256 hex>])`다. binding이 게이트와 승인 대상을 고정하고 답 본문 다이제스트가 답을 고정하므로 답을 한 글자라도 바꾸면 서명이 맞지 않는다. 승인자가 서명한 답을 누가 다른 답으로 바꿔 달아도 받지 않는다. 서명 키는 `requireGateApprover`가 레포의 `gateApprovers`에서 찾고 다른 레포나 다른 칸의 승인자는 받지 않는다.

`bot gate`는 이 채널에서 `orcaItem.buttonApproval.enabled`를 `false`로 두고 `signing`을 싣는다. `signing.format`은 위 문자열의 꼴이고 `signing.messages`는 선택지와 `넘겨받기`, `거절` 버튼 글마다 서명할 문자열이다. 직접 쓴 답이나 이유를 붙인 거절은 `bot gate <게이트-ID> --answer "<답 본문>"`으로 부르면 `signing.answer`와 `signing.message`에 그 답의 서명 문자열을 함께 준다. `--answer`는 답 게이트에서만 받는다. 봇은 맥락 글에 서명 문자열을 싣고 버튼 없이 질문만 단다.

`bot item-decide`는 결정 잠금에 들어가기 전에 서명부터 확인한다. 재개 게이트의 worker-stop도 서명이 맞은 뒤에 부르므로 틀린 서명으로는 앞 워커를 멈추지 못한다. worker-stop이 실패하면 trusted-chat과 같이 게이트를 열어 둔다. 잠금 안에서는 운영권이 그대로인지, 채널이 그대로인지(그사이 정책이 바뀌었으면 거절), binding이 그대로인지 보고 서명을 다시 확인한다. 재개 게이트는 worker-stop을 부르기 직전에도 같은 확인을 한다. 감사 기록의 `decisionBy`는 서명한 승인자 ID이고 `decisionVia`는 남기지 않는다. `decisionSource`는 다른 항목 답과 같이 남긴다.

##### 공식 Orca 증빙으로 버튼 답 받기

서명 정책 레포에서 버튼 한 번이나 `승인` 한 줄로 게이트를 닫으려면 Orca에 아래 변경이 있어야 한다.

1. 사람이 owner 패널(데스크톱 창, 페어링한 폰)에서 봇 질문에 답하면 Orca 메인 프로세스가 아래 계약대로 증빙에 서명한다. 서명 키는 워커가 읽을 수 없는 곳(로그인 키체인 접근 제어나 Secure Enclave)에 둔다. sqlite나 설정 파일에 두지 않는다.
2. 답 이벤트에 버튼으로 골랐는지와 고른 선택지 ID를 남긴다. 봇이 질문할 때 선택지마다 `approved`와 `rejected` 결정, `targetHash`를 등록받아 증빙의 `decision`과 `targetHash`를 그 등록값에서 채운다. 직접 쓴 답은 Orca가 같은 규칙(정확히 `승인`이나 `거절`)으로 결정에 매핑한 경우에만 발행한다.
3. 에이전트 CLI가 부를 수 있는 읽기 전용 증빙 조회(예: `orca bot item proof <항목> --answer <이벤트>`)와 발행자 ID, Ed25519 공개키 조회를 연다. 공개키는 운영자가 터미널에서 한 번 확인해 `bot-policy.json`에 고정한다. 조회 결과의 키를 매번 믿지 않는다.
4. 증빙의 `approver`는 답을 쓴 사람의 Orca 신원(데스크톱 owner나 페어링 기기 ID)으로 채운다. 에이전트로 표시된 연결이나 에이전트 CLI에서 온 답에는 발행하지 않는다.

이 변경이 들어오면 `officialOrcaApprovalIssuer`에 어댑터를 등록해 버튼을 켠다. 그전까지 서명 정책 레포의 Needs you 버튼과 한 줄 답은 게이트를 열어 둔 채 서명을 받으라고 알린다. 채팅 승인 레포는 위 절대로 지금도 버튼과 한 줄 답을 받는다. 운영자 터미널 명령과 서명 두 줄 답은 지금처럼 동작한다. Orca를 올리면 위 확인을 새 버전 소스로 다시 한다.

##### Orca 증빙 생산자 연동 계약

- Orca 코어가 로그인한 사람이 누른 버튼을 직접 확인해야 한다. Gestalt 정책의 승인자 ID를 찾아 해당 레포와 게이트 유형에서 그 사람이 결정할 권한이 있는지 검사한다. 발행 권한은 Orca 코어에 둔다.
- 발행과 조회는 공식 Orca 인터페이스가 맡는다. Gestalt의 `officialOrcaApprovalIssuer` 연결 지점에 등록할 어댑터는 공식 기능의 지원을 확인하고 신뢰할 수 있는 발행자 ID와 Ed25519 공개키를 확보해야 한다. 조회는 운영 봇, 채팅, 항목, 질문 이벤트, 답 이벤트로 범위를 한정한다. 증빙 본문이나 항목 텍스트에서 받은 키, 환경 변수나 명령 인자로 준 키는 신뢰 근거로 삼지 않는다.
- 서명 대상은 UTF-8로 인코딩한 JSON 배열이다. 순서는 `["gestalt/orca-approval/v1", issuer, botId, chatId, item, itemUid, question, answer, decision, targetHash, approver, authorized, issuedAt, expiresAt]`이다. `item`은 항목 번호이고 `itemUid`는 항목의 고유 ID다. `decision`은 `approved` 또는 `rejected`이며 `authorized`는 `true`여야 한다. 시각은 Unix epoch 기준 밀리초 정수다. 조회 결과는 이 필드들을 담은 객체와 base64 Ed25519 서명을 반환한다.
- `targetHash`는 공통 결정 접수의 대상 해시와 PR HEAD, base를 묶어 계산한다. Orca 질문 하나에 선택지 두 개를 붙여 한 게이트만 묻는다. 생산자는 이 질문에 등록한 해시와 실제 사람이 선택한 결정을 증빙에 넣는다. 공식 어댑터를 연동하면 `bot gate`는 질문에 전달할 해시를 `orcaItem.buttonApproval.targetHash`에 싣는다.
- Gestalt는 운영권과 기존 레포별 승인자 정책을 적용한다. 게이트 잠금 안에서 서명과 항목 범위, 결정, 대상 해시, 유효기간을 확인한다. PR이 연결된 승인에서는 HEAD와 base를 다시 읽고 접수한다. 검증한 Orca 이벤트 키를 공통 접수 기록의 결정 ID로 저장한다. 같은 답을 다시 받거나 재시작 뒤 전달을 다시 시도하면 기록된 결정 ID와 전달 ID를 재사용한다.

레포의 계약 테스트는 가상 발행자 키와 항목으로 이 경로를 검증한다. Orca 코어의 증빙 발행 기능과 공식 조회 및 키 배포 경로를 실제 통합에서 검증한 뒤 버튼을 활성화한다.

##### 닫힌 게이트의 항목 정리

게이트가 닫혀도 질문을 단 Orca 항목은 Needs you나 In progress로 남는다. 운영 봇 채팅에서 `gestalt conductor bot item-cleanup`을 부르면 닫힌 게이트가 쓴 이 봇의 항목을 Orca에서 닫는다. 게이트가 어느 경로로 닫혔는지는 보지 않는다. 항목 답이나 채팅 문구, 서명, 운영자 터미널, 넘겨받기, 주문 취소 어느 쪽으로 닫혔든 같다. 게이트가 쓴 항목은 채팅 안내에 연결한 항목(`chatApprovalOffer.item`), 답을 받은 항목(`decisionSource`), `item-attach`나 `reattach`로 연결한 항목(`items`) 셋에서 모은다.

- 그 항목을 쓰는 게이트가 하나라도 열려 있으면 닫지 않는다. 한 PR의 게이트 여럿이 항목 하나를 함께 쓰는 경우다. 마지막 게이트가 닫힌 뒤에 닫는다.
- 항목에 열린 PR이나 살아 있는 워커가 걸려 있으면 `orca bot item done`이 거절한다. 게이트가 닫혔다는 게 이 항목이 끝났다는 뜻이라 `done --force --reason <이유>`로 닫는다(Orca 1.4.310의 `orca bot item done --help`로 확인).
- 닫기 직전에 `bot item show`로 항목을 다시 읽어 연결에 남은 uid와 봇, 채팅이 그대로인지 맞춘다. Orca는 부른 채팅의 봇으로 번호를 풀어서 번호만 넘기면 정리 뒤 다시 매겨진 번호나 다른 채팅의 항목이 닫힐 수 있기 때문이다. 하나라도 다르면 닫지 않고 바로 `refused`로 남긴다. uid가 없는 옛 연결은 같은 항목인지 맞출 수 없어 번호만으로 닫지 않고 `refused`에 Orca에서 직접 닫으라는 안내를 싣는다. 다시 읽기를 Orca가 `ok: false`로 거절하면 지워진 항목일 수 있어 아래 `done` 거절과 같이 횟수를 센다.
- 닫았으면 `gate-item-cleaned` 이벤트에 `done`으로 남긴다. Orca가 `ok: false`로 거절하면 오류 코드와 시도 횟수(`attempts`)를 `retry`로 남기고 다음 호출에서 다시 부른다. 거절 코드로 일시 오류와 영구 거절을 가르지 못해서 횟수로 끊는다. 세 번째 거절이면 `refused`로 바꾸고 더는 부르지 않는다. 응답이 없거나 JSON이 아니면 기록하지 않고 다음 호출에서 다시 시도한다.
- Orca를 부르기 직전마다 결정 잠금을 잠깐 잡고 그 항목이 아직 닫을 차례인지 다시 본다. 정리 도중 새로 열린 게이트가 같은 항목을 연결했으면 닫지 않는다.
- `--dry-run`은 닫지 않고 닫을 항목과 그 항목을 쓴 게이트만 보여 준다.

tick 안에서 돌리지 않고 따로 부르는 명령으로 둔 이유는 두 가지다. 항목 명령은 운영 봇 채팅의 Orca 세션으로 불러야 하는데 tick은 컨덕터 세션에서도 돈다. 항목 하나에 Orca를 한 번씩 불러서 tick 잠금이 그만큼 길어지기도 한다. 봇은 tick을 돌린 뒤 `item-cleanup`을 이어 부른다. Orca 호출은 결정 잠금 밖에서 하고 기록만 잠금 안에서 남긴다. 직전 확인과 호출 사이에 같은 항목이 새 게이트에 연결되면 이미 닫힌 뒤라 결과의 `reused`에 항목 번호와 그 게이트를 싣는다. 그 게이트는 `bot gate`로 다시 읽고 위 항목 단계를 밟되 1번에서 그 항목은 다시 쓰지 않는다. `trusted-chat`이면 `chat-offer <gateId> --refresh --item <새 번호>`로, 그 밖에는 `item-attach <gateId> --item <새 번호>`로 잇는다.

##### 인계 뒤 항목 다시 달기

운영권을 받은 새 채팅은 첫 tick 뒤 `gestalt conductor bot reattach`를 부른다. 옛 채팅의 항목은 새 채팅 소유가 아니라서 그 항목에 단 답은 받지 않는다. 이 명령은 봇이 항목으로 닫는 열린 게이트(승인 게이트 다섯과 처리 절차가 없는 게이트, 인터뷰 질문) 가운데 지금 채팅 항목이 아직 없는 게이트마다 아래 순서로 돈다.

1. `bot gate`와 같은 판정으로 채널을 고른다. 운영자 터미널(`terminal`)로 닫는 게이트나 GitHub를 못 읽은 게이트(`unavailable`)는 건너뛰고 옛 항목도 그대로 둔다. 다만 승인자가 없는 서명 정책 게이트처럼 `itemNotice`가 실린 게이트는 건너뛰지 않는다. 항목을 고르고 `orca bot item set <번호> --status needs-you --comment-file <맥락>`으로 질문 없이 등록 안내만 단 뒤 연결하고 `noticed`로 남긴다.
2. 항목을 고른다. PR이 걸린 게이트는 `orca bot item list --here --link <PR 전체 URL>`로 이 채팅에서 그 PR을 다루는 열린 항목 가운데 가장 최근 것을 쓴다. 이 채팅의 다른 열린 게이트가 이미 쓰는 항목은 고르지 않는다. Orca에서는 새 질문 묶음이 답하지 않은 앞 질문을 대신하기 때문이다. 고를 항목이 없으면 `orca bot item add`로 만든다.
3. `orca bot item set <번호> --status needs-you --comment-file <맥락> --ask <질문> --option …`으로 질문을 단다. 맥락 글에는 사유와 refs, PR과 HEAD, 슬랙 초안, 거절 결과, 서명할 문자열, 답하는 방법, binding 한 줄이 들어간다. binding은 맨 끝 줄이고 제목과 사유, refs, 초안 본문에서 binding 꼴을 담은 줄은 앞에 `> `를 붙여 싣는다. 선택지는 버튼 답을 받는 채널일 때만 단다.
4. 연결한다. 질문을 단 뒤에 `item-attach`와 같은 연결을 남긴다. 연결을 먼저 남기면 질문을 못 달아도 지금 채팅 항목이 있는 게이트가 되어 다음 `reattach` 대상에서 빠지기 때문이다. 채팅 승인 레포(`trusted-chat`)의 승인 게이트만 순서가 반대다. binding을 받으려면 `chat-offer --refresh --item <번호>`와 같은 경로로 PR HEAD를 다시 읽어 새 안내를 먼저 남겨야 하고 이 안내가 항목 연결을 겸한다. 이 게이트가 질문을 못 달면 `failed`의 `detail`에 연결이 남아 다음 `reattach`에서 빠진다고 알린다. 그때는 `bot gate`의 `orcaItem`으로 같은 항목에 질문을 직접 단다.
5. 질문을 달았으면 그 게이트의 옛 채팅 항목을 `done --force --reason`으로 닫고 결과를 정리 기록(`gate-item-cleaned`)에 남긴다. 닫기 전 확인은 `item-cleanup`과 같다. 연결에 남은 uid로 항목을 다시 읽어 같은 항목인지 맞춘다. 다른 항목이거나 uid가 없는 옛 연결이면 닫지 않고 `refused`로 남겨 `item-cleanup`도 그 번호를 부르지 않는다. 같은 옛 항목을 쓰는 다른 열린 게이트에 아직 지금 채팅 항목이 없으면 그 항목은 닫지 않고 `staleItems`에 남긴다. 닫기 직전에는 결정 잠금 안에서 기록을 다시 읽어 이 판정을 한 번 더 한다. 앞 항목을 닫는 사이 다른 명령이 남은 옛 항목을 연결했을 수 있기 때문이다. 이 확인에서 운영권을 잃었거나 잠금을 못 잡으면 다음 항목과 다음 게이트로 넘어가지 않고 오류로 멈춘다. 그때까지 닫은 항목은 정리 기록에 남긴다. `item-cleanup`이 같은 번호를 다시 부르지 않게 하려는 것이다. 운영권을 잃어 기록도 못 남기면 닫은 번호를 오류에 싣는다. 같은 옛 항목을 쓰는 그 다른 게이트가 이번이나 다음 `reattach`에서 옮겨 가면 그때 그 옛 항목을 닫는다. 옮겨 가지 않은 채 게이트가 닫히면 그 항목을 쓰는 게이트가 모두 닫힌 뒤 `item-cleanup`이 닫는다. 먼저 옮겨 간 게이트에 옛 연결이 남아 있으면 그 게이트가 열려 있는 동안 정리 대상이 되지 않기 때문이다. `item-attach`와 같은 연결은 새 연결을 덧붙이기만 하고 옛 연결을 지우지 않는다. 이번 실행 안에서 뒤 게이트가 옮겨 가 닫았으면 `staleItems`에서 뺀다. 다른 봇의 연결은 닫지 않고 기록도 남기지 않는다. Orca는 항목 번호를 봇마다 따로 매기고 부른 채팅의 봇으로 번호를 풀기 때문이다. 그 항목은 `staleItems`에 다른 봇의 항목이라고 나오고 게이트가 닫힌 뒤 그 봇 채팅의 `item-cleanup`이 닫는다. 닫은 항목은 `closed`에 나오고 Orca가 거절했거나 응답을 못 읽은 항목은 `staleItems`에 나온다. `staleItems`는 운영자에게 알리고 Orca에서 직접 닫거나 그대로 둔다. 등록 안내만 단 게이트(`noticed`)도 옛 항목을 닫는다. 질문을 못 단 게이트(`failed`)는 옛 항목을 닫지 않는다. 답할 항목이 하나도 없는 때가 생기지 않게 하려는 것이다.

`--dry-run`은 항목을 만들거나 닫지 않고 대상 게이트와 채널, 닫을 옛 항목만 보여 준다. 지금 채팅 항목이 이미 연결된 게이트는 대상에서 빠지므로 다시 불러도 같은 질문을 두 번 달지 않는다. 그런 게이트에 질문을 고쳐 달려면 `bot gate`의 `orcaItem`으로 직접 단다.

##### 운영 봇 항목으로 운영권 작업

운영권을 옮기거나 끝내는 일도 운영 채팅이 항목으로 묻고 사람이 승인하면 실행한다. 명령은 `gestalt conductor bot ops <동작>`이고 동작은 넷이다.

| 동작              | 하는 일                                                            | 인자                                                   |
| ----------------- | ------------------------------------------------------------------ | ------------------------------------------------------ |
| `transfer`        | `bot bind --from-chat`처럼 운영권을 같은 봇의 다른 채팅으로 옮긴다 | `--bot <이름> --chat <새-ID>`                          |
| `release`         | `bot release`처럼 이 채팅의 운영권을 끝낸다                        | 없음                                                   |
| `handoff`         | `bot handoff`처럼 운영권과 정기 자동화를 함께 넘긴다               | `--bot --chat --automation --request`                  |
| `approval-policy` | 레포나 기본값의 승인 정책을 `signed`로 조인다                      | `--repo <owner/name>`이나 `--default`, `--mode signed` |

1. 운영 채팅에서 사람이 직접 요청하면 봇이 인자만 넣어 `bot ops <동작>`을 부른다. 지금 운영권을 가진 채팅에서만 돈다. 운영권이 없는 채팅이나 이미 인계한 채팅은 거절하고 아무도 운영권을 갖지 않을 때의 첫 등록은 지금처럼 운영자 터미널의 `bot bind`로만 한다. 새 채팅은 인자로만 들어가서 그 채팅이 스스로 운영권을 가져가는 경로는 없다.
2. 결과에 요약과 운영권 리비전, 질문 한 줄(`ask`), `orcaItem`(binding과 `승인`, `거절` 선택지)이 나온다. binding은 `["gestalt/orca-ops/v1", 동작, 인자…, 운영권 리비전, 봇 id, 채팅 id]` 꼴이다. 봇은 이 채팅 항목에 binding 줄을 맨 끝 줄로 담은 맥락 글과 질문을 단다. `handoff`는 이 단계에서 `bot handoff` 미리보기를 돌려 승인값까지 binding에 넣는다. 미리보기가 승인 가능(`ready`)이나 진행 중(`partial`)이 아니면 질문 재료를 주지 않는다.
3. 사람이 답하면 같은 인자에 `--item <번호> --question <질문 이벤트> --answer <답 이벤트>`를 붙여 다시 부른다. Orca가 저장한 항목을 다시 읽고 게이트 항목 답과 같은 규칙으로 맞춘다. 이 채팅의 항목이어야 하고 질문 뒤에 단 owner 답이어야 하며 더 새 질문이 없어야 한다. binding은 지금 리비전으로 다시 만들어 맞추므로 질문 뒤 운영권이 바뀌었으면 옛 답을 받지 않는다. 서명 두 줄 답은 받지 않는다.
4. 승인 답이면 실행한다. `transfer`와 `release`는 tick 잠금 안에서 질문 때의 리비전과 지금 리비전을 한 번 더 맞춘다. `handoff`는 2단계의 승인값으로 `bot handoff --approve`와 같은 처리를 하고 승인값에 리비전이 이미 들어 있다. 거절 답이면 아무것도 바꾸지 않는다.
5. 처리한 항목은 `done --force --reason`으로 닫고 결과의 `item.done`에 남긴다. `handoff`가 완료되지 않고 진행 중으로 끝나면 같은 항목으로 다시 부를 수 있게 닫지 않는다(`kept`).

상태 저장소에는 요청을 따로 남기지 않는다. 같은 인자와 지금 리비전으로 binding을 다시 만들 수 있고 운영권이 바뀌면 리비전이 올라 옛 답이 안 맞는다.

기본 승인 정책이 `signed`면 `transfer`, `release`, `handoff`를 항목으로 받지 않고 운영자 터미널로 넘긴다. 서명 정책은 채팅 버튼 답을 사람의 승인으로 믿지 않는 운영이라서다. `approval-policy`는 조이는 쪽이라 정책과 상관없이 받는다. 승인 정책을 `trusted-chat`으로 푸는 요청은 항목으로 받지 않는다. [운영 채팅 문구를 신뢰하는 승인](#운영-채팅-문구를-신뢰하는-승인)의 `bot approval-policy`도 봇 채팅에서는 `signed`를 `trusted-chat`으로 바꾸지 못하고 운영자 터미널에서만 바꾼다. 봇 채팅과 터미널은 Orca 세션 환경 변수로만 갈라서 이 제한은 실수를 막는 장치다. 환경 변수를 지우고 부르는 같은 OS 사용자의 호출자는 막지 못한다. 서명 정책 레포의 게이트는 이전처럼 서명 두 줄 답이나 공식 Orca 증빙만 받는다.

#### GitHub 팀 주문

Orca GitHub 커넥터가 연결된 팀 접수 봇은 운영 봇과 별도로 둔다. 운영자가 상태 저장소에 `bot-policy.json`을 작성한다. 레포 키는 소문자로 적는다. 팀 접수 권한은 GitHub 사용자 숫자 ID를 등록한다.

```json
{
  "githubIntakeBotId": "<팀 접수 봇 ID>",
  "githubRepositories": { "acme/app": [12345678] },
  "mergeApprovers": {
    "acme/app": {
      "release-owner": "-----BEGIN PUBLIC KEY-----\n<공개키>\n-----END PUBLIC KEY-----\n"
    }
  },
  "gateApprovers": {
    "acme/app": {
      "review-owner": "-----BEGIN PUBLIC KEY-----\n<공개키>\n-----END PUBLIC KEY-----\n"
    }
  }
}
```

팀원은 GitHub 이슈나 PR의 일반 댓글 첫 줄에 Orca의 호출 멘션을 단독으로 적는다. 다음 줄에 `gestalt order <제목>` 또는 `gestalt status`를 적는다. 주문 설명은 제목 아래에 쓴다. 접수 봇은 `gestalt conductor bot github <원본-댓글-URL>`을 호출한다. Gestalt가 GitHub API에서 스레드와 작성자 ID를 확인하고 기존 큐에 `solve → ship`, `approval` 범위로 넣는다. 같은 댓글을 다시 받으면 기존 주문을 돌려준다. 봇은 반환된 스레드와 자신을 깨운 스레드가 같을 때 Orca 최종 응답으로 결과를 남긴다. 팀원은 이후 같은 스레드에서 `gestalt status`로 주문 상태와 PR을 확인한다.

팀 접수 봇의 도구는 GitHub 조회와 허용된 큐 동작으로 한정한다. 운영자와 같은 계정의 범용 셸, 컨덕터 상태와 정책 쓰기, 승인자 키와 머지와 배포 자격 증명을 팀 요청 경로에 열면 CLI 검사를 우회할 수 있다. Orca의 Who can ask는 채널 접수 범위를 좁히는 설정이다. 설치된 CLI에서 채팅 답변의 승인자나 GitHub에서 실행을 깨운 요청자의 신원을 직접 읽는 공개 인터페이스는 확인하지 못했다. 게이트 승인은 채팅이나 Orca 항목으로 받은 서명으로, 팀 주문은 GitHub API의 원본 댓글로 검사한다.

[Orca 봇](https://orca.dev/docs/bots), [커넥터](https://orca.dev/docs/bots/connectors), [보안](https://orca.dev/docs/bots/security).
