import { afterEach, describe, expect, it } from 'vitest';
import { Window } from 'happy-dom';
import { renderDetail, renderDetailTemplates } from '#design-system/ui/blick/render-detail.js';
import {
  renderListRow,
  renderListSection,
  renderOrderLink,
} from '#design-system/ui/blick/render-list.js';
import {
  interviewStage,
  renderStageQa,
  selectStages,
  specStage,
} from '#design-system/ui/blick/stage.js';
import { openWithBlickScripts, showDetail } from './camera-keyboard.js';
import { sampleDetail, sampleList } from './fixtures.js';

function parse(html: string) {
  const window = new Window();
  window.document.body.innerHTML = html;
  return window.document;
}

describe('단계 세부 조각', () => {
  it('인터뷰 라운드를 순서대로 모두 옮기고 답을 안 받았거나 공백뿐인 질문은 답을 비운다', () => {
    const stage = interviewStage({
      rounds: [
        { question: '첫 질문', userResponse: '첫 답' },
        { question: '둘째 질문', userResponse: null },
        { question: '셋째 질문', userResponse: '' },
        { question: '넷째 질문', userResponse: ' \n ' },
      ],
    });
    expect(stage).toEqual({
      key: 'interview',
      items: [
        { question: '첫 질문', answer: '첫 답' },
        { question: '둘째 질문' },
        { question: '셋째 질문' },
        { question: '넷째 질문' },
      ],
    });
  });

  it('스펙은 목표, 제약, AC를 빠짐없이 항목으로 싣는다', () => {
    const stage = specStage({
      goal: '목표 글',
      constraints: ['제약 가', '제약 나'],
      acceptanceCriteria: [{ criterion: '기준 가' }],
    });
    expect(stage.items).toEqual([
      { question: '목표', answer: '목표 글' },
      { question: '제약 1', answer: '제약 가' },
      { question: '제약 2', answer: '제약 나' },
      { question: 'AC 1', answer: '기준 가' },
    ]);
  });

  it('AC가 문자열인 옛 스펙도 같은 항목으로 싣는다', () => {
    const stage = specStage({ goal: '목표 글', constraints: [], acceptanceCriteria: ['기준 가'] });
    expect(stage.items).toEqual([
      { question: '목표', answer: '목표 글' },
      { question: 'AC 1', answer: '기준 가' },
    ]);
  });

  it('텍스트 입력 스펙은 인터뷰 단계를 빼고 스펙까지 못 간 행은 스펙 단계를 뺀다', () => {
    const interview = { rounds: [{ question: '질문', userResponse: '답' }] };
    const spec = { goal: '목표 글', constraints: [], acceptanceCriteria: [] };
    const keys = (textInput: boolean, specReached: boolean) =>
      selectStages({ textInput, specReached, interview, spec }).map((s) => s.key);
    expect(keys(false, true)).toEqual(['interview', 'spec']);
    expect(keys(false, false)).toEqual(['interview']);
    expect(keys(true, true)).toEqual(['spec']);
    expect(keys(true, false)).toEqual([]);
  });

  it('출처를 못 찾으면 items가 null이고 모름으로 그린다. 빈 목록은 모름과 다르게 그린다', () => {
    expect(interviewStage(undefined)).toEqual({ key: 'interview', items: null });
    expect(specStage(undefined)).toEqual({ key: 'spec', items: null });
    const unknown = parse(renderStageQa({ key: 'interview', items: null }));
    expect(unknown.querySelector('[data-unknown]')!.textContent).toBe('모름');
    const empty = parse(renderStageQa({ key: 'interview', items: [] }));
    expect(empty.querySelector('[data-unknown]')).toBeNull();
    expect(empty.querySelector('.blick-qa-none')!.textContent).toBe('기록된 질문이 없어요.');
  });

  it('질문 답변의 원시 HTML은 태그로 해석하지 않고 글자 그대로 보인다', () => {
    const raw = '<script>alert(1)</script><img src=x onerror="alert(2)">';
    const doc = parse(
      renderStageQa({ key: 'interview', items: [{ question: raw, answer: `${raw}\n둘째 줄` }] }),
    );
    expect(doc.querySelector('script')).toBeNull();
    expect(doc.querySelector('img')).toBeNull();
    expect(doc.querySelector('.blick-qa-q')!.textContent).toBe(raw);
    expect(doc.querySelector('.blick-qa-a')!.textContent).toBe(`${raw}\n둘째 줄`);
  });

  it('질문은 dt, 답은 dd로 짝지어 그린다', () => {
    const doc = parse(
      renderStageQa({
        key: 'interview',
        items: [{ question: '질문', answer: '답' }, { question: '빈 질문' }],
      }),
    );
    const pairs = [...doc.querySelectorAll('dl.blick-qa > div')];
    expect(pairs.map((p) => [...p.children].map((c) => c.tagName))).toEqual([
      ['DT', 'DD'],
      ['DT', 'DD'],
    ]);
  });

  it('상세는 단계 띠 아래에 단계 세부를 접어 두고 펼치면 질문 답변이 전부 있다', () => {
    const detail = sampleDetail();
    const doc = parse(renderDetail(detail));
    const row = doc.querySelector('.blick-pills + .blick-stages')!;
    expect(row).not.toBeNull();
    const boxes = [...row.querySelectorAll('[data-stage]')];
    expect(boxes.map((b) => b.getAttribute('data-stage'))).toEqual(['interview', 'spec']);
    const interview = boxes[0]!.querySelector('details')!;
    expect(interview.hasAttribute('open')).toBe(false);
    expect(interview.getAttribute('data-state')).toBe('closed');
    expect([...interview.querySelectorAll('.blick-qa-q')].map((q) => q.textContent)).toEqual([
      '무엇을 만들까요?',
      '누가 보나요?',
    ]);
    expect(interview.querySelector('.blick-qa-a.is-empty')!.textContent).toBe('답 없음');
    expect(interview.querySelector('summary .blick-count')!.textContent).toBe('2');
    expect(interview.querySelector('summary')!.textContent).toBe('Interview 질문 답변 2');
    expect(boxes[1]!.querySelector('summary')!.textContent).toMatch(/^Spec 목표, 제약, AC \d+$/);
  });

  it('실을 단계가 없으면 단계 세부 줄을 그리지 않는다', () => {
    const doc = parse(renderDetail({ ...sampleDetail(), stages: [] }));
    expect(doc.querySelector('.blick-stages')).toBeNull();
  });
});

describe('주문 보기 칸', () => {
  const href = '#order/o-1';

  it('값이 없으면 목록 행과 상세 어디에도 칸 요소가 없다', () => {
    const list = sampleList();
    expect(parse(renderListSection(list)).querySelector('.blick-order-link')).toBeNull();
    expect(parse(renderDetail(sampleDetail())).querySelector('.blick-order-link')).toBeNull();
  });

  it('값이 있으면 목록 행과 상세 위쪽 두 곳에 같은 주소로 뜬다', () => {
    const row = { ...sampleList().rows[0]!, orderLink: { href } };
    const rowDoc = parse(`<table><tbody>${renderListRow(row)}</tbody></table>`);
    const inRow = rowDoc.querySelector('.blick-c-title .blick-order-link')!;
    expect(inRow.getAttribute('href')).toBe(href);
    expect(inRow.textContent).toBe('주문 보기');

    const detailDoc = parse(renderDetail({ ...sampleDetail(), orderLink: { href } }));
    const inHead = detailDoc.querySelector('.blick-d-head .blick-order-link')!;
    expect(inHead.getAttribute('href')).toBe(href);
    expect(detailDoc.querySelectorAll('.blick-order-link')).toHaveLength(1);
  });

  it('같은 페이지 주문 탭의 해시만 그리고 다른 포트로 가는 주소는 안 그린다', () => {
    for (const ok of ['#order/o-1', '#order/ord-%20a', '#order/o-1/work']) {
      expect(renderOrderLink({ href: ok }), ok).toContain('blick-order-link');
    }
    for (const bad of [
      'http://127.0.0.1:4100/#order/o-1',
      'http://localhost:4100/',
      '#s/o-1',
      '#order/',
      '#order/o 1',
      '#order/o"1',
      '/order/o-1',
      'javascript:alert(1)',
      'JAVASCRIPT:alert(1)',
      '//example.com/x',
      '/\\example.com/x',
      '/\t/example.com',
      'http://example.com/',
      'http://127.0.0.1@example.com/',
      'http://localhost.example.com/',
      'https://127.0.0.1/',
      'data:text/html,<b>x</b>',
      '',
    ]) {
      expect(renderOrderLink({ href: bad }), bad).toBe('');
    }
  });
});

describe('단계 세부 펼침 유지', () => {
  const windows: Window[] = [];
  afterEach(async () => {
    await Promise.all(windows.splice(0).map((w) => w.happyDOM.close()));
  });

  function open() {
    const detail = sampleDetail();
    const window = openWithBlickScripts(
      `<div id="blick-app"><main>${renderListSection(sampleList())}` +
        `<div id="blick-detail" class="blick-view" hidden></div>` +
        `<div id="blick-templates" hidden>${renderDetailTemplates([detail])}</div></main></div>`,
    );
    windows.push(window);
    showDetail(window, detail.id);
    const doc = window.document;
    const details = (key: string) =>
      doc.querySelector<HTMLDetailsElement>(`#blick-detail [data-stage="${key}"] details`)!;
    const T = (
      window as unknown as { gestaltBlick: { showDetail(id: string, refresh: boolean): void } }
    ).gestaltBlick;
    return { window, doc, details, repaint: () => T.showDetail(detail.id, true), id: detail.id };
  }

  it('펼친 단계는 같은 상세를 다시 그려도 펼쳐진 채로 남고 접힌 단계는 그대로 접혀 있다', () => {
    const v = open();
    const d = v.details('interview');
    d.open = true;
    d.dispatchEvent(new v.window.Event('toggle'));
    expect(d.getAttribute('data-state')).toBe('open');

    v.repaint();
    expect(v.details('interview')).not.toBe(d);
    expect(v.details('interview').open).toBe(true);
    expect(v.details('interview').getAttribute('data-state')).toBe('open');
    expect(v.details('spec').open).toBe(false);

    v.window.location.hash = '';
    (v.window as unknown as { gestaltBlick: { route(): void } }).gestaltBlick.route();
    showDetail(v.window, v.id);
    expect(v.details('interview').open).toBe(true);
  });

  it('다시 접으면 다음에 그릴 때도 접힌다', () => {
    const v = open();
    const d = v.details('spec');
    d.open = true;
    d.dispatchEvent(new v.window.Event('toggle'));
    d.open = false;
    d.dispatchEvent(new v.window.Event('toggle'));
    v.repaint();
    expect(v.details('spec').open).toBe(false);
    expect(v.details('spec').getAttribute('data-state')).toBe('closed');
  });
});
