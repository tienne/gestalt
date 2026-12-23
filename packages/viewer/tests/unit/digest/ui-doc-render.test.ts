import {
  existsSync,
  linkSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { reportKey } from '#viewer/digest/reports.js';
import { DIGEST_CSP, DIGEST_UI_CSP, DigestServer } from '#viewer/digest/server.js';
import { renderToFiles } from '#viewer/digest/render.js';
import { UI_MARK } from '#viewer/digest/ui-doc/render-ui.js';
import { RUNNER_CSP, RUNNER_PATH } from '#viewer/digest/ui-doc/runner.js';
import { applyUiDoc, removeUiDoc } from '#viewer/lens/ui.js';
import { LENS_SLUG } from '../lens/fixture.js';
import { sampleDigest, sampleTranscript, SLUG } from './fixture.js';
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
  return (path: string, init?: RequestInit) =>
    fetch(`http://127.0.0.1:${server.port!}${path}`, init);
}
const directives = (csp: string) =>
  new Map(csp.split(';').map((d) => [d.trim().split(' ')[0]!, d.trim().split(' ').slice(1)]));

describe('화면 문서를 붙이고 떼기', () => {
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

  it('다시 붙일 때 있던 파일을 고쳐 쓰지 않고 새 파일로 갈아 끼운다', async () => {
    const r = fresh();
    const { path } = await r.apply('s1-1', GOOD_DOC);
    const files = [path!, path!.replace(/json$/, 'mdx')];
    const before = files.map((f) => readFileSync(f, 'utf8'));
    // 링크는 처음 파일을 계속 가리킨다. 그 파일에 덮어쓰면 링크로 읽은 내용도 바뀐다
    const links = files.map((f, i) => join(r.dir, `link-${i}`));
    files.forEach((f, i) => linkSync(f, links[i]!));
    expect((await r.apply('s1-1', `${GOOD_DOC}\n덧붙인 글`)).saved).toBe(true);
    expect(links.map((f) => readFileSync(f, 'utf8'))).toEqual(before);
    files.forEach((f, i) => expect(readFileSync(f, 'utf8')).not.toBe(before[i]));
    expect(readdirSync(join(r.dir, 'ui'))).toHaveLength(2);
  });

  it.each([
    ['처음 붙일 때면 글도 남기지 않는다', null],
    ['다시 붙일 때면 글을 앞의 것으로 되돌린다', '앞에 붙인 글'],
  ])('산출물을 못 썼을 때 %s', async (_, earlier) => {
    const r = fresh();
    const { path } = await r.apply('s1-1', GOOD_DOC);
    const mdx = path!.replace(/json$/, 'mdx');
    rmSync(path!);
    if (earlier === null) rmSync(mdx);
    else writeFileSync(mdx, earlier);
    // 비어 있지 않은 폴더가 그 자리에 있으면 파일을 못 놓는다
    mkdirSync(join(path!, 'x'), { recursive: true });
    await expect(r.apply('s1-1', GOOD_DOC)).rejects.toThrow();
    expect(existsSync(mdx) ? readFileSync(mdx, 'utf8') : null).toBe(earlier);
    expect(readdirSync(join(r.dir, 'ui')).filter((f) => f.endsWith('.tmp'))).toEqual([]);
  });

  it.each([
    ['언어 이름에 대문자가 든', { lang: 'pt-BR' }],
    ['프롬프트를 적은', { lang: 'zh-Hant-TW', prompt: '쉽게' }],
  ])('%s 리포트에 붙인 문서도 읽는다', async (_, change) => {
    const r = fresh();
    const digest = r.store.loadDigest(LENS_SLUG);
    const options = Object.assign(digest.reports[0]!.options, change);
    r.store.saveDigest(digest);
    expect(await r.apply('s1-1', GOOD_DOC)).toMatchObject({
      saved: true,
      report: reportKey(options),
    });
    expect(r.render().warnings.filter((w) => w.includes('건너뛰었다'))).toEqual([]);
    expect(r.html()).toContain(UI_MARK);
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

  it('리포트를 다시 써서 소섹션이 바뀌거나 없어지면 건너뛰고 남은 문서는 지울 수 있다', async () => {
    const r = fresh();
    const { path } = await r.apply('s1-1', GOOD_DOC);
    const skipped = () => r.render().warnings.filter((w) => w.includes('건너뛰었다'));
    // 범위가 다른 옛 리포트에 붙었던 문서로 만든다
    const artifact = JSON.parse(readFileSync(path!, 'utf8')) as { cite: { to: number } };
    artifact.cite.to += 1;
    writeFileSync(path!, JSON.stringify(artifact));
    expect(skipped()).toEqual([expect.stringContaining('다른 내용으로 바뀌었다')]);
    const digest = r.store.loadDigest(LENS_SLUG);
    digest.reports[0]!.sections[0]!.subsections[0]!.id = 's1-9';
    r.store.saveDigest(digest);
    expect(skipped()).toEqual([expect.stringContaining('소섹션이 없다')]);
    expect(r.html()).not.toContain(UI_MARK);
    expect(removeUiDoc(r.root, LENS_SLUG, { section: 's1-1' })).toBe(true);
    expect(skipped()).toEqual([]);
  });

  it('영상 요약에는 뷰어가 먼저 여는 보통 리포트에 붙는다', async () => {
    const r = fresh();
    mkdirSync(r.store.dir(SLUG), { recursive: true });
    r.store.saveTranscript(sampleTranscript());
    r.store.saveDigest(sampleDigest());
    const doc = '<Text>자막 문장에서 가져온 설명이다.</Text>';
    const got = await applyUiDoc(r.root, SLUG, { section: 's1-1', doc });
    expect(got).toMatchObject({ saved: true, report: 'default-normal-ko' });
    renderToFiles(SLUG, { repoRoot: r.root });
    expect(readFileSync(join(r.store.dir(SLUG), 'digest.html'), 'utf8')).toContain(UI_MARK);
  });

  it('없는 소섹션에는 붙이지 않는다', async () => {
    await expect(fresh().apply('s9-9', GOOD_DOC)).rejects.toThrow('s9-9');
  });
});

describe('응답 정책', () => {
  it('화면 문서가 든 리포트만 iframe과 마운트 스크립트를 더 연다', async () => {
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

  it('HEAD는 파일이 그대로면 HTML을 다시 안 읽고 GET과 같은 정책을 알린다', async () => {
    const r = fresh();
    await r.apply('s1-1', GOOD_DOC);
    r.render();
    const file = join(r.dir, 'digest.html');
    const at = new Date('2026-01-01T00:00:00Z');
    utimesSync(file, at, at);
    const get = await serve(r.root);
    const csp = async (method: string) =>
      (await get(`/${LENS_SLUG}/`, { method })).headers.get('content-security-policy');
    expect(await csp('GET')).toBe(DIGEST_UI_CSP);
    // 크기와 수정 시각을 그대로 두고 표시만 지운다. 다시 읽었다면 정책이 달라진다
    writeFileSync(file, r.html().replace(UI_MARK, ' '.repeat(UI_MARK.length)));
    utimesSync(file, at, at);
    expect(await csp('HEAD')).toBe(DIGEST_UI_CSP);
    const later = new Date('2026-01-02T00:00:00Z');
    utimesSync(file, later, later);
    expect(await csp('HEAD')).toBe(DIGEST_CSP);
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
