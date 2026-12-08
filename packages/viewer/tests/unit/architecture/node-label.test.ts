import { describe, expect, it } from 'vitest';
import {
  renderArchitectureHtml,
  validateArchitectureIr,
  type ArchitectureIr,
  type ArchitectureNode,
  type Evidence,
} from '#viewer/architecture/index.js';
import { computeLayout } from '#viewer/architecture/layout.js';
import {
  cardNames,
  emphasisFor,
  missingLabelSides,
  nodeLabel,
  nodeLabelWarnings,
  TERM_CHIP_SOURCE,
  termChipsForNodes,
  termChipsFromText,
} from '#viewer/architecture/node-label.js';
import { renderTermChips, TERM_CHIP_CSS } from '#viewer/architecture/html-renderer.js';
import { findTermUses, extractTerms } from '#engine/explain/terms.js';

const ev: Evidence = { type: 'code', location: 'web:src/app.tsx:1', visibility: 'public' };

function node(id: string, label: string, displayName?: string): ArchitectureNode {
  return {
    id,
    kind: 'screen',
    label,
    ...(displayName !== undefined ? { displayName } : {}),
    repo: 'web',
    evidence: [ev],
  };
}

function ir(nodes: ArchitectureNode[]): ArchitectureIr {
  return {
    schemaVersion: '1.0.0',
    view: 'screen-chain',
    repos: [{ id: 'web', name: 'acme-web', root: '/srv/acme-web' }],
    nodes,
    edges: [],
    unresolved: [],
    sourcesUsed: [],
    generatedAt: '2026-01-01T00:00:00.000Z',
  };
}

describe('쉬운 이름과 기술 용어', () => {
  it('노드마다 두 이름을 쌍으로 낸다', () => {
    const l = nodeLabel(node('cart', 'CartPage', '장바구니'));
    expect(l).toMatchObject({ plainName: '장바구니', technicalTerm: 'CartPage' });
  });

  it('displayName이 없는 예전 꼴 IR도 모든 노드에 두 값이 다 나온다', () => {
    const old = ir([
      node('home', 'HomePage'),
      node('pay', 'PayPage', '  '),
      node('blank', ' ', '결제'),
    ]);
    const r = validateArchitectureIr(old, { checkFiles: false });
    if (!r.ok) throw new Error(JSON.stringify(r.errors));
    for (const n of r.value.ir.nodes) {
      const l = nodeLabel(n);
      expect(l.plainName.trim()).not.toBe('');
      expect(l.technicalTerm.trim()).not.toBe('');
    }
    expect(nodeLabel(old.nodes[0]!)).toMatchObject({
      plainName: 'HomePage',
      technicalTerm: 'HomePage',
    });
    expect(nodeLabel(old.nodes[2]!)).toMatchObject({ plainName: '결제', technicalTerm: '결제' });
    expect(nodeLabel({ id: 'x', label: '' })).toMatchObject({ plainName: 'x', technicalTerm: 'x' });
  });

  it('IR에 빈 쪽이 있던 노드는 경고로 따로 알린다', () => {
    const nodes = [
      node('cart', 'CartPage', '장바구니'),
      node('home', 'HomePage'),
      node('pay', 'PayPage', '  '),
      node('blank', ' ', '결제'),
      node('hidden', 'Hidden'),
    ];
    expect(missingLabelSides(nodes[0]!)).toEqual([]);
    const drawable = new Set(['cart', 'home', 'pay', 'blank']);
    expect(nodeLabelWarnings(nodes, drawable)).toEqual([
      expect.objectContaining({
        code: 'NODE_LABEL_MISSING',
        plainMissing: ['home', 'pay'],
        technicalMissing: ['blank'],
      }),
    ]);
    expect(nodeLabelWarnings([nodes[0]!], drawable)).toEqual([]);
  });

  it('동료와 주니어는 기술 용어를, 기획자와 값 없음은 쉬운 이름을 크게 본다', () => {
    expect(emphasisFor('peer')).toBe('technical');
    expect(emphasisFor('junior')).toBe('technical');
    expect(emphasisFor('nontech')).toBe('plain');
    expect(emphasisFor(undefined)).toBe('plain');
    const n = node('cart', 'CartPage', '장바구니');
    expect(cardNames(nodeLabel(n, 'peer'))).toEqual({ primary: 'CartPage', secondary: '장바구니' });
    expect(cardNames(nodeLabel(n, 'nontech'))).toEqual({
      primary: '장바구니',
      secondary: 'CartPage',
    });
    expect(cardNames(nodeLabel(node('home', 'HomePage'), 'peer'))).toEqual({ primary: 'HomePage' });
  });

  it('읽는 사람 두 값으로 그리면 카드 큰 이름이 다르다', async () => {
    const r = validateArchitectureIr(ir([node('cart', 'CartPage', '장바구니')]), {
      checkFiles: false,
    });
    if (!r.ok) throw new Error(JSON.stringify(r.errors));
    const v = r.value;
    const layout = await computeLayout(v.ir, v.drawableNodeIds, v.drawableEdgeIds);
    const peer = renderArchitectureHtml(v, layout, { audience: 'private', reader: 'peer' });
    const nontech = renderArchitectureHtml(v, layout, { audience: 'private', reader: 'nontech' });
    const none = renderArchitectureHtml(v, layout, { audience: 'private' });
    expect(peer).not.toBe(nontech);
    expect(peer).toContain('<span class="t">CartPage</span>');
    expect(peer).toContain('<span class="tc">장바구니</span>');
    expect(nontech).toContain('<span class="t">장바구니</span>');
    // 값이 없으면 지금까지 그리던 그대로다
    expect(none).toBe(nontech);
  });
});

describe('용어 칩', () => {
  const text =
    'CDN(정적 파일을 가까운 서버에서 내주는 곳)으로 이미지를 받는다. JWT 토큰으로 로그인한다. JWT는 매번 확인한다.';

  it('뜻풀이는 explain/terms가 풀어 준 문장에서 온다', () => {
    const chips = termChipsFromText(text);
    expect(chips).toEqual([
      {
        term: 'CDN',
        gloss: 'CDN(정적 파일을 가까운 서버에서 내주는 곳)으로 이미지를 받는다.',
        sourceModule: TERM_CHIP_SOURCE,
      },
    ]);
    const glossed = findTermUses(text, extractTerms(text).terms).filter((u) => u.glossed);
    expect(chips.map((c) => c.term)).toEqual([...new Set(glossed.map((u) => u.term))]);
  });

  it('풀이가 없는 용어는 칩으로 안 낸다', () => {
    expect(termChipsFromText(text).some((c) => c.term === 'JWT')).toBe(false);
    expect(termChipsFromText('')).toEqual([]);
  });

  it('노드 설명과 요약을 함께 읽는다', () => {
    const chips = termChipsForNodes([{ description: text }, { summary: '그냥 화면이다.' }]);
    expect(chips.map((c) => c.term)).toEqual(['CDN']);
  });

  it('칩 HTML은 출처 모듈을 남기고 글자를 이스케이프한다', () => {
    const html = renderTermChips([
      { term: '<b>X</b>', gloss: 'a & b', sourceModule: TERM_CHIP_SOURCE },
    ]);
    expect(html).toContain(`data-source="${TERM_CHIP_SOURCE}"`);
    expect(html).toContain('&lt;b&gt;X&lt;/b&gt;');
    expect(html).toContain('a &amp; b');
    expect(renderTermChips([])).toBe('');
    expect(TERM_CHIP_CSS).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/);
  });
});
