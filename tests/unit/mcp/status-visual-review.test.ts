import { describe, it, expect } from 'vitest';
import { loadConfig } from '#core/core/config.js';
import { buildStatusConfigInfo } from '../../../src/mcp/tools/status.js';

describe('ges_status — visualReview', () => {
  const opts = { skipDotEnv: true, skipGestaltJson: true };
  const info = (overrides: Record<string, unknown>) =>
    buildStatusConfigInfo(loadConfig(overrides, opts));

  it('설정이 없으면 기본값과 띄울 수단 없음으로 나온다', () => {
    expect(info({}).visualReview).toEqual({
      enabled: true,
      captureMode: 'none',
      preview: { head: false, base: false },
      local: { install: false, dev: false, ports: null },
      routeCount: 0,
      viewport: '1280x800',
    });
  });

  it('프리뷰가 두 쪽 다 있으면 프리뷰가 먼저다', () => {
    const out = info({
      visualReview: {
        preview: { head: 'https://pr-{pr}.example.com', base: 'https://stage.example.com' },
        local: { dev: 'pnpm dev --port {port}' },
        routes: [{ files: 'src/list/**', path: '/list' }],
      },
    }).visualReview;
    expect(out?.captureMode).toBe('preview');
    expect(out?.routeCount).toBe(1);
    expect(out?.local.ports).toEqual({ base: 4310, head: 4320 });
  });

  it('프리뷰가 한쪽만 있으면 로컬로 나온다', () => {
    const out = info({
      visualReview: {
        preview: { head: 'https://pr-{pr}.example.com' },
        local: { dev: 'pnpm dev --port {port}' },
      },
    }).visualReview;
    expect(out?.captureMode).toBe('local');
  });

  it('실행 명령 문자열은 응답에 싣지 않는다', () => {
    const out = info({
      visualReview: { local: { install: 'pnpm i', dev: 'pnpm dev --port {port}' } },
    });
    expect(JSON.stringify(out)).not.toContain('pnpm dev');
  });

  it('config가 없으면 null이다', () => {
    expect(buildStatusConfigInfo(undefined).visualReview).toBeNull();
  });
});
