## approve-gate 부르기

```bash
gestalt review-loop approve-gate --pr <PR URL> --scope <precondition|thisRound|none> \
  --issue <lookupBlocked|noGitHubRemote|relatedPrUnconfirmed> --reference-check-skipped \
  --user-choice <proceedWithoutRefs|wait> --event <본문에서 계산한 값> --round <rounds의 nextRound> --record
```

`--scope`는 사용자가 이 세션 어디서든 직접 한 말로 approve를 명시했는지에 따라 정합니다. 처음부터 조건으로 걸었으면 `precondition`, 이번 라운드에 말했으면 `thisRound`, 아니면 `none`입니다. `--issue`는 1.02단계와 1.04단계, 1.17단계에서 실제로 잡힌 것만 넣고 여러 개면 반복합니다. `--reference-check-skipped`와 `--user-choice`도 해당하는 라운드에만 붙입니다. GitHub PR이면 `--pr`을 꼭 넣습니다. 빠지면 어느 PR인지 몰라 위험 등급을 안 보고 응답의 `risk`가 `null`로 옵니다. 그 응답으로는 `APPROVE`를 게시하지 않고 `--pr`을 붙여 다시 부릅니다. PR이 없는 리뷰면 `--pr`을 뺍니다. 명령이 실패해 출력이 없으면 `APPROVE`를 게시하지 않습니다. 막힌 판정은 `APPROVE`를 `COMMENT`로 내립니다. 다른 이벤트는 그대로입니다. 이 값이 SKILL.md 본문의 계산과 다르면 `approve-gate` 쪽이 맞습니다.

**막는 규칙은 셋이고 `approve-gate`가 적용합니다.** 이 문서가 다시 계산하지 않습니다.

1. 조회 막힘, 원격 없는 레포, 연관 PR 미확정 셋을 한 규칙으로 봅니다. 이 중 하나라도 **이번 라운드에 새로 생겼으면** 사용자가 approve를 명시했어도 막습니다. 사용자가 그 상태를 보고 명시한 게 아니기 때문입니다. 이전 라운드에 생겼고 이번 라운드에 새로 생긴 게 없는데 사용자가 명시했으면 허용합니다. 이전 라운드부터 이어졌는데 명시가 없으면 이때도 막습니다.
2. 참조 검사를 비워둔 채 진행한 라운드는 사용자가 approve를 명시하지 않으면 막습니다.
3. 변경의 위험 등급이 `high`거나 등급을 못 구한(`unknown`) PR은 사용자가 approve를 명시하지 않으면 막습니다. `medium`과 `low`는 안 막고 리포트에만 적습니다. 등급은 PR이 갈라진 커밋의 [구조 규칙](https://github.com/tienne/gestalt/blob/main/docs/structure-rules.md)으로 매기므로 PR이 규칙을 지우거나 낮춰도 안 바뀝니다.

등급을 인자로 넘기는 자리는 없습니다. `review_start`가 준 등급과 `approve-gate`의 등급이 다르면 게시 이벤트는 `approve-gate`를 따릅니다.

**막혔으면 그 이유를 리포트에 적습니다.** 응답의 `reason`을 [결과 표시](../SKILL.md#결과-표시)의 **판정** 줄 아래에 한 줄로 옮깁니다. 참조 검사를 비워둔 라운드면 그 줄 바로 옆에 "참조 검사가 빠졌어요" 표시가 이미 있으므로, 이유 줄이 "그래서 approve는 안 나갔어요. 원하시면 approve를 명시해 주세요"로 이어지게 씁니다. 위험 등급 때문에 막혔으면 등급과 걸린 규칙 이름(`unknown`이면 못 구한 원인)을 빼지 않고 옮긴 뒤 같은 안내로 잇습니다. 이유 없이 `COMMENT`만 나가면 사용자는 approve가 왜 안 나갔는지 알 길이 없습니다.

**`postVerdict`가 `false`면 본문의 계산을 하지 않고 `event=COMMENT`로 고정합니다.** 인라인 코멘트는 그대로 올라가고 PR의 리뷰 상태만 안 건드립니다. 부르는 쪽이 판정을 자기가 내겠다는 뜻이라, 여기서 `APPROVE`나 `REQUEST_CHANGES`를 먼저 내보내면 그쪽 판정이 도착하기 전에 리뷰 상태가 정해집니다. `COMMENT`는 기존 상태를 안 바꾸므로 뒤이어 오는 판정이 그대로 섭니다.

이 값은 `prTarget`이 `github`일 때만 걸립니다. 로컬 PR은 `review_publish`가 파이프라인과 같은 경계로 판정을 정하므로 부르는 쪽이 그걸 억제할 이유가 없습니다.

**부르는 쪽이 게시 결과를 확인할 수 있게 합니다.** `postVerdict: false`로 불렀는데 이 스킬이 그 값을 못 읽고 `APPROVE`나 `REQUEST_CHANGES`를 내보냈다면, 그쪽 판정이 도착하기 전에 리뷰 상태가 이미 정해집니다. 게시 직후 `gh pr view <번호> --json reviewDecision`으로 상태를 확인해 `postedReview`에 담아 돌려줍니다 — 부르는 쪽이 그 값으로 어긋남을 알아챕니다.

> **본인 PR 예외 (github)**: GitHub는 PR 작성자 본인이 자기 PR을 `APPROVE`/`REQUEST_CHANGES`하는 걸 막습니다(422). `gh pr view --json author`와 `gh api user`로 작성자가 현재 사용자와 같은지 확인하고 같으면 `event=COMMENT`로 폴백해 게시합니다 (접두어 r/c/a는 본문에 그대로 유지). 이때 사용자에게 "본인 PR이라 승인/변경요청 상태는 못 걸어서 코멘트로 남겼어요"라고 한 줄 알립니다.

## 게시

작성한 코멘트를 한 번의 리뷰로 묶어 게시합니다. 이슈마다 개별 호출하지 않고 `comments` 배열로 모읍니다. `event`는 SKILL.md 본문에서 계산한 값입니다. 다만 `approve-gate`를 불렀으면 그 응답의 `event`를 대신 넣습니다. `postVerdict`가 `false`거나 본인 PR이면 앞의 두 값과 상관없이 위 규칙대로 `COMMENT`를 넣습니다. `approveWhenNoBlocking`을 끄고 approve도 명시하지 않은 라운드에서 `APPROVE`가 나왔는데 사용자가 승인을 거절했거나 autoConfirm이라 묻지 않았을 때도 `COMMENT`를 넣습니다([`post-confirm.md`](./post-confirm.md)). 이 마지막 경우에만 `--record`로 부르는 `approve-gate`의 `--event`도 `COMMENT`로 넘깁니다.

```bash
gh api repos/{owner}/{repo}/pulls/{number}/reviews \
  -f event=<REQUEST_CHANGES|COMMENT|APPROVE> \
  -f body="<요약 한 줄 — code-review-writer가 작성한 overall summary>" \
  --input <(jq -n '{ comments: [ { path: "...", line: 42, side: "RIGHT", body: "..." } ] }')
```

- `line`은 diff의 **우측(신규) 라인**을 기준으로 하고 `side: "RIGHT"`를 명시합니다. 삭제된 라인을 짚어야 하면 `side: "LEFT"`를 씁니다.
- 라인 매핑이 불확실한 이슈(파일 전반에 걸치거나 구조적인 것)는 인라인 대신 리뷰 `body` 요약에 한 줄로 넣습니다. 임의 라인에 억지로 붙이지 않습니다.
- 게시 후 리뷰 URL을 사용자에게 보여줍니다.

JSON 제어문자가 깨지지 않도록 코멘트 본문은 셸 변수 echo 파이프 대신 `jq`로 직접 조립하거나 파일로 떨궈 `--input`으로 전달합니다.
