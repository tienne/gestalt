import { lstatSync, mkdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { ONBOARDING_CLIENT_SCRIPT, ONBOARDING_HEAD_SCRIPT } from '#viewer/onboarding/client.js';
import { renderOnboardingHtml, SCENES } from '#viewer/onboarding/render.js';
import { onboardingSchema, type OnboardingInput } from '#viewer/onboarding/schema.js';
import { OnboardingStore } from '#viewer/onboarding/store.js';
import { afterEach, describe, expect, it } from 'vitest';
import { cspCoversInline } from '../architecture/csp-check.js';
import { minimalOnboarding } from './minimal.js';

const render = (mut: (ir: OnboardingInput) => void = () => {}) => {
  const ir = minimalOnboarding();
  mut(ir);
  return renderOnboardingHtml(onboardingSchema.parse(ir));
};

describe('renderOnboardingHtml', () => {
  it('같은 IR이면 같은 HTML이 나온다', () => {
    expect(render()).toBe(render());
  });

  it('장면을 정해진 순서로 싣는다', () => {
    const html = render();
    const order = [...html.matchAll(/<section id="([a-z]+)" class="tour-section"/g)].map(
      (m) => m[1],
    );
    expect(order).toEqual(SCENES.map((s) => s.id));
  });

  it('reader 값을 <html>의 data-reader와 data-tour-side에 같이 넣는다', () => {
    expect(render()).toContain(
      '<html lang="ko" data-reader="developer" data-tour-side="developer">',
    );
    expect(render((ir) => (ir.reader = 'nontech'))).toContain(
      '<html lang="ko" data-reader="nontech" data-tour-side="nontech">',
    );
  });

  it('주소의 ?reader=는 그리기 전에 head 스크립트가 반영한다', () => {
    const html = render();
    expect(html.indexOf(ONBOARDING_HEAD_SCRIPT)).toBeGreaterThan(-1);
    expect(html.indexOf(ONBOARDING_HEAD_SCRIPT)).toBeLessThan(html.indexOf('</head>'));
    const runWith = (search: string) => {
      const attrs: Record<string, string> = {};
      const documentElement = { setAttribute: (k: string, v: string) => (attrs[k] = v) };
      new Function('location', 'document', ONBOARDING_HEAD_SCRIPT)({ search }, { documentElement });
      return attrs;
    };
    expect(runWith('?reader=nontech')).toEqual({
      'data-tour-side': 'nontech',
      'data-reader': 'nontech',
    });
    expect(runWith('?reader=admin')).toEqual({});
    expect(runWith('')).toEqual({});
  });

  it('두 쪽 말을 다 싣고 반대쪽을 숨기는 CSS를 넣는다', () => {
    const html = render();
    const what = minimalOnboarding().questions.what;
    expect(html).toContain(`data-side-only="developer">${what.head.developer}`);
    expect(html).toContain(`data-side-only="nontech">${what.head.nontech}`);
    expect(html).toContain('html[data-tour-side="developer"] [data-side-only="nontech"]');
    expect(html).toContain('html[data-tour-side="nontech"] [data-side-only="developer"]');
  });

  it('기능의 네 단계를 흐름, 예시, 이유, 더 보기 순서로 싣는다', () => {
    const stages = [...render().matchAll(/data-stage="([a-z]+)"/g)].map((m) => m[1]);
    expect(stages).toEqual(['flow', 'example', 'why', 'more']);
  });

  it('확인 안 된 설명에만 표시를 단다', () => {
    expect(render()).not.toContain('class="ob-unverified"');
    const html = render((ir) => {
      ir.questions.why.verified = false;
    });
    expect(html.match(/class="ob-unverified"/g)).toHaveLength(1);
    expect(html).toMatch(/확인 안 된 설명<\/dt>\s*<dd>1</);
  });

  it('근거는 아래 근거 목록의 자리로 잇는다', () => {
    const html = render();
    expect(html).toContain('href="#ev-readme"');
    expect(html).toContain('<li id="ev-readme">');
  });

  it('IR 글은 이스케이프한다', () => {
    const html = render((ir) => {
      ir.repo.name = '<script>alert(1)</script>';
      ir.questions.what.head.developer = '<img src=x onerror=alert(1)>';
    });
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
  });

  it('인라인 스크립트와 스타일이 전부 CSP 해시에 들어 있다', () => {
    const html = render();
    expect(cspCoversInline(html)).toBe(true);
    expect(html).toContain(ONBOARDING_CLIENT_SCRIPT);
  });

  it('그림마다 겹치지 않는 id를 준다', () => {
    const html = render((ir) => {
      const stepper = {
        catalogId: 'stepper',
        data: {
          title: '단계',
          items: [
            { id: 'a', label: '하나', detail: '첫째' },
            { id: 'b', label: '둘', detail: '둘째' },
          ],
        },
      };
      ir.questions.principle.visual = stepper;
      ir.questions.why.visual = structuredClone(stepper);
    });
    const ids = [...html.matchAll(/<figure class="widget" data-widget id="(ob-w\d+)"/g)].map(
      (m) => m[1],
    );
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('시퀀스 첫 단계는 아직 안 온 메시지를 흐리게 미리 그려 아래를 비우지 않는다', () => {
    const html = render((ir) => {
      ir.questions.principle.visual = {
        catalogId: 'sequence',
        data: {
          title: '한 라운드',
          actors: [
            { id: 'u', label: '사용자' },
            { id: 's', label: '서버' },
          ],
          messages: [
            { id: 'm1', from: 'u', to: 's', label: '요청' },
            { id: 'm2', from: 's', to: 'u', label: '응답', reply: true },
            { id: 'm3', from: 'u', to: 's', label: '다시 요청' },
          ],
          steps: [
            { label: '요청', show: ['m1'] },
            { label: '응답', show: ['m2'] },
            { label: '다시', show: ['m3'] },
          ],
        },
      };
    });
    const first = html.match(/<div data-w-state="0">([\s\S]*?)<\/svg>/)![1]!;
    expect(first.match(/class="wg-msg[^"]*w-hide"/g)).toHaveLength(2);
    const style = html.match(/<style[^>]*>([\s\S]*?)<\/style>/)![1]!;
    expect(style).toMatch(
      /\.ob-figure \.wg-msg\.w-hide, \.ob-figure \.wg-actor\.w-hide \{ visibility: visible; opacity: [.0-9]+; \}/,
    );
  });
});

describe('OnboardingStore', () => {
  const roots: string[] = [];
  const tmpRoot = () => {
    const dir = join('.gestalt-test', `onboarding-${randomUUID()}`);
    mkdirSync(dir, { recursive: true });
    roots.push(dir);
    return dir;
  };
  afterEach(() => {
    for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true });
  });

  it('.gestalt/onboarding/<slug>/ 아래에 IR과 HTML을 쓴다', () => {
    const root = tmpRoot();
    const store = new OnboardingStore(root);
    const res = store.write('sample-repo', { a: 1 }, '<p>hi</p>');
    expect(res).toMatchObject({ ok: true });
    if (!res.ok) return;
    expect(res.htmlPath).toBe(store.htmlPath('sample-repo'));
    expect(res.htmlPath.endsWith(join('.gestalt', 'onboarding', 'sample-repo', 'index.html'))).toBe(
      true,
    );
    expect(readFileSync(res.htmlPath, 'utf8')).toBe('<p>hi</p>');
    expect(JSON.parse(readFileSync(res.jsonPath, 'utf8'))).toEqual({ a: 1 });
  });

  it('slug가 틀리면 쓰지 않는다', () => {
    const store = new OnboardingStore(tmpRoot());
    expect(store.write('../escape', {}, '')).toMatchObject({ ok: false, code: 'INVALID_SLUG' });
  });

  it('결과 폴더나 파일이 심볼릭 링크면 쓰지 않는다', () => {
    const root = tmpRoot();
    const store = new OnboardingStore(root);
    const elsewhere = join(root, 'elsewhere');
    mkdirSync(elsewhere);
    mkdirSync(store.root, { recursive: true });
    symlinkSync(join('..', '..', 'elsewhere'), store.dir('linked'));
    expect(store.write('linked', {}, '')).toMatchObject({ ok: false, code: 'UNSAFE_PATH' });

    mkdirSync(store.dir('plain'));
    symlinkSync(join('..', '..', '..', 'elsewhere', 'x.html'), store.htmlPath('plain'));
    expect(store.write('plain', {}, '')).toMatchObject({ ok: false, code: 'UNSAFE_PATH' });
    expect(lstatSync(store.htmlPath('plain')).isSymbolicLink()).toBe(true);
  });
});
