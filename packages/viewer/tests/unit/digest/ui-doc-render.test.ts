import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DIGEST_CSP, DIGEST_UI_CSP, DigestServer } from '#viewer/digest/server.js';
import { UI_MARK } from '#viewer/digest/ui-doc/render-ui.js';
import { RUNNER_CSP, RUNNER_PATH } from '#viewer/digest/ui-doc/runner.js';
import { removeUiDoc } from '#viewer/lens/ui.js';
import { LENS_SLUG } from '../lens/fixture.js';
import { GOOD_DOC, lensRoot, UI_REPORT } from './ui-doc-fixture.js';

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});
function fresh() {
  const r = lensRoot();
  cleanups.push(r.clean);
  return { ...r, html: () => readFileSync(join(r.dir, 'digest.html'), 'utf8') };
}
async function serve(root: string) {
  const server = new DigestServer(join(root, '.gestalt', 'digest'));
  await server.start(0);
  cleanups.push(() => server.stop());
  return (path: string) => fetch(`http://127.0.0.1:${server.port!}${path}`);
}
const directives = (csp: string) =>
  new Map(csp.split(';').map((d) => [d.trim().split(' ')[0]!, d.trim().split(' ').slice(1)]));

describe('실험을 켜고 끄기', () => {
  it('붙였다가 지우면 HTML이 처음과 같아진다', async () => {
    const r = fresh();
    r.render();
    const before = r.html();
    expect(before).not.toContain('ud-');
    expect((await r.apply('s1-1', GOOD_DOC)).saved).toBe(true);
    r.render();
    expect(r.html()).toContain(UI_MARK);
    expect(removeUiDoc(r.root, LENS_SLUG, { section: 's1-1' })).toBe(true);
    expect(existsSync(join(r.dir, 'ui'))).toBe(false);
    r.render();
    expect(r.html()).toBe(before);
  });

  it('오류가 있는 문서는 저장하지 않고 이미 있던 화면을 남긴다', async () => {
    const r = fresh();
    const { path } = await r.apply('s1-1', GOOD_DOC);
    const kept = readFileSync(path!, 'utf8');
    const got = await r.apply('s1-1', '<Nope />');
    expect(got.saved).toBe(false);
    expect(readFileSync(path!, 'utf8')).toBe(kept);
  });

  it('원문 값이 바뀌거나 산출물이 깨지면 건너뛰고 경고한다', async () => {
    const r = fresh();
    const { path } = await r.apply('s1-1', GOOD_DOC);
    const artifact = JSON.parse(readFileSync(path!, 'utf8')) as { sources: { value: number }[] };
    artifact.sources[0]!.value += 1;
    writeFileSync(path!, JSON.stringify(artifact));
    writeFileSync(join(r.dir, 'ui', `${UI_REPORT}.s2-1.json`), '{');
    const { warnings } = r.render();
    expect(warnings.filter((w) => w.includes('건너뛰었다'))).toHaveLength(2);
    expect(r.html()).not.toContain(UI_MARK);
  });

  it('없는 소섹션에는 붙이지 않는다', async () => {
    await expect(fresh().apply('s9-9', GOOD_DOC)).rejects.toThrow('s9-9');
  });
});

describe('응답 정책', () => {
  it('실험이 든 리포트만 iframe과 마운트 스크립트를 더 연다', async () => {
    const r = fresh();
    r.render();
    const get = await serve(r.root);
    expect((await get(`/${LENS_SLUG}/`)).headers.get('content-security-policy')).toBe(DIGEST_CSP);
    // 폴더만 있고 화면에 안 실렸으면 그대로다
    mkdirSync(join(r.dir, 'ui'));
    expect((await get(`/${LENS_SLUG}/`)).headers.get('content-security-policy')).toBe(DIGEST_CSP);
    await r.apply('s1-1', GOOD_DOC);
    r.render();
    expect((await get(`/${LENS_SLUG}/`)).headers.get('content-security-policy')).toBe(
      DIGEST_UI_CSP,
    );
    const [base, ui] = [directives(DIGEST_CSP), directives(DIGEST_UI_CSP)];
    const added = [...ui].flatMap(([k, v]) =>
      v.filter((x) => !base.get(k)?.includes(x)).map((x) => [k, x.replace(/^'sha256-.*/, 'hash')]),
    );
    expect(added.sort()).toEqual([
      ['frame-src', "'self'"],
      ['script-src', 'hash'],
    ]);
    expect([...ui.keys()].sort()).toEqual([...base.keys()].sort());
  });

  it('runner는 네트워크와 출처가 없는 자체 정책으로 나가고 토큰을 싣지 않는다', async () => {
    const res = await (await serve(fresh().root))(RUNNER_PATH);
    expect(res.headers.get('content-security-policy')).toBe(RUNNER_CSP);
    expect(res.headers.get('x-frame-options')).toBe('SAMEORIGIN');
    const csp = directives(RUNNER_CSP);
    expect(csp.get('default-src')).toEqual(["'none'"]);
    expect(csp.has('connect-src')).toBe(false);
    expect(csp.get('sandbox')).toEqual(['allow-scripts']);
    expect(await res.text()).not.toContain('gestalt-serve-token');
  });
});
