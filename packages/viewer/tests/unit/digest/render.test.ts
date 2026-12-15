import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { frameFileName } from '#viewer/digest/frames.js';
import { jsonForScript as embedJson } from '#core/utils/html-escape.js';
import { renderDigestHtml } from '#viewer/digest/render-html.js';
import { renderDigestMarkdown } from '#viewer/digest/render-md.js';
import { exportMarkdown, renderToFiles } from '#viewer/digest/render.js';
import type { Digest, Transcript } from '#viewer/digest/schema.js';
import { DigestStore } from '#viewer/digest/store.js';
import { STEP_SEC } from '#viewer/digest/svg.js';
import {
  DIGEST_COLOR_STORAGE_KEY,
  LEGACY_THEME_STORAGE_KEY,
  THEME_BOOT_JS,
  THEME_BOOT_JS_SHA256,
} from '#design-system/theme/theme-color.js';
import { VIEWER_JS, VIEWER_JS_SHA256 } from '#viewer/digest/viewer-js.js';
import { DIARY_FONT_LINK } from '#viewer/digest/theme-diary.js';
import { UI_CSS } from '#design-system/ui/css.js';
import { WIDGET_REVEAL_CSS } from '#design-system/visual/enter-motion.js';
import { findSegmentIndex, viewerLogic } from '#viewer/digest/viewer-logic.js';
import { SLUG, sampleDigest, sampleTranscript } from './fixture.js';

const tmpDirs: string[] = [];
function tmpRepo(): string {
  const dir = resolve('.gestalt-test', `digest-render-${randomUUID()}`);
  mkdirSync(dir, { recursive: true });
  tmpDirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const d of tmpDirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function fileTranscript(): Transcript {
  const t = sampleTranscript();
  return {
    ...t,
    meta: { ...t.meta, source: 'file', videoId: undefined, url: 'file:///tmp/talk.mp4' },
  };
}

function dataOf(html: string): Record<string, unknown> {
  const m = html.match(/<script type="application\/json" id="digest-data">([\s\S]*?)<\/script>/);
  return JSON.parse(m![1]!) as Record<string, unknown>;
}

function narrowBlock(html: string): string {
  const start = html.indexOf('@media (max-width:900px){');
  expect(start).toBeGreaterThanOrEqual(0);
  const rest = html.slice(start);
  return rest.slice(0, rest.indexOf('\n}'));
}

describe('renderDigestHtml 마커', () => {
  it('viewport meta에 viewport-fit=cover를 싣는다', () => {
    const { html } = renderDigestHtml(sampleDigest(), sampleTranscript());
    expect(html).toContain(
      '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">',
    );
  });

  it('escape한 뒤 굵게와 키워드 마커만 태그로 바꾼다', () => {
    const d = sampleDigest();
    d.reports[0]!.lead.question =
      '<img src=x onerror=alert(1)> **왜** {{kw:code-layers|코드 레이어}}?';
    const { html, warnings } = renderDigestHtml(d, sampleTranscript());
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('<strong>왜</strong>');
    expect(html).toContain(
      '<button type="button" class="kw" data-kw="code-layers">코드 레이어</button>',
    );
    expect(warnings).toEqual([]);
  });

  it('목록에 없는 키워드 마커는 글자만 남기고 경고한다', () => {
    const d = sampleDigest();
    d.reports[0]!.lead.answer = '{{kw:ghost|유령}} 이야기';
    const { html, warnings } = renderDigestHtml(d, sampleTranscript());
    expect(html).toContain('<p>유령 이야기</p>');
    expect(warnings).toEqual(['키워드 목록에 없는 마커: ghost']);
  });

  it('출처는 문장 번호를 1부터 보이고 범위를 data 속성으로 싣는다', () => {
    const { html } = renderDigestHtml(sampleDigest(), sampleTranscript());
    expect(html).toMatch(
      /class="cite" data-key="1" data-from="1" data-to="\d+" aria-label="출처 2" href="https:\/\/www\.youtube\.com\/watch\?v=[^"]+&amp;t=\d+s" target="_blank" rel="noopener">\[2\]/,
    );
  });

  it('제목 앞 번호는 떼고 렌더러가 다시 매긴다', () => {
    const { html } = renderDigestHtml(sampleDigest(), sampleTranscript());
    expect(html).toContain('<span class="num">1.1.</span> 캔버스로 코드 가져오기');
    expect(html).not.toContain('1.1. 1.1.');
    expect(html).toContain('href="#sec-');
    expect(html).toContain('data-nav="sec-');
  });

  it('제목은 마커를 해석하지 않고 본문, 목차, 미니맵 모두 escape만 한다', () => {
    const d = sampleDigest();
    d.reports[0]!.sections[0]!.title = '**굵게** {{kw:code-layers|코드}} <b>';
    d.reports[0]!.sections[0]!.subsections[0]!.title = '1.1. **소제목**';
    const { html } = renderDigestHtml(d, sampleTranscript());
    const raw = '**굵게** {{kw:code-layers|코드}} &lt;b&gt;';
    expect(html).toContain(`<span class="num">1.</span> ${raw} `);
    expect(html).toContain(`>1. ${raw}</a>`);
    expect(html).toContain(`title="${raw}" aria-label="1. ${raw}"`);
    expect(html).toContain('<span class="num">1.1.</span> **소제목** ');
    expect(html).not.toContain('<strong>굵게</strong>');
    expect(html).not.toContain('<strong>소제목</strong>');
  });

  it('본문에 </script>가 있어도 데이터 블록이 닫히지 않는다', () => {
    const t = sampleTranscript();
    t.segments[0]!.text = 'bad </script><script>alert(1)</script>';
    const { html } = renderDigestHtml(sampleDigest(), t);
    expect(html.match(/<\/script>/g)).toHaveLength(3);
    expect(dataOf(html).starts).toHaveLength(12);
    expect(embedJson({ a: '</script>' })).toBe('{"a":"\\u003c/script>"}');
  });
});

describe('renderDigestHtml 플레이어', () => {
  it('유튜브 영상은 썸네일과 유튜브에서 열기 링크를 기본으로 둔다', () => {
    const { html } = renderDigestHtml(sampleDigest(), sampleTranscript());
    expect(html).toContain(
      'class="player-fallback" href="https://www.youtube.com/watch?v=ukY9Dvwm7Gc"',
    );
    expect(html).toContain('유튜브에서 열기');
    expect(html).toContain('https://i.ytimg.com/vi/ukY9Dvwm7Gc/hqdefault.jpg');
    expect(html).toContain('<div id="player-frame"></div>');
    expect(html).toContain('<div id="player-slot" class="player-slot">');
    expect(html).toContain('id="player-dock"');
    const data = dataOf(html);
    expect(data.videoId).toBe('ukY9Dvwm7Gc');
    expect(data.watchBase).toBe('https://www.youtube.com/watch?v=ukY9Dvwm7Gc');
  });

  it('유튜브에서 열기 링크는 meta.url이 아니라 videoId로 만든 주소만 쓴다', () => {
    const t = sampleTranscript();
    t.meta.url = 'javascript:alert(1)';
    const { html } = renderDigestHtml(sampleDigest(), t);
    expect(html).not.toContain('href="javascript:');
    expect(html).toContain(
      'class="player-fallback" href="https://www.youtube.com/watch?v=ukY9Dvwm7Gc"',
    );
  });

  it('스크립트 패널은 이름 있는 영역이고 줄별 시각 링크는 Tab 순서에서 빠진다', () => {
    const { html } = renderDigestHtml(sampleDigest(), sampleTranscript());
    expect(html).toContain(
      '<div id="script-body" class="script-body" tabindex="0" role="region" aria-label="영상 스크립트">',
    );
    expect(html).toContain(
      '<li data-i="0"><a class="ts" href="https://www.youtube.com/watch?v=ukY9Dvwm7Gc&amp;t=0s" target="_blank" rel="noopener" data-sec="0" tabindex="-1">',
    );
    const body = html.slice(html.indexOf('<main'));
    expect(body).not.toContain('tabindex="-1"');
  });

  it('복사 결과는 화면에 안 보이는 라이브 영역으로 알린다', () => {
    const { html } = renderDigestHtml(sampleDigest(), sampleTranscript());
    expect(html).toContain(
      '<p id="copy-status" class="sr-only" role="status" aria-live="polite"></p>',
    );
    // sr-only 규칙은 화면이 따로 적지 않고 일반 UI CSS에서 한 번만 온다
    expect(html).toContain(UI_CSS);
    expect(html.match(/\.sr-only\{/g)).toHaveLength(1);
    expect(VIEWER_JS).toContain("getElementById('copy-status')");
    expect(VIEWER_JS).toContain('복사하지 못했어요. 직접 선택해 복사해 주세요');
  });

  it('noscript 안내는 자바스크립트와 화면 이름을 구분해 적는다', () => {
    const { html } = renderDigestHtml(sampleDigest(), sampleTranscript());
    expect(html).toContain(
      '자바스크립트가 꺼져 있어 출처 툴팁과 키워드 팝업, 재생 따라가기, 리포트 전환이 동작하지 않아요.',
    );
  });

  it('시각은 새 탭으로 그 시각을 여는 링크다. file://에서는 이 링크가 그대로 쓰인다', () => {
    const { html } = renderDigestHtml(sampleDigest(), sampleTranscript());
    expect(html).toContain(
      '<a class="ts" href="https://www.youtube.com/watch?v=ukY9Dvwm7Gc&amp;t=10s" target="_blank" rel="noopener" data-sec="10" tabindex="-1">00:10</a>',
    );
    expect(html).toContain('<noscript>');
  });

  it('로컬 파일 영상은 video 요소와 serve 안내를 싣고 시각은 링크가 아니다', () => {
    const { html } = renderDigestHtml(sampleDigest(), fileTranscript());
    expect(html).toContain(
      '<video id="player-video" controls playsinline preload="metadata" aria-label="영상 재생"></video>',
    );
    expect(html).toContain(`<code>gestalt digest serve ${SLUG}</code>로 열어야 재생돼요`);
    expect(html).toContain('id="player-slot"');
    expect(html).not.toContain('<div id="player-frame">');
    expect(html).toContain('<span class="ts" data-sec="10">00:10</span>');
    expect(html).toContain('<button type="button" class="cite" data-key="1"');
    expect(dataOf(html).videoId).toBeNull();
    expect(dataOf(html).localVideo).toBe(true);
    expect(html).not.toContain('시각 링크는 유튜브 새 탭으로');
  });

  it('번역이 있으면 문장 아래 번역 줄과 숨겨 둔 토글을 싣는다', () => {
    const t = sampleTranscript();
    t.meta.translationLang = 'ko';
    t.segments[1]!.translation = '<b>두 번째</b> 문장';
    const { html } = renderDigestHtml(sampleDigest(), t);
    expect(html).toContain(
      '<span class="txt"><span class="src">Sentence number 1.</span><span class="tr" lang="ko">&lt;b&gt;두 번째&lt;/b&gt; 문장</span></span>',
    );
    expect(html).toContain('<span class="txt"><span class="src">Sentence number 0.</span></span>');
    expect(html).toContain(
      'id="tr-toggle" class="tr-toggle" data-scope="button" data-part="root" data-state="on" aria-pressed="true" hidden>번역</button>',
    );
  });

  it('스크립트 헤더에 현재 구간만 보기 버튼을 싣는다', () => {
    const { html } = renderDigestHtml(sampleDigest(), sampleTranscript());
    expect(html).toContain(
      'id="script-fold" class="script-toggle" data-scope="button" data-part="root" data-state="off" aria-pressed="false" aria-controls="script-body" hidden>현재 구간만</button>',
    );
    expect(html).toContain('.script.is-focus #script-list li:not(.is-playing){display:none}');
    expect(html).toContain(
      '.script.is-focus:not(.has-cur) #script-list li:first-child{display:flex}',
    );
    expect(html).not.toContain(':has(.is-playing)');
    expect(html).not.toContain('id="tr-toggle"');
  });

  it('번역 버튼이 있으면 그 뒤에 현재 구간만 보기 버튼을 두고 간격은 그 순서에만 준다', () => {
    const t = sampleTranscript();
    t.meta.translationLang = 'ko';
    t.segments[1]!.translation = '두 번째 문장';
    const { html } = renderDigestHtml(sampleDigest(), t);
    expect(html.indexOf('id="tr-toggle"')).toBeGreaterThan(-1);
    expect(html.indexOf('id="script-fold"')).toBeGreaterThan(html.indexOf('id="tr-toggle"'));
    expect(html).toContain('.tr-toggle + .script-toggle{margin-right:var(--gestalt-gap-inline)}');
  });

  it('현재 구간만 보기 스크립트가 켠 상태만 저장하고 접힌 패널은 포커스에서 뺀다', () => {
    const from = VIEWER_JS.indexOf('function setupScriptFold');
    const body = VIEWER_JS.slice(from, VIEWER_JS.indexOf('function setupTranslation'));
    expect(body).toContain("localStorage.getItem(FOLD_KEY) === 'on'");
    expect(body).toContain("localStorage.setItem(FOLD_KEY, 'on')");
    expect(body).toContain('localStorage.removeItem(FOLD_KEY)');
    expect(body).toContain("box.classList.toggle('is-focus', on)");
    expect(body).toContain("panel.setAttribute('tabindex', on ? '-1' : '0')");
    expect(body).toContain('btn.hidden = false');
  });

  it('재생 줄이 있는 동안만 접힘 폴백을 끈다', () => {
    expect(VIEWER_JS).toContain("scriptBox.classList.toggle('has-cur', !!lines[idx])");
    expect(VIEWER_JS).not.toContain("classList.add('has-cur')");
  });

  it('번역 언어가 없으면 번역 문장이 있어도 싣지 않는다', () => {
    const t = sampleTranscript();
    t.segments[1]!.translation = '두 번째 문장';
    const { html } = renderDigestHtml(sampleDigest(), t);
    expect(html).not.toContain('class="tr"');
    expect(html).not.toContain('id="tr-toggle"');
  });

  it('좁은 화면에서는 미니 플레이어 높이만큼 본문 아래를 비운다', () => {
    const { html } = renderDigestHtml(sampleDigest(), sampleTranscript());
    expect(html).toContain('.player.is-floating{position:fixed;');
    expect(html).toContain('width:var(--float-w);');
    expect(narrowBlock(html)).toContain(
      '.main{padding-bottom:calc(var(--float-w) * 9 / 16 + 32px + env(safe-area-inset-bottom, 0px))}',
    );
  });

  it('넓은 화면에서는 사이드 폭을 화면 폭에 비례해 키우고 높이가 낮으면 영상 폭을 제한한다', () => {
    const { html } = renderDigestHtml(sampleDigest(), sampleTranscript());
    const side = /--side-w:([^;]+);/.exec(html)?.[1]?.trim() ?? '';
    const shape =
      /^min\(clamp\((\d+)px,\s*40vw,\s*(\d+)px\),\s*max\((\d+)px,\s*calc\(\(100vh - 300px\) \* 16 \/ 9\)\)\)$/.exec(
        side,
      );
    expect(shape).not.toBeNull();
    const [clampFloor, clampCap, heightFloor] = [shape![1]!, shape![2]!, shape![3]!].map(
      Number,
    ) as [number, number, number];
    expect(clampFloor).toBeGreaterThanOrEqual(420);
    expect(clampCap).toBeGreaterThan(420);
    expect(clampCap).toBeGreaterThanOrEqual(clampFloor);
    expect(clampCap).toBeLessThanOrEqual(600);
    expect(heightFloor).toBeGreaterThanOrEqual(300);
    expect(heightFloor).toBeLessThan(clampFloor);
    expect(html).toContain('grid-template-columns:var(--side-w) minmax(0,1fr)');
    expect(html).not.toContain('minmax(300px,420px)');
  });

  it('900px 이하 접힘에서는 사이드 폭 변수를 쓰지 않는다', () => {
    const { html } = renderDigestHtml(sampleDigest(), sampleTranscript());
    const narrow = narrowBlock(html);
    expect(narrow).toContain('.layout{grid-template-columns:minmax(0,1fr);');
    expect(narrow).not.toContain('--side-w');
  });

  it('1시간 넘는 영상은 시를 붙인다', () => {
    const t = sampleTranscript();
    t.meta.durationSec = 3700;
    const { html } = renderDigestHtml(sampleDigest(), t);
    expect(html).toContain('>0:00:10</a>');
  });
});

describe('renderDigestHtml 프레임', () => {
  it('있는 프레임만 상대 경로로 싣는다', () => {
    const has = frameFileName(0);
    const { html } = renderDigestHtml(sampleDigest(), sampleTranscript(), {
      frameExists: (f) => f === has,
    });
    expect(html).toContain(`src="frames/${has}"`);
    expect(html.match(/<figure class="frame">/g)).toHaveLength(1);
  });

  it('프레임 확인 수단이 있고 프레임이 없으면 자리를 비우고 경고한다', () => {
    const { warnings } = renderDigestHtml(sampleDigest(), sampleTranscript(), {
      frameExists: (f) => f === frameFileName(0),
    });
    expect(warnings).toEqual([
      `프레임이 없어 자리를 비웠다: s1-2 (${frameFileName(15)})`,
      `프레임이 없어 자리를 비웠다: s2-1 (${frameFileName(30)})`,
      `프레임이 없어 자리를 비웠다: s2-2 (${frameFileName(45)})`,
    ]);

    const inline = renderDigestHtml(sampleDigest(), sampleTranscript(), {
      inlineFrames: true,
      loadFrame: (f) => (f === frameFileName(0) ? Buffer.alloc(10) : null),
    });
    expect(inline.warnings).toHaveLength(3);
    expect(inline.warnings[0]).toBe(`프레임이 없어 자리를 비웠다: s1-2 (${frameFileName(15)})`);

    expect(renderDigestHtml(sampleDigest(), sampleTranscript()).warnings).toEqual([]);
  });

  it('인라인 모드는 data URI로 싣고 한 장 5MB, 합계 15MB를 넘으면 뺀다', () => {
    const sizes: Record<string, number> = {
      [frameFileName(0)]: 10,
      [frameFileName(15)]: 6 * 1024 * 1024,
      [frameFileName(30)]: 4.5 * 1024 * 1024,
      [frameFileName(45)]: 4.5 * 1024 * 1024,
    };
    let big = 0;
    const { html, warnings } = renderDigestHtml(sampleDigest(), sampleTranscript(), {
      inlineFrames: true,
      loadFrame: (f) => {
        const n = sizes[f];
        if (n === undefined) return null;
        if (n > 1024) big += 1;
        return Buffer.alloc(n);
      },
    });
    expect(big).toBe(3);
    expect(html.match(/src="data:image\/jpeg;base64,/g)).toHaveLength(3);
    expect(warnings).toEqual([`프레임이 5MB를 넘어 건너뛰었다: ${frameFileName(15)}`]);

    sizes[frameFileName(0)] = 4.5 * 1024 * 1024;
    sizes[frameFileName(15)] = 4.5 * 1024 * 1024;
    const again = renderDigestHtml(sampleDigest(), sampleTranscript(), {
      inlineFrames: true,
      loadFrame: (f) => Buffer.alloc(sizes[f]!),
    });
    expect(again.warnings).toEqual([
      `프레임 합계가 15MB를 넘어 프레임을 건너뛰었다: ${frameFileName(45)}`,
    ]);
  });
});

describe('renderDigestMarkdown', () => {
  it('번호를 다시 매기고 출처를 그 시각 링크로 단다', () => {
    const md = renderDigestMarkdown(sampleDigest(), sampleTranscript());
    expect(md).toMatch(
      /^# Design with Code Layers \| Figma\n\n> Figma \| 2026-10-15 \| 01:02 \| 자동 자막\n/,
    );
    expect(md).toContain('## 1. 코드 레이어 소개');
    expect(md).toContain('### 1.1. 캔버스로 코드 가져오기');
    expect(md).toContain('- **코드를 그대로** 가져온다.');
    expect(md).toMatch(/\[\[\d+\]\]\(https:\/\/www\.youtube\.com\/watch\?v=ukY9Dvwm7Gc&t=\d+s\)/);
    expect(md).toContain('코드 레이어는 캔버스 위에서');
    expect(md).not.toContain('{{kw:');
    expect(md).toContain('## 키워드');
    expect(md).not.toContain('## 요약에서 뺀 구간');
  });

  it('파일 영상은 출처에 링크 대신 시각을 적고 뺀 구간도 남긴다', () => {
    const d: Digest = sampleDigest();
    d.reports[0]!.skipped = [{ from: 10, to: 11, reason: '광고' }];
    const md = renderDigestMarkdown(d, fileTranscript());
    expect(md).toMatch(/ \[2 00:05\]/);
    expect(md).toContain('## 요약에서 뺀 구간\n\n- 00:50~ 문장 11-12: 광고');
  });

  it('있는 프레임만 이미지로 싣는다', () => {
    const md = renderDigestMarkdown(sampleDigest(), sampleTranscript(), {
      frameExists: (f) => f === frameFileName(15),
    });
    expect(md).toContain(`![00:15](frames/${frameFileName(15)})`);
    expect(md.match(/!\[/g)).toHaveLength(1);
  });
});

describe('renderToFiles와 exportMarkdown', () => {
  function seeded(digest: Digest = sampleDigest()) {
    const repo = tmpRepo();
    const store = new DigestStore(repo);
    store.saveTranscript(sampleTranscript());
    store.saveDigest(digest);
    return { repo, store };
  }

  it('HTML과 마크다운을 슬러그 폴더에 쓴다', () => {
    const { repo, store } = seeded();
    mkdirSync(store.framesDir(SLUG), { recursive: true });
    writeFileSync(join(store.framesDir(SLUG), frameFileName(0)), 'jpg');
    const r = renderToFiles(SLUG, { repoRoot: repo });
    expect(readFileSync(r.htmlPath, 'utf-8')).toContain(`src="frames/${frameFileName(0)}"`);
    expect(readFileSync(r.mdPath, 'utf-8')).toContain(`(frames/${frameFileName(0)})`);
  });

  it('validate 오류가 남아 있으면 렌더하지 않는다', () => {
    const d = sampleDigest();
    d.reports[0]!.sections[0]!.cite = { key: 99, from: 99, to: 99 };
    const { repo, store } = seeded(d);
    expect(() => renderToFiles(SLUG, { repoRoot: repo })).toThrow(/validate 오류/);
    expect(existsSync(store.htmlPath(SLUG))).toBe(false);
  });

  it('export --md는 지정한 경로에 쓴다', () => {
    const { repo } = seeded();
    const out = join(repo, 'out.md');
    expect(exportMarkdown(SLUG, { repoRoot: repo, out }).mdPath).toBe(out);
    expect(readFileSync(out, 'utf-8')).toContain('## 2. 여러 방향 만들기');
  });
});

describe('viewer-js', () => {
  it('findSegmentIndex는 재생 시각이 속한 문장을 이진 탐색으로 찾는다', () => {
    const starts = [0, 2.5, 5, 9];
    expect(findSegmentIndex(starts, -1)).toBe(-1);
    expect(findSegmentIndex(starts, 0)).toBe(0);
    expect(findSegmentIndex(starts, 2.4)).toBe(0);
    expect(findSegmentIndex(starts, 2.5)).toBe(1);
    expect(findSegmentIndex(starts, 8.99)).toBe(2);
    expect(findSegmentIndex(starts, 500)).toBe(3);
    expect(findSegmentIndex([], 3)).toBe(-1);
    expect(findSegmentIndex([1], Number.NaN)).toBe(-1);
  });

  it('소섹션은 스크롤로 영상을 옮길 문장 범위를 들고 있다', () => {
    const { html } = renderDigestHtml(sampleDigest(), sampleTranscript());
    expect(html).toContain('<div class="sub" id="sub-s1-1" data-from="0" data-to="2">');
    expect(html).toContain('<div class="sub" id="sub-s1-2" data-from="3" data-to="5">');
  });

  it('shouldFollow는 이미 그 구간이거나 방금 시각을 눌렀으면 영상을 옮기지 않는다', () => {
    const { shouldFollow } = viewerLogic;
    expect(shouldFollow(-1, 3, 5, 1000, 0)).toBe(true);
    expect(shouldFollow(2, 3, 5, 1000, 0)).toBe(true);
    expect(shouldFollow(3, 3, 5, 1000, 0)).toBe(false);
    expect(shouldFollow(5, 3, 5, 1000, 0)).toBe(false);
    expect(shouldFollow(6, 3, 5, 1000, 0)).toBe(true);
    expect(shouldFollow(6, 3, 5, 1000, 5000)).toBe(false);
    expect(shouldFollow(6, 3, 5, 5000, 5000)).toBe(true);
  });

  it('shouldFollowHeld는 유예가 끝났어도 재생이나 버퍼링 중이면 사용자가 옮긴 자리를 둔다', () => {
    const { shouldFollowHeld } = viewerLogic;
    expect(shouldFollowHeld(1, 9, 3, 5, 6000, 5000)).toBe(false);
    expect(shouldFollowHeld(3, 9, 3, 5, 6000, 5000)).toBe(false);
    expect(shouldFollowHeld(2, 9, 3, 5, 6000, 5000)).toBe(true);
    expect(shouldFollowHeld(-1, -1, 3, 5, 6000, 5000)).toBe(true);
    expect(shouldFollowHeld(2, 4, 3, 5, 6000, 5000)).toBe(false);
    expect(shouldFollowHeld(2, 9, 3, 5, 6000, 8000)).toBe(false);
  });

  it('isPlaying은 재생과 버퍼링일 때만 참이다', () => {
    const { isPlaying } = viewerLogic;
    expect([1, 3].map(isPlaying)).toEqual([true, true]);
    expect([-1, 0, 2, 5].map(isPlaying)).toEqual([false, false, false, false]);
  });

  it('shouldScrollScript는 재생 중이고 유예가 끝났을 때 줄이 바뀌었거나 화면 밖이면 따라간다', () => {
    const { shouldScrollScript } = viewerLogic;
    expect(shouldScrollScript(1, true, 6000, 5000, true)).toBe(true);
    expect(shouldScrollScript(1, false, 6000, 5000, true)).toBe(false);
    expect(shouldScrollScript(1, false, 6000, 5000, false)).toBe(true);
    expect(shouldScrollScript(3, true, 6000, 5000, false)).toBe(true);
    expect(shouldScrollScript(2, true, 6000, 5000, false)).toBe(false);
    expect(shouldScrollScript(-1, true, 6000, 5000, false)).toBe(false);
    expect(shouldScrollScript(1, true, 4000, 5000, false)).toBe(false);
    expect(shouldScrollScript(1, true, 5000, 5000, false)).toBe(true);
  });

  it('isLineVisible은 줄이 패널 안에 다 들어올 때 보인다고 보고 패널보다 높은 줄은 윗변만 본다', () => {
    const { isLineVisible } = viewerLogic;
    expect(isLineVisible(100, 20, 50, 200)).toBe(true);
    expect(isLineVisible(240, 20, 50, 200)).toBe(false);
    expect(isLineVisible(40, 20, 50, 200)).toBe(false);
    expect(isLineVisible(60, 300, 50, 200)).toBe(true);
    expect(isLineVisible(50, 300, 50, 200)).toBe(true);
    expect(isLineVisible(250, 300, 50, 200)).toBe(false);
    expect(isLineVisible(30, 300, 50, 200)).toBe(false);
  });

  it('shouldRetryFollow는 버퍼링 중이고 남은 횟수가 있을 때만 다시 본다', () => {
    const { shouldRetryFollow } = viewerLogic;
    expect(shouldRetryFollow(3, 2)).toBe(true);
    expect(shouldRetryFollow(3, 1)).toBe(true);
    expect(shouldRetryFollow(3, 0)).toBe(false);
    expect([1, 2, -1, 5].map((s) => shouldRetryFollow(s, 2))).toEqual([false, false, false, false]);
  });

  it('missingNotice는 요청 리포트에 명령을 안 만들고 구간 리포트에는 구간을 붙인다', () => {
    const { missingNotice } = viewerLogic;
    const prompted = missingNotice({ prompted: true, lang: 'ko' }, 'demo', 'easy');
    expect(prompted.cmd).toBeNull();
    expect(prompted.msg).toContain('같은 요청으로');
    const ranged = missingNotice({ prompted: false, lang: 'ko', range: [30, 60] }, 'demo', 'easy');
    expect(ranged.cmd).toContain('slug=demo');
    expect(ranged.cmd).toContain('difficulty=easy');
    expect(ranged.cmd).toContain('range=30-60');
    expect(missingNotice({ prompted: false, lang: 'ko' }, 'demo', 'normal').cmd).not.toContain(
      'range=',
    );
  });

  it('cueAction은 재생, 일시정지, 버퍼링일 때만 seek으로 옮기고 나머지는 위치만 잡는다', () => {
    const { cueAction } = viewerLogic;
    expect([1, 2, 3].map(cueAction)).toEqual(['seek', 'seek', 'seek']);
    expect([-1, 0, 5].map(cueAction)).toEqual(['cue', 'cue', 'cue']);
  });

  it('citeWindow는 출처 툴팁 문장을 최대 개수로 자르고 남은 수를 센다', () => {
    const { citeWindow } = viewerLogic;
    expect(citeWindow(3, 3, 8)).toEqual({ end: 3, more: 0 });
    expect(citeWindow(0, 7, 8)).toEqual({ end: 7, more: 0 });
    expect(citeWindow(0, 20, 8)).toEqual({ end: 7, more: 13 });
  });

  it('페이지에 싣는 스크립트가 테스트한 판단 함수를 그대로 쓴다', () => {
    for (const name of [
      'findSegmentIndex',
      'shouldFollow',
      'isPlaying',
      'shouldFollowHeld',
      'shouldScrollScript',
      'shouldRetryFollow',
      'isLineVisible',
      'missingNotice',
      'skillCommand',
      'reportCommand',
      'templateCommand',
      'reportRequest',
      'templateRequest',
      'cueAction',
      'citeWindow',
      'safeDecode',
      'makeFlash',
    ]) {
      expect(VIEWER_JS).toContain(`function ${name}(`);
      expect(VIEWER_JS.match(new RegExp(`function ${name}\\(`, 'g'))).toHaveLength(1);
    }
  });

  it('뷰어 스크립트는 문법이 맞고 백틱이나 템플릿 치환이 없다', () => {
    expect(() => new Function(VIEWER_JS)).not.toThrow();
    expect(VIEWER_JS).not.toMatch(/`|\$\{/);
  });

  it('실행되는 인라인 스크립트는 THEME_BOOT_JS와 VIEWER_JS 둘이고 CSP 해시와 맞는다', () => {
    const { html } = renderDigestHtml(sampleDigest(), sampleTranscript());
    const scripts = [
      ...html.matchAll(/<script(?![^>]*type="application\/json")[^>]*>([\s\S]*?)<\/script>/g),
    ];
    expect(scripts.map((m) => m[1])).toEqual([THEME_BOOT_JS, VIEWER_JS]);
    const sha = (body: string) => createHash('sha256').update(body, 'utf8').digest('base64');
    expect(sha(THEME_BOOT_JS)).toBe(THEME_BOOT_JS_SHA256);
    expect(sha(VIEWER_JS)).toBe(VIEWER_JS_SHA256);
  });

  it('테마 부트 스크립트는 Gestalt 해석기로 저장된 선택을 적용하고 예전 라이트, 다크 값을 옮긴다', () => {
    expect(() => new Function(THEME_BOOT_JS)).not.toThrow();
    expect(THEME_BOOT_JS).toContain(`'${DIGEST_COLOR_STORAGE_KEY}'`);
    expect(THEME_BOOT_JS).toContain(`'${LEGACY_THEME_STORAGE_KEY}'`);
    expect(VIEWER_JS).toContain('window.gestaltDigestTheme');
    const { html } = renderDigestHtml(sampleDigest(), sampleTranscript());
    expect(html).toContain('data-theme-set="auto"');
    expect(html).toContain('<select id="theme-bg" data-scope="field" data-part="root">');
    expect(html).toContain('<select id="theme-accent" data-scope="field" data-part="root">');
    expect(html).toMatch(/:root\{color-scheme:light;--gestalt-color-surface-0:/);
  });
});

describe('다이어리 테마', () => {
  it('모든 요약에 is-diary를 붙이고 영상에는 원문 시트 버튼을 그리지 않는다', () => {
    const { html } = renderDigestHtml(sampleDigest(), sampleTranscript());
    expect(html).toContain('<body class="is-diary">');
    expect(html).not.toContain('id="doc-open"');
  });

  it('자바스크립트가 꺼지면 시트 버튼과 테마 전환을 숨기고 원문 창을 펼친다', () => {
    const { html } = renderDigestHtml(sampleDigest(), sampleTranscript());
    expect(html).toContain(
      '<noscript><style>.doc-open,.doc-close,.theme-switch{display:none!important}',
    );
  });

  it('외부 글꼴을 끄면 구글 폰트 링크를 싣지 않는다', () => {
    const on = renderDigestHtml(sampleDigest(), sampleTranscript(), { externalFonts: true }).html;
    const off = renderDigestHtml(sampleDigest(), sampleTranscript(), { externalFonts: false }).html;
    expect(on).toContain(DIARY_FONT_LINK);
    expect(off).not.toContain('fonts.googleapis.com');
    expect(off).not.toContain('fonts.gstatic.com');
  });

  it('외부 글꼴은 환경변수 GESTALT_DIGEST_EXTERNAL_FONTS=0으로도 끈다', () => {
    const prev = process.env.GESTALT_DIGEST_EXTERNAL_FONTS;
    process.env.GESTALT_DIGEST_EXTERNAL_FONTS = '0';
    try {
      expect(renderDigestHtml(sampleDigest(), sampleTranscript()).html).not.toContain(
        'fonts.googleapis.com',
      );
    } finally {
      if (prev === undefined) delete process.env.GESTALT_DIGEST_EXTERNAL_FONTS;
      else process.env.GESTALT_DIGEST_EXTERNAL_FONTS = prev;
    }
  });
});

describe('safeDecode', () => {
  it('깨진 퍼센트 인코딩이면 던지지 않고 빈 문자열을 돌려준다', () => {
    const { safeDecode } = viewerLogic;
    expect(safeDecode('sub-%EA%B0%80')).toBe('sub-가');
    expect(safeDecode('%E0%A4%A')).toBe('');
    expect(safeDecode('%')).toBe('');
    expect(safeDecode('')).toBe('');
  });
});

describe('videoState', () => {
  it('HTML5 video 상태를 유튜브 재생 상태 코드로 옮긴다', () => {
    const { videoState, cueAction } = viewerLogic;
    expect(videoState(true, true, 30, 4)).toBe(0);
    expect(videoState(false, true, 0, 1)).toBe(-1);
    expect(videoState(false, true, 12, 4)).toBe(2);
    expect(videoState(false, false, 12, 2)).toBe(3);
    expect(videoState(false, false, 12, 4)).toBe(1);
    expect(cueAction(videoState(false, true, 12, 4))).toBe('seek');
  });
});

describe('makeFlash', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('앞 알림이 남은 채 다른 버튼을 누르면 앞 버튼 글자를 되돌리고 뒤 알림을 1.5초 동안 둔다', () => {
    vi.useFakeTimers();
    const status = { textContent: '' as string | null };
    const flash = viewerLogic.makeFlash(() => status);
    const a = { textContent: 'A 복사' as string | null };
    const b = { textContent: 'B 복사' as string | null };

    flash(a, 'A 복사', false);
    vi.advanceTimersByTime(0);
    expect(status.textContent).toBe('복사했어요');
    vi.advanceTimersByTime(1000);

    flash(b, 'B 복사', false);
    expect(a.textContent).toBe('A 복사');
    expect(b.textContent).toBe('복사했어요');
    expect(status.textContent).toBe('');

    vi.advanceTimersByTime(0);
    expect(status.textContent).toBe('복사했어요');
    vi.advanceTimersByTime(1499);
    expect(status.textContent).toBe('복사했어요');
    expect(b.textContent).toBe('복사했어요');
    vi.advanceTimersByTime(1);
    expect(status.textContent).toBe('');
    expect(b.textContent).toBe('B 복사');
  });

  it('실패하면 직접 복사하라는 문구를 3초 동안 둔다', () => {
    vi.useFakeTimers();
    const status = { textContent: '' as string | null };
    const flash = viewerLogic.makeFlash(() => status);
    const btn = { textContent: '복사' as string | null };

    flash(btn, '복사', true);
    expect(btn.textContent).toBe('복사 실패');
    vi.advanceTimersByTime(0);
    expect(status.textContent).toBe('복사하지 못했어요. 직접 선택해 복사해 주세요');
    vi.advanceTimersByTime(2999);
    expect(btn.textContent).toBe('복사 실패');
    vi.advanceTimersByTime(1);
    expect(btn.textContent).toBe('복사');
    expect(status.textContent).toBe('');
  });
});

describe('순차 모션과 형광펜', () => {
  const withDiagram = (): Digest => {
    const d = sampleDigest();
    d.reports[0]!.sections[0]!.diagram = {
      kind: 'flow',
      steps: [{ label: '가' }, { label: '나' }],
    };
    return d;
  };
  const html = () => renderDigestHtml(withDiagram(), sampleTranscript()).html;
  /** 도식 진입 모션 구간. 카드 시작 시각부터 도식 전용 키프레임 끝까지다. 기존 busy-spin이 infinite를 써서 CSS 전체로는 못 본다 */
  const motionCss = (h: string) => {
    const from = h.indexOf('.sec-card{--vs-enter-base');
    const end = h.indexOf('@keyframes dg-dim');
    expect(from).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(from);
    return h.slice(from, h.indexOf('\n', end));
  };
  const GATE = ':root:not([data-gestalt-motion="reduce"]) ';
  const PLAY = `${GATE}.vs-armed.vs-play `;
  const HIDE = `${GATE}.vs-armed:not(.vs-play) `;

  it('대섹션은 문장과 도식을 sec-card로 감싼다', () => {
    const h = html();
    expect(h).toMatch(/<div class="sec-card"><p class="conclusion">/);
    const card = h.slice(h.indexOf('<div class="sec-card">'));
    const end = card.indexOf('</div>');
    expect(card.slice(0, end)).toContain('<figure class="diagram">');
    expect(card.slice(0, end).indexOf('class="conclusion"')).toBeLessThan(
      card.slice(0, end).indexOf('<figure class="diagram">'),
    );
  });

  it('다시 재생 버튼은 hidden으로 렌더하고 noscript에서도 숨긴다', () => {
    const h = html();
    expect(h).toContain('<button type="button" class="replay-btn" data-vs-replay hidden>');
    expect(h).toMatch(/<noscript><style>[^<]*\.replay-btn\{display:none!important\}/);
    expect(h).toContain('.replay-btn[hidden]{display:none}');
  });

  it('형광펜은 요약 문장 선택자에만 걸리고 불릿 li strong에는 안 걸린다', () => {
    const css = motionCss(html()) + html().slice(html().indexOf('.replay-btn{'));
    const rule = /([^{}\n]*\.sec-card>\.conclusion strong[^{]*)\{background:linear-gradient/.exec(
      css,
    );
    expect(rule).not.toBeNull();
    const selectors = rule![1]!.split(',').map((s) => s.trim());
    expect(selectors).toEqual([
      '.sec-card>.conclusion strong',
      '.sec-intro strong',
      '.lead strong',
    ]);
    expect(rule![1]).not.toMatch(/\bli\b/);
    expect(rule![1]).not.toMatch(/\bdd\b/);
    // 형광펜은 결론 문장이 올라오기 시작하고 guide 길이만큼 기다린 뒤 칠한다
    expect(css).toContain(
      `${PLAY}>.conclusion strong{animation:vs-enter-mark var(--gestalt-duration-fade-up) var(--gestalt-ease-base) var(--gestalt-duration-guide) backwards}`,
    );
    expect(css).toContain(`${GATE}.vs-armed{--vs-mark-h:42%}`);
  });

  it('다이어리 형광펜도 요약 문장의 굵은 글씨에만 칠한다', () => {
    const css = html();
    const rule = /([^{}\n]*\.is-diary \.sec-card>\.conclusion strong[^{]*)\{([^}]*)\}/.exec(css);
    expect(rule).not.toBeNull();
    const selectors = rule![1]!.split(',').map((s) => s.trim());
    expect(selectors).toEqual([
      '.is-diary .sec-card>.conclusion strong',
      '.is-diary .sec-intro strong',
      '.is-diary .lead strong',
    ]);
    expect(css).not.toMatch(/\.is-diary strong\{/);
  });

  it('다이어리 형광펜은 기본 규칙보다 특이도가 높고 칠하는 높이가 같다', () => {
    const css = html();
    const specificity = (sel: string) =>
      sel.split(/[\s>]+/).filter((p) => p.startsWith('.')).length;
    const def = specificity('.sec-card>.conclusion strong');
    const diary = specificity('.is-diary .sec-card>.conclusion strong');
    expect(diary).toBeGreaterThan(def);
    const base = /\.sec-card>\.conclusion strong[^{]*\{background:[^}]*\/100% (\d+%)/.exec(css);
    const themed =
      /\.is-diary \.sec-card>\.conclusion strong[^{]*\{background:[^}]*\/100% (\d+%)/.exec(css);
    expect(themed![1]).toBe(base![1]);
  });

  it('모션 값은 --vs-enter-step 0.28s와 선 그리기 fade-up 단계다', () => {
    const css = motionCss(html());
    expect(css).toContain(`var(--vs-enter-step,${STEP_SEC}s)`);
    expect(css).toContain('animation:vs-enter-draw var(--gestalt-duration-fade-up)');
    expect(css).toContain('.sec-card{--vs-enter-base:.9s}');
  });

  it('선 그리기는 속성이 아니라 dg-line 클래스로 건다', () => {
    const css = motionCss(html());
    expect(css).toContain(`${PLAY}.dg-svg path.dg-line{animation:vs-enter-draw`);
    expect(css).not.toContain('path[pathLength]');
  });

  it('새 모션 규칙에는 setInterval, Date.now, infinite가 없다', () => {
    const css = motionCss(html());
    expect(css).not.toContain('infinite');
    expect(css).not.toContain('setInterval');
    expect(css).not.toContain('Date.now');
    // focus 강조는 세 번만 돈다
    expect(css).toContain('animation:dg-ping .8s ease-in-out 3;');
    // 단계가 다 튀어나온 뒤(pop 길이)에 focus 강조를 시작한다
    expect(css).toMatch(
      /\.vs-play \.dg-focus\{[^}]*\+ var\(--gestalt-duration-pop\)\);transform-box/,
    );
  });

  it('JS가 .vs-armed를 붙이기 전에는 아무것도 숨기지 않는다', () => {
    const css = motionCss(html());
    for (const line of css.split('\n')) {
      if (
        /opacity:0\}|stroke-dashoffset:1\}|background-size:0 /.test(line) &&
        !line.startsWith('@keyframes')
      )
        expect(line.startsWith(HIDE)).toBe(true);
    }
  });

  it('reduce 모드와 인쇄에서는 규칙이 하나도 안 걸려 최종 상태가 보인다', () => {
    const css = motionCss(html());
    const gated = css.slice(css.indexOf('@media screen{'), css.indexOf('\n}\n') + 2);
    for (const line of gated.split('\n').slice(1, -1)) expect(line.startsWith(GATE)).toBe(true);
    // 키프레임은 시작 상태만 적어 끝 상태를 요소의 원래 값으로 둔다
    expect(html()).toContain('@keyframes vs-enter-pop{from{opacity:0;transform:scale(.6)}}');
    expect(css).toContain('@keyframes dg-dim{from{opacity:1}}');
  });

  it('격자 고르기 모션은 스캔 줄을 한 번만 훑고 선택 강조를 그 뒤에 켠다', () => {
    const css = motionCss(html());
    const scan = /\.vs-play \.dg-svg rect\.dg-scan\{([^}]*)\}/.exec(css);
    expect(scan).not.toBeNull();
    expect(scan![1]).toContain('animation:dg-scan var(--dg-scan-dur) linear');
    expect(scan![1]).not.toContain('infinite');
    expect(scan![1]).toContain(
      `var(--n,0) * var(--vs-enter-step,${STEP_SEC}s) + var(--gestalt-duration-pop))`,
    );
    // 스캔 길이는 .dg-svg의 --dg-scan-dur에만 적는다. 스캔 줄은 이 값 동안 돌고 선택 강조와 체크, 흐려지기는 지연에 이 값을 더한다
    expect(html()).toMatch(/\.dg-svg\{[^}]*--dg-scan-dur:var\(--gestalt-duration-fade-up\)/);
    const pick = /\.vs-play \.dg-svg \.dg-picked rect\{([^}]*)\}/.exec(css);
    expect(pick![1]).toContain('+ var(--gestalt-duration-pop) + var(--dg-scan-dur)');
    expect(css).toMatch(
      /\.vs-play \.dg-svg \.dg-dim\{animation:dg-dim [^}]*\+ var\(--gestalt-duration-pop\) \+ var\(--dg-scan-dur\)/,
    );
    expect(css).toMatch(
      /\.vs-play \.dg-svg \.dg-check\{animation:vs-enter-fade [^}]*\+ var\(--gestalt-duration-pop\) \+ var\(--dg-scan-dur\)/,
    );
  });

  it('격자 고르기 시작 상태는 모든 칸이 같은 톤이고 최종 상태는 .vs-armed 없이 적용된다', () => {
    const h = html();
    const css = motionCss(h);
    expect(css).toContain(`${HIDE}.dg-svg .dg-picked rect{fill:var(--bg);stroke:var(--line)`);
    expect(css).toContain(`${HIDE}.dg-svg .dg-dim{opacity:1}`);
    expect(css).toContain(`${HIDE}.dg-svg .dg-check{opacity:0}`);
    // 최종 상태는 .vs-armed 없이 걸린 규칙이다
    expect(h).toContain(
      '.dg-svg .dg-picked rect{fill:var(--hl);stroke:var(--accent-fill);stroke-width:3}',
    );
    expect(h).toContain('.dg-svg .dg-dim{opacity:.5}');
    expect(h).toContain('.dg-svg rect.dg-scan{fill:var(--accent-fill);stroke:none;opacity:0}');
    // 스캔 막대 정지 규칙과 위젯 단계 공개 규칙은 공용 도식 CSS 한 곳에서만 실린다
    expect(h.split('.dg-svg rect.dg-scan{fill:').length - 1).toBe(1);
    expect(h.split(WIDGET_REVEAL_CSS).length - 1).toBe(1);
  });

  it('격자 고르기 선택자는 속성이 아니라 클래스로 건다', () => {
    const css = motionCss(html());
    const lines = css.split('\n').filter((l) => /dg-(scan|picked|dim|check)/.test(l));
    expect(lines.length).toBeGreaterThan(0);
    for (const l of lines) {
      const selectors = l.startsWith('@keyframes')
        ? ''
        : l.slice(0, l.indexOf('{')).replaceAll(GATE, '');
      expect(selectors).not.toContain('[');
    }
  });

  it('도식이 없는 대섹션도 sec-card 안에 결론 문장을 둔다', () => {
    const h = renderDigestHtml(sampleDigest(), sampleTranscript()).html;
    expect(h).toMatch(/<div class="sec-card"><p class="conclusion">[^]*?<\/p><\/div>/);
  });
});
