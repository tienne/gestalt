import { describe, expect, it } from 'vitest';
import {
  stepperElementIds,
  stepperFigure,
  type StepperFigure,
  type WidgetDrawContext,
} from '#viewer/digest/render-widgets-flow.js';
import {
  sequenceElementIds,
  sequenceFigure,
  sequenceFigureParts,
  type SequenceFigure,
} from '#viewer/digest/render-widgets-graph.js';

/** 렌즈 밖 화면이 쓰는 근거 꼴. 렌즈 Cite와 모양이 다르다 */
interface FileRef {
  file: string;
}

const ctx: WidgetDrawContext<FileRef> = {
  escape: (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'),
  inline: (s) => s,
  cite: (ref) => `<a class="ref" href="#${ref.file}">${ref.file}</a>`,
};

const flow = (): StepperFigure<FileRef> => ({
  items: [
    { id: 'read', label: '레포 읽기', cite: { file: 'README.md' } },
    { id: 'draft', label: '설명 쓰기' },
    { id: 'check', label: '검증' },
  ],
});

const calls = (): SequenceFigure<FileRef> => ({
  title: '세션과 서버',
  actors: [
    { id: 'ss', label: '세션' },
    { id: 'sv', label: '서버' },
  ],
  messages: [
    { id: 'a', from: 'ss', to: 'sv', label: '시작', cite: { file: 'docs/flow.md' } },
    { id: 'b', from: 'sv', to: 'ss', label: '할 일', reply: true },
    { id: 'c', from: 'ss', to: 'sv', label: '결과 제출' },
    { id: 'd', from: 'sv', to: 'ss', label: '다음 할 일', reply: true },
  ],
});

describe('렌즈 밖에서 부르는 스테퍼', () => {
  it('렌즈 출처 없이 자기 근거 꼴로 그린다', () => {
    const html = stepperFigure(flow(), ctx);
    expect(html).toContain('<a class="ref" href="#README.md">README.md</a>');
    expect(html).toContain('wst-cards');
    expect(html).not.toContain('wst-side');
  });

  it('곁가지는 점선 고리와 점선 카드로 그리고 갈라지는 카드와 돌아오는 카드를 적는다', () => {
    const f = flow();
    f.sides = [
      { id: 'fix', label: '고쳐 쓰기', from: 'draft', to: 'check', cite: { file: 'docs/fix.md' } },
    ];
    const html = stepperFigure(f, ctx);
    expect(html).toContain('class="wst-side');
    expect(html).toContain('class="wst-branch"');
    expect(html).toContain('wst-cards wst-sides');
    expect(html).toContain('설명 쓰기에서 갈라져 검증');
    expect(html).toContain('href="#docs/fix.md"');
    expect(stepperElementIds(f)).toEqual(['read', 'draft', 'check', 'fix']);
  });

  it('곁가지를 단계에서 가리킬 수 있다', () => {
    const f = flow();
    f.sides = [{ id: 'fix', label: '고쳐 쓰기', from: 'draft', to: 'draft' }];
    f.steps = [
      { label: '먼저 쓴다', focus: ['draft'] },
      { label: '막히면 고쳐 쓴다', show: ['fix'], focus: ['fix'] },
    ];
    const html = stepperFigure(f, ctx);
    expect(html).toContain('wst-side w-focus');
    expect(html).toContain('잠깐 들렀다 돌아와요');
  });

  it('없는 카드를 가리키거나 뒤 카드에서 앞 카드로 가는 곁가지는 안 그린다', () => {
    const f = flow();
    f.sides = [
      { id: 'back', label: '되돌기', from: 'check', to: 'read' },
      { id: 'lost', label: '없는 카드', from: 'draft', to: 'nowhere' },
    ];
    const html = stepperFigure(f, ctx);
    expect(html).not.toContain('wst-side');
    expect(html).not.toContain('되돌기');
  });
});

describe('렌즈 밖에서 부르는 시퀀스', () => {
  it('렌즈 출처 없이 그리고 반복 구간이 없으면 틀을 안 그린다', () => {
    const html = sequenceFigure(calls(), ctx);
    expect(html).toContain('wg-msg');
    expect(html).not.toContain('wg-loop');
    expect(sequenceElementIds(calls())).toEqual(['ss', 'sv', 'a', 'b', 'c', 'd']);
  });

  it('반복 구간은 점선 틀과 ↻ 머리로 그리고 낭독 줄에도 적는다', () => {
    const w = calls();
    w.loops = [{ from: 'c', to: 'd', label: '할 일이 남는 동안' }];
    w.steps = [{ label: '전체', focus: ['c', 'd'] }];
    const html = sequenceFigure(w, ctx);
    expect(html).toContain('class="wg-loop"');
    expect(html).toContain('↻ 할 일이 남는 동안');
    expect(html).toContain('반복 3~4번: 할 일이 남는 동안');
  });

  it('반복 틀이 들어가면 틀 안팎 메시지가 여백만큼 내려간다', () => {
    const plain = calls();
    plain.steps = [{ label: '전체', focus: ['a'] }];
    const looped = calls();
    looped.steps = [{ label: '전체', focus: ['a'] }];
    looped.loops = [{ from: 'c', to: 'd', label: '반복' }];
    const ys = (html: string) =>
      [...html.matchAll(/<g class="wg-msg[^"]*"><line x1="[^"]+" y1="([^"]+)"/g)].map((m) =>
        Number(m[1]),
      );
    const [p, l] = [ys(sequenceFigure(plain, ctx)), ys(sequenceFigure(looped, ctx))];
    expect(l[0]).toBe(p[0]);
    expect(l[1]).toBe(p[1]);
    expect(l[2]! - p[2]!).toBe(20);
    expect(l[3]! - p[3]!).toBe(20);
  });

  it('틀 안 메시지가 그 단계에서 다 숨어 있으면 틀도 숨긴다', () => {
    const w = calls();
    w.loops = [{ from: 'c', to: 'd', label: '반복' }];
    w.steps = [
      { label: '처음', focus: ['a'] },
      { label: '반복', show: ['c', 'd'], focus: ['c'] },
    ];
    const html = sequenceFigure(w, ctx);
    expect(html.match(/class="wg-loop"/g)).toHaveLength(1);
  });
});

describe('시퀀스 설명 줄', () => {
  it('note가 없으면 설명 줄을 안 그린다', () => {
    expect(sequenceFigure(calls(), ctx)).not.toContain('wg-enote');
  });

  it('note가 있으면 화살표 라벨 밑에 설명 줄을 달고 낭독 줄에도 적는다', () => {
    const w = calls();
    w.messages[0]!.note = '세션 토큰을 같이 넘긴다';
    const html = sequenceFigure(w, ctx);
    expect(html).toContain('class="wg-enote"');
    expect(html).toContain('세션 토큰을');
    expect(sequenceFigureParts(w, ctx).lines[0]).toContain('— 세션 토큰을 같이 넘긴다');
  });

  it('parts로 나눠 받아도 그림과 낭독 줄을 합친 결과는 sequenceFigure와 같다', () => {
    const { figure, lines } = sequenceFigureParts(calls(), ctx);
    const html = sequenceFigure(calls(), ctx);
    expect(html.startsWith(figure)).toBe(true);
    for (const line of lines) expect(html).toContain(line);
  });
});
