## 경로 따라가기로 찾은 자리 (3.5단계)

3.5단계 `continuityVerdict.driftFindings` 가운데 message가 `경로 따라가기:`로 시작하는 항목도 하나씩 이슈로 더합니다. 경로 따라가기로 나온 막힘은 작성자가 고쳐야 풀리는데 `driftFindings`는 인라인 코멘트로 안 나갑니다. 이슈로 올려야 검증기가 그 전제를 다시 확인하고 4.7단계 코멘트와 로컬 PR 게시, `review_fix`까지 기존 경로로 흐릅니다.

| 필드 | 값 |
| --- | --- |
| `id` | `continuity-judge:path-walk-<순번>` |
| `severity` | `"high"` |
| `category` | `"rule-coherence"` |
| `reportedBy` | `"continuity-judge"` |
| `file`, `line` | message에 적힌 부딪힌 규칙 가운데 이번 변경이 바꾼 첫 자리. 절차 문서가 그 자리를 맨 앞에 적게 합니다. diff 밖 줄을 고르면 GitHub이 그 코멘트 하나 때문에 리뷰 전체를 422로 거부합니다 |
| `message` | 그 `driftFindings` 항목의 message 그대로 |
| `suggestion` | 부딪힌 규칙 가운데 하나를 고쳐 정상 경로가 끝까지 가게 한다는 제안. message에서 어느 쪽을 어떻게 고칠지 읽히면 그만큼 구체적으로 적습니다 |

여기서는 `continuityVerdict`의 `driftFindings`에서 빼지 않습니다. 검증기가 이 이슈를 drop했을 때만 본문 3.7단계의 결과 반영에서 짝을 맞춰 뺍니다. 3.5단계 프롬프트는 여전히 리뷰어 `issues`를 받지 않습니다. 합치는 건 여기서 메인이 합니다.

## 연관 PR과 세 상태 판정 (1.04단계)

**1.04단계가 넘긴 자리도 이슈로 더합니다.** 세 상태 판정의 `mergeOrder`, `defect`, `relatedRemovesUsed`와 본문 링크 제안, 작성자 질문입니다. 작성자 질문은 세 상태 판정의 `unconfirmedRelatedPrs`에 든 후보마다 하나입니다. `id`는 `harness-refs:<status 또는 bodyLink, authorQuestion>-<순번>`, `reportedBy`는 `"harness-refs"`입니다. 경로 따라가기 이슈처럼 `id` 앞부분과 `reportedBy`를 맞춥니다. 문구의 `{value}`는 판정의 `identifier.value`, `{target}`은 `targetRepo`, `{related}`는 `basis.relatedPr`의 `repo#number`입니다.

| 자리 | `severity` | `category` | `message` |
| --- | --- | --- | --- |
| 머지 순서 (`mergeOrder`) | `"warning"` | `"harness:mergeOrder"` | 머지 순서: `{value}` 참조가 main의 {target}에서는 깨지고 {related} head에서 풀립니다. 결함은 아니지만 {related}가 먼저 머지돼야 합니다. 이 PR이 먼저 들어가면 그 사이에 참조가 깨집니다 |
| 결함 (`defect`) | `"high"` | `"harness:crossRepoRef"` | `{value}` 참조가 {target}에서 깨지고 연관 PR을 넣어도 풀리지 않습니다. 연관 PR이 없으면 "main의 {target}에서 깨지고 이를 푸는 연관 PR이 없습니다"로 씁니다 |
| 두 PR 알림 (`relatedRemovesUsed`) | `"high"` | `"harness:crossRepoRef"` | {related}가 이 PR이 쓰는 `{value}`를 지웁니다. 둘 다 머지되면 이 참조가 깨지니 두 PR 가운데 한쪽을 맞춰야 합니다. 어느 쪽을 맞출지 {related}와 함께 정해 주세요 |
| 본문 링크 제안 (`suggestBodyLink`) | `"warning"` | `"harness:relatedPr"` | 레포를 넘는 수정인데 본문에 연관 PR 링크가 없습니다. {확정된 연관 PR의 repo#number} 링크를 본문에 적어 두면 다음 리뷰도 같은 PR을 기준으로 봅니다 |
| 작성자 질문 (`needsAuthorAnswer`) | `"warning"` | `"harness:relatedPr"` | {후보의 repo#number}가 이 PR과 함께 머지돼야 하는 연관 PR인가요? 참조 대상을 건드려 후보로 잡혔지만 확정할 근거가 없어 이번 판정에는 쓰지 않았습니다 |

`file`과 `line`은 이 PR diff에서 `{value}`가 바뀐 첫 줄입니다. 본문 링크 제안과 작성자 질문은 레포를 넘는 참조 후보(1.02단계 `candidates` 가운데 `targetRepo`가 이 레포가 아닌 것)가 걸린 diff 줄 가운데 첫 자리입니다. diff 안에서 자리를 못 찾으면 이슈로 올리지 않고 [결과 표시](../SKILL.md#결과-표시)의 연관 PR 절에만 남깁니다. diff 밖 줄을 고르면 GitHub이 리뷰 전체를 422로 거부합니다.

`harness-reviewer`가 같은 참조를 `harness:forwardRef`나 `harness:backwardRef`로 올렸으면 하나로 합치고 severity는 세 상태 판정 쪽을 씁니다. 다만 `harness-reviewer` 원본이 critical이면 합치지 않고 그 원본의 id로 따로 둡니다. 세 상태 판정은 세 커밋을 git으로 실제로 맞춰 본 결과입니다. `blocked` 판정은 이슈로 올리지 않습니다.

`relatedRemovesUsed`의 연관 PR 쪽 알림은 [본문의 동의 규칙](../SKILL.md#입력-준비-메인)대로 동의를 받았을 때만 이 명령으로 올립니다.

```bash
refsTmp=<1.02단계에서 만든 절대 경로>
gh pr comment <번호> --repo <owner/name> --body-file "$refsTmp/notify-<번호>.md"
```

본문은 "<이번 PR의 repo#number>가 쓰는 `{value}`를 이 PR이 지웁니다. 둘 다 머지되면 그쪽 참조가 깨집니다. 어느 쪽을 맞출지 두 PR에서 함께 정해 주세요." 한 문단입니다. 동의가 없으면 올리지 않고 리포트에만 남깁니다.

## 후속 작업 표시 (1.17단계)

**1.17단계가 넘긴 자리도 이슈로 더합니다.** `followup-check.json`의 `actions` 하나가 이슈 하나입니다. `id`는 `harness-followup:<action>-<순번>`, `reportedBy`는 `"harness-followup"`, `category`는 `"harness:followUp"`입니다. 문구의 `{origin}`은 `marker.originRepo#marker.originPrNumber`, `{work}`는 `marker.plannedWork`, `{target}`은 `marker.targetRepo`, `{missing}`은 `match.missingTerms`입니다.

| 자리 | `severity` | `message` |
| --- | --- | --- |
| 본문 명시 (`askBodyMention`) | `"warning"` | 이 PR은 {origin} 리뷰에서 다음 PR로 미룬 작업("{work}")을 이어받는 것으로 보여요. 본문에 {origin}을 적어 두면 어느 약속을 이행하는지 다음 리뷰도 바로 찾습니다 |
| 빠진 작업 (`missingWork`) | `"warning"` | {origin} 리뷰에서 이 레포에서 하기로 한 "{work}"가 이 PR 본문과 diff에서 안 보여요 (안 보인 말: {missing}). 이 PR에 빠졌나요, 아니면 다른 PR에서 하나요? |
| 잘못된 레포 (`wrongRepo`) | `"warning"` | {origin} 리뷰의 후속 표시는 {target}을 가리키는데 이 PR은 다른 레포에 있어요. 작업할 레포가 바뀌었으면 {origin} 스레드에 알려 주세요 |

`file`과 `line`은 이 PR diff의 첫 변경 파일에서 처음 추가된 줄입니다. 셋 다 특정 줄의 결함이 아니라 PR 전체를 두고 하는 말이라 자리를 하나로 정해 둡니다. 추가된 줄이 없는 PR이면 이슈로 올리지 않고 [결과 표시](../SKILL.md#결과-표시)의 후속 작업 절에만 남깁니다.
