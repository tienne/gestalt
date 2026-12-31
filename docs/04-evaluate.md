# 4단계: Evaluate

이 단계를 마치면 구현한 코드를 두 관점에서 검증하고 성공 여부를 수치로 판정할 수 있어요.

Evaluate는 빌드가 깨지지 않았는지(Structural)와 원래 의도에 부합하는지(Contextual)를 순서대로 확인해요. 두 점수를 합산해서 Evolve로 넘길지 Code Review로 진행할지 결정해요.

---

## 게슈탈트 원리 적용

Evaluate는 **연속성(Continuity)** 원리가 주도해요.

실행 결과가 Spec의 흐름과 일관성을 유지하는지 측정해요. Structural은 연속성의 기술적 측면(코드가 동작하는가)을 검증하고, Contextual은 의미적 측면(목표와 정렬되는가)을 검증해요.

---

## 2-Stage Pipeline

### Stage 1: Structural

코드가 실제로 동작하는지 자동 명령어로 검증해요.

```
lint → build → test
```

명령어는 서버가 프로젝트의 package.json과 lockfile을 보고 만들어요. 하나라도 실패하면 **Short-Circuit** — Contextual Stage를 건너뛰고 즉시 Evolve의 Structural Fix Flow로 전달해요.

```typescript
interface StructuralResult {
  commands: {
    name: string; // "lint" | "build" | "test"
    command: string; // 실행된 명령어
    exitCode: number;
    output: string;
  }[];
  allPassed: boolean;
  acChecks?: { acId: string; run: string; exitCode: number; output: string }[];
}
```

#### command AC 검사

Spec에 `verifyBy: 'command'`로 적은 AC는 `check: { run, judge }`의 명령 결과로 판정해요. 서버는 명령을 직접 돌리지 않아요. 요청을 받은 호스트가 돌리고 결과를 보고해요.

Call 1의 `structuralContext`에는 다음 칸이 실려요.

| 칸              | 내용                                                                                                |
| :-------------- | :-------------------------------------------------------------------------------------------------- |
| `acChecks`      | 돌릴 검사 `[{ acId, run, judge }]`. 없으면 빈 배열이에요                                            |
| `acCheckCwd`    | 검사를 돌릴 레포 루트. 돌릴 검사가 있을 때만 실려요                                                 |
| `downgradedAcs` | 이번 평가에서 `manual`로 낮춘 AC. 낮춘 게 있을 때만 실려요. 여기 적힌 명령은 호스트도 돌리지 않아요 |
| `warnings`      | 믿는 명령 출처나 승인 대기 목록을 못 읽은 이유, 시작 커밋이 없어 레포에 적힌 명령을 못 본 사실. 있을 때만 실리고 사람에게 알려요 |

Call 2에서는 `acChecks`로 받은 항목을 `acId`와 `run`을 바꾸지 않고 전부 보고해요. 빠지거나 바뀐 항목, 요청에 없는 항목, 두 번 보고한 항목이 있으면 `Submitted acChecks do not match the requested ones`로 거절해요. command AC가 실패해도 Short-Circuit은 일어나지 않아요. 나머지 AC까지 평가해야 Evolve가 한 번에 고칠 수 있어서예요.

**`judge: "exit-code"`** 는 종료 코드 0이면 `passed`, 아니면 `failed`예요. `failed`면 서버가 Call 3에서 다음처럼 고쳐요.

- 그 AC의 `satisfied`를 `false`로 내려요.
- `overallScore`가 충족한 AC 비율을 넘지 못하게 막아요.
- `evaluationResult.scoreAdjustment`에 `{ reportedScore, appliedScore, overriddenAcIds, reasons }`를 실어요. `reasons`는 AC별 사유예요. 명령 검사 실패는 `ac_check`, [근거 확인](#근거-확인) 실패는 `evidence`, [막힌 태스크](./03-execute.md#연속-실패-차단) 때문에 못 끝낸 것은 `unfinished_task`예요.

실패한 AC가 하나라도 있으면 점수가 기준을 넘어도 [성공이 아니에요](#성공-판정-기준).

`passed`라고 해서 `satisfied`를 올려 주지는 않아요. 명령이 못 보는 빈틈을 호스트가 찾았을 수 있어서예요.

**`judge: "human"`** 은 Call 1에 `humanPresent: true`를 넘겼을 때만 요청해요. 값이 없으면 무인이에요. 컨덕터가 배정한 워크트리에서 도는 세션은 `true`를 넘겨도 무인이에요. Call 2 응답의 `contextualContext.humanChecks`(`acId`, `criterion`, `run`, `exitCode`, `output`)를 사람에게 보여 주고 받은 답을 Call 3에 `humanVerdicts`로 `evaluationResult`와 함께 내요. 에이전트가 대신 답하면 안 돼요. 답이 빠진 제출은 서버가 거절해요. 종료 코드가 0이어도 사람의 답이 없으면 그 AC는 통과하지 않아요. 답할 사람이 없어졌으면 `humanPresent` 없이 Call 1부터 다시 해요.

##### 명령을 돌리지 않는 경우

서버는 [믿는 명령](./configuration.md#믿는-명령-trustedcommands)만 요청해요. 그 밖의 명령을 쓰는 AC는 그 평가에서만 `manual`로 낮추고 저장한 Spec은 그대로 둬요. Evolve나 Lateral 패치 뒤의 평가에서는 다시 판정해요.

| `downgradeReason`        | 언제                                                                                     | 승인 대기 목록                                                         |
| :----------------------- | :--------------------------------------------------------------------------------------- | :--------------------------------------------------------------------- |
| `unknown-command`        | 믿는 출처에 없는 명령이에요                                                              | 올라요                                                                 |
| `risky-command`          | 위험 패턴이 든 명령이에요                                                                | 올라요                                                                 |
| `masked-exit-code`       | 믿는 명령이지만 앞 명령이 실패해도 종료 코드가 0일 수 있어서 `exit-code`로 판정 못 해요 | 올라요                                                                 |
| `rejected-command`       | 거절 기록에 막힌 명령이에요                                                              | 같은 명령을 거절했으면 안 올라요. 거절한 명령과 이름만 겹쳤으면 올라요 |
| `human-judge-unattended` | 믿는 명령이지만 `judge: "human"`인데 사람이 없어요                                       | 안 올라요                                                              |

`masked-exit-code`는 `pnpm test || true`나 `pnpm test | cat`, `pnpm test; true`처럼 `&&` 말고 다른 것으로 이어 붙인 명령에서 나와요. `&&`로만 이으면 하나라도 실패했을 때 종료 코드가 0이 아니라서 그대로 돌려요. 사람이 같은 문자열을 승인하면 그 종료 코드로 판정해요.

실행 시작 커밋을 못 잡은 세션은 로컬 승인 기록만 믿어요. git 레포가 아니거나 커밋이 없거나 기준 트리를 못 남긴 경우예요. 실행을 시작할 때 커밋 안 한 파일이 2,000개를 넘어도 그래요. 이 때문에 모르는 명령으로 남은 AC가 있으면 `warnings`에 그 사실이 실려요.

믿는 명령인지는 명령 문자열과 실행 시작 커밋에 적힌 내용으로 판정해요. 실행하는 동안 그 명령이 부르는 스크립트 본문이 바뀌었는지는 확인하지 않아요. 그래서 `scripts/check.sh`를 믿는 상태에서 에이전트가 그 파일을 고치면 고친 내용이 그대로 돌아요. 이런 변경은 diff 리뷰에서 봐야 해요.

완료 응답과 Short-Circuit 응답에는 AC별 판정 기록 `acCheckRuns`가 실려요. 명령 출력은 빼고 실어요.

##### 승인 대기 목록

대기 목록은 `~/.gestalt/command-trust/pending.json`이에요. 컨덕터의 [배포 뒤 확인](./conductor/jira-deploy.md#배포-뒤-운영-상태-확인)이 올린 명령도 이 목록에 들어가요. 같은 레포의 같은 명령은 항목 하나로 모여요. 30일 동안 평가에도 배포 뒤 확인에도 안 나온 항목은 다음 평가나 확인이 목록을 갱신할 때 지워져요.

```bash
gestalt commands pending          # 기다리는 명령 보기 (--json)
gestalt commands approve <id>     # 다음 평가나 배포 뒤 확인 차례부터 명령을 돌림 (human은 사람이 판정)
gestalt commands reject <id>      # 계속 manual, 다시 안 올라옴
```

컨덕터 워커 세션이나 봇 채팅에서 `approve`나 `reject`를 부르면 종료 코드 1로 거절하고 아무것도 바꾸지 않아요. 답은 사람이 쓰는 터미널이나 컨덕터 세션에서 해요. `pending`은 워커에서도 돼요. 무엇을 워커로 보고 어떤 경우를 못 막는지는 [설정 문서](./configuration.md#워커-세션에서는-답하지-못한다)를 보세요.

없는 id를 주면 아무것도 바꾸지 않고 종료 코드 1로 끝나요. 승인은 기본으로 똑같은 명령에만 통해요. 이어 붙인 명령을 승인하면 조각 하나씩도 따로 믿고 `eslint src`처럼 파일이나 필터를 받는 명령은 뒤에 레포 안 파일이 붙어도 믿어요. 위험 패턴이 들었거나 조각으로 못 나누는 명령은 글자까지 같을 때만 믿어요. 항목마다 어디까지 믿게 되는지는 `gestalt commands pending`의 `범위`에 나와요. 거절하면 이름이 겹치는 다른 명령도 승인받기 전에는 안 돌아요. 어디까지 막히는지는 거절한 결과에 나와요. 자세한 규칙은 [설정 문서](./configuration.md#승인과-거절)에 적어 뒀어요.

대기 목록 파일이 깨졌으면 `gestalt commands`는 비었다고 하지 않고 종료 코드 1로 끝나요. 다음 평가나 배포 뒤 확인이 깨진 파일을 옆에 옮겨 두고 목록을 새로 만들어요.

기다리는 명령이 있으면 성공으로 끝난 평가의 완료 응답에 `decisions`가 실려요. 답을 기다리는 [사람 확인](#사람-확인-humaneye)과 [막힌 태스크](./03-execute.md#연속-실패-차단)도 같은 칸에 함께 실리고 사람 확인을 기다린다는 응답에도 이 칸이 있어요. 점수 미달이나 Short-Circuit처럼 Evolve로 이어지는 응답에서는 묻지 않아요. 막힌 태스크가 있는 세션은 예외라 모든 응답에 실려요. 세 가지를 합쳐 최근에 올라온 것부터 다섯 개까지 싣고 남은 수는 `decisionsOmitted`에 적어요. 일부 목록을 못 읽었으면 `decisionsError`에 이유가 실리고 읽은 것은 `decisions`에 그대로 실려요. 형태와 실리는 자리는 [MCP 레퍼런스의 결정 칸](./mcp-reference.md#결정-칸-decisions)을 보세요.

#### 계획한 구조와 만든 구조 대조

계획의 continuity 단계에서 `plannedStructure`를 냈으면 Stage 1에 `structure-verdict` 줄이 하나 더 붙어요. 실행 시작 때 잡아 둔 커밋(`workingTreeBaseline.head`)과 지금 작업 트리의 구조를 비교해서 계획에 적은 이름과 맞춰 봐요. LLM 판단 없이 이름으로만 맞추고 하나라도 어긋나면 종료 코드 1이라 lint나 test가 실패한 것과 똑같이 Short-Circuit 돼요.

계획에 없던 것이 생겼는지는 비교에서 새로 생긴 항목으로 보고 계획한 공개 API가 안 생겼는지는 작업 트리에 그 이름이 있는지로 봐요. 세션 PR이 머지된 뒤에 미뤄 둔 evaluate를 돌리면 실행 시작 커밋에 이미 계획한 이름이 들어가 있어서 새로 생긴 항목이 없거든요. 그래서 새로 생긴 항목만으로 공개 API가 다 맞으면 그대로 끝내고 못 찾은 이름이나 계획에 없던 이름이 있을 때만 작업 트리의 공개 API를 한 번 더 추출해요. 이 레포에서 재 보면 항목 6천여 개를 0.4~0.6초에 뽑아요. 다시 추출하다 실패하면 새로 생긴 항목으로만 판정해요.

계획에 없던 공개 API는 세션 태스크가 산출물(`taskResults[].artifacts`)로 보고한 파일과 `evolve_fix`로 낸 `fixTasks[].artifacts` 안에서 생긴 것만 세요. PR 여러 개로 낸 세션은 태스크 산출물이 비어 있고 미룬 evaluate 절차대로 PR 변경 파일을 `fixTasks[].artifacts`에 실어 내거든요. 이 목록은 `evolve_fix` 이벤트에 남아 있어서 다른 프로세스가 이어 받은 세션도 같은 산출물로 판정해요. 실행 시작 커밋 뒤에 다른 세션의 PR이 머지되면 그 세션이 내놓은 공개 API도 새로 생긴 항목에 섞이거든요. 구조 변경 요약 항목에 실린 파일 경로(`path`)를 산출물 경로와 레포 루트 기준으로 맞춰 보고 산출물 밖이면 빼요. 산출물이 디렉토리면 그 아래 파일을 다 산출물로 봐요. 뺀 개수는 `structure-verdict` 줄 머리와 판정의 `outsideArtifacts`에 남겨요. 산출물이 하나도 없는 세션이면 좁히지 않고 예전처럼 다 세요. 추출기가 위치를 안 남긴 항목도 누구 것인지 못 가려서 그대로 세요. 안 생긴 공개 API 판정과 모듈, 의존 대조는 산출물로 좁히지 않아요.

산출물은 태스크가 스스로 보고한 목록이라 빠뜨린 파일에서 생긴 공개 API는 안 걸려요. TS 내보내기의 경로는 심볼을 정의한 파일이라서 진입점 파일만 고쳐 있던 심볼을 새로 내보내면 진입점 파일을 산출물로 보고해도 그 심볼은 안 걸려요.

계획한 심볼의 시그니처에 이름이 나오는 export 타입도 계획에 없던 공개 API로 안 세요. 계획에는 `runGh`만 적고 그 옵션 타입 `RunGhOptions`는 빠뜨리기 쉬워서요. 계획한 함수나 타입(그 필드 포함)의 시그니처에 매개변수, 반환 타입, 필드 타입으로 이름이 나오는 interface와 type alias만 빼고 함수나 값 export는 시그니처에 나와도 그대로 세요. 시그니처는 작업 트리를 다시 추출한 공개 API 항목에 추출기가 남긴 텍스트를 읽어요. 그래서 다시 추출하지 못하면 이 규칙도 안 걸려요. 이름은 심볼 이름으로만 맞추고 문자열 리터럴 타입 안의 글자는 이름으로 안 봐요. 계획 심볼의 시그니처에 직접 나와야 하고 그렇게 뺀 타입의 필드에서 다시 쓰는 타입까지 따라가지는 않아요. 나중에 더한 이름이 있으면 그 이름에 직접 맞은 항목의 시그니처도 같은 방식으로 읽어요. 다만 계획한 이름과 달리 딸린 필드의 시그니처까지 읽지는 않아서 필드에 쓰인 타입도 함께 빼려면 그 필드 이름도 더해야 해요. 뺀 이름은 판정의 `signatureTypes`와 `structure-verdict` 줄 머리의 개수, 줄 끝의 목록에 남겨요. 시그니처 텍스트는 추출할 때 이미 만들던 값이라 추출 시간은 안 늘고 이 레포에서 판정 동안 메모리에 22만 자쯤 더 실려요.

계획한 이름이 패키지 진입점에서 안 닿는 내부 모듈에 생겼으면 안 생긴 공개 API로 안 세요. 공개 API 추출은 진입점이 내보내는 것만 내서 `src/mcp/tools/tool-failure.ts`의 `fail`처럼 진입점이 안 내보내는 심볼은 파일이 내보내고 있어도 못 봐요. 그래서 작업 트리의 공개 API를 다시 추출하고도 못 찾은 이름이 있으면 세션 산출물 파일(위와 같은 목록)이 내보내는 이름을 읽어서 맞춰 봐요. 찾은 이름은 파일 경로와 함께 판정의 `outsideEntrypoints`에 싣고 `structure-verdict` 줄 머리에 개수를, 줄 끝에 `진입점 밖에 생긴 계획 이름: fail (src/mcp/tools/tool-failure.ts)`을 적어요. 이 목록은 합격 여부를 바꾸지 않아요.

- 산출물 밖 파일에 같은 이름이 있는 건 인정하지 않아요. `fail`처럼 흔한 이름이 우연히 맞을 수 있어서예요. 산출물이 하나도 없는 세션이면 이 규칙은 안 걸려요.
- 이름 하나로 적은 계획에만 걸어요. `진입점#이름`은 그 진입점에서 내보내라는 계획이라 그대로 안 생긴 것으로 봐요.
- 밖에 보이는 이름으로 맞춰요. `export { a as b }`는 `b`예요. 내보내지 않은 선언이나 주석, 문자열 안의 글자는 안 봐요. `export *`로 넘겨받은 이름도 그 파일 것으로 안 쳐요. 원본 파일이 산출물이면 거기서 바로 찾고 산출물이 아니면 남의 이름이라서요.
- TS와 JS 파일의 `export` 문법만 읽어요. CommonJS의 `module.exports`나 다른 언어의 내부 심볼은 예전처럼 안 생긴 것으로 걸려요. 테스트와 fixture, 빌드 산출물처럼 추출기가 기본으로 빼는 자리와 심링크도 안 읽어요.
- 파일을 읽다 실패하면 안 생긴 것으로 둬요. 이 레포에서 산출물 41개를 읽는 데 0.1초쯤 걸려요.

```typescript
interface PlannedStructure {
  modules?: string[]; // 새로 만들 워크스페이스 패키지
  publicApi?: string[]; // 새로 내놓을 공개 API 이름
  dependencies?: { from: string; to: string }[]; // 새로 생길 의존
}
```

| 어긋남                 | 언제                                                |
| ---------------------- | --------------------------------------------------- |
| `unplanned-module`     | 계획에 없는 패키지가 생겼어요                       |
| `missing-module`       | 계획한 패키지가 안 생겼어요                         |
| `unplanned-public-api` | 계획에 없는 공개 API가 추가되거나 이름이 바뀌었어요 |
| `missing-public-api`   | 계획한 이름이 공개 API에도 산출물 export에도 없어요 |
| `unplanned-dependency` | 계획에 없는 의존이 생겼어요                         |
| `reversed-dependency`  | 계획한 의존이 반대 방향으로 생겼어요                |

공개 API 이름은 심볼 이름만 적어도 돼요. ts-public-api 항목은 `@gestalt/core/src/llm/llm-json.ts#readLlmJson`처럼 `진입점#심볼` 꼴인데, 계획 이름에 `#`이 없으면 `#` 뒤 심볼 이름과도 맞춰요. 같은 이름이 여러 진입점에서 나오면 계획 이름 하나로 다 맞아요. 하나만 지정하고 싶으면 `#`까지 넣은 전체 이름을 적으면 되고 그때는 전체 이름으로만 맞춰요. 심볼을 거느린 진입점 항목(새 파일이나 모듈)은 대조하지 않고 그 안의 심볼로 봐요. 거느렸는지는 `진입점#`으로 시작하는 새 심볼이 있는지로 봐서 `example.com/acme/store#New`는 `example.com/acme`가 거느린 심볼이 아니에요. tsconfig 별칭 진입점은 `#utils`처럼 `#`으로 시작해서 심볼이 `#utils#foo`가 되는데 이것도 `#utils`가 거느린 것으로 봐요. 심볼이 하나도 없는 새 진입점은 그대로 대조해요. 계획에 진입점 이름을 적으면 그 안의 심볼이 다 덮여요. 계획한 심볼에 딸린 필드와 멤버(`Options.cwd`, `Client::connect`, `tool#action` 같은 것)는 계획한 것으로 봐요. 필드만 생기고 심볼 항목이 없으면 그 심볼은 안 생긴 것으로 봐요. 계획에 없던 심볼은 필드까지 늘어놓지 않고 심볼 한 줄로만 적어요.

이름만 적어도 맞는 건 TS와 mcp, Go처럼 `#` 뒤에 심볼 이름만 오는 추출기예요. Rust는 `crate#a::B`처럼 모듈 경로가 붙어서 `a::B`까지 적어야 맞고 C#은 `E#Ns.Cls`라서 `Ns.Cls`까지 적어야 맞아요. Swift 오버로드는 이름 뒤에 시그니처가 붙으니 `#`까지 넣은 전체 이름을 적어요. C# 계획에 `Ns`만 적거나 Rust 계획에 `a`만 적으면 불합격이에요. 네임스페이스나 모듈은 따로 항목이 안 생겨서 `Ns`나 `a`라는 계획 줄이 안 생긴 공개 API로 걸려요. 계획에는 심볼 이름까지 적어요. 그 아래 `Ns.Cls`, `a::B`는 계획한 것으로 잡혀요. 계획한 이름 아래로 이어지는 이름은 다 덮는 규칙(`Options`를 적으면 `Options.cwd`가 덮이는 것)과 같아서 일부러 막지 않았어요. 계획 이름이 mcp 입력 필드나 액션 이름과 같으면 그 필드도 계획한 것으로 봐요. `action`처럼 흔한 이름은 도구 이름까지 넣은 전체 이름으로 적는 게 안전해요.

계획에 없던 타입에 멤버가 여럿 생겨도 타입 한 줄로만 적어요. 멤버 경계를 찾을 때 괄호와 대괄호 안은 시그니처나 인덱서 매개변수라 안 봐요. 그래서 Swift 오버로드와 C# 인덱서(`this[N.Order]`)가 같은 타입 아래로 모여요. 꺾쇠 안도 제네릭 타입 인자라 안 봐요. C# 추출기는 제네릭 메서드의 반환 타입까지 이름에 담아 `Ns.Cls<T,U>.List<System.String> Find<A>(string)`을 내는데 이것도 `Ns.Cls<T,U>` 아래로 모여요. C# 변환 연산자(`operator N.Money`)는 `.operator`에서 끊어요. Swift 점 연산자(`T....`, `T..+.`)는 점 두 개가 이어지면 그 첫 점에서 끊어요.

TS 내보내기 가운데 `export { x as "Planned#y" }`, `export { x as "foo-bar" }`처럼 식별자가 아닌 이름으로 내보낸 것은 전체 이름을 적었을 때만 맞춰요. 그대로 두면 `lib#Planned#y`는 계획한 `y`로, `lib#Planned.x`는 계획한 `Planned`의 필드로 읽혀서요. 진입점 이름만 적은 계획으로도 안 덮여서 `lib`을 적어도 `lib#Planned#y`는 계획에 없던 공개 API로 걸려요. 문자열 필드 키는 아직 못 가려요. `'application/vnd.api'`처럼 점이 든 키는 계획에 없던 공개 API 한 줄로 따로 걸리고 `'#id'` 키는 계획한 `id`를 채운 것으로 잡혀요. 추출기가 문자열 키를 인용해서 내보내야 고칠 수 있는 한계예요.

계획에 안 적은 칸은 안 봐요. `publicApi`를 안 적었으면 공개 API가 몇 개 늘어도 통과예요. 빈 배열(`publicApi: []`)은 하나도 안 만든다는 뜻이라 공개 API가 하나만 생겨도 걸려요. 구조를 안 바꾸는 계획이면 `plannedStructure`를 통째로 빼면 돼요. 계획한 의존이 안 생긴 건 어긋남으로 안 쳐요. 다른 경로로 이미 닿아 있을 수 있어서예요.

비교는 코드 그래프 패키지가 해요. engine은 `ExecuteCodeGraph` 포트의 `structureSummary`로 비교 요약을, `structureItemsAt`으로 작업 트리의 공개 API 항목을, `moduleExportsAt`으로 산출물 파일이 내보내는 이름을 받아 쓰고 code-graph를 직접 부르지 않아요. 포트가 없거나 기준 커밋이 없거나 비교가 실패하면 이 줄을 빼고 나머지 판정은 그대로 해요. 비교 방식은 [구조 추출](./structure.md)과 [구조 규칙](./structure-rules.md)을 보면 돼요.

##### 계획에 없던 공개 API 더하기

`plan_complete` 뒤에야 꼭 공개해야 하는 이름을 알게 되면 `plan_amend`로 이름과 이유를 더해요. 더하기만 되고 원래 계획은 그대로예요. 요청 형식과 거절 조건은 [MCP 레퍼런스의 plan_amend](./mcp-reference.md#plan_amend--example-request--response)를 보세요. 구조 검사에서 떨어진 뒤라면 `plan_amend`, `evolve_fix`(`fixTasks: []`), `evaluate` 순서로 부르면 같은 세션에서 다시 평가해요.

구조 검사는 계획의 이름과 더한 이름을 합쳐 대조해요. 다만 더한 이름은 이름이 맞는 항목만 덮어요. 이름을 맞추는 방식(`#`이 없으면 심볼 이름과도 맞추는 것)은 계획 이름과 같지만 진입점이나 네임스페이스 이름을 더해도 아래 심볼은 안 덮여요. 더한 심볼이 새로 생기면서 딸려 온 필드는 덮여요. 시그니처에 쓰인 타입은 더한 이름에 직접 맞은 항목의 시그니처에 나온 것만 대조에서 함께 빼요. 원래 있던 심볼에 늘어난 필드는 그 필드 이름을 더해야 해요. 모듈과 의존 어긋남은 더할 수 없어요.

더한 이름에 맞는 항목이 없어도 불합격은 아니에요. 뺄 수가 없어서 오타 하나로 세션이 막히거든요. 대신 결과에 드러나요.

- 판정의 `publicApiAdditions[].matches`가 `[]`예요. 공개 API를 못 읽어 확인하지 못했으면 `matches`가 아예 없어요.
- `structure-verdict` 줄 머리에 더한 개수가, 줄 끝에 이름과 이유, 맞은 항목이 적혀요. 맞는 항목이 없는 이름은 `더했지만 맞는 공개 API 항목이 없는 이름`으로 따로 적혀요.
- 평가가 통과해도 완료 응답에 `publicApiAdditions`와 `structureCheckOutput`이 실려요.

`plan_amend`는 구조 검사를 비켜 가는 수단이 아니에요. 실수로 공개한 이름이면 `export`를 빼서 코드를 고쳐요. 밖에서 꼭 써야 하는 이름만 실제 이유를 적어 더해요.

### Stage 2: Contextual

LLM이 Spec의 AcceptanceCriteria를 하나씩 검증해요.

평가 프롬프트와 `evaluatorPacket`의 AC 목록은 **현재 스펙** 기준이에요. Evolve 패치로 AC가 바뀌었으면 패치된 목록을 그대로 보여줘요. 분류 정보(figure/ground, priority)는 계획 때 분류한 AC에서 id로 찾아 가져와요. 그래서 문장을 고친 AC도 분류가 남아요. 패치로 새로 생겨 분류가 없는 AC는 프롬프트에 `(unclassified)`로 표시하고 `evaluatorPacket`에서는 `classification`과 `priority`를 빼요. 프롬프트와 `evaluatorPacket`의 인덱스, 서버의 커버리지 검증은 모두 같은 AC 목록을 기준으로 해요.

검증 결과는 `acIndex`나 `acId`로 AC를 가리켜요. 서버는 제출을 받을 때 현재 스펙으로 나머지 한쪽을 채워 둘 다 저장해요. Evolve로 AC를 지우면 뒤쪽 AC의 순번이 당겨지지만 id는 그대로라 이후 단계는 id로 AC를 찾아요.

| 제출 | 결과 |
|------|------|
| 현재 스펙의 AC가 하나라도 빠짐 | `ACs not verified: AC-4 (index 3)`으로 거절해요 |
| `acIndex`와 `acId`가 다른 AC를 가리킴 | `acIndex 1 points to AC-3, but acId is "AC-2"`처럼 두 값을 적어 거절해요 |
| 현재 스펙에 없는 순번이나 id | 그 값을 적어 거절해요 |

`acId`가 없던 때의 평가 결과는 세션을 다시 읽을 때 그 시점의 스펙으로 채워요. 채울 수 없으면 순번으로 읽어요.

```typescript
interface EvaluationResult {
  verifications: {
    acIndex: number; // 제출할 때는 acIndex와 acId 가운데 하나만 있어도 돼요
    acId?: string; // 예: "AC-1". 저장할 때 서버가 채워요
    satisfied: boolean;
    evidence: EvidenceItem[]; // 충족 근거 또는 미충족 이유. 문자열을 내면 note 하나로 읽어요
    gaps: string[];
  }[];
  overallScore: number; // 0~1 (AC 충족 비율)
  goalAlignment: number; // 0~1 (Spec.goal과의 정렬도)
  recommendations: string[];
  // 누가 채점했는지 호스트가 적는 선언. 안 내도 돼요
  grader?: { mode: 'subagent'; reason?: string } | { mode: 'same_session'; reason: string };
  selfGraded?: boolean; // 서버가 grader를 보고 정해요. 호스트가 보낸 값은 버려요
  // 명령 검사나 근거 확인에 실패한 AC가 있을 때 서버가 채워요
  scoreAdjustment?: {
    reportedScore: number;
    appliedScore: number;
    overriddenAcIds: string[]; // satisfied를 true에서 false로 바꾼 AC
    reasons?: Record<string, ('ac_check' | 'evidence')[]>; // 옛 기록에는 없어요
  };
}

type EvidenceItem =
  | { kind: 'code'; file: string; line: number; excerpt?: string } // excerpt가 없으면 확인에서 떨어져요
  | { kind: 'test'; file?: string; name: string } // file이 없으면 위치로 안 쳐요
  | { kind: 'command'; command: string; exitCode: number }
  | { kind: 'note'; text: string };
```

서버는 저장할 때 항목마다 대조 결과 `check`를 붙여요. 호스트가 보낸 `check`는 버려요.

### 채점 맡기기 (`evaluatorPacket`)

채점은 구현 대화를 물려받지 않은 새 서브에이전트에 맡겨요. Call 2 응답의 `evaluatorPacket`에 채점에 필요한 자료가 모여 있어서 이것만 건네면 돼요. 채점자는 `repoRoot`의 파일을 직접 열어 판단해요. 구현한 쪽이 보고한 태스크 결과는 패킷과 `contextualContext`, 평가 프롬프트 어디에도 없어요.

| 칸                    | 담긴 것                                                                                                                                                                        |
| :-------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `instructions`        | 채점 규칙과 돌려줄 JSON 모양                                                                                                                                                   |
| `goal`, `constraints` | 스펙의 목표와 제약                                                                                                                                                             |
| `acceptanceCriteria`  | AC마다 `acIndex`, `acId`, `criterion`, `verifyBy`. 값이 있으면 `check`, `humanEye`, `classification`, `priority`도 있어요                                                      |
| `repoRoot`            | 근거를 찾을 폴더. 서버가 [근거를 대조하는 폴더](#근거-확인)와 같아요. 폴더를 정하지 못했으면 없어요                                                                            |
| `changedFiles`        | 실행을 시작한 커밋부터 HEAD까지, 직전 커밋, 작업 트리에서 바뀐 파일. 시작 커밋 기록이 없으면 직전 커밋과 작업 트리의 파일만 실려요. `repoRoot` 기준 상대 경로로 200개까지예요  |
| `omittedCount`        | 200개를 넘어 뺀 파일 수. 다 실었으면 없어요                                                                                                                                    |
| `changedFilesError`   | `changedFiles`가 비었거나 일부만 담긴 이유. 시작 커밋 기록이 없으면 일부만 담기고 git을 쓸 수 없거나 시작 커밋과 비교할 수 없으면 목록이 비어요. Call 2는 어느 쪽이든 성공해요 |
| `diffCommands`        | 채점자가 `repoRoot`에서 돌려 변경을 볼 명령. 서버는 돌리지 않아요                                                                                                              |
| `structuralChecks`    | 구조 검사마다 `name`, `command`, `exitCode`, `passed`                                                                                                                          |
| `acCheckRuns`         | command AC 검사마다 `acId`, `run`, `status`. 종료 코드가 있으면 `exitCode`도 있어요                                                                                            |

파일 내용과 diff 본문, 명령 출력은 싣지 않아요. 명령에 `***`가 있으면 토큰을 가린 것이라 서버가 못 맞춰 볼 수 있어서 채점자는 그 명령을 `command` 근거로 인용하지 않고 `note`에 적어요. 서브에이전트를 띄울 수 없거나 새 컨텍스트를 보장할 수 없으면 `contextualContext`의 프롬프트로 직접 채점해요. `humanChecks`의 답은 어느 쪽이든 사람에게 받아요.

#### 누가 채점했는지 남기기

Call 3의 `evaluationResult.grader`에 누가 채점했는지 적어요. 서버는 이 선언으로 `selfGraded`를 정해요.

| `grader`                           | `selfGraded` | 쓰는 때                                                         |
| :--------------------------------- | :----------- | :-------------------------------------------------------------- |
| `{ mode: "subagent" }`             | `false`      | 구현 대화를 물려받지 않은 서브에이전트가 패킷으로 채점했을 때   |
| `{ mode: "same_session", reason }` | `true`       | 구현한 세션이 직접 채점했을 때. `reason`이 비면 스키마 오류예요 |
| 안 냄                              | `true`       | 선언이 없으면 직접 채점한 것으로 기록해요                       |

- 서버는 선언을 그대로 기록해요. 정말 따로 채점했는지는 확인하지 않아요.
- 선언은 점수와 AC별 `satisfied`, 성공 여부, 근거 확인에 영향을 주지 않아요.
- `selfGraded`는 평가 결과와 이벤트에 남고 평가를 저장한 Call 3 응답과 `ges_status`에 실려요. `true`면 응답의 `hint`에도 한 줄 나와요.
- 이 칸이 생기기 전의 평가와 구조 검사에서 끝난 평가에는 값이 없어요. `ges_status`에서는 `null`이에요.
- `evidence_rejected`로 돌아온 제출은 저장되지 않아요. 다시 낼 때 `grader`를 빠뜨리면 서브에이전트가 채점했어도 `selfGraded: true`로 남아요.

### 근거 확인

Call 3에서 서버는 `evidence`를 실제 파일과 명령 기록에 대조해요. `satisfied: true`로 낸 AC의 근거만 봐요. 미충족 AC의 근거는 대조하지 않아요.

| `kind`    | 적는 것                                                                             | 서버가 보는 것                                                       |
| :-------- | :---------------------------------------------------------------------------------- | :------------------------------------------------------------------- |
| `code`    | `file`(레포 루트 기준 상대 경로), `line`(1부터), 그 줄 앞부분을 옮긴 `excerpt` 8자 이상 | 그 줄이 `excerpt`로 시작하는지. 여러 줄이면 첫 줄이 8자 이상이어야 해요 |
| `test`    | `file`과 `name`                                                                     | `name`이 파일에 있는지                                               |
| `command` | `command`와 `exitCode`                                                              | 이번 평가에서 이미 보고한 명령과 종료 코드인지                       |
| `note`    | `text`                                                                              | 보지 않아요. 설명일 뿐 위치로 안 쳐요                                |

- `code`의 `excerpt`가 적은 줄에 없고 앞뒤 200줄 안의 다른 줄에 있으면 거부하지 않아요. `line`을 가장 가까운 줄로 고쳐 적고 원래 줄은 `check.originalLine`에 남겨요.
- 절대 경로, 레포 밖 경로, 없는 파일, 2MB를 넘는 파일은 틀린 근거예요.
- `command`는 `structuralResult`의 `commands`와 `acChecks`에 보고한 것과 맞춰 봐요. 서버가 명령을 새로 돌리지는 않아요.

충족으로 내려면 확인된 `code`나 `test`가 하나는 있어야 해요. `command`와 `note`만으로는 안 돼요. 예외는 명령 검사의 결과가 나온 command AC와 `humanEye` AC예요. 검사에 실패한 AC는 위치가 없어도 돌려보내지 않고 검사 결과대로 내려요. 예외인 AC도 적어 낸 근거가 틀리면 똑같이 거부돼요.

#### 근거가 틀렸을 때

첫 제출에 틀린 근거가 있으면 다음 응답이 와요.

```json
{
  "status": "evidence_rejected",
  "sessionId": "exec-456",
  "stage": "contextual",
  "attempt": 1,
  "maxAttempts": 2,
  "rejected": [
    {
      "acId": "AC-1",
      "itemIndex": 0,
      "reason": "excerpt_mismatch",
      "message": "src/auth/login.ts:42: 그 줄과 근처 줄이 excerpt와 다르다"
    },
    {
      "acId": "AC-2",
      "reason": "no_location",
      "message": "충족으로 적었는데 파일을 가리키는 code나 test 근거가 없다"
    }
  ],
  "evidenceRoot": "/path/to/repo",
  "nextAction": "evaluate"
}
```

`message`, `nextActionParams`, `hint`는 줄였어요. `itemIndex`는 그 AC의 `evidence` 배열에서 0부터 센 순번이고 AC에 위치 근거가 없는 `no_location`에는 없어요. 상대 경로는 `evidenceRoot`를 기준으로 풀어요.

`evidenceRoot`는 세션에 배정된 워크트리, 이번 호출의 `cwd`, 실행을 시작한 체크아웃, 계획을 세운 체크아웃, 세션을 연 체크아웃 순으로 골라요. 계획을 세운 체크아웃이 지워졌고 대상 레포 기록이 없으면 세션을 연 체크아웃에서는 근거를 찾지 않아요. 세션에 적힌 폴더도 `cwd`도 없으면 서버 프로세스의 현재 폴더를 써요. 고른 폴더가 하위 폴더면 레포 루트로 올려요. 계획을 세운 폴더가 git 레포가 아니면 `cwd`를 보지 않고 그 폴더를 써요. Call 2 응답의 `contextualContext.evidenceRoot`와 `evaluatorPacket.repoRoot`, 프롬프트에도 이 폴더가 실려요. Call 2와 Call 3에 같은 `cwd`를 실어야 프롬프트에서 본 폴더와 대조하는 폴더가 같아요. 구조 검사와 AC 명령 검사는 배정된 워크트리, 계획을 세운 체크아웃, 이번 호출의 `cwd` 순으로 돌 자리를 골라서 `evidenceRoot`와 다를 수 있어요.

`cwd`가 세션에 적힌 레포와 다른 레포면 건너뛰어요. 공용 `.git`이 같거나 `origin` 주소가 같으면 같은 레포로 봐요. 그래서 워크트리와 따로 클론한 체크아웃도 `cwd`로 줄 수 있어요. 비교할 때 git 명령을 돌리지 않고 `.git/config`를 직접 읽어요. 주소에 든 사용자 정보는 떼고 비교하고 주소는 로그나 응답에 싣지 않아요.

`.git/config`를 못 읽거나 `origin`이 없으면 공용 `.git`이 같을 때만 같은 레포로 봐요. 계획을 세운 체크아웃이 지워졌고 대상 레포 기록이 있으면 `origin`이 그 레포를 가리키는 폴더만 쓰고 공용 `.git`은 보지 않아요.

아래 설정은 풀지 않아요. 그래서 같은 레포인데도 다른 레포로 볼 때가 있어요.

- `include`로 불러온 설정과 `insteadOf`로 바꿔 쓴 주소, 워크트리별 설정
- 상대 경로로 적은 `origin`
- SSH 별칭의 실제 호스트. `git@github-work:acme/kit`처럼 호스트에 점이 없으면 GitHub 별칭으로 보고 경로만 비교해요. `git@gh.work:acme/kit`처럼 점이 있으면 다른 호스트로 봐요

계획을 세운 체크아웃이 지워졌고 세션에 적힌 다른 체크아웃에서도 찾을 수 없으면 같은 레포의 `cwd`를 달라고 답해요. 이건 돌려보낸 횟수에 넣지 않아요.

비교할 기준 폴더도 대상 레포 기록도 없는 세션은 받은 `cwd`를 그대로 믿고 로그를 남겨요. 기준은 계획을 세운 체크아웃이에요. 그 체크아웃이 없으면 실행을 시작한 체크아웃, 세션을 연 체크아웃 순으로 남은 것을 기준으로 삼아요. 실행을 시작한 경로에서 git 레포를 찾지 못했으면 어느 레포에서 작업했는지 알 수 없어서 세션을 연 체크아웃을 기준으로 삼지 않아요. git 레포가 아닌 폴더나 없는 경로를 준 경우, `git rev-parse`가 실패한 경우가 그래요. 계획을 세운 체크아웃이 지워졌어도 대상 레포 기록이 있으면 그 기록과 비교해요. 비교할 기준이 없는 세션은 아래와 같아요.

- 세션에 적힌 체크아웃이 하나도 안 남았고 대상 레포 기록도 없는 세션
- 계획을 세운 체크아웃 기록이 없고 실행을 시작한 경로에서 git 레포를 찾지 못한 세션
- 계획을 세운 체크아웃이 지워졌고 대상 레포 기록이 없는데 실행을 시작한 경로에서 git 레포를 찾지 못한 세션

이때 다른 레포의 `cwd`를 주면 맞는 근거가 거부될 수 있어요. 실제로 작업한 레포의 폴더를 `cwd`로 넘겨 주세요.

같은 레포의 `cwd`를 줘도 받지 못하는 경우가 남아 있어요.

- GitHub이 아닌 레포에서 계획을 세운 체크아웃과 실행을 시작한 체크아웃이 모두 지워졌고 세션을 연 레포가 계획한 레포와 다른 경우
- 계획을 세운 체크아웃이 지워졌고 대상 레포 기록이 있는데 `origin`이 점 있는 SSH 별칭이거나 `insteadOf`로 줄여 `owner/name`이 남지 않은 주소인 경우. 실행을 시작한 체크아웃도 같은 이유로 받지 못해요. `origin`을 GitHub 주소나 점 없는 별칭으로 적은 체크아웃을 `cwd`로 주면 받아요

| `reason`              | 뜻                                        |
| :-------------------- | :---------------------------------------- |
| `missing_file`        | 파일이 없거나 너무 커서 못 읽었어요       |
| `absolute_path`       | 절대 경로예요                             |
| `outside_root`        | 레포 밖을 가리켜요                        |
| `no_excerpt`          | `excerpt`가 없어요                        |
| `short_excerpt`       | `excerpt` 첫 줄이 8자보다 짧아요          |
| `excerpt_mismatch`    | 그 줄과 근처 줄이 `excerpt`와 달라요      |
| `line_out_of_range`   | 줄 번호가 파일 범위 밖이에요              |
| `test_name_not_found` | 테스트 이름이 파일에 없어요               |
| `command_not_run`     | 이번 평가에서 보고한 명령이 아니에요      |
| `exit_code_mismatch`  | 보고한 종료 코드와 달라요                 |
| `no_location`         | 확인할 `code`나 `test` 근거가 하나도 없어요 |

이때 평가 결과는 저장하지 않아요. 근거를 고쳐 `grader`까지 넣은 `evaluationResult` 전체를 다시 내요. `humanVerdicts`를 냈으면 그것도 다시 내요.

돌려보내는 건 한 번뿐이에요. 두 번째 제출에서도 근거가 틀린 AC는 이번에 새로 틀린 AC까지 서버가 `satisfied`를 `false`로 바꿔요. `gaps`에 이유를 적고 `overallScore`를 충족한 AC 비율 이하로 낮춰요. 평가는 거기서 끝나요. 돌려보낸 횟수는 세션 이벤트에 남아서 다른 프로세스가 이어 받아도 유지돼요. 구조 검사부터 새로 평가하면 횟수가 0부터 다시 시작해요.

근거 실패는 점수 상한에만 반영하고 그 자체로 성공을 막지는 않아요. 낮아진 점수가 [기준](#성공-판정-기준)을 넘으면 성공이에요. `humanEye` AC만 달라요. 근거 때문에 내려가면 미충족이라 성공이 아니고 사람에게 묻지도 않아요.

#### 문자열만 내는 옛 방식

`evidence`를 문자열로 내면 위치 근거가 없는 `note`가 돼요. 명령 검사를 통과한 command AC와 `humanEye` AC는 그대로 충족돼요. 나머지 충족 AC는 첫 제출에서 거부되고 두 번째에도 문자열이면 미충족으로 내려가요. 예전에 저장한 평가 결과는 다시 읽어도 점수와 `satisfied`가 바뀌지 않아요.

#### 서버가 확인하지 않는 것

- 인용한 줄이 실제로 있는지만 봐요. 그 코드가 AC를 충족하는지는 판단하지 않아요.
- `test` 근거는 이름이 파일에 있는지만 봐요. 테스트가 통과했는지는 안 봐요.
- 서버는 명령을 새로 돌리지 않아요.
- `grader`에 적은 대로 채점했는지는 안 봐요.

### 사람 확인 (`humanEye`)

화면 배치나 움직임처럼 사람이 눈으로 봐야 맞는지 아는 AC에는 스펙에 `humanEye: true`를 적어요. 그러면 다른 조건을 다 채워도 사람이 봤다고 답하기 전에는 평가가 성공하지 않아요. `verifyBy`가 `manual`인 AC에만 적을 수 있어요([AC 레코드](./02-spec.md#수용-기준ac-레코드)). 표시가 없는 `manual` AC는 사람에게 묻지 않고 호스트가 판정한 대로 점수에 넣어요.

#### 묻는 때와 안 묻는 때

Call 3에서 점수와 goalAlignment, 명령 검사가 모두 통과했을 때만 물어요. 어차피 고쳐서 다시 평가할 결과를 사람이 보지 않게 하려는 거예요.

채점할 때 `[사람 확인]`이 붙은 AC(`evaluatorPacket`에서는 `humanEye: true`)는 코드만 보고 판단해요. 구현이 끝났고 어긋난 점이 안 보이면 충족으로 적고 `evidence`에 화면은 사람이 확인한다고 `note`로 적어요. 화면을 못 봤다는 이유로 미충족으로 적으면 사람에게 묻지 못하고 Evolve로 가요. 코드에서 빠졌거나 틀린 점을 찾았을 때만 미충족으로 적어요.

| Call 3 결과                                                    | 응답                                                                |
| :------------------------------------------------------------- | :------------------------------------------------------------------ |
| 셋 다 통과했고 `humanEye` AC를 모두 충족으로 냈어요            | `awaiting_human_check`. `humanEye` AC를 한 번에 물어요              |
| 셋 중 하나라도 미달이에요                                      | 묻지 않고 `nextAction: "evolve"`로 가요                             |
| 셋 다 통과했지만 미충족으로 낸 `humanEye` AC가 하나라도 있어요 | 묻지 않고 성공도 아니에요. `nextAction: "evolve"`로 가요            |
| 셋 다 통과했지만 앞 평가에서 거절한 AC가 이번에도 미충족이에요 | 거절이 그대로 이어져 성공이 아니에요. `nextAction: "evolve"`로 가요 |

기다리는 응답은 이렇게 와요.

```json
{
  "status": "awaiting_human_check",
  "sessionId": "exec-456",
  "stage": "complete",
  "humanEyeChecks": [{ "acId": "AC-3", "criterion": "목록이 밀리지 않고 펼쳐진다" }],
  "waitingAcIds": ["AC-3"],
  "decisions": [{ "id": "eye-1a2b3c4d5e6f", "kind": "human-eye-check" }],
  "nextAction": "evaluate",
  "nextActionParams": { "sessionId": "exec-456", "humanVerdicts": [] }
}
```

`evaluationResult`와 `decisions`의 나머지 칸은 줄였어요. `warnings`가 있으면 사람에게 그대로 알려요. `humanVerdicts를 받지 않았어요`로 시작하면 보낸 답이 반영되지 않았으니 적힌 곳에서 다시 답해야 해요. 대기 목록을 읽거나 쓰지 못했다는 경고면 컨덕터가 이 확인을 모르고 머지할 수 있어요.

이름이 비슷한 `awaiting_human`과는 달라요. `awaiting_human`은 [관점 전환을 다 써도 점수가 안 올라](./05-evolve.md#human-escalation--사람-판단-게이트) 멈춘 세션 상태이고 `gate_resolve`로 풀어요. `awaiting_human_check`는 점수를 채운 평가의 응답이에요. 세션 상태는 `completed`이고 아래처럼 `evaluate`로 답을 내요. 기다리는 동안에는 고칠 것이 정해지지 않았으니 `evolve`를 부르지 않아요. PR 올리기와 리뷰는 이어서 해도 되고 머지와 완료 처리만 답이 날 때까지 미뤄요.

#### 답하는 곳

사람만 답해요. 호스트 에이전트나 컨덕터, 워커, 봇이 대신 답하지 않아요. 답하는 곳은 두 군데예요.

- **평가한 세션**: 사람에게 `humanEyeChecks`의 문장을 보여 주고 받은 답을 `humanVerdicts`로 내요.
- **사람이 쓰는 터미널이나 컨덕터 세션**: `gestalt conductor decision resolve <id> --approve`나 `--reject`로 답해요. `<id>`는 `decisions`에 실린 `eye-…`예요. 워커 세션과 봇 채팅에서는 거절돼요. 이 명령은 답을 대기 목록에 적기만 해요. 평가한 세션이 빈 `humanVerdicts`로 `evaluate`를 불러야 세션에 반영돼요.

대기 목록은 `~/.gestalt/human-eye/pending.json`이고 세션마다 항목이 하나예요. 명령 승인 대기 목록과는 다른 파일이라 `gestalt commands pending`에는 안 나와요.

#### 답 반영하기

`evaluate`에 답만 실어 불러요. `evaluationResult`나 `structuralResult`를 같이 싣지 않아요. 평가를 다시 시작하지 않고 이미 낸 평가에 답만 더해요.

```javascript
// 이 세션에서 사람이 답했을 때
ges_execute({
  action: 'evaluate',
  sessionId: 'exec-456',
  humanPresent: true,
  humanVerdicts: [{ acId: 'AC-3', passed: true }],
});

// 다른 곳에서 답을 적었는지 확인할 때
ges_execute({ action: 'evaluate', sessionId: 'exec-456', humanVerdicts: [] });
```

- 대기 목록에 이미 답이 적혀 있으면 그 답을 써요. 함께 보낸 `humanVerdicts`는 안 봐요.
- `humanVerdicts`에는 `waitingAcIds`의 AC를 하나씩 전부 실어요. 빠지거나 겹치거나 없는 AC가 있으면 `humanVerdicts do not match the ACs waiting for a person`으로 거절해요.
- `humanPresent: true`가 없거나 컨덕터가 배정한 워크트리의 세션이면 보낸 답을 쓰지 않아요. 적힌 답도 없으면 `awaiting_human_check`가 다시 와요.
- 기다리는 확인이 없는 세션에 `humanVerdicts`만 보내면 `humanVerdicts must be submitted together with evaluationResult` 오류가 나요.

| 답                | 결과                                                                                                                                                           |
| :---------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 모두 맞음         | 평가가 성공으로 끝나요                                                                                                                                         |
| 하나라도 아님     | 성공이 아니에요. 거절한 AC를 미충족으로 바꾸고 `gaps`에 `사람이 확인하고 거절했다`를 넣은 뒤 `nextAction: "evolve"`를 돌려줘요. 고치고 다시 평가하면 또 물어요 |
| `--reject`로 답함 | 어느 AC가 문제인지 적을 수 없어서 함께 물은 AC가 모두 미충족이 돼요. 일부만 거절하려면 평가한 세션에서 `humanVerdicts`로 답해요                                |

컨덕터 주문이면 답이 없거나 거절한 동안 머지 승인도 막혀요. 막히는 자리와 못 막는 자리는 [컨덕터 문서](./conductor/workers.md#humaneye-사람-확인과-머지)를 보세요.

#### 확인이 유효한 범위

확인은 그 평가 한 번에만 통해요. 고쳐서 다시 평가하면 앞서 받은 답은 무효가 되고 처음부터 다시 물어요. 새 평가를 시작하면 앞 질문은 목록에서 빠져서 답할 수 없고 새 평가가 다시 묻거나 성공할 때까지 머지는 계속 막혀요. 평가를 다시 하지 않고 커밋만 늘었으면 답을 그대로 두고 답할 때의 커밋을 `humanEyeCheck.confirmedCommit`에 남겨요. 이 값은 `ges_status`에서 볼 수 있어요.

그래서 확인을 받은 뒤 리뷰 대응으로 화면이 바뀐 건 못 잡아요. 화면을 건드린 커밋이 늘었으면 `confirmedCommit` 뒤의 diff를 보고 사람이 다시 확인해야 해요.

---

## 처리 흐름 (Passthrough 모드) — 3-Call 패턴

```
// Call 1: Evaluate 시작. humanPresent는 결과를 볼 사람이 있을 때만 true
ges_execute({ action: "evaluate", sessionId: "<id>", humanPresent: true })
→ structuralContext 반환 (실행할 명령어 목록, acChecks)
  패키지 매니저는 package.json의 packageManager 필드나 lockfile로 고른다.
  scripts에 없는 lint, build는 빠지고 test는 항상 남는다.
  영향받는 테스트를 못 찾으면 test는 전체 스위트로 돌린다.

// Call 2: Structural 결과 제출
ges_execute({
  action: "evaluate",
  sessionId: "<id>",
  structuralResult: {
    commands: [
      { name: "lint", command: "pnpm run lint", exitCode: 0, output: "..." },
      { name: "build", command: "pnpm run build", exitCode: 0, output: "..." },
      { name: "test", command: "pnpm run test", exitCode: 0, output: "..." }
    ],
    allPassed: true,
    acChecks: [
      { acId: "AC-2", run: "pnpm build", exitCode: 0, output: "..." }
    ]
  }
})
→ evaluatorPacket(채점자에게 건넬 자료)과 contextualContext(evaluatePrompt, AC 목록, humanChecks) 반환
  allPassed === false 시 → shortCircuited: true, nextAction: evolve_fix 반환 (Short-Circuit)
  요청한 명령과 제출한 명령이 다르거나 빠지면 거부된다.
  그때는 요청한 명령을 그대로 다시 돌려 그 결과로 제출한다. 명령 문자열만 바꿔 다시 내지 않는다.
  다른 사유로 거부되면 Call 1부터 다시 시작한다.
  종료 코드가 0이 아닌 명령이 있으면 allPassed와 상관없이 실패로 본다.

// Call 3: Contextual 결과 제출. evaluatorPacket을 받은 서브에이전트의 채점 결과에 grader를 붙인다
ges_execute({
  action: "evaluate",
  sessionId: "<id>",
  evaluationResult: {
    verifications: [...],
    overallScore: 0.87,
    goalAlignment: 0.82,
    recommendations: [...],
    grader: { mode: "subagent" }   // 직접 채점했으면 { mode: "same_session", reason: "..." }
  },
  humanVerdicts: [{ acId: "AC-3", passed: true }]   // humanChecks가 있을 때만
})
→ 최종 평가 결과 반환 (selfGraded, acCheckRuns, 기다리는 결정이 있으면 decisions)
  근거가 틀렸으면 첫 번째는 status: evidence_rejected. evaluationResult를 고쳐 grader까지 넣어 Call 3을 다시 낸다
  humanEye AC만 남았으면 status: awaiting_human_check

// 답 반영: awaiting_human_check를 받았을 때만. 평가는 다시 시작하지 않는다
ges_execute({
  action: "evaluate",
  sessionId: "<id>",
  humanPresent: true,
  humanVerdicts: [{ acId: "AC-5", passed: true }]   // []이면 다른 곳에서 적힌 답만 확인
})
→ 성공 또는 nextAction: evolve
```

---

## 성공 판정 기준

```
성공 조건: overallScore ≥ 0.85 AND goalAlignment ≥ 0.80 AND 실패한 명령 검사 없음 AND humanEye AC 모두 충족 AND 남은 사람 확인 없음 AND 막힌 태스크 없음 AND 막힘이 풀렸으면 재평가까지 마침
```

| 조건                          |   값   | 환경변수                                  |
| :---------------------------- | :----: | :---------------------------------------- |
| `overallScore` (AC 충족 비율) | ≥ 0.85 | `GESTALT_EVOLVE_SUCCESS_THRESHOLD`        |
| `goalAlignment` (목표 정렬도) | ≥ 0.80 | `GESTALT_EVOLVE_GOAL_ALIGNMENT_THRESHOLD` |

조건을 모두 충족하면 `status: 'success'` — Code Review 단계로 진행해요. 하나라도 미달이면 Evolve 단계로 전달해요.

가장 최근 평가의 `acCheckRuns`에 `result: 'failed'`가 하나라도 있으면 점수와 상관없이 성공이 아니에요. AC 10개 중 하나가 실패하면 점수가 0.9까지 나와서 점수만 보면 통과하거든요. `judge: "human"`에서 사람이 실패로 판정한 AC도 똑같이 막아요. `manual`로 남은 AC와 호스트가 검사 없이 `satisfied: false`로 적은 AC는 막지 않고 점수에만 반영해요. `humanEye`로 표시한 AC만 예외예요. [근거 확인](#근거-확인)에서 내려간 AC도 점수에만 반영해요. 어떤 명령이 실패했는지는 응답의 `hint`와 `acCheckRuns`에서 볼 수 있어요.

`humanEye`로 표시한 AC를 채점자가 미충족으로 적었거나 사람에게 물었는데 아직 답이 없거나 사람이 거절했으면 점수와 상관없이 성공이 아니에요([사람 확인](#사람-확인-humaneye)).

[막힌 태스크](./03-execute.md#연속-실패-차단)가 남아 있으면 점수가 기준을 넘어도 성공이 아니에요. 막힌 태스크와 거기에 의존해 기다리던 태스크, 사람이 건너뛴 태스크의 AC는 채점자가 충족이라 해도 서버가 미충족으로 내리고 점수도 낮춰요. 미충족이 이 AC들뿐이고 막힌 태스크가 남아 있으면 `nextAction`이 `resume`이에요. `evolve`를 부르지 말고 사람의 답을 기다려요. 다른 미충족이 있으면 `evolve`로 가요. 막힌 태스크가 없고 미충족이 사람이 건너뛴 태스크의 AC뿐이면 `nextAction: "evolve"`와 함께 `nextActionParams.terminateReason: "caller"`가 와요. 개선을 돌리지 말고 이 값을 그대로 실어 `evolve`를 불러 끝내요.

소스: `packages/core/src/core/constants.ts`

---

## MCP 액션 요약

| 액션                                     | 설명                                                                          |
| :--------------------------------------- | :---------------------------------------------------------------------------- |
| `evaluate` (Call 1)                      | Evaluate 시작 → structuralContext 반환                                        |
| `evaluate` + `structuralResult` (Call 2) | Structural 결과 제출 → contextualContext와 evaluatorPacket 또는 Short-Circuit |
| `evaluate` + `evaluationResult` (Call 3) | 채점 결과와 grader 제출 → 최종 판정, 사람 확인 대기, 근거 거부                |
| `evaluate` + `humanVerdicts`만           | 기다리던 사람 확인의 답 반영 → 최종 판정                                      |

Call 1의 `humanPresent`, Call 2의 `structuralResult.acChecks`, Call 3의 `humanVerdicts`는 [command AC 검사](#command-ac-검사)에 쓰는 입력이에요. Call 3의 `evaluationResult.grader`는 [채점 맡기기](#채점-맡기기-evaluatorpacket)에서 설명해요. `humanVerdicts`만 보내는 호출은 [사람 확인](#사람-확인-humaneye)에 써요.

---

## 설계 결정

**Structural을 먼저 실행하는 이유가 뭔가요?**

빌드가 깨진 상태에서 LLM에게 코드를 평가시키는 건 낭비예요. 코드가 컴파일조차 안 된다면 AC 충족 여부를 따지기 전에 먼저 고쳐야 해요. Short-Circuit으로 불필요한 LLM 호출을 줄여요.

**overallScore와 goalAlignment를 따로 측정하는 이유가 뭔가요?**

AC를 모두 충족해도 Spec의 핵심 목표와 어긋날 수 있어요. "로그인 기능 구현"의 모든 AC를 통과했지만 실제 구현이 OAuth 대신 기본 인증을 사용해 보안 요구사항을 만족하지 못하는 경우가 그 예예요. goalAlignment는 이런 의미적 드리프트를 잡아줘요.

**Structural 실패 시 바로 Evolve로 가는 이유가 뭔가요?**

Structural 실패 원인은 명확해요 — 코드 오류, 누락된 의존성, 잘못된 명령어. LLM의 추가 평가 없이 오류 메시지만으로 Fix 컨텍스트를 만들 수 있어요. Contextual을 먼저 돌리면 불완전한 결과에 대해 잘못된 신뢰를 줄 수 있어요.

---

## 소스 코드 참조

| 파일                                                      | 역할                                                          |
| :-------------------------------------------------------- | :------------------------------------------------------------ |
| `packages/engine/src/execute/passthrough-engine.ts`       | Evaluate 3-Call 핸들러                                        |
| `packages/engine/src/execute/structural-commands.ts`      | 패키지 매니저 감지, 구조 검사 명령 생성, 제출 명령 대조       |
| `packages/engine/src/execute/evaluate-context-builder.ts` | structuralContext, contextualContext 생성                     |
| `packages/engine/src/execute/session-manager.ts`          | EvaluateStage 상태 관리                                       |
| `packages/engine/src/execute/structure-verdict.ts`        | 계획한 구조와 만든 구조 대조                                  |
| `packages/engine/src/execute/public-api-additions.ts`     | 확정한 계획에 더할 공개 API 이름 검사                         |
| `packages/engine/src/execute/evaluator-packet.ts`         | 채점자에게 건넬 evaluatorPacket 생성                          |
| `packages/engine/src/execute/ac-checks.ts`                | command AC 판정, 보고 대조, 점수 반영                         |
| `packages/engine/src/execute/evidence-check.ts`           | 근거를 파일과 명령 기록에 대조                                |
| `packages/engine/src/execute/evidence.ts`                 | 문자열 근거를 항목 배열로 맞춤                                |
| `packages/engine/src/execute/command-trust/`              | 믿는 명령 판정과 승인 대기 목록                               |
| `packages/engine/src/execute/human-eye-checks.ts`         | 사람에게 물을 AC 고르기, 거절 반영                            |
| `packages/engine/src/execute/human-eye-pending.ts`        | 사람 확인 대기 목록                                           |
| `packages/engine/src/execute/human-eye-sync.ts`           | 세션과 사람 확인 대기 목록 맞추기                             |
| `packages/core/src/core/ac-refs.ts`                       | AC 순번과 id 맞추기, 빠진 AC 찾기                             |
| `packages/core/src/core/constants.ts`                     | `EVOLVE_SUCCESS_THRESHOLD`, `EVOLVE_GOAL_ALIGNMENT_THRESHOLD` |
| `src/mcp/tools/execute-passthrough.ts`                    | MCP 핸들러                                                    |
