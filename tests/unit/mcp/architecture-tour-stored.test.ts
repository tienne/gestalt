import { describe, expect, it } from 'vitest';
import { isSafeRingSvg } from '../../../src/mcp/tools/architecture-tour-stored.js';

const SVG_OPEN = '<svg xmlns="http://www.w3.org/2000/svg" class="blast-ring" viewBox="0 0 10 10">';

describe('isSafeRingSvg', () => {
  it('code-graph가 그리는 요소와 속성만 있으면 받는다', () => {
    expect(
      isSafeRingSvg(
        `${SVG_OPEN}<title id="t">a</title><circle cx="1" cy="1" r="1" fill="var(--x, #fff)" data-depth="1"/>` +
          '<circle class="c" r="2"><title>src/a.ts</title></circle><text x="1" y="1" font-size="13">1개</text></svg>',
      ),
    ).toBe(true);
  });

  it.each([
    ['이벤트 속성', `${SVG_OPEN}<circle onclick="x"/></svg>`],
    ['슬래시로 붙인 속성', `${SVG_OPEN}<circle/onclick=x></circle></svg>`],
    ['허용 밖 요소', `${SVG_OPEN}<a href="https://x"><text>a</text></a></svg>`],
    ['svg를 닫고 이어 붙인 마크업', `${SVG_OPEN}</svg><a href="x">y</a><svg></svg>`],
    ['javascript: 값', `${SVG_OPEN}<circle fill="javascript:x"/></svg>`],
    ['url() 값', `${SVG_OPEN}<circle fill="url(https://x)"/></svg>`],
    ['script', `${SVG_OPEN}<script>x</script></svg>`],
    ['닫히지 않은 요소', `${SVG_OPEN}<circle></svg>`],
    ['svg로 시작하지 않음', '<div></div>'],
  ])('%s는 버린다', (_name, svg) => {
    expect(isSafeRingSvg(svg)).toBe(false);
  });
});
