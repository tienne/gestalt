import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { ReviewReportGenerator } from '#engine/review/report-generator.js';
import type { DroppedReviewIssue, ReviewConsensusResult, ReviewIssue } from '#core/core/types.js';
import { SECRET_MASK } from '#core/utils/secret-mask.js';
import { evidenceMarkdown } from '#engine/review/evidence.js';

/** 3.7단계 제안 검증 결과가 리포트 어디에 어떤 꼴로 실리는지 본다 */

const generator = new ReviewReportGenerator();

function issue(overrides: Partial<ReviewIssue> & Pick<ReviewIssue, 'id'>): ReviewIssue {
  return {
    severity: 'high',
    category: 'quality',
    file: 'src/a.ts',
    message: `문제 ${overrides.id}`,
    suggestion: `제안 ${overrides.id}`,
    reportedBy: 'quality-reviewer',
    ...overrides,
  };
}

function drop(base: ReviewIssue, extra?: Partial<DroppedReviewIssue>): DroppedReviewIssue {
  return {
    ...base,
    dropReason: '근거로 든 규칙이 최신 base에서 폐지됐다',
    dropEvidence: 'git log --oneline abc..def -- docs/rule.md\n1a2b3c4 규칙 폐지',
    ...extra,
  };
}

function consensus(
  merged: ReviewIssue[],
  droppedIssues?: DroppedReviewIssue[],
): ReviewConsensusResult {
  return {
    mergedIssues: merged,
    approvedBy: [],
    blockedBy: [],
    summary: '요약',
    overallApproved: merged.every((i) => i.severity === 'warning'),
    ...(droppedIssues ? { droppedIssues } : {}),
  };
}

function lines(markdown: string): string[] {
  return markdown.split('\n');
}

describe('리포트: revise와 alsoCheck', () => {
  let repoRoot: string;

  beforeAll(() => {
    repoRoot = mkdtempSync(join(tmpdir(), 'gestalt-report-verify-'));
    mkdirSync(join(repoRoot, 'src'), { recursive: true });
    writeFileSync(
      join(repoRoot, 'src/a.ts'),
      ['export function a() {', '  return 1;', '}'].join('\n'),
    );
  });

  afterAll(() => {
    rmSync(repoRoot, { recursive: true, force: true });
  });

  it('revise는 고친 이유와 원래 제안을 Suggestion 줄 바로 다음에 붙인다', () => {
    const report = generator.generate(
      consensus([
        issue({
          id: 'r',
          suggestion: '토큰을 뺀 필드만 싣는다',
          verification: {
            verdict: 'revise',
            reason: '원본을 그대로 실으면 Authorization 헤더가 직렬화된다.',
            originalSuggestion: 'AxiosError 원본을 extra에 싣는다',
          },
        }),
      ]),
      1,
    );

    const all = lines(report.markdown);
    const at = all.indexOf('- **Suggestion**: 토큰을 뺀 필드만 싣는다');
    expect(at).toBeGreaterThan(-1);
    expect(all[at + 1]).toBe(
      '- **제안 검증**: 원래 제안을 고쳤습니다. 원본을 그대로 실으면 Authorization 헤더가 직렬화된다.',
    );
    expect(all[at + 2]).toBe('- **원래 제안**: AxiosError 원본을 extra에 싣는다');
  });

  it('revise인데 originalSuggestion이 없으면 원래 제안 줄만 뺀다', () => {
    const report = generator.generate(
      consensus([issue({ id: 'r', verification: { verdict: 'revise', reason: '충돌' } })]),
      1,
    );

    expect(report.markdown).toContain('- **제안 검증**: 원래 제안을 고쳤습니다. 충돌');
    expect(report.markdown).not.toContain('**원래 제안**');
  });

  it('keep은 reason을 리포트에 싣지 않는다', () => {
    const report = generator.generate(
      consensus([issue({ id: 'k', verification: { verdict: 'keep', reason: '호출부 확인함' } })]),
      1,
    );

    expect(report.markdown).not.toContain('호출부 확인함');
    expect(report.markdown).not.toContain('- **제안 검증**');
  });

  it('alsoCheck는 제목 줄 아래 중첩 목록으로 싣고 스니펫은 그 뒤에 온다', () => {
    const report = generator.generate(
      consensus([
        issue({
          id: 'k',
          line: 2,
          verification: {
            verdict: 'keep',
            reason: '',
            alsoCheck: ['src/a.test.ts:12 단언', 'docs/a.md 예시 코드'],
          },
        }),
      ]),
      1,
      undefined,
      repoRoot,
    );

    const all = lines(report.markdown);
    const at = all.indexOf('- **반영할 때 같이 볼 자리**:');
    expect(at).toBeGreaterThan(-1);
    expect(all[at - 1]).toBe('- **Suggestion**: 제안 k');
    expect(all[at + 1]).toBe('  - src/a.test.ts:12 단언');
    expect(all[at + 2]).toBe('  - docs/a.md 예시 코드');

    const fence = all.findIndex((l) => /^```[a-z]*$/.test(l));
    expect(fence, '스니펫이 안 붙었다').toBeGreaterThan(at + 2);
  });

  it('revise와 alsoCheck가 함께 있으면 둘 다 싣는다', () => {
    const report = generator.generate(
      consensus([
        issue({
          id: 'r',
          verification: {
            verdict: 'revise',
            reason: '이유',
            originalSuggestion: '원래',
            alsoCheck: ['src/b.ts:3'],
          },
        }),
      ]),
      1,
    );

    const all = lines(report.markdown);
    const revise = all.indexOf('- **원래 제안**: 원래');
    expect(all[revise + 1]).toBe('- **반영할 때 같이 볼 자리**:');
    expect(all[revise + 2]).toBe('  - src/b.ts:3');
  });

  it('alsoCheck가 빈 배열이면 제목 줄도 안 싣는다', () => {
    const report = generator.generate(
      consensus([issue({ id: 'k', verification: { verdict: 'keep', reason: '', alsoCheck: [] } })]),
      1,
    );

    expect(report.markdown).not.toContain('반영할 때 같이 볼 자리');
  });
});

describe('리포트: 검증에서 뺀 이슈 절', () => {
  let repoRoot: string;

  beforeAll(() => {
    repoRoot = mkdtempSync(join(tmpdir(), 'gestalt-report-dropped-'));
    mkdirSync(join(repoRoot, 'src'), { recursive: true });
    writeFileSync(join(repoRoot, 'src/d.ts'), ['const a = 1;', 'const b = 2;'].join('\n'));
  });

  afterAll(() => {
    rmSync(repoRoot, { recursive: true, force: true });
  });

  it('뺀 수를 제목에 적고 이슈 절 다음, 통계 표 앞에 둔다', () => {
    const report = generator.generate(
      consensus(
        [issue({ id: 'w', severity: 'warning' })],
        [drop(issue({ id: 'd1' })), drop(issue({ id: 'd2', severity: 'warning' }))],
      ),
      1,
    );

    const all = lines(report.markdown);
    const heading = all.indexOf('## 검증에서 뺀 이슈 (2개)');
    expect(heading).toBeGreaterThan(all.indexOf('## 🟡 Warnings'));
    expect(heading).toBeLessThan(all.indexOf('---'));
    expect(all[heading + 2]).toBe('판정에 넣지 않았고 코멘트로도 올리지 않습니다.');
  });

  it('통계 표의 Total과 severity 수에는 뺀 이슈가 안 들어간다', () => {
    const report = generator.generate(
      consensus(
        [issue({ id: 'w', severity: 'warning' })],
        [drop(issue({ id: 'd1', severity: 'high' })), drop(issue({ id: 'd2', severity: 'high' }))],
      ),
      1,
    );

    expect(report.markdown).toContain('| High | 0 |');
    expect(report.markdown).toContain('| Warning | 1 |');
    expect(report.markdown).toContain('| **Total** | **1** |');
  });

  it('항목마다 위치와 분류, 뺀 이유를 적고 근거는 text 펜스에 넣는다', () => {
    const report = generator.generate(
      consensus(
        [],
        [
          drop(issue({ id: 'd', line: 7, message: '규칙 위반', category: 'performance' }), {
            dropReason: '규칙이 폐지됐다',
            dropEvidence: 'git show abc:docs/rule.md\nfatal: path does not exist',
          }),
        ],
      ),
      1,
    );

    const all = lines(report.markdown);
    const at = all.indexOf('### 규칙 위반');
    expect(at).toBeGreaterThan(all.indexOf('## 검증에서 뺀 이슈 (1개)'));
    expect(all.slice(at + 2, at + 8)).toEqual([
      '- **Location**: `src/a.ts:7`',
      '- **Severity**: high',
      '- **Category**: performance',
      '- **Reported by**: quality-reviewer',
      '- **Suggestion**: 제안 d',
      '- **뺀 이유**: 규칙이 폐지됐다',
    ]);
    expect(all.slice(at + 9, at + 13)).toEqual([
      '```text',
      'git show abc:docs/rule.md',
      'fatal: path does not exist',
      '```',
    ]);
  });

  it('line이 없으면 위치에 파일만 적는다', () => {
    const report = generator.generate(consensus([], [drop(issue({ id: 'd' }))]), 1);

    expect(report.markdown).toContain('- **Location**: `src/a.ts`');
  });

  it('근거에 백틱 펜스가 들어 있으면 더 긴 펜스로 감싸 닫히지 않게 한다', () => {
    const evidence = ['$ cat notes.md', '```ts', 'const x = 1;', '```', '끝'].join('\n');
    const report = generator.generate(
      consensus([], [drop(issue({ id: 'd' }), { dropEvidence: evidence })]),
      1,
    );

    const all = lines(report.markdown);
    const open = all.indexOf('````text');
    expect(open, '네 칸 펜스로 열어야 한다').toBeGreaterThan(-1);
    expect(all.slice(open + 1, open + 6)).toEqual(evidence.split('\n'));
    expect(all[open + 6]).toBe('````');
  });

  it('뺀 이슈에는 line과 repoRoot가 있어도 스니펫을 안 붙인다', () => {
    const report = generator.generate(
      consensus([], [drop(issue({ id: 'd', file: 'src/d.ts', line: 2 }))]),
      1,
      undefined,
      repoRoot,
    );

    expect(report.markdown).not.toContain('const b = 2;');
    expect(report.markdown).not.toMatch(/^> *2 \| /m);
  });

  it('mergedIssues가 비어도 No issues found 다음에 뺀 이슈 절을 싣는다', () => {
    const report = generator.generate(consensus([], [drop(issue({ id: 'd' }))]), 1);

    const all = lines(report.markdown);
    expect(all.indexOf('No issues found.')).toBeGreaterThan(-1);
    expect(all.indexOf('## 검증에서 뺀 이슈 (1개)')).toBeGreaterThan(
      all.indexOf('No issues found.'),
    );
    expect(report.passed).toBe(true);
  });

  it('droppedIssues가 없거나 비면 절을 안 싣는다', () => {
    const none = generator.generate(consensus([issue({ id: 'w', severity: 'warning' })]), 1);
    const empty = generator.generate(consensus([issue({ id: 'w', severity: 'warning' })], []), 1);

    expect(none.markdown).not.toContain('검증에서 뺀 이슈');
    expect(empty.markdown).not.toContain('검증에서 뺀 이슈');
  });
});

describe('리포트: 검증을 거치지 않은 critical과 high', () => {
  const UNVERIFIED = /^\*\*제안 검증\*\*: 검증을 거치지 않은 critical\/high 이슈 (\d+)개$/;

  function unverifiedLine(markdown: string): string | undefined {
    return lines(markdown).find((l) => UNVERIFIED.test(l));
  }

  it('verification 없는 critical과 high 수를 한 줄로 적는다', () => {
    const report = generator.generate(
      consensus([
        issue({ id: 'c', severity: 'critical' }),
        issue({ id: 'h', severity: 'high' }),
        issue({ id: 'v', severity: 'high', verification: { verdict: 'keep', reason: '' } }),
        issue({ id: 'w', severity: 'warning' }),
      ]),
      1,
    );

    expect(unverifiedLine(report.markdown)).toBe(
      '**제안 검증**: 검증을 거치지 않은 critical/high 이슈 2개',
    );
  });

  it('severity 절보다 앞에 둔다', () => {
    const report = generator.generate(consensus([issue({ id: 'c', severity: 'critical' })]), 1);

    const all = lines(report.markdown);
    const at = all.findIndex((l) => UNVERIFIED.test(l));
    expect(at).toBeGreaterThan(-1);
    expect(at).toBeLessThan(all.indexOf('## 🔴 Critical Issues'));
  });

  it('정합 심급 절이 있으면 그 절 다음에 둔다', () => {
    const report = generator.generate(consensus([issue({ id: 'h', severity: 'high' })]), 1, {
      coherent: false,
      driftFindings: [{ axis: 'drift', message: '범위 밖 변경' }],
      escalate: false,
      summary: '정합 요약',
    });

    const all = lines(report.markdown);
    const at = all.findIndex((l) => UNVERIFIED.test(l));
    expect(at).toBeGreaterThan(all.findIndex((l) => l.includes('Continuity Instance')));
    expect(at).toBeLessThan(all.indexOf('## 🟠 High Issues'));
  });

  it('critical과 high가 전부 검증을 거쳤거나 warning뿐이면 줄을 안 싣는다', () => {
    const verified = generator.generate(
      consensus([
        issue({ id: 'c', severity: 'critical', verification: { verdict: 'keep', reason: '' } }),
        issue({
          id: 'h',
          severity: 'high',
          verification: { verdict: 'revise', reason: 'r', originalSuggestion: 'o' },
        }),
      ]),
      1,
    );
    const warningsOnly = generator.generate(
      consensus([issue({ id: 'w', severity: 'warning' })]),
      1,
    );

    expect(unverifiedLine(verified.markdown)).toBeUndefined();
    expect(unverifiedLine(warningsOnly.markdown)).toBeUndefined();
  });

  it('뺀 이슈는 미검증 수에 안 들어간다', () => {
    const report = generator.generate(
      consensus([], [drop(issue({ id: 'd', severity: 'critical' }))]),
      1,
    );

    expect(unverifiedLine(report.markdown)).toBeUndefined();
  });
});

describe('리포트: 실행 증거와 미증명', () => {
  const run = { test: 'expect(f()).toBe(1)', command: 'pnpm vitest run a', output: 'FAIL' };

  it('이슈마다 상태에 맞는 블록을 싣고 심각도 절은 그대로 둔다', () => {
    const merged = [
      issue({ id: 'a', evidence: { status: 'reproduced', ...run } }),
      issue({ id: 'b', evidence: { status: 'not_reproduced', ...run } }),
      issue({ id: 'c', evidence: { status: 'unproven', reason: '설치에 실패했습니다.' } }),
    ];
    const report = generator.generate(consensus(merged), 1);
    const blockOf = (id: string) => report.markdown.split('### 문제 ')[' abc'.indexOf(id)]!;

    expect(blockOf('a')).toContain('**실행 증거**');
    expect(blockOf('a')).toContain('실행 결과 (판단에 쓴 부분만 발췌)');
    expect(blockOf('a')).toContain('```text\n$ pnpm vitest run a\nFAIL\n```');
    expect(blockOf('b')).toContain('**재현 안 됨**');
    expect(blockOf('c')).toContain(
      '**미증명**: 실행으로 확인하지 못했습니다. 설치에 실패했습니다.',
    );
    expect(report.markdown).toContain('| High | 3 |');
  });

  it('증거에 섞인 토큰을 모든 칸에서 가린다', () => {
    const token = `ghp_${'a1B2c3D4e5'.repeat(4)}`;
    const leaky = { test: `call('${token}')`, command: `run --key ${token}`, output: token };
    const report = generator.generate(
      consensus([
        issue({ id: 'a', evidence: { status: 'reproduced', ...leaky } }),
        issue({ id: 'b', evidence: { status: 'unproven', reason: token, attempted: token } }),
      ]),
      1,
    );

    expect(report.markdown).not.toContain(token);
    expect(report.markdown.split(SECRET_MASK)).toHaveLength(6);
  });

  it('증거에 섞인 홈 경로와 쿠키 값만 가리고 나머지는 남긴다', () => {
    const output = [
      `at ${homedir()}/app/a.test.ts:3`,
      'at apps/web/src/home/page.tsx:4',
      `at /srv${homedir()}/b.ts:5`,
      'Set-Cookie: session=abc; Path=/',
      `curl -H "Cookie: session=abc" https://example.com/home/list`,
      `fetch(url, { headers: { cookie: 'session=abc' } }); expect(status).toBe(200);`,
    ].join('\n');
    const report = generator.generate(
      consensus([
        issue({ id: 'a', evidence: { status: 'reproduced', test: 't', command: 'c', output } }),
      ]),
      1,
    );

    expect(report.markdown).toContain(
      [
        'at ~/app/a.test.ts:3',
        'at apps/web/src/home/page.tsx:4',
        `at /srv${homedir()}/b.ts:5`,
        `Set-Cookie: ${SECRET_MASK}`,
        `curl -H "Cookie: ${SECRET_MASK}" https://example.com/home/list`,
        `fetch(url, { headers: { cookie: '${SECRET_MASK}' } }); expect(status).toBe(200);`,
      ].join('\n'),
    );
  });

  describe('쿠키와 홈 경로 마스킹의 경계', () => {
    afterEach(() => vi.unstubAllEnvs());
    const render = (output: string): string =>
      evidenceMarkdown({ status: 'reproduced', test: 't', command: 'c', output });

    it.each([
      ['여러 줄 배열', '"set-cookie": [\n  "session=LEAK; Path=/",\n]'],
      ['diff로 찍은 배열', '-   "set-cookie": [\n-     "session=LEAK",\n+   "x"'],
      ['배열의 두 번째 값', `'set-cookie': ['a=1', 'session=LEAK']`],
      ['토큰 값 뒤의 항목', `'set-cookie': ['token=LEAK', 'session=LEAK']`],
      ['[ 뒤 공백', `cookie: [ 'session=LEAK' ]`],
      ['쉼표로 넘긴 호출', `.set('Cookie', 'session=LEAK')`],
      ['대입', `document.cookie = 'session=LEAK'`],
      ['curl -b', `curl -b 'session=LEAK' https://example.com/a`],
      ['curl --cookie', `curl --cookie "session=LEAK" https://example.com/a`],
      ['따옴표 없는 curl 인자', 'curl -b session=LEAK https://example.com/a'],
      ['이스케이프된 JSON', String.raw`{\"cookie\":\"session=LEAK\"}`],
      ['따옴표 친 값 뒤쪽', 'Cookie: a="q"; session=LEAK'],
      ['공백이 든 따옴표 값 뒤쪽', 'Cookie: a="q r"; session=LEAK'],
      ['Map 출력', `Map(1) { 'cookie' => 'session=LEAK' }`],
      ['Map 출력에 든 배열', `Map(1) { 'set-cookie' => ['a=1', 'session=LEAK'] }`],
      ['rawHeaders', `rawHeaders: [\n  'Cookie',\n  'session=LEAK',\n]`],
      ['줄을 나눈 호출', `.set(\n  'Cookie',\n  'session=LEAK')`],
      ['줄을 나눈 속성', `cookie:\n  'session=LEAK'`],
      ['배열을 감싼 호출', `'set-cookie': expect.arrayContaining(['session=LEAK'])`],
      ['값에 ]가 든 배열', `'set-cookie': ['a=x]y', 'session=LEAK']`],
      ['퍼센트 인코딩한 이름', 'Cookie: a%5Bb=1; session=LEAK'],
      ['대괄호가 든 이름', 'Cookie: a[b]=1; session=LEAK'],
      ['묶어 쓴 curl 옵션', `curl -sb 'session=LEAK' https://example.com/a`],
      ['묶어 쓴 curl 옵션의 따옴표 없는 값', 'curl -sSb session=LEAK https://example.com/a'],
      ['타입 이름이 붙은 배열', '"set-cookie": Array [\n  "session=LEAK; Path=/",\n]'],
      ['개수가 붙은 배열', `'set-cookie': Array(2) [ 'a=1', 'session=LEAK' ]`],
      ['환경 변수', `AUTH_COOKIE='session=LEAK' pnpm vitest`],
      ['앞에 낱말이 붙은 변수', `const sessionCookie = 'session=LEAK'`],
      ['따옴표 값 안의 ;', 'Cookie: a="q;r"; session=LEAK'],
      ['값에 든 작은따옴표', `Cookie: a=it's; session=LEAK`],
      [
        'curl 헤더 값에 든 작은따옴표',
        `curl -H "Cookie: a=it's; session=LEAK" https://example.com/a`,
      ],
      [
        'curl 헤더 값에 든 큰따옴표',
        `curl -H 'Cookie: a="q;r"; session=LEAK' https://example.com/a`,
      ],
      ['객체 속성의 따옴표 값 안의 ;', `headers: { cookie: 'a="q;r"; session=LEAK' }`],
      ['값에 백슬래시가 든 속성', String.raw`headers: { cookie: 'a=x\073y; session=LEAK' }`],
      ['감싼 따옴표를 이스케이프해 넣은 헤더', String.raw`"Cookie: a=\"q;r\"; session=LEAK"`],
      [
        '감싼 Set-Cookie 값에 든 작은따옴표',
        `curl -H "Set-Cookie: a=it's; session=LEAK" https://example.com/a`,
      ],
      ['대괄호로 넣은 헤더', `headers['cookie'] = 'session=LEAK'`],
      ['대괄호로 넣은 배열', `headers['set-cookie'] = ['a=1', 'session=LEAK']`],
      ['백틱 문자열', 'headers: { cookie: `session=LEAK` }'],
      ['큰따옴표 값에 ]가 든 배열', `'set-cookie': ["a=x]y", "session=LEAK"]`],
      ['cookies 변수', `const cookies = 'session=LEAK'`],
      ['cookies 속성', `cookies: 'session=LEAK'`],
      ['cookieHeader 변수', `const cookieHeader = "session=LEAK"`],
      ['cookieJar 변수', `const cookieJar = "session=LEAK"`],
      ['COOKIE_HEADER 환경 변수', `COOKIE_HEADER='session=LEAK' pnpm vitest`],
      ['속성 값에 든 JSON', `headers: { cookie: 'prefs={"a":1}; session=LEAK' }`],
      ['호출 인자에 든 JSON', `.set('Cookie', 'prefs={"a":1}; session=LEAK')`],
      ['배열 항목에 든 JSON', `'set-cookie': ['prefs={"a":1}; session=LEAK']`],
      ['curl 인자에 든 JSON', `curl -b 'prefs={"a":1}; session=LEAK' https://example.com/a`],
      ['따옴표 없는 대입의 뒤쪽', 'cookie=a=1; session=LEAK'],
      ['이스케이프하지 않은 따옴표 값 뒤쪽', '"cookie": "a="q"; session=LEAK"'],
      ['따옴표 없는 curl 인자의 뒤쪽', 'curl --cookie=a=1; session=LEAK'],
      ['색 코드가 낀 헤더', 'Cookie: \u001b[32msession=LEAK\u001b[39m'],
    ])('%s에 든 쿠키 값을 가린다', (_, output) => {
      expect(render(output)).toContain(SECRET_MASK);
      expect(render(output)).not.toContain('LEAK');
    });

    it.each([
      'const h = { cookie: token }; expect(x).toBe(1);',
      'function f(cookie, path=1) {}',
      'curl -b cookies.txt https://example.com/a',
      'mvn -Dbuild.version=1 test',
      'gcc -Dbar=1 a.c',
      `cookies.find(cookie => cookie.name === 'a')`,
      `/srv${homedir()}/a.ts`,
      `at ${homedir()}2/c.ts:6`,
    ])('쿠키 값이나 홈 경로가 아니면 그대로 둔다: %s', (output) => {
      expect(render(output)).toContain(output);
    });

    it('쿠키를 가려도 같은 줄의 URL과 단언은 남긴다', () => {
      expect(render(`curl -b 'session=abc' https://example.com/a`)).toContain(
        `curl -b '${SECRET_MASK}' https://example.com/a`,
      );
      expect(render('curl --cookie=session=abc https://example.com/a')).toContain(
        `curl --cookie=${SECRET_MASK} https://example.com/a`,
      );
      expect(render(`f({ 'set-cookie': ['session=abc'] }); expect(x).toBe(1);`)).toContain(
        `f({ 'set-cookie': ['${SECRET_MASK}'] }); expect(x).toBe(1);`,
      );
      expect(render('f({ cookie: [session=abc, b=2] }); expect(x).toBe(1);')).toContain(
        `f({ cookie: [${SECRET_MASK}] }); expect(x).toBe(1);`,
      );
      expect(render('cookie="a=";x="1" y')).toContain(`cookie="${SECRET_MASK}";x="1" y`);
      expect(render('curl -b "a=" -H "X: 1" https://example.com/a')).toContain(
        `curl -b "${SECRET_MASK}" -H "X: 1" https://example.com/a`,
      );
      expect(render(`curl -H "Cookie: a=it's; b=2" https://example.com/a`)).toContain(
        `curl -H "Cookie: ${SECRET_MASK}" https://example.com/a`,
      );
      expect(render(`curl -H 'Cookie: a="q;r"; b=2' https://example.com/a`)).toContain(
        `curl -H 'Cookie: ${SECRET_MASK}' https://example.com/a`,
      );
    });

    it.each([
      ['글자로 찍힌 줄바꿈', String.raw`"Error\n${homedir()}/a.ts"`],
      ['붙여 쓴 짧은 옵션', `cc -I${homedir()}/inc`],
      ['색 코드', `\u001b[90m${homedir()}/a.ts\u001b[39m`],
      ['글자로 찍힌 색 코드', String.raw`\u001b[90m${homedir()}/a.ts \x1B[36m${homedir()}/b.ts`],
    ])('%s 바로 뒤의 홈 경로도 가린다', (_, output) => {
      expect(render(output)).toContain('~/');
      expect(render(output)).not.toContain(homedir());
    });

    it('긴 출력에서도 마스킹이 오래 걸리지 않는다', () => {
      const started = performance.now();
      for (const unit of [
        'a=',
        `cookie: ['a=`,
        'cookie: a="',
        '\\',
        `cookie: [`,
        '-b ',
        '"cookie: a=',
        'a-cookie ',
        'cookie: Array ',
        'cookies: "a=',
        'cookie-',
      ])
        render(unit.repeat(Math.ceil(100_000 / unit.length)));
      expect(performance.now() - started).toBeLessThan(5_000);
    });

    it('HOME 끝에 슬래시가 있어도 홈 경로를 가린다', () => {
      vi.stubEnv('HOME', '/Users/someone/');
      expect(render('at /Users/someone/app/a.ts:3')).toContain('at ~/app/a.ts:3');
    });
  });

  it('evidence가 없는 이슈의 리포트에는 아무 표시도 붙지 않는다', () => {
    const { markdown } = generator.generate(consensus([issue({ id: 'a' })]), 1);
    expect(markdown).not.toMatch(/실행 증거|재현 안 됨|미증명/);
  });
});
