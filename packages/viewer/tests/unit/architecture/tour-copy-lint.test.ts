import { describe, expect, it } from 'vitest';
import { lintTourCopy } from '#viewer/architecture/tour-copy-lint.js';

describe('투어 글 검사', () => {
  it('해요체로 쓴 글은 그냥 지나간다', () => {
    expect(
      lintTourCopy({
        overview: '주문을 받아 결제하고 DB에 써요. 화면은 따로 없어요.',
        stops: { 'src/server.ts': '요청을 받아 라우터로 넘겨요.' },
      }),
    ).toEqual([]);
  });

  it('다-체와 합니다체 문장을 자리와 함께 짚는다', () => {
    const warnings = lintTourCopy({
      overview: '주문을 받는 서버다. 결제도 합니다.',
      sketch: { 'layer:ui': '주문 화면을 그려요' },
      scenarios: [
        { title: '주문', steps: [{ from: 'you', to: 'layer:ui', label: '주문 버튼을 누른다' }] },
      ],
    });
    expect(warnings.map((w) => w.code)).toEqual([
      'COPY_NOT_HAEYO',
      'COPY_NOT_HAEYO',
      'COPY_NOT_HAEYO',
    ]);
    expect(warnings[0]!.message).toContain('개요');
    expect(warnings[2]!.message).toContain('시나리오 주문 단계 1');
  });

  it('humanize 탐지기에 걸리는 AI 말투를 룰 id와 함께 돌려준다', () => {
    const warnings = lintTourCopy({
      overview: '요청을 통해 스펙을 만들고 계획·실행·리뷰를 돌려요.',
    });
    const tells = warnings.filter((w) => w.code === 'COPY_AI_TELL');
    expect(tells.length).toBeGreaterThan(0);
    expect(tells[0]!.message).toMatch(/AI 말투 [A-Z]-\d+/);
  });

  it('한글이 없는 글은 보지 않는다', () => {
    expect(lintTourCopy({ overview: 'It is a server.' })).toEqual([]);
  });
});
