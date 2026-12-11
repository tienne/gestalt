import { describe, it, expect } from 'vitest';
import { loadConfig } from '#core/core/config.js';
import { buildStatusConfigInfo } from '../../../src/mcp/tools/status.js';

describe('ges_status — browser', () => {
  const opts = { skipDotEnv: true, skipGestaltJson: true };

  it('용도별 브라우저 도구 순서를 그대로 싣는다', () => {
    const info = buildStatusConfigInfo(
      loadConfig({ browser: { capture: ['chrome-devtools'] } }, opts),
    );
    expect(info.browser).toEqual({
      capture: ['chrome-devtools'],
      upload: ['aside', 'chrome-devtools'],
      record: ['chrome-devtools'],
    });
  });

  it('설정을 못 읽었으면 null이다', () => {
    expect(buildStatusConfigInfo(undefined).browser).toBeNull();
  });
});
