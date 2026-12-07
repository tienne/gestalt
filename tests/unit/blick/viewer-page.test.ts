import { describe, expect, it } from 'vitest';
import { buildBlickDetails } from '#viewer/blick/detail-model.js';
import { buildBlickList } from '#viewer/blick/list-model.js';
import { renderBlickParts } from '#viewer/blick/page.js';
import type { BlickData } from '#viewer/blick/store.js';
import { renderViewerPage } from '../../../src/cli/commands/viewer-page.js';
import { NOW, REPO_A, makeInterview } from '../../../packages/viewer/tests/unit/blick/fixtures.js';

// 두 탭 페이지의 마크업과 CSP, 스크립트 순서가 바뀌었는지 이 파일들로 본다.
// 화면을 일부러 바꾼 커밋에서만 `vitest -u`로 다시 뽑는다

const SNAP = './__snapshots__';
const ORDER_LIST = '<ul class="orders"><li data-order="ord-a">주문 하나</li></ul>';

function data(): BlickData {
  return {
    executes: [],
    interviews: [makeInterview('iv-1', { origin: REPO_A })],
    specs: [],
    activity: {},
  };
}

function withoutAssets(html: string): string {
  return html
    .replace(/<style>[\s\S]*?<\/style>/g, '<style>…</style>')
    .replace(/<script>[\s\S]*?<\/script>/g, '<script>…</script>');
}

// 뽑은 시각은 실행하는 곳의 시간대로 찍혀서 로컬과 CI가 다르다
function withoutLocalTime(html: string): string {
  return html.replace(/\d{4}-\d{2}-\d{2} \d{2}:\d{2} \(UTC[+-]\d{2}:\d{2}\)/g, '<뽑은 시각>');
}

describe('합친 뷰어 페이지 스냅샷', () => {
  it('파일 페이지는 두 탭과 상세를 싣는다. 스크립트가 바뀌면 CSP 해시로 걸린다', async () => {
    const d = data();
    const list = buildBlickList(d, { now: NOW });
    const html = renderViewerPage({
      first: 'o',
      live: false,
      session: { list, parts: renderBlickParts(list, { details: buildBlickDetails(d, list) }) },
      order: {
        mode: { kind: 'file', at: new Date(NOW), templates: '' },
        stateDir: '/state',
        list: ORDER_LIST,
      },
    });
    expect(html).toContain("connect-src 'none'");
    await expect(withoutLocalTime(withoutAssets(html))).toMatchFileSnapshot(
      `${SNAP}/viewer-file.html`,
    );
  });

  it('서버 페이지는 두 탭의 갱신 스탬프를 싣고 자기 출처에만 묻는다', async () => {
    const list = buildBlickList(data(), { now: NOW, repoRoot: REPO_A.repoRoot! });
    const html = renderViewerPage({
      first: 's',
      live: true,
      session: { list, parts: { list: renderBlickParts(list).list, details: '' }, stamp: 's-1' },
      order: { mode: { kind: 'live' }, stateDir: '/state', list: ORDER_LIST, stamp: 'o-1' },
    });
    expect(html).toContain("connect-src 'self'");
    await expect(withoutAssets(html)).toMatchFileSnapshot(`${SNAP}/viewer-live.html`);
  });

  it('못 읽은 탭은 안내만 싣고 그 탭 스크립트를 뺀다', async () => {
    const list = buildBlickList(data(), { now: NOW });
    const html = renderViewerPage({
      first: 's',
      live: false,
      session: { list, parts: renderBlickParts(list, {}) },
      order: { error: '컨덕터 결과를 못 읽었어요: <없음>' },
    });
    expect(html).toContain('컨덕터 결과를 못 읽었어요: &lt;없음&gt;');
    await expect(withoutAssets(html)).toMatchFileSnapshot(`${SNAP}/viewer-order-error.html`);
  });
});
