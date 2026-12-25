/**
 * 에러 문구에 실리기 전에 가릴 토큰.
 *
 * 이 메시지는 MCP 클라이언트로 내려가 호스트 로그에 남는다. 검증에 실패한 값이
 * 사용자 콘텐츠를 담는 필드면 거기 섞인 자격증명이 로그에 영구히 남는다. 접두어는
 * 남겨서 무엇이 가려졌는지는 읽히게 한다.
 *
 * **알려진 접두어와 접속 주소의 비밀번호만 가린다.** 접두어가 없는 값(AWS 시크릿
 * 액세스 키 같은 40자 난수)도, 접두어가 있는데 아래 표에 없는 값(`glpat-`, `SG.`,
 * `dop_v1_` 같은 것)도 못 잡는다. 완전히 막는 장치가 아니라 흔한 실수를 줄이는 자리다.
 * 표를 채우는 건 한 줄이다. 경계 판정이 항목 수만큼 도므로 추가에 드는 비용도
 * 그것뿐이다.
 *
 * 끄는 수단은 두지 않았다. 이 값은 에러 문구에 실려 로그로 나가는 데이터라, 가리기를
 * 끄는 스위치를 두면 그게 노출 경로가 된다.
 */
/**
 * 접두어와 그 뒤 본문의 최소 길이.
 *
 * **하한을 접두어마다 따로 잡는다.** 하나로 묶으면 둘 중 하나가 깨진다 — 낮게 잡으면
 * `npm_package_name` 과 `task-scheduler` 처럼 꼬리가 긴 멀쩡한 식별자가 가려진다.
 * 높게 잡으면 짧은 토큰을 놓친다. 값은 각 서비스가 발급하는 길이에서 왔다.
 *
 * `sk-` 와 `AKIA`, `npm_` 은 영단어 안에 흔히 들어간다. 그쪽 하한이 특히 실제 발급
 * 길이에 붙어 있어야 `risk-assessment` 가 안 걸린다.
 */
const TOKEN_RULES: ReadonlyArray<readonly [prefix: string, minBody: number]> = [
  // Stripe — API 키 24자 이상, 제한 키와 웹훅 서명 시크릿도 같은 꼴이다. 웹훅 시크릿이
  // 새면 서명을 위조해 임의 이벤트를 밀어넣을 수 있어 API 키와 위험의 종류가 다르다.
  ['sk_live_', 20],
  ['sk_test_', 20],
  ['rk_live_', 20],
  ['rk_test_', 20],
  ['whsec_', 20],
  // GitHub — PAT 36자, fine-grained 82자. ghu_ 와 ghr_ 은 GitHub App 쪽이다.
  ['ghp_', 30],
  ['gho_', 30],
  ['ghs_', 30],
  ['ghu_', 30],
  ['ghr_', 30],
  ['github_pat_', 30],
  // Slack — 가변이라 낮게 잡는다. 영단어에 안 나오는 꼴이라 낮아도 안전하다.
  // xapp- 은 Socket Mode 앱 레벨 토큰이다.
  ['xox[baprs]-', 10],
  ['xapp-', 10],
  // Google API 키 — 35자
  ['AIza', 30],
  // 뒤에 공백류뿐 아니라 이스케이프된 개행(`\n` 두 글자)도 받는다. `formatReceived` 는
  // `JSON.stringify` 를 먼저 거치므로 그 자리에 실제 개행이 안 남는다.
  //
  // 하한이 낮다. Bearer 뒤에 오는 토큰은 서비스마다 꼴이 달라 8자짜리 공유 시크릿을
  // 그대로 보내는 API 도 있다.
  //
  // 그 대가로 `Bearer authentication required` 는 `Bearer *** required` 가 된다. 여섯
  // 자를 넘는 뒷말이면 영어 단어라도 가려진다 — 짧은 말(`Bearer token`)만 살아남는다.
  // 이 파일이 세운 우선순위(못 가리는 쪽이 잘못 가리는 쪽보다 나쁘다)를 그대로 따른
  // 값이다.
  ['Bearer(?:\\s|\\\\n|\\\\r)+', 6],
  // OpenAI — 48자 안팎. `task-`, `risk-`, `desk-` 한가운데에 걸린다.
  ['sk-', 20],
  // AWS — 액세스 키 ID 는 뒤에 16자. ASIA 는 STS 임시 자격증명이라 운영에서 더 흔하다.
  // `AKIActually` 같은 단어가 하한 밑으로 떨어진다.
  ['AKIA', 16],
  ['ASIA', 16],
  // npm 토큰 — 36자. `npm_config_registry` 류 환경변수 이름이 그 아래로 떨어진다.
  ['npm_', 30],
];

/**
 * 접두어를 그룹 1 로 캡처한다. 규칙마다 패턴 하나씩 만든다.
 *
 * **단어 경계는 두지 않는다.** `(?<![A-Za-z0-9_])` 를 붙이면 `my_ghp_REAL` 이나
 * `123ghp_REAL` 처럼 접두어 앞에 단어 문자가 붙은 진짜 토큰을 놓친다. 못 가리는 쪽이
 * 잘못 가리는 쪽보다 나쁘다 — 가리는 게 이 함수의 일이다. 잘못 가리는 건 접두어별
 * 하한으로 막는다.
 */
function tokenPatterns(): RegExp[] {
  return TOKEN_RULES.map(([prefix, minBody]) => {
    // JWT 는 점으로 세 조각이다. 점을 안 받으면 헤더만 가려지고 payload 와 signature 가
    // 남는데, 헤더는 추측 가능하니 남은 쪽이 사실상 자격증명 전체다. `Bearer` 뒤에만
    // 허용하므로 `npm_package_name` 류 하한 보호에는 영향이 없다.
    const body = prefix.startsWith('Bearer') ? '[A-Za-z0-9_.-]' : '[A-Za-z0-9_-]';
    return new RegExp(`(${prefix})${body}{${minBody},}`, 'g');
  });
}

/**
 * 헤더부터 END 마커까지, 없으면 JSON 문자열 경계나 끝까지 삼킨다.
 *
 * 본문을 base64 문자 집합으로 좁히면 암호화 PEM 을 못 덮는다 — `Proc-Type: 4,ENCRYPTED`
 * 와 `DEK-Info: AES-128-CBC,<salt>` 에 든 콜론과 쉼표에서 매칭이 끊긴다. END 가 선택
 * 그룹이라 그 자리에서 종료되고 본문과 푸터가 그대로 남는다.
 *
 * **따옴표를 경계로 쓰지 않는다.** 본문에 따옴표가 있으면 거기서 일찍 끊겨 뒤가 남는다.
 * `formatReceived` 는 `JSON.stringify` 를 거치므로 값 안의 따옴표가 그 자리에 실제로
 * 온다. 대신 lazy 라서 END 가 있으면 거기서 멈춘다. 없으면 끝까지 삼킨다 — 헤더가
 * 보였다는 건 그 값이 키라는 뜻이라 나머지를 보여줄 이유가 없다.
 */
const PEM_PATTERN =
  /(-----BEGIN [A-Z ]*PRIVATE KEY-----)[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g;

/**
 * `postgres://user:pass@host`의 비밀번호. 사용자 이름이 없는 `redis://:pass@host`도 잡는다.
 * 비밀번호나 사용자 이름에 `@`가 들 수 있어 마지막 `@`까지 가린다. 그래서 경로 없이 쿼리에 `@`가 있는
 * `http://localhost:8080?to=a@b.com`은 포트부터 가려진다. 인코딩하지 않은 `/`나 따옴표가 든 비밀번호는 못 가린다.
 * `secret-mask.ts`의 `DB_URL`이 같은 주소를 다루므로 경계를 바꾸면 함께 고친다
 */
const URL_PASSWORD_PATTERN = /([a-z][a-z0-9+.-]{0,30}:\/\/[^\s:/'"]*:)[^\s/'"]+(?=@)/gi;

/**
 * 순서가 바꾸는 건 어느 접두어가 남는지뿐이다. 가려지는지 여부와 남는 길이는 안 바뀐다.
 * `Bearer ghp_…` 처럼 규칙이 겹치는 입력에서 앞 순서는 `Bearer ghp_***`, 역순은
 * `Bearer ***` 를 낸다 — 둘 다 본문은 덮인다.
 *
 * 본문을 base64 집합으로 좁혔던 동안에는 순서가 노출 자체를 갈랐다. 토큰 패턴의 치환
 * 문자가 PEM 매칭을 끊어 뒤가 통째로 남았다 — 그 클래스를 되돌리면서 사라졌다.
 */
const SECRET_PATTERNS: RegExp[] = [PEM_PATTERN, ...tokenPatterns(), URL_PASSWORD_PATTERN];

/**
 * 토큰을 가린다. 접두어는 남겨 무엇이 가려졌는지는 읽히게 한다.
 *
 * **모든 패턴이 접두어를 그룹 1 로 캡처한다.** 그룹이 없는 패턴을 섞으면
 * `String.replace` 가 두 번째 인자로 매치 오프셋(숫자)을 넘겨, 접두어가 숫자로 바뀌고
 * 치환 길이가 무너진다. 그 계약은 `tests/unit/mcp/input-guard.test.ts` 가 패턴 배열을
 * 돌며 단언한다.
 *
 * **잘라낸 조각에 따로 걸지 않는다.** 접두어와 몸통이 서로 다른 조각에 놓이면 어느 쪽도
 * 패턴에 안 걸려 토큰이 통째로 남는다. 부르는 쪽은 언제나 원본 전체를 넘긴다.
 *
 * `preserveLength` 는 `snippetAround` 만 쓴다. 자리가 밀리면 깨진 지점을 못 짚기 때문이다.
 * 나머지 자리는 고정 길이로 덮어 별표 개수가 원문 길이를 드러내지 않게 한다.
 */
export function redactSecrets(text: string, options: { preserveLength?: boolean } = {}): string {
  return SECRET_PATTERNS.reduce(
    (acc, pattern) =>
      acc.replace(pattern, (match: string, group: unknown) => {
        const prefix = typeof group === 'string' ? group : '';
        if (!options.preserveLength) return `${prefix}***`;
        // 하한을 두지 않는다. 본문이 빈 헤더에 별표를 덧붙이면 그만큼 자리가 밀린다.
        return prefix + '*'.repeat(match.length - prefix.length);
      }),
    text,
  );
}

/** 규칙 표를 테스트가 확인할 수 있게 내보낸다. 런타임 경로는 이 함수를 안 쓴다. */
export function tokenRulesForTest(): ReadonlyArray<readonly [string, number]> {
  return TOKEN_RULES;
}

/** 패턴 계약을 테스트가 확인할 수 있게 내보낸다. 런타임 경로는 이 함수를 안 쓴다. */
export function secretPatternsForTest(): RegExp[] {
  return [...SECRET_PATTERNS];
}
