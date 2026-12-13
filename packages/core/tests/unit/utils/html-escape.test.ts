import { describe, it, expect } from 'vitest';
import { jsonForScript } from '#core/utils/html-escape.js';

describe('jsonForScript()', () => {
  it('<와 줄 구분 문자를 이스케이프해도 JSON으로 읽으면 값이 같다', () => {
    const value = { doc: '</script><!-- \u2028 \u2029' };
    const out = jsonForScript(value);
    expect(out).not.toContain('<');
    expect(out).not.toContain('\u2028');
    expect(out).not.toContain('\u2029');
    expect(JSON.parse(out)).toEqual(value);
  });
});
