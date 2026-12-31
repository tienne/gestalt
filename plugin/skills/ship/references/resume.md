- **이어서 할 때는 base와 검증 명령을 체크포인트 값으로 쓴다.** base 인자를 받았으면 아래 base 규칙을 먼저 따른다. pr-base는 다시 돌지 않는다. 검증 명령은 체크포인트의 `verifyCmd`를 한 줄로 보이고 ⓥ와 같은 확인을 한 번 받는다. 자동 진행이면 [검증 명령 정하기](../SKILL.md#검증-명령-정하기)로 지금 다시 찾은 명령이 `verifyCmd`와 같고 `verify-src-hash`가 지금 파일과 맞을 때만 알리고 진행한다. [검증 명령 정하기](../SKILL.md#검증-명령-정하기)의 merge-base 대조도 같이 통과해야 한다. 하나라도 다르거나 걸리면 크리티컬이라 멈추고 묻는다. 체크포인트 파일에만 있는 명령을 그대로 셸로 돌리지 않는다. 확인받은 뒤 [검증 명령 대조](../SKILL.md#검증-명령-대조--23과-45가-이-절을-쓴다) 절은 그대로 돈다. 그래서 `rm -f`도 건너뛴다 — 대조가 지난 실행의 `verify-src-hash`와 비교해야 한다
- **`stopped`가 있으면 지난 실행이 거기서 멈췄다는 뜻이다.** 그대로 이어가면 같은 자리에서 또 멈춘다. 멈춘 이유를 보이고 이어갈지 묻는다. 이어가서 다음 저장을 하면 이 표시는 저절로 지워진다
- 체크포인트 뒤에 커밋이 쌓였는데 이어서 하기로 했으면 2.4처럼 로컬 PR head부터 옮긴다. 그다음은 `phase`에 따라 간다
  - `phase`가 `4`면 ship이 직접 push하지 않는다. 4.5를 처음부터 다시 돈다. `review-reply`를 `prePushCheck`와 함께 부르고 자동 진행이면 `autoConfirm`도 넘긴다. 돌아온 뒤 ahead가 0이 아니면 [크리티컬 멈춤](../SKILL.md#크리티컬-멈춤)의 "`review-reply`가 푸시 없이 돌아옴" 행대로 `git log --oneline @{u}..HEAD`를 보이고 멈춰서 묻는다
  - `phase`가 `ci`면 [CI 확인](../SKILL.md#ci-확인)의 ⓒ "고친다" 순서를 따른다. 검증 명령 대조와 검증을 먼저 돌고 둘 다 통과해야 push한 뒤 CI 확인을 다시 한다. 대조나 검증이 실패하면 push하지 않고 멈춘다
- 2.5에서 센 연속 횟수는 이어서 할 때 0부터 다시 센다. 체크포인트에는 이슈 수만 있고 이슈 내용은 없다
- "처음부터 한다"를 고르면 `checkpoint.json`까지 지우고 새로 시작한다. 안 끝난 로컬 PR은 Phase 1이 다시 찾아 쓴다. 리베이스나 amend로 이력에서 떨어진 PR도 [같은 규칙](../SKILL.md#이력에서-떨어진-로컬-pr)으로 다시 찾는다. 이 브랜치의 PR이면 head를 맞춰 이어 쓰고 애매하면 묻는다
- `EXIT=1`이면 명령 자체가 실패한 것이다(git 오류나 `--dir` 오류). 체크포인트가 깨졌으면 `EXIT=1`이 아니라 `mismatch`의 `unreadable`로 온다. stderr를 보이고 처음부터 할지 묻는다

## base 인자를 받았을 때

**base 인자를 받았고 체크포인트가 있으면 `status`를 따르기 전에 base부터 맞춘다.** 체크포인트에는 base 대조가 없어서 `match`로 나와도 사용자가 이번에 준 base는 무시되고 체크포인트의 base가 쓰인다. 그대로 가면 PR이 옛 base로 올라간다.

1. [Phase 0](../SKILL.md#phase-0--사전-점검)의 base 인자 규칙대로 pr-base 0절 이름 검사부터 건다. 걸리면 거기서 멈추고 묻는다
2. 통과한 인자를 `checkpoint.base`와 비교한다. 같으면 본문의 `status` 표대로 간다
3. 다르면 `status`가 `match`여도 `mismatch`처럼 다룬다. "체크포인트 base({checkpoint.base})로 이어간다 / 새 base({인자})로 처음부터 한다 / 멈춘다"로 묻는다
4. 새 base로 처음부터 하면 `checkpoint.json`을 지우기 전에 체크포인트의 로컬 PR을 `gestalt pr close <localPrId> --reason "base 변경"`으로 종료한다. 종료하지 않으면 Phase 1이 옛 base로 만든 로컬 PR을 다시 쓴다
5. 체크포인트에 `prNumber`가 있으면 새 base 선택지를 빼고 "GitHub PR이 이미 {checkpoint.base}로 열려 있다"를 보인 뒤 이어간다와 멈춘다만 묻는다

`unreadable`이면 비교할 base가 없으니 이 비교를 건너뛴다.
