**직전 라운드가 기준으로 삼은 연관 PR head도 여기서 읽습니다.** 1.04단계가 라운드 기록 디렉토리(`gestalt review-loop rounds` 응답의 `dir`)에 `related-pr-heads.json`을 남깁니다. 그 파일의 `headSha`가 `sinceSha`와 같으면 `relatedPrHeads`를 `priorRelatedPrHeads`로 들고 갑니다. 다르거나 파일이 없으면 비워 둡니다. 연관 PR이 움직였는지는 1.04단계가 이 값으로 봅니다.

**기획서 버전도 같은 자리에서 읽습니다.** 1.65단계가 같은 디렉토리에 `spec-version.json`을 남깁니다. 이 파일의 `headSha`가 `sinceSha`와 같으면 `planVersion`을 `priorPlanVersion`으로, `planSource`를 함께 들고 갑니다. 다르거나 파일이 없으면 비워 둡니다. 기획서가 바뀌었는지는 1.6단계가 이 값으로 봅니다.

## 재리뷰로 볼지 정하기

아래를 위에서부터 보고 처음 걸리는 행을 따릅니다.

| 순서 | 조건 | `roundMode` | 알림 (`roundNote`) |
| --- | --- | --- | --- |
| 1 | 직전 리뷰가 없다 | `full` | 이 PR에 남긴 직전 리뷰가 없어서 전체 변경을 봐요 |
| 2 | `sinceSha`가 `headSha`와 같다 | `unchanged` | 직전 리뷰({sinceSha 앞 7자리}) 이후 코드가 안 바뀌었어요. 직전 라운드 코멘트와 답글만 다시 봐요 |
| 3 | `git merge-base --is-ancestor <sinceSha> <headSha>` 종료 코드 0 | `incremental` | 직전 리뷰({sinceSha 앞 7자리}) 이후 변경 위주로 봐요 |
| 4 | 종료 코드 1 (rebase나 force push로 조상이 아니다) | `narrowed` | rebase가 있어 PR 파일로 좁혀 비교했어요(base 쪽 변경이 섞일 수 있어요) |
| 5 | 종료 코드 128 (커밋이 로컬에 없다) | 아래 fetch 뒤 3번부터 다시 | — |
| 6 | fetch 뒤에도 128 | `full` | 직전 리뷰 커밋({sinceSha 앞 7자리})을 로컬에서 못 찾아서 전체 변경을 봐요 |

2번을 3번보다 먼저 봅니다. `--is-ancestor`는 같은 커밋을 주면 0을 내서 코드가 안 바뀐 라운드를 `incremental`로 잘못 읽습니다. 0과 1 말고 다른 종료 코드는 128과 같게 봅니다.

5번에서는 없는 커밋만 한 번씩 받아 옵니다. remote는 [`baseRemote`](../SKILL.md#base-저장소-remote-baseremote)이고 비어 있으면 받지 않고 6번으로 갑니다.

```bash
git cat-file -e "<sinceSha>^{commit}" || git fetch -- <baseRemote> <sinceSha>
git cat-file -e "<headSha>^{commit}" || git fetch -- <baseRemote> <headSha>
```

**rebase가 있어도 재리뷰를 끄지 않습니다.** 실제 기록에서 반영 누락이 라운드마다 다시 나온 PR이 1라운드와 2라운드 사이에 rebase했습니다. 거기서 전체 리뷰로 돌아가면 이 단계가 가장 필요한 PR에서 꺼집니다. 대신 PR이 건드린 파일로 좁혀 비교하고 base 쪽 변경이 섞일 수 있다고 알립니다.

`roundMode`가 `incremental`이나 `narrowed`면 `roundDiff`와 `roundFiles`를 정합니다.

| `roundMode` | `roundDiff` | `roundFiles` |
| --- | --- | --- |
| `incremental` | `git diff <sinceSha>..<headSha> -- <PR 파일>` | `git diff --name-only <sinceSha>..<headSha> -- <PR 파일>` |
| `narrowed` | `git diff <sinceSha> <headSha> -- <PR 파일>` | `git diff --name-only <sinceSha> <headSha> -- <PR 파일>` |

`<PR 파일>`은 이 PR이 건드린 파일입니다. GitHub PR은 1단계 목록을 그대로 씁니다. 1단계가 점 세 개(`base...head`)로 뽑아 base 쪽 변경이 안 섞여 있습니다. 로컬 PR은 `baseRef`가 있으면 `git diff --name-only <baseRef>...<headSha>`로 다시 뽑습니다. 로컬 PR의 `baseSha`는 PR을 만든 시점 값으로 남아 있습니다. 그 사이 base를 merge로 들였으면 1단계 목록에 base 쪽 파일이 섞입니다. `baseRef`가 없으면 1단계 목록을 씁니다.

`incremental`도 `-- <PR 파일>`로 좁힙니다. base를 rebase가 아니라 merge로 들인 라운드는 조상 관계가 이어져 `incremental`로 옵니다. 그대로 두면 base 쪽 변경이 이번 라운드 변경으로 섞입니다.

sha는 둘 다 적습니다. 리뷰어가 도는 워크트리의 HEAD는 리뷰 대상 head가 아닐 수 있어서(1.1단계) `..HEAD`로 쓰면 엉뚱한 범위를 봅니다. **`roundFiles`가 비면 `unchanged`로 바꿉니다.** base만 따라간 rebase처럼 커밋은 바뀌었는데 PR 파일은 그대로인 라운드입니다.

**`unchanged`여도 멈추지 않습니다.** 판정이 안 나오면 부르는 쪽이 깨집니다. `ship`은 답글만 단 라운드에서 판정을 받아야 다음으로 가고 `review-loop`도 코드가 그대로인 재리뷰 요청에서 판정을 기다립니다. 그래서 리뷰는 돌리되 3단계 리뷰어에게 직전 라운드 코멘트와 답글만 보게 합니다.
