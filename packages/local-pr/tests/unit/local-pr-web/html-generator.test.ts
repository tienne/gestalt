import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
import {
  generatePrDetailHtml,
  generatePrListHtml,
  toEmbeddableJson,
} from '#local-pr/local-pr-web/html-generator.js';
import type { PullRequest } from '#local-pr/local-pr/types.js';
import { escapeHtml } from '#core/utils/html-escape.js';
import { BADGE_CSS, SHARED_COMPONENT_CSS } from '#design-system/theme/css.js';
import { UI_CSS } from '#design-system/ui/css.js';
import { THEME_POP_CSS } from '#design-system/theme/graph-theme.js';

/**
 * html-generator는 순수 함수라 진짜 PR을 만들지 않고 팩토리로 값만 채운다.
 *
 * 주석이 단언한 이스케이프 보장마다 깨지면 실패하는 케이스를 함께 둔다 (CM-8) —
 * 코멘트 본문에 `<script>`가 들어오면 실행되지 않아야 한다는 것과, diff에
 * `</script>`가 섞여도 스크립트 태그를 조기 종료시키지 않는다는 것.
 */

function makePr(overrides: Partial<PullRequest> = {}): PullRequest {
  return {
    id: 'abcd1234',
    title: '테스트 PR',
    body: '',
    author: 'claude-code:worker-1',
    baseSha: 'a'.repeat(40),
    headSha: 'b'.repeat(40),
    headRef: 'feat/x',
    baseRef: 'main',
    status: 'open',
    createdAt: '2026-08-01T00:00:00.000Z',
    updatedAt: '2026-08-01T00:00:00.000Z',
    comments: [],
    reviews: [],
    rounds: [{ number: 1, openedAt: '2026-08-01T00:00:00.000Z', verdict: null, commentCount: 0 }],
    ...overrides,
  };
}

describe('escapeHtml', () => {
  it('& < > " \' 를 HTML 엔티티로 바꾼다', () => {
    expect(escapeHtml(`<script>alert('x')&"y"</script>`)).toBe(
      '&lt;script&gt;alert(&#39;x&#39;)&amp;&quot;y&quot;&lt;/script&gt;',
    );
  });

  it('특수문자가 없는 문자열은 그대로 둔다', () => {
    expect(escapeHtml('평범한 텍스트')).toBe('평범한 텍스트');
  });
});

describe('toEmbeddableJson', () => {
  it('</script> 시퀀스를 깨서 스크립트 태그를 조기 종료시키지 않는다', () => {
    const malicious = '</script><script>window.pwned = true;</script>';
    const embedded = toEmbeddableJson(malicious);

    // 이스케이프 안 된 </script>가 그대로 남아있으면 실제 HTML에서 태그를 끊는다
    expect(embedded).not.toContain('</script>');
    expect(embedded).not.toContain('<script>');

    // 유니코드 이스케이프로 안전하게 담겼는지 — 페이지에 꽂아도 원래 문자열로 되돌아온다
    const html = `<script>var x = ${embedded};</script>`;
    expect(html).not.toMatch(/<\/script><script>/);
  });

  it('일반 값은 JSON.stringify와 같은 결과를 낸다', () => {
    expect(toEmbeddableJson({ a: 1 })).toBe(JSON.stringify({ a: 1 }));
  });
});

/**
 * 표의 미해결 칸만 뽑는다.
 *
 * `<td>1</td>`로 훑으면 라운드 칸에도 맞는다. 미해결 수가 틀려도 통과한다.
 * 작성자 칸 바로 앞이라는 자리로 겨냥한다.
 */
function unresolvedCell(html: string): string | null {
  return html.match(/<td>(\d+)<\/td>\s*<td class="meta">/)?.[1] ?? null;
}

describe('generatePrListHtml', () => {
  it('PR이 없으면 빈 상태 문구를 보여준다', () => {
    const html = generatePrListHtml([]);
    expect(html).toContain('아직 PR이 없어요');
  });

  it('제목과 상태, 라운드, 미해결 코멘트 수를 표에 담는다', () => {
    const pr = makePr({
      title: '두 번째 줄 추가',
      status: 'changes_requested',
      comments: [
        {
          id: 'c1',
          author: 'a',
          path: 'a.ts',
          line: 3,
          body: '왜 이렇게 했나요',
          threadId: 'c1',
          resolved: false,
          headSha: 'b'.repeat(40),
          createdAt: '2026-08-01T00:00:00.000Z',
        },
      ],
    });

    const html = generatePrListHtml([pr]);
    expect(html).toContain('두 번째 줄 추가');
    expect(html).toContain('<span class="vs-badge vs-badge-danger">changes_requested</span>');
    expect(html).toContain('/prs/abcd1234');
    expect(unresolvedCell(html)).toBe('1');
  });

  it('답글이 달려도 미해결 수가 안 늘어난다', () => {
    const reply = (id: string) => ({
      id,
      author: 'codex:worker-1',
      path: 'a.ts',
      line: 3,
      body: '고쳤습니다',
      threadId: 'c1',
      resolved: false,
      headSha: 'b'.repeat(40),
      createdAt: '2026-08-01T00:00:00.000Z',
    });

    // 의견 하나에 답글 둘. 코멘트를 세면 3이 나오고 CLI와 값이 갈린다
    const pr = makePr({ comments: [reply('c1'), reply('c2'), reply('c3')] });

    expect(unresolvedCell(generatePrListHtml([pr]))).toBe('1');
  });

  it('제목에 스크립트가 들어오면 이스케이프해 실행되지 않게 한다', () => {
    const pr = makePr({ title: `<script>alert(document.cookie)</script>` });
    const html = generatePrListHtml([pr]);
    expect(html).not.toContain('<script>alert(document.cookie)</script>');
    expect(html).toContain('&lt;script&gt;alert(document.cookie)&lt;/script&gt;');
  });
  it('레포가 여럿이면 옮겨 다니는 줄을 그린다', () => {
    const pr = makePr({});
    const repos = [
      { key: 'aaaaaaaa', name: 'gestalt', active: true, openCount: 2 },
      { key: 'bbbbbbbb', name: 'other', active: false, openCount: 0 },
    ];

    const html = generatePrListHtml([pr], repos);

    expect(html).toContain('href="/r/bbbbbbbb"');
    expect(html).toContain('<strong>gestalt <span class="meta">2</span></strong>');
    // PR 링크도 지금 레포 아래로 간다
    expect(html).toContain('href="/r/aaaaaaaa/prs/abcd1234"');
  });

  it('레포가 하나면 고를 게 없어 줄을 안 그린다', () => {
    const html = generatePrListHtml(
      [makePr({})],
      [{ key: 'aaaaaaaa', name: 'gestalt', active: true }],
    );

    expect(html).not.toContain('ul class="repos"');
  });
  it('레포마다 열린 PR 수를 함께 그린다', () => {
    const html = generatePrListHtml(
      [makePr({})],
      [
        { key: 'aaaaaaaa', name: 'gestalt', active: true, openCount: 2 },
        { key: 'bbbbbbbb', name: 'other', active: false, openCount: 5 },
      ],
    );

    // 어디에 일이 쌓였는지 목록을 하나씩 열어보지 않고도 보여야 한다
    expect(html).toMatch(/gestalt <span class="meta">2<\/span>/);
    expect(html).toMatch(/other <span class="meta">5<\/span>/);
  });
});

describe('generatePrDetailHtml', () => {
  it('코멘트 본문에 스크립트가 들어와도 이스케이프해 실행되지 않게 한다', () => {
    const pr = makePr({
      comments: [
        {
          id: 'c1',
          author: 'reviewer',
          path: 'src/x.ts',
          line: 10,
          body: `<img src=x onerror="alert(1)"><script>alert(2)</script>`,
          threadId: 'c1',
          resolved: false,
          headSha: 'b'.repeat(40),
          createdAt: '2026-08-01T00:00:00.000Z',
        },
      ],
    });

    const html = generatePrDetailHtml(pr, '');

    expect(html).not.toContain('<img src=x onerror="alert(1)">');
    expect(html).not.toContain('<script>alert(2)</script>');
    expect(html).toContain('&lt;img src=x onerror=&quot;alert(1)&quot;&gt;');
  });

  it('PR 본문과 리뷰 요약도 이스케이프한다', () => {
    const pr = makePr({
      body: `본문에 <script>evil()</script> 섞임`,
      reviews: [
        {
          id: 'r1',
          reviewer: 'security-reviewer',
          verdict: 'request_changes',
          summary: `<b>위험함</b>`,
          round: 1,
          headSha: 'b'.repeat(40),
          createdAt: '2026-08-01T00:00:00.000Z',
        },
      ],
    });

    const html = generatePrDetailHtml(pr, '');
    expect(html).not.toContain('<script>evil()</script>');
    expect(html).not.toContain('<b>위험함</b>');
    expect(html).toContain('&lt;b&gt;위험함&lt;/b&gt;');
    expect(html).toContain('<span class="vs-badge vs-badge-danger">request_changes</span>');
  });

  it('diff에 </script>가 섞여도 스크립트 태그가 조기 종료되지 않는다', () => {
    const diff = 'diff --git a/x.ts b/x.ts\n+</script><script>window.pwned = true;</script>\n';
    const pr = makePr();

    const html = generatePrDetailHtml(pr, diff);
    expect(html).not.toMatch(/<\/script><script>window\.pwned/);
  });

  it('diff가 비어 있으면 변경 없음 처리를 diff2html에 맡기지 않고 안내한다', () => {
    const pr = makePr();
    const html = generatePrDetailHtml(pr, '');
    expect(html).toContain('변경 없음');
  });

  it('빈 코멘트/리뷰로도 에러 없이 완전한 HTML을 반환한다', () => {
    const pr = makePr();
    expect(() => generatePrDetailHtml(pr, 'diff --git a/x b/x\n')).not.toThrow();
    const html = generatePrDetailHtml(pr, 'diff --git a/x b/x\n');
    expect(html.trim().startsWith('<!DOCTYPE html>')).toBe(true);
  });
  it('상세 페이지가 어느 레포인지 알려준다', () => {
    const html = generatePrDetailHtml(makePr({}), 'diff --git a/x b/x', 'aaaaaaaa', 'api-server');

    // 레포가 여럿이면 PR 제목만 보고는 어디 것인지 모른다
    expect(html).toContain('api-server의 PR 목록');
    expect(html).toContain('href="/r/aaaaaaaa"');
  });
  it('CDN 자산의 버전을 고정하고 SRI를 붙인다', () => {
    const html = generatePrDetailHtml(makePr({}), 'diff --git a/x b/x');

    // 버전을 안 묶으면 CDN이 오염되는 순간 리뷰 중인 소스가 남의 코드 손에 들어간다
    expect(html).toMatch(/diff2html@\d+\.\d+\.\d+/);
    expect(html).not.toContain('npm/diff2html/bundles');
    expect((html.match(/integrity="sha384-/g) ?? []).length).toBe(2);
    // 하이라이트 토큰 색은 역할 CSS로 직접 칠해서 highlight.js 테마는 안 받는다
    expect(html).not.toContain('highlight.js@');
  });

  it('렌더러를 못 불러오면 원본 diff를 보여준다', () => {
    const html = generatePrDetailHtml(makePr({}), 'diff --git a/x b/x');

    // 오프라인이면 아무 말 없이 빈 상자가 남아 "변경 없음"과 구분이 안 된다
    expect(html).toContain("typeof Diff2HtmlUI === 'undefined'");
    expect(html).toContain('원본을 그대로 보여드려요');
  });

  it('큰 diff는 잘라내고 그 사실을 알린다', () => {
    const huge = `diff --git a/x b/x\n${'+line\n'.repeat(200_000)}`;

    const html = generatePrDetailHtml(makePr({}), huge);

    expect(html.length).toBeLessThan(huge.length);
    expect(html).toContain('var truncated = true');
  });

  it('접근성 뼈대를 갖춘다', () => {
    const html = generatePrListHtml(
      [makePr({})],
      [{ key: 'aaaaaaaa', name: 'gestalt', active: true, openCount: 1 }],
    );

    expect(html).toContain('<main>');
    expect(html).toContain('scope="col"');
    expect(html).toContain('<caption class="sr-only">');
    expect(html).toContain('focus-visible');
  });

  it('배지 클래스는 상태 표의 역할에서만 고른다', () => {
    // escapeHtml은 공백을 안 건드려서 class 자리에 다른 클래스가 함께 들어갈 수 있다
    for (const status of ['open evil-class', 'constructor']) {
      const html = generatePrListHtml([makePr({ status: status as never })]);
      expect(html).not.toContain('evil-class"');
      expect(html).toContain('<span class="vs-badge vs-badge-neutral">');
    }
  });

  it('상태 배지는 공통 배지 CSS를 싣고 대문자로 바꾸지 않는다', () => {
    const html = generatePrListHtml([makePr({ status: 'merged' })]);
    expect(html).toContain(BADGE_CSS);
    expect(html).toContain('<span class="vs-badge vs-badge-success">merged</span>');
    expect(html).not.toMatch(/\.badge\b/);
  });
  it('카드와 표는 공통 CSS를 싣고 화면 CSS에 모양을 다시 적지 않는다', () => {
    const list = generatePrListHtml([makePr({})]);
    const detail = generatePrDetailHtml(
      makePr({ body: '본문' }),
      'diff --git a/x b/x',
      'aaaaaaaa',
      'r',
    );
    for (const html of [list, detail]) {
      expect(html).toContain(SHARED_COMPONENT_CSS);
      const screenCss = html.replace(SHARED_COMPONENT_CSS, '');
      expect(screenCss).not.toMatch(/(?:^|[\s,}])\.card\s*\{/);
      expect(screenCss).not.toMatch(/(?:^|[\s,}])(?:th|td)\s*[,{]/);
    }
    expect(list).toContain('<table class="vs-table">');
    expect(detail).toContain('class="vs-card');
  });

  it('테마 팝오버 CSS는 일반 UI CSS 뒤에 실린다', () => {
    // 같은 우선순위끼리는 뒤에 실린 규칙이 이긴다. 팝오버 자리와 폭은 THEME_POP_CSS가 정한다
    const html = generatePrDetailHtml(makePr({}), 'diff --git a/x b/x', 'aaaaaaaa', 'r');
    expect(html.indexOf(THEME_POP_CSS)).toBeGreaterThan(html.indexOf(UI_CSS));
  });

  it('화면 CSS는 굵기를 숫자로 적지 않고 굵기 토큰을 읽는다', () => {
    const source = readFileSync(
      fileURLToPath(new URL('../../../src/local-pr-web/html-generator.ts', import.meta.url)),
      'utf8',
    );
    expect(source).not.toMatch(/font-weight:\s*\d/);
  });

  it('포커스 링과 sr-only는 일반 UI CSS에서만 온다', () => {
    const list = generatePrListHtml([makePr({})]);
    const detail = generatePrDetailHtml(makePr({}), 'diff --git a/x b/x', 'aaaaaaaa', 'r');
    for (const html of [list, detail]) {
      expect(html).toContain(UI_CSS);
      const screenCss = html.replace(UI_CSS, '');
      expect(screenCss).not.toContain('.sr-only');
      expect(screenCss).not.toMatch(/(?<![\w-]):focus-visible\s*\{/);
    }
  });

  it('diff2html 색 변수를 밝은 쪽과 어두운 쪽 모두 역할 값으로 덮는다', () => {
    const html = generatePrDetailHtml(makePr({}), 'diff --git a/x b/x', 'aaaaaaaa', 'r');

    // 라이브러리는 wrapper의 색 구성 클래스로 두 벌 중 하나를 고른다. 한쪽만 덮으면 테마 밝기에 따라 원색이 돌아온다
    expect(html).toContain('--d2h-ins-bg-color:var(--gestalt-color-diff-added-bg)');
    expect(html).toContain('--d2h-dark-ins-bg-color:var(--gestalt-color-diff-added-bg)');
    expect(html).toContain('--d2h-dark-del-bg-color:var(--gestalt-color-diff-removed-bg)');
    expect(html).toContain('colorScheme: tone()');
    expect(html).not.toContain("colorScheme: 'dark'");
  });

  it('줄 앞 추가, 삭제 기호는 diff 바탕 위 대비가 보장되는 본문 글자색으로 둔다', () => {
    const html = generatePrDetailHtml(makePr({}), 'diff --git a/x b/x');
    expect(html).toMatch(/\.d2h-code-line-prefix,[^{]*\{color:var\(--fg\)\}/);
  });

  it('잘린 diff에 붙는 안내가 폴백 경로에서도 나온다', () => {
    const huge = `diff --git a/x b/x\n${'+line\n'.repeat(200_000)}`;

    const html = generatePrDetailHtml(makePr({}), huge, 'aaaaaaaa', 'r');

    // 렌더러를 못 불러온 경로가 안내 앞에서 return하면, 오프라인에서 큰 PR을 열었을 때
    // 아무 표시 없이 중간에서 끊긴 원본을 본다
    expect(html).toContain('var truncated = true');
    // done()이 안내를 붙인다. 세 경로(변경 없음, 폴백, 정상)가 전부 done()으로 끝나므로
    // 여기 한 곳만 잡으면 폴백에서 안내가 빠지는 일이 안 생긴다
    expect(html).toMatch(/var done = function \(\) \{\s*addNote\(\);/);
  });

  it('한글 diff를 바이트로 재서 자른다', () => {
    // 문자 수는 상한 아래인데 바이트는 넘는 자리를 만든다. 한글은 문자당 3바이트라
    // 30만 자면 900KB다 — 문자로 재면 안 자르고 바이트로 재면 자른다
    const korean = `diff --git a/x b/x\n${'+한글줄\n'.repeat(60_000)}`;
    expect(korean.length).toBeLessThan(512 * 1024);
    expect(Buffer.byteLength(korean, 'utf-8')).toBeGreaterThan(512 * 1024);

    const html = generatePrDetailHtml(makePr({}), korean, 'aaaaaaaa', 'r');

    expect(html).toContain('var truncated = true');
  });

  it('자를 때 마지막 파일 경계에서 끊는다', () => {
    // 둘째 파일 헤더가 상한 안쪽에서 시작하고 그 본문이 상한을 넘도록 만든다.
    // 첫 파일만으로 이미 상한을 넘으면 경계를 잘라도 안 잘라도 결과가 같아서
    // 이 테스트가 아무것도 안 잡는다
    const filler = '+line\n'.repeat(50_000);
    const twoFiles = `diff --git a/a b/a\n${filler}diff --git a/b b/b\n${filler}`;
    expect(Buffer.byteLength(`diff --git a/a b/a\n${filler}`, 'utf-8')).toBeLessThan(512 * 1024);
    expect(Buffer.byteLength(twoFiles, 'utf-8')).toBeGreaterThan(512 * 1024);

    const html = generatePrDetailHtml(makePr({}), twoFiles, 'aaaaaaaa', 'r');

    // hunk 중간에서 끊으면 diff2html이 예외 없이 적게 그린다 — 리뷰어가 없는 변경을
    // 봤다고 판단하는 자리다
    const embedded = html.slice(html.indexOf('var diffString ='));
    expect(embedded).toContain('diff --git a/a b/a');
    expect(embedded).not.toContain('diff --git a/b b/b');
  });
});

/**
 * 목록과 상세가 같은 스레드를 두고 다른 말을 하지 않는가.
 *
 * 상세가 policy를 안 거치고 스레드를 따로 묶은 뒤 첫 코멘트의 resolved로 배지를
 * 찍던 자리다. 뿌리가 닫히고 답글이 열린 스레드에서 갈렸다. 그 경우는 코멘트가
 * 둘 이상이고 앞쪽만 닫혀 있어야 열린다 — 픽스처를 그렇게 세운다.
 */
describe('목록과 상세의 스레드 상태', () => {
  /** 뿌리는 닫혔고 답글은 열린 스레드 하나 */
  function rootResolvedReplyOpen(): PullRequest {
    return makePr({
      comments: [
        {
          id: 'c1',
          threadId: 't1',
          author: 'r',
          path: 'a.txt',
          line: 2,
          body: '여기요',
          resolved: true,
          resolvedBy: 'r',
          replyTo: null,
          createdAt: '2026-08-01T00:00:00.000Z',
        },
        {
          id: 'c2',
          threadId: 't1',
          author: 'w',
          path: 'a.txt',
          line: null,
          body: '다시 열어요',
          resolved: false,
          resolvedBy: null,
          replyTo: 'c1',
          createdAt: '2026-08-01T00:00:01.000Z',
        },
      ],
    });
  }

  it('뿌리가 닫히고 답글이 열렸으면 상세도 열림으로 본다', () => {
    const html = generatePrDetailHtml(rootResolvedReplyOpen(), '');

    expect(html).toContain('열림');
    expect(html).not.toContain('— 해결');
  });

  it('같은 PR을 목록이 미해결 1로 센다', () => {
    const pr = rootResolvedReplyOpen();

    expect(unresolvedCell(generatePrListHtml([pr]))).toBe('1');
  });

  it('스레드가 통째로 닫히면 상세가 해결로 본다', () => {
    const pr = rootResolvedReplyOpen();
    pr.comments[1]!.resolved = true;

    const html = generatePrDetailHtml(pr, '');

    expect(html).toContain('— 해결');
    expect(unresolvedCell(generatePrListHtml([pr]))).toBe('0');
  });

  it('자리 표시는 스레드가 처음 붙은 코멘트에서 온다', () => {
    // 답글은 라인을 안 갖는다. 마지막 코멘트에서 가져오면 어느 줄에 붙은 스레드인지
    // 화면에서 사라진다
    const html = generatePrDetailHtml(rootResolvedReplyOpen(), '');

    expect(html).toContain('a.txt:2');
  });

  it('닫힌 스레드의 코멘트도 상세에 보인다', () => {
    const pr = rootResolvedReplyOpen();
    pr.comments[1]!.resolved = true;

    const html = generatePrDetailHtml(pr, '');

    expect(html).toContain('여기요');
    expect(html).toContain('다시 열어요');
  });
});
