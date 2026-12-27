`found`면 이 PR이 표시가 가리킨 작업을 하는지 맞춰 봅니다.

```bash
refsTmp=<본문 1.17단계에서 쓴 경로>
gestalt harness-refs followup check --markers "$refsTmp/followup-find.json" \
  --pr <번호> --repo <owner/name> --json > "$refsTmp/followup-check.json"
```

로컬 PR은 `--pr` 대신 `--body-file "$refsTmp/pr-body.md"`와 `--diff-file "$refsTmp/pr.diff"`를 넘깁니다. `pr-body.md`는 1.04단계와 같은 파일이고 1.04단계를 안 돌렸으면 파일 쓰기 도구로 `prContext.body`를 적어 만듭니다. `pr.diff`는 1단계의 diff를 그대로 떨군 파일입니다.

`followup-check.json`에서 쓰는 필드는 `status`(`blocked`, `needsComment`, `ok`), `results`(항목마다 `marker`, `source`, `match.missingTerms`, `actions`), `upstreamBlocked`입니다. `status`가 `blocked`면 본문 1.17단계의 `blocked`와 같게 다룹니다. `ok`면 리포트의 후속 작업 절에 이행한 표시만 한 줄씩 적습니다.

`actions`마다 3.7단계 이슈 초안에 하나씩 올립니다.

| `actions` | 뜻 |
| --- | --- |
| `askBodyMention` | 이 PR 본문에 원래 PR(`originRepo#originPrNumber`)이 안 적혔습니다. 본문에 명시해 달라는 코멘트입니다 |
| `missingWork` | 표시가 가리킨 작업이 이 PR 본문과 diff에서 안 보입니다. 빠졌는지 다른 PR에서 하는지 묻는 코멘트입니다 |
| `wrongRepo` | 표시가 가리킨 레포가 이 PR의 레포와 다릅니다. 작업할 레포가 바뀌었으면 원래 PR 스레드에 알려 달라는 코멘트입니다 |
