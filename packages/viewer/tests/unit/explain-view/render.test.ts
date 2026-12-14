import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  CONTEXT_LINES,
  EXPLAIN_VIEW_CSS,
  EXPLAIN_VIEW_HEAD,
  EXPLAIN_VIEW_JS_SHA256,
  FULL_FILE_MAX_LINES,
  placePassages,
  renderExplainView,
  splitLines,
  visibleRanges,
} from '#viewer/explain-view/index.js';
import { THEME_BOOT_JS, THEME_BOOT_JS_SHA256 } from '#design-system/theme/theme-color.js';
import { CODE, INPUT } from './fixtures.js';

describe('renderExplainView', () => {
  const html = renderExplainView(INPUT);

  it('산문 구절을 짝 코드 줄을 가리키는 버튼으로 감싼다', () => {
    expect(html).toMatch(
      /<button type="button" class="xv-psg" data-anchor="cache" data-file="f0" data-start="2" data-end="3"[^>]*>먼저 캐시를 본다<\/button>/,
    );
    // 목록 항목 안의 구절도 감싼다
    expect(html).toMatch(/<li><button[^>]*data-anchor="db"[^>]*>캐시에 없을 때만/);
  });

  it('설명본 첫 제목이 화면 제목과 같으면 한 번만 그린다', () => {
    const out = renderExplainView({ ...INPUT, title: '사용자 조회' });
    expect(out.match(/<h[12]>사용자 조회</g)).toHaveLength(1);
    expect(html).toContain('<h2>사용자 조회</h2>');
  });

  it('코드 줄마다 파일과 줄 번호를 단다', () => {
    for (let n = 1; n <= 7; n++) expect(html).toContain(`data-file="f0" data-line="${n}"`);
    expect(html).toContain('<h2>src/user.ts</h2>');
  });

  it('메모가 있는 짝만 시작 줄 여백에 칩으로 그리고 메모를 이스케이프한다', () => {
    const chips = [
      ...html.matchAll(/<button type="button" class="xv-chip"[^>]*>([^<]*)<\/button>/g),
    ];
    expect(chips.map((m) => m[1])).toEqual(['캐시 키는 사용자 id', '&lt;만료 없음&gt;']);
    const line2 = /<div class="xv-line" data-file="f0" data-line="2">[\s\S]*?<\/div>/.exec(
      html,
    )![0];
    expect(line2).toContain('data-anchor="cache"');
  });

  it('보기 세 가지를 토글 묶음으로 두고 처음 보기만 눌려 있다', () => {
    expect(html).toContain('data-view="side"');
    expect(html).toMatch(/aria-pressed="false" data-view-set="code">코드만</);
    expect(html).toMatch(/aria-pressed="true" data-view-set="side">나란히</);
    expect(html).toMatch(/aria-pressed="false" data-view-set="plain">쉬운 말 먼저</);
    expect(renderExplainView({ ...INPUT, view: 'plain' })).toContain('data-view="plain"');
  });

  it('스크립트 해시만 허용하는 CSP를 단다', () => {
    expect(html).toContain(`script-src 'sha256-${EXPLAIN_VIEW_JS_SHA256}'`);
    expect(html).toContain("default-src 'none'");
  });

  it('CSP 정책 전체가 옮기기 전과 지시문 순서까지 같다', () => {
    const policy = /http-equiv="Content-Security-Policy" content="([^"]*)"/.exec(html)?.[1];
    expect(policy).toBe(
      [
        "default-src 'none'",
        "style-src 'unsafe-inline'",
        `script-src 'sha256-${EXPLAIN_VIEW_JS_SHA256}' 'sha256-${THEME_BOOT_JS_SHA256}'`,
        "base-uri 'none'",
        "form-action 'none'",
      ].join('; '),
    );
  });

  it('script-src 해시가 렌더된 인라인 스크립트 본문의 sha256과 같다', () => {
    const sha = (body: string) => createHash('sha256').update(body, 'utf8').digest('base64');
    const bodies = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]!);
    expect(bodies).toHaveLength(2);
    const scriptSrc = /script-src ([^;"]*)/.exec(html)![1]!.split(' ');
    expect([...scriptSrc].sort()).toEqual(bodies.map((b) => `'sha256-${sha(b)}'`).sort());
  });

  it('저장된 테마를 고르는 부트 스크립트를 head에서 본문 스크립트보다 먼저 싣고 해시로 허용한다', () => {
    const boot = html.indexOf(`<script>${THEME_BOOT_JS}</script>`);
    expect(boot).toBeGreaterThan(-1);
    expect(boot).toBeLessThan(html.indexOf('</head>'));
    expect(boot).toBeLessThan(html.lastIndexOf('<script>'));
    expect(html).toContain(`'sha256-${THEME_BOOT_JS_SHA256}'`);
    expect(html).not.toMatch(/script-src[^;"]*'unsafe-inline'/);
  });

  it('본문에서 못 찾은 구절은 따로 모아 누를 수 있게 둔다', () => {
    const out = renderExplainView({
      ...INPUT,
      anchors: [
        ...INPUT.anchors,
        { id: 'lost', passage: '없는 문장', file: 'src/user.ts', lines: { start: 6, end: 6 } },
      ],
    });
    expect(out).toMatch(/본문에서 못 찾은 구절[\s\S]*data-anchor="lost"/);
  });

  it('파일 내용이 없으면 멈춘다', () => {
    expect(() => renderExplainView({ ...INPUT, files: {} })).toThrow(/src\/user\.ts/);
  });

  it('Object 기본 속성 이름의 파일을 내용이 있는 것으로 치지 않는다', () => {
    const anchors = [{ ...INPUT.anchors[0]!, file: 'constructor' }];
    expect(() => renderExplainView({ ...INPUT, anchors, files: {} })).toThrow(/constructor/);
  });

  it('생성기 표시가 든 머리로 시작한다', () => {
    expect(html.startsWith(EXPLAIN_VIEW_HEAD)).toBe(true);
    expect(EXPLAIN_VIEW_HEAD).toContain('<meta name="generator" content="gestalt-explain-view">');
  });

  it('아래 바가 가리지 않게 스크롤 여백을 두고 바 문장은 높이를 묶어 굴린다', () => {
    expect(EXPLAIN_VIEW_CSS).toContain(
      'scroll-padding-bottom:calc(var(--xv-now-max) + var(--gestalt-space-2))',
    );
    expect(EXPLAIN_VIEW_CSS).toContain(
      '.xv-psg,.xv-line{scroll-margin-bottom:calc(var(--xv-now-max) + var(--gestalt-space-2))}',
    );
    expect(EXPLAIN_VIEW_CSS).toMatch(
      /\.xv-now-text\{[^}]*max-height:var\(--xv-now-text-max\)[^}]*overflow-y:auto/,
    );
    // 탭 순서에는 넘칠 때만 스크립트가 넣는다
    expect(html).not.toMatch(/<p class="xv-now-text"[^>]*tabindex/);
  });

  it('설명본과 코드의 태그를 이스케이프한다', () => {
    const out = renderExplainView({
      ...INPUT,
      title: '<script>x</script>',
      explanation: '<img src=x> 먼저 캐시를 본다',
      files: { 'src/user.ts': '<b>bold</b>\n2\n3\n4\n5' },
    });
    expect(out).not.toContain('<img src=x>');
    expect(out).not.toContain('<b>bold</b>');
    expect(out).toContain('&lt;script&gt;x&lt;/script&gt;');
  });

  it('CSS에 하드코딩 색이 없다', () => {
    const css = EXPLAIN_VIEW_CSS.replace(/:root[^{]*\{[^}]*\}/g, '').replace(
      /@media \(prefers-color-scheme:dark\)\{[^}]*\}\}/g,
      '',
    );
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/);
  });

  it('눌린 칩은 강조색 대신 테두리와 배경으로 구분하고 말줄임은 그대로 둔다', () => {
    const rule = /\.xv-chip\[aria-current="true"\]\{([^}]*)\}/.exec(EXPLAIN_VIEW_CSS)![1]!;
    expect(rule).not.toContain('accent-fill');
    expect(rule).not.toContain('white-space');
    expect(rule).not.toContain('max-width');
    expect(EXPLAIN_VIEW_CSS).toContain('@media (forced-colors:active)');
  });

  it('코드 원문의 bidi 제어 문자는 보이는 표식으로 바꿔 싣는다', () => {
    const code = CODE.replace('cache.get(id)', 'cache.get(id /* \u202E admin \u2066 */)');
    const out = renderExplainView({ ...INPUT, files: { 'src/user.ts': code } });
    expect(out).not.toMatch(/[\u202A-\u202E\u2066-\u2069]/);
    expect(out).toContain('[U+202E] admin [U+2066]');
  });

  it('구절과 칩에 위치와 메모를 data 속성으로 단다', () => {
    expect(html).toMatch(
      /class="xv-psg" data-anchor="cache"[^>]*data-where="src\/user\.ts 2–3줄" data-note="캐시 키는 사용자 id"/,
    );
    expect(html).toMatch(
      /class="xv-psg" data-anchor="db"[^>]*data-where="src\/user\.ts 4줄" title=/,
    );
    expect(html).toContain('data-xv-code');
    expect(html).toMatch(/<button[^>]*data-xv-goto hidden>코드 보기<\/button>/);
  });

  it('문단 안의 코드와 굵게는 살리고 링크는 글만 남기며 구절은 마크업을 걷어낸 글로 맞춘다', () => {
    const out = renderExplainView({
      ...INPUT,
      explanation:
        '`getUser()`는 **먼저 캐시를** 본다. 자세한 건 [문서](https://example.com)를 보세요',
      anchors: [{ ...INPUT.anchors[0]!, passage: '`getUser()`는 먼저 캐시를' }],
    });
    expect(out).toMatch(
      /<button[^>]*data-anchor="cache"[^>]*><code>getUser\(\)<\/code>는 <strong>먼저 캐시를<\/strong><\/button> 본다/,
    );
    expect(out).toContain('data-passage="getUser()는 먼저 캐시를"');
    expect(out).toContain('자세한 건 문서를 보세요');
    expect(out).not.toContain('example.com');
    expect(out).not.toContain('`');
  });

  it('굵게와 링크 글 안의 코드도 살린다', () => {
    const out = renderExplainView({
      ...INPUT,
      explanation:
        '**`getUser()`가 먼저** 캐시를 본다. [`cache.get`](https://example.com)으로 찾는다',
      anchors: [{ ...INPUT.anchors[0]!, passage: '캐시를 본다' }],
    });
    expect(out).toContain('<strong><code>getUser()</code></strong><strong>가 먼저</strong>');
    expect(out).toContain('<code>cache.get</code>으로 찾는다');
    expect(out).not.toContain('`');
  });

  it('BMP 밖 글자(이모지)가 앞에 와도 구절과 모양 경계가 어긋나지 않는다', () => {
    const out = renderExplainView({
      ...INPUT,
      explanation: '🚀 `fast` 경로는 먼저 캐시를 본다',
      anchors: [{ ...INPUT.anchors[0]!, passage: '먼저 캐시를 본다' }],
    });
    expect(out).toContain('🚀 <code>fast</code> 경로는 <button');
    expect(out).toMatch(/data-anchor="cache"[^>]*>먼저 캐시를 본다<\/button>/);
  });
});

describe('placePassages', () => {
  const a = (id: string, passage: string) => ({
    id,
    passage,
    file: 'src/user.ts',
    lines: { start: 1, end: 1 },
  });

  it('문단, 목록 항목, 제목 하나 안에 있는 구절은 통과시킨다', () => {
    const none = { missing: [], overlapped: [] };
    expect(placePassages(INPUT.explanation, INPUT.title, INPUT.anchors)).toEqual(none);
    expect(placePassages('# 큰 제목\n\n본문', '다른 제목', [a('h', '큰 제목')])).toEqual(none);
  });

  it('두 문단에 걸친 구절과 코드 블록 안 구절을 돌려준다', () => {
    const text = '첫 문단 끝\n\n둘째 문단 시작\n\n```\n코드 안 구절\n```';
    expect(
      placePassages(text, '제목', [
        a('span', '첫 문단 끝 둘째 문단'),
        a('fence', '코드 안 구절'),
        a('ok', '둘째 문단'),
      ]).missing,
    ).toEqual(['span', 'fence']);
  });

  it('화면 제목과 같아 본문에서 빠진 첫 제목 안 구절도 돌려준다', () => {
    expect(
      placePassages('# 사용자 조회\n\n본문', '사용자 조회', [a('t', '사용자 조회')]).missing,
    ).toEqual(['t']);
  });

  it('백틱을 쓰든 안 쓰든 같은 구절로 맞춘다', () => {
    const text = '`cache.get`으로 먼저 본다';
    expect(placePassages(text, '제목', [a('x', 'cache.get으로'), a('z', '먼저 본다')])).toEqual({
      missing: [],
      overlapped: [],
    });
    expect(placePassages(text, '제목', [a('y', '`cache.get`으로')]).missing).toEqual([]);
  });

  it('찾았지만 앞 구절과 겹쳐 못 놓는 구절은 따로 돌려준다', () => {
    const text = '요청이 오면 먼저 캐시를 본다';
    expect(
      placePassages(text, '제목', [a('wide', '먼저 캐시를'), a('inner', '캐시를 본다')]),
    ).toEqual({ missing: [], overlapped: ['inner'] });
  });

  it('앞 문단에서 겹친 구절도 뒤 문단에 따로 있으면 놓는다', () => {
    const text = '먼저 캐시를 본다\n\n캐시를 본다';
    expect(
      placePassages(text, '제목', [a('wide', '먼저 캐시를'), a('inner', '캐시를 본다')]),
    ).toEqual({ missing: [], overlapped: [] });
  });

  it('같은 id가 두 번 나오면 본문에서 앞선 구절 하나만 놓고 나머지는 따로 모으지 않는다', () => {
    const text = '요청이 오면 먼저 캐시를 본다';
    const anchors = [a('d', '먼저 캐시를'), a('d', '본다')];
    expect(placePassages(text, '제목', anchors)).toEqual({ missing: [], overlapped: [] });
    const out = renderExplainView({
      ...INPUT,
      explanation: text,
      anchors,
    });
    expect(out.match(/class="xv-psg"[^>]*data-anchor="d"/g)).toHaveLength(1);
    expect(out).not.toContain('본문에서 못 찾은 구절');
  });

  it('render가 따로 모은 구절은 placePassages의 missing과 overlapped를 합친 것과 같다', () => {
    const cases = [
      { text: INPUT.explanation, title: INPUT.title, anchors: INPUT.anchors },
      {
        text: '첫 문단 끝\n\n둘째 문단 시작\n\n```\n코드 안 구절\n```',
        title: '제목',
        anchors: [
          a('span', '첫 문단 끝 둘째 문단'),
          a('fence', '코드 안 구절'),
          a('ok', '둘째 문단'),
        ],
      },
      {
        text: '요청이 오면 먼저 캐시를 본다',
        title: '제목',
        anchors: [a('wide', '먼저 캐시를'), a('inner', '캐시를 본다'), a('lost', '없는 말')],
      },
      { text: '# 사용자 조회\n\n본문', title: '사용자 조회', anchors: [a('t', '사용자 조회')] },
    ];
    for (const c of cases) {
      const placement = placePassages(c.text, c.title, c.anchors);
      const out = renderExplainView({
        ...INPUT,
        title: c.title,
        explanation: c.text,
        anchors: c.anchors,
      });
      const loose = out.split('<section class="xv-loose">')[1] ?? '';
      const ids = [...loose.matchAll(/data-anchor="([^"]+)"/g)].map((m) => m[1]!);
      expect(new Set(ids)).toEqual(new Set([...placement.missing, ...placement.overlapped]));
    }
  });

  it('BMP 밖 글자가 섞여도 구절을 찾는다', () => {
    expect(
      placePassages('🚀 `fast` 경로는 먼저 캐시를 본다', '제목', [a('e', 'fast 경로는')]),
    ).toEqual({
      missing: [],
      overlapped: [],
    });
  });
});

describe('splitLines', () => {
  it('끝 줄바꿈 하나는 줄로 치지 않고 CRLF도 한 줄로 센다', () => {
    expect(splitLines('a\nb\n')).toEqual(['a', 'b']);
    expect(splitLines('a\r\nb')).toEqual(['a', 'b']);
    expect(splitLines('a\n\n')).toEqual(['a', '']);
  });
});

describe('visibleRanges', () => {
  it('짧은 파일은 통째로 그린다', () => {
    expect(visibleRanges(10, INPUT.anchors)).toEqual([[1, 10]]);
  });

  it('긴 파일은 짝 범위 앞뒤만 합쳐 그린다', () => {
    const n = FULL_FILE_MAX_LINES + 100;
    const a = (start: number, end: number) => ({
      id: `a${start}`,
      passage: 'p',
      file: 'f',
      lines: { start, end },
    });
    expect(visibleRanges(n, [a(100, 102), a(105, 106), a(300, 300), a(n, n)])).toEqual([
      [100 - CONTEXT_LINES, 106 + CONTEXT_LINES],
      [300 - CONTEXT_LINES, 300 + CONTEXT_LINES],
      [n - CONTEXT_LINES, n],
    ]);
  });
});
