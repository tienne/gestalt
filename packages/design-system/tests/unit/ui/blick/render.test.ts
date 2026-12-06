import { describe, expect, it } from 'vitest';
import { Window } from 'happy-dom';
import { renderDetail, renderDetailTemplate } from '#design-system/ui/blick/render-detail.js';
import {
  phaseStrip,
  renderGroupedList,
  renderListSection,
  stateIcon,
} from '#design-system/ui/blick/render-list.js';
import { sampleDetail, sampleList } from './fixtures.js';

// 조각은 화면 모양만 받는다. viewer 세션 모델 없이도 카드 캔버스와 양옆 패널이 다 그려져야 한다

function parse(html: string) {
  const window = new Window();
  window.document.body.innerHTML = html;
  return window.document;
}

describe('Blick 공유 조각', () => {
  it('상세는 카드를 넘겨받은 좌표에 그리고 의존 선을 카드 수만큼 잇는다', () => {
    const detail = sampleDetail();
    const doc = parse(renderDetail(detail));
    const cards = [...doc.querySelectorAll<HTMLElement>('.blick-card')];
    expect(cards.map((c) => c.getAttribute('data-group'))).toEqual(['g1', 'g2', 'g3', 'g4']);
    for (const [i, c] of cards.entries()) {
      expect(parseFloat(c.style.left)).toBe(detail.cards[i]!.x);
      expect(parseFloat(c.style.top)).toBe(detail.cards[i]!.y);
    }
    expect(doc.querySelectorAll('.blick-card.is-active')).toHaveLength(1);
    expect(doc.querySelector('.blick-card.is-active')!.getAttribute('data-group')).toBe('g2');
    expect(doc.querySelectorAll('.blick-edges line, .blick-edges path')).toHaveLength(
      detail.edges.length,
    );
    const canvas = doc.querySelector('.blick-canvas')!;
    expect(canvas.getAttribute('data-w')).toBe(String(detail.width));
    expect(canvas.getAttribute('data-h')).toBe(String(detail.height));
  });

  it('왼쪽 파일 트리는 폴더를 접어 싣고 오른쪽 패널은 진행 중 태스크와 점수 자리를 둔다', () => {
    const doc = parse(renderDetail(sampleDetail()));
    const files = doc.querySelector('.blick-files')!;
    expect(files.querySelector('.blick-count')!.textContent).toBe('2');
    expect(
      [...files.querySelectorAll('[data-file]')].map((f) => f.getAttribute('data-file')),
    ).toEqual(['src/a.ts', 'src/lib/b.ts']);
    expect(files.querySelectorAll('.is-dir')).toHaveLength(2);
    const panel = doc.querySelector('.blick-panel')!;
    expect(panel.querySelector('[data-active-tasks]')!.textContent).toBe('g2-t');
    expect(panel.querySelector('[data-score]')!.textContent).toBe('평가 전');
    expect(panel.querySelector('[data-last-event]')!.textContent).toBe('execute.task.completed');
  });

  it('카드가 없으면 캔버스 대신 빈 안내만 두고 카메라 막대를 그리지 않는다', () => {
    const doc = parse(renderDetail({ ...sampleDetail(), cards: [], edges: [] }));
    expect(doc.querySelector('.blick-canvas.is-empty')).not.toBeNull();
    expect(doc.querySelector('[data-cam]')).toBeNull();
  });

  it('세션이 남긴 글은 이스케이프해서 태그로 해석되지 않는다', () => {
    const detail = sampleDetail();
    detail.title = '<img src=x onerror=alert(1)>';
    detail.cards[0]!.name = '<script>x</script>';
    const doc = parse(renderDetail(detail));
    expect(doc.querySelector('img')).toBeNull();
    expect(doc.querySelector('script')).toBeNull();
    expect(doc.querySelector('h2')!.textContent).toBe('<img src=x onerror=alert(1)>');
  });

  it('template 감싸기는 해시가 있을 때만 data-hash를 붙인다', () => {
    expect(renderDetailTemplate('ex-1', '<p></p>')).toBe(
      '<template data-detail="ex-1"><p></p></template>',
    );
    expect(renderDetailTemplate('ex-1', '', 'ab"c')).toContain('data-hash="ab&quot;c"');
  });

  it('목록은 단계 띠 다섯 칸과 행 링크를 그린다', () => {
    const doc = parse(renderListSection(sampleList()));
    const row = doc.querySelector('[data-id="ex-1"]');
    expect(row).not.toBeNull();
    expect(doc.querySelector('a[href="#s/ex-1"]')).not.toBeNull();
    const strip = parse(phaseStrip(['done', 'done', 'done', 'active', '']));
    const steps = [...strip.querySelectorAll('.blick-ms > li')];
    expect(steps.map((s) => s.querySelector('[aria-hidden]')!.textContent)).toEqual([
      'I',
      'S',
      'P',
      'E',
      'V',
    ]);
    expect(steps.map((s) => s.getAttribute('aria-current'))).toEqual([
      null,
      null,
      null,
      'step',
      null,
    ]);
  });

  it('묶음 목록은 화면 모델과 행 렌더러만 받아 칩과 묶음별 tbody를 그린다', () => {
    const rows = (ids: string[]) => ids.map((id) => ({ id }));
    const html = renderGroupedList(
      [
        { key: 'running', label: '진행 중', rows: rows(['a', 'b']), spinner: true },
        { key: 'recent', label: '<최근>', rows: rows(['c']) },
      ],
      {
        columns: ['상태', '주문'],
        renderRow: (r) => `<tr class="blick-row" data-id="${r.id}"><td></td><td></td></tr>`,
        counts: { all: 3, running: 2, gate: 0, done: 1 },
        regionLabel: '주문 목록',
        empty: '비어 있어요',
        attrs: ' data-mode="state"',
      },
    );
    const doc = parse(html);
    const section = doc.querySelector('#blick-list')!;
    expect(section.getAttribute('data-mode')).toBe('state');
    expect(
      [...doc.querySelectorAll('tbody[data-group]')].map((g) => g.getAttribute('data-group')),
    ).toEqual(['running', 'recent']);
    expect(doc.querySelectorAll('tbody[data-group="running"] .vs-activity')).toHaveLength(1);
    expect(doc.querySelectorAll('.vs-activity')).toHaveLength(1);
    expect(doc.querySelector('tbody[data-group="recent"] th')!.textContent).toBe('<최근> 1');
    expect(doc.querySelector('.blick-table-wrap')!.getAttribute('aria-label')).toBe('주문 목록');
    expect(doc.querySelectorAll('thead th')).toHaveLength(2);
    expect(doc.querySelector('[data-filter="running"] .blick-chip-count')!.textContent).toBe('2');
  });

  it('도는 표시는 키가 아니라 spinner로 켜고 영역 이름이 없으면 상자에 탭 키가 멈추지 않는다', () => {
    const doc = parse(
      renderGroupedList([{ key: 'running', label: '진행 중', rows: [{ id: 'a' }] }], {
        columns: ['상태', '주문'],
        renderRow: (r) => `<tr class="blick-row" data-id="${r.id}"><td></td><td></td></tr>`,
        counts: { all: 1, running: 1, gate: 0, done: 0 },
        empty: '비어 있어요',
      }),
    );
    expect(doc.querySelectorAll('.vs-activity')).toHaveLength(0);
    const wrap = doc.querySelector('.blick-table-wrap')!;
    expect(wrap.classList.contains('is-static')).toBe(true);
    expect(wrap.hasAttribute('tabindex')).toBe(false);
    expect(wrap.hasAttribute('role')).toBe(false);
  });

  it('묶음 목록은 행이 하나도 없으면 표 없이 빈 안내만 싣는다', () => {
    const html = renderGroupedList([{ key: 'running', label: '진행 중', rows: [] }], {
      columns: ['상태'],
      renderRow: () => '',
      counts: { all: 0, running: 0, gate: 0, done: 0 },
      regionLabel: '목록',
      empty: '비어 있어요',
      attrs: ' data-x="1"',
    });
    expect(html).toBe(
      '<section id="blick-list" class="blick-list" data-x="1" data-empty="true"><div data-scope="empty" data-part="root">비어 있어요</div></section>',
    );
  });

  it('상태 아이콘은 넘겨받은 글자를 스크린 리더 글자로 싣고 이스케이프한다', () => {
    const doc = parse(stateIcon('idle', false, { label: '<보류>' }));
    const icon = doc.querySelector('.blick-icon')!;
    expect(icon.classList.contains('is-idle')).toBe(true);
    expect(icon.getAttribute('title')).toBe('<보류>');
    expect(icon.querySelector('.sr-only')!.textContent).toBe('<보류>');
    expect(parse(stateIcon('running', true)).querySelector('.sr-only')!.textContent).toBe('멈춤');
  });
});
