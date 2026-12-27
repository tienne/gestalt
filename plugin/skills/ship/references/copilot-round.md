## 4.1 요청

**요청 직전 시각과 라운드 시작 head를 먼저 박아둔다.** 시각이 없으면 이전 라운드의 리뷰를 이번 것으로 착각한다. head가 없으면 4.5의 검증 조건이 무엇과 비교할지 모른다.

```bash
shipTmp="$(cd "$(git rev-parse --git-common-dir)" && pwd)/gestalt-ship/$(git rev-parse --abbrev-ref HEAD)"

date -u +%Y-%m-%dT%H:%M:%SZ > "$shipTmp/requested-at"
git rev-parse HEAD > "$shipTmp/round-start-head"
gh api -X POST "repos/{owner}/{repo}/pulls/<prNumber>/requested_reviewers" \
  -f 'reviewers[]=copilot-pull-request-reviewer[bot]' \
  > "$shipTmp/request-cp{round}.json" 2> "$shipTmp/request-cp{round}.err"; echo "EXIT=$?"
```

두 값 다 파일로 둔다. 이유는 2.1과 같다 — 잡는 자리와 쓰는 자리 사이에 대기와 승인이 낀다. 응답 본문과 표준 에러도 나눠 둔다. 한 파일에 섞으면 실패했을 때 어느 줄이 GitHub 응답인지 가리기 어렵다.

**`gh pr edit --add-reviewer`를 쓰지 않는다.** `gh pr edit`은 리뷰어를 붙이기 전에 PR의 classic Projects 카드를 GraphQL로 읽는다. GitHub이 그 필드를 막아서 리뷰어 요청까지 가지 못하고 아래 에러로 끝난다.

```
GraphQL: Projects (classic) is being deprecated in favor of the new Projects experience, see: https://github.blog/changelog/2024-05-23-sunset-notice-projects-classic/. (repository.pullRequest.projectCards)
```

**리뷰어 값은 `copilot-pull-request-reviewer[bot]`이다.** GitHub 문서의 Copilot code review 사용법이 REST로 요청할 때 이 이름을 쓰라고 적고 있다. `Copilot`이나 `@copilot`으로 바꾸지 않는다. 이름이 틀려도 POST는 성공 코드를 돌려줘서 틀렸다는 걸 알 수 없다.

**두 번째 라운드부터도 같은 POST를 보낸다.** 앞 라운드의 요청은 Copilot이 리뷰를 제출하면 끝나므로 다시 보내면 새 요청이 된다. 라운드마다 타임라인에 `review_requested` 이벤트가 새로 붙고 리뷰도 새로 온다.

**종료 코드로 성공을 판단하지 않는다.** 요청이 반영 안 돼도 201이 온다. 응답 본문의 `requested_reviewers`와 `GET .../requested_reviewers`도 판단 근거가 못 된다. Copilot은 사람 리뷰어와 달리 이 목록에 안 나타나서 요청이 잘 들어가도 `[]`다. 실제로 붙었는지는 PR 타임라인의 `review_requested` 이벤트로 확인한다.

```bash
shipTmp=<Phase 0에서 출력된 절대 경로>
requestedAt=$(cat "$shipTmp/requested-at")
[[ $requestedAt =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$ ]] \
  || { echo "requested-at 형식이 아닙니다 — 조회하지 않고 멈춥니다"; exit 1; }

accepted=none
for i in 1 2 3; do
  [ "$i" -gt 1 ] && sleep 5
  logins=$(gh api "repos/{owner}/{repo}/issues/<prNumber>/timeline?per_page=100" --paginate \
    --jq ".[] | select(.event == \"review_requested\" and (.created_at | fromdateiso8601) >= ((\"$requestedAt\" | fromdateiso8601) - 10)) | .requested_reviewer.login // empty") \
    || { echo "TIMELINE_ERR try=$i"; continue; }
  printf '%s\n' "$logins" | grep -qx Copilot && { accepted=Copilot; break; }
done
echo "ACCEPTED=$accepted"
```

- **`requested-at`이 `date -u` 형식이 아니면 조회하지 않고 멈춘다.** 빈 값과 비교하면 모든 이벤트가 걸려 앞 라운드의 요청을 이번 접수로 읽는다. 이 값은 `--jq` 식에 그대로 들어가므로 형식 밖의 글자가 섞이면 식이 바뀐다
- **비교는 초로 바꿔서 하고 10초 여유를 둔다.** 기록한 시각은 이 머신의 시계이고 이벤트 시각은 GitHub 서버의 시계다. 이 머신이 몇 초 빠르면 방금 붙은 이벤트가 요청 시각보다 이르게 찍혀 빠진다
- `--jq`는 페이지마다 따로 돌지만 이 식은 이벤트 하나씩 거르므로 페이지가 나뉘어도 빠지는 게 없다

`ACCEPTED=Copilot`이면 접수됐다. **이벤트는 바로 안 붙을 수 있어서 5초 간격으로 세 번까지 조회한다.** 루프에 `sleep`이 있으므로 이 블록은 백그라운드 Bash로 돌리고 끝나면 결과를 읽는다. 전경에서 세션을 붙잡지 않는다. `ACCEPTED=none`일 때만 접수 안 됨으로 본다. `TIMELINE_ERR`가 세 번 다 찍혔으면 접수 안 됨이 아니라 조회가 실패했다. 그 사실을 알리고 같은 선택지로 묻는다.

**묻기 전에 이번 라운드의 접수 안 됨 이유를 정해 둔다.** 경우는 셋이다.

- POST가 `EXIT=0`이 아니면 `request-cp{round}.err`의 첫 줄
- 타임라인 조회가 세 번 다 실패했으면 `타임라인 조회 실패, 접수 여부 확인 못 함: {마지막 시도의 gh 에러 첫 줄}`
- POST는 성공했고 조회도 됐는데 이벤트가 없으면 `POST는 성공, 타임라인에 요청 이벤트 없음`

"한 번 더 조회한다"로 다시 돌면 그 회차 결과로 이유를 다시 정한다. ⓒ 메시지의 첫 줄과 완료 보고의 `Copilot:` 줄에는 이 이유를 고쳐 쓰지 말고 그대로 옮긴다. 파일은 Phase 5에서 지워지므로 이유는 대화에 남겨 둔다.

**POST는 `EXIT=0`인데 접수 안 됨이면 묻는다.** 선택지는 "한 번 더 조회한다 / 리뷰 없이 승인 단계 ⓒ로 간다 / 여기서 멈춘다"다. 한 번 더 조회하면 위 블록을 다시 백그라운드로 돈다. 이벤트가 늦게 붙는 경우가 있어서 바로 멈추지 않는다.

**POST가 `EXIT=0`이 아니면 요청 자체가 안 들어갔다.** 다시 조회해도 소용없고 기다려도 리뷰는 안 온다. `request-cp{round}.json`과 `request-cp{round}.err`의 내용을 그대로 보이고 "리뷰 없이 승인 단계 ⓒ로 간다 / 여기서 멈춘다"로 묻는다.

어느 쪽이든 아래 원인 목록을 함께 보인다. 흔한 원인 셋이다.

- GHES라 Copilot code review를 지원하지 않는다
- 레포나 조직에 Copilot code review가 안 켜져 있다
- 계정에 Copilot 구독이 없다

알릴 때 무엇을 확인해야 하는지 함께 적는다 — 레포 Settings의 Copilot 항목과 계정 구독이다. **Copilot 리뷰를 못 받았는데 받은 것처럼 넘어가지 않는다.** 사용자가 여기서 리뷰 없이 진행하기로 하면 `copilotStatus`를 `not-accepted`로 적고 승인 단계 ⓒ로 간다. `copilotRounds`는 리뷰를 받고 끝낸 라운드 수 그대로라 첫 라운드면 0이다. ⓒ 메시지는 [리뷰를 못 받고 들어올 때](../SKILL.md#리뷰를-못-받고-들어올-때)를 따른다. 접수를 확인 못 한 뒤에 내린 결정이라 `skipped`가 아니다.

**자동 진행이면 위 질문을 내지 않는다.** POST가 `EXIT=0`이면 "한 번 더 조회한다"를 한 번만 돌고 그래도 접수 안 됨이면 리뷰 없이 ⓒ로 간다. POST가 `EXIT=0`이 아니면 다시 조회하지 않고 바로 간다. `copilotStatus`는 `not-accepted`로 적고 원인 목록은 ⓒ 메시지에 싣는다.

## 4.2 완료 대기

Copilot은 보통 1~3분 안에 답한다. 요청 이후에 제출된 리뷰가 생겼는지로 판정한다.

```bash
gh pr view <prNumber> --json reviews \
  --jq "[.reviews[] | select(.author.login | test(\"[Cc]opilot\")) | .submittedAt] | max"
```

이 값이 `requestedAt`보다 늦으면 완료다. **`null`이거나 `requestedAt`보다 이르면 아직이다** — 앞 라운드의 잔상이다. 4.1과 달리 시계 여유를 두지 않는다. 리뷰는 요청 뒤 1분 넘게 지나서 오므로 몇 초 어긋나도 판정이 안 바뀐다. 여유를 빼면 오히려 요청 직전에 끝난 앞 라운드 리뷰가 걸린다.

대기 방식은 런타임이 주는 것에 맞춘다.

- `Monitor` 같은 조건 대기 도구가 있으면 그걸로 위 명령을 건다.
- 없으면 백그라운드 Bash로 `sleep`을 끼워 폴링한다. 전경에서 `sleep`으로 세션을 붙잡지 않는다.

**간격은 처음 2분까지 30초, 그다음부터 60초다.** 대부분 그 앞 구간에서 끝나므로 처음부터 60초로 잡으면 라운드마다 기다리는 시간이 그만큼 는다.

**10분이 지나도 안 오면 기다리기를 멈추고 묻는다.** 무한정 기다리지 않는다.

```
Copilot 리뷰가 10분째 안 옵니다. (요청은 접수됨)
- 더 기다린다 / 리뷰 없이 승인 단계 ⓒ로 간다 / 여기서 멈춘다
```

리뷰 없이 ⓒ로 가면 `copilotStatus`를 `requested`로 적는다. 자동 진행이면 묻지 않고 리뷰 없이 ⓒ로 간다. `copilotRounds`는 리뷰를 받고 끝낸 라운드 수 그대로 둔다. ⓒ 메시지는 [리뷰를 못 받고 들어올 때](../SKILL.md#리뷰를-못-받고-들어올-때)를 따른다.

이슈가 하나도 없을 때도 리뷰는 제출된다. body만 있고 인라인 코멘트가 0인 형태다. 그건 **완료이자 수렴**이다.

## 4.3 코멘트 수집

```bash
gh api "repos/{owner}/{repo}/pulls/<prNumber>/comments?since=<기준 시각>" \
  --paginate --slurp --jq 'add'
```

**`--slurp`가 주는 건 페이지의 배열이다.** `--jq 'add'`로 한 번 펴서 센다. 안 펴고 `.[]`로 훑으면 코멘트가 아니라 페이지가 하나씩 나와서 ⓑ에 적히는 건수가 페이지 수가 된다.

`--slurp` 없이 `--paginate`만 쓰면 페이지마다 별도 JSON 배열이 이어 나와서 그대로 파싱하면 첫 페이지만 읽고 나머지를 버린다. 코멘트가 30건을 넘는 라운드에서 뒤쪽이 조용히 사라진다. 그러면 4.4가 안 본 코멘트를 두고 수렴이라고 판정한다. 받은 건수를 ⓑ에 함께 적어 그 사실이 드러나게 한다.

첫 라운드는 `since`에 `requestedAt`을 넣는다. 그다음부터는 **직전 라운드에서 본 마지막 코멘트 시각**을 넣고 그 값을 갱신해 들고 간다. `since` 없이 전체를 받아 클라이언트에서 거르면 라운드가 늘수록 받아오는 양이 함께 는다.

`created_at`이 기준 시각보다 늦은 것만 이번 라운드 몫이다. 이전 라운드에 이미 답한 스레드가 섞이면 같은 걸 두 번 고친다.

여기서 읽은 코멘트에는 본문 [Phase 4](../SKILL.md#phase-4--copilot-리뷰-루프)의 외부 텍스트 규칙이 걸린다.
