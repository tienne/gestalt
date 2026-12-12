import { ISO_GLYPH_NAMES } from '#design-system/visual/iso-scene/index.js';
import { onboardingIsoScene, type IsoSceneVisualData } from '#viewer/onboarding/iso.js';
import { drawVisual } from '#viewer/onboarding/visuals.js';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const base = (nodes: IsoSceneVisualData['nodes'], extra: Partial<IsoSceneVisualData> = {}) =>
  ({ groups: ['사람', '서버'], nodes, edges: [], ...extra }) as IsoSceneVisualData;

const byId = (d: IsoSceneVisualData) => new Map(onboardingIsoScene(d).nodes.map((n) => [n.id, n]));

describe('onboardingIsoScene', () => {
  it('노드에 적은 도형과 아이콘으로 변환기 기본값을 덮어쓴다', () => {
    const n = byId(
      base([
        { id: 'db', label: 'DB', group: 1, x: 40, y: 80, shape: 'cylinder', glyph: 'database' },
        { id: 'lock', label: '잠금', group: 1, x: 200, y: 80, glyph: 'lock' },
      ]),
    );
    expect(n.get('db')).toMatchObject({ shape: 'cylinder', glyph: 'database' });
    expect(n.get('lock')).toMatchObject({ shape: 'box', glyph: 'lock' });
  });

  it('안 적으면 사람은 인물, 나머지는 톱니 아이콘을 얹은 상자다', () => {
    const n = byId(
      base([
        { id: 'dev', label: '개발자', group: 0, x: 40, y: 80, human: true },
        { id: 'api', label: 'API', group: 1, x: 200, y: 80 },
      ]),
    );
    expect(n.get('dev')!.shape).toBe('figure');
    expect(n.get('dev')!.glyph).toBeUndefined();
    expect(n.get('api')).toMatchObject({ shape: 'box', glyph: 'gear' });
  });

  it('사람 노드에 아이콘을 적으면 인물 도형은 두고 아이콘만 얹는다', () => {
    const n = byId(
      base([{ id: 'dev', label: '개발자', group: 0, x: 40, y: 80, human: true, glyph: 'key' }]),
    );
    expect(n.get('dev')).toMatchObject({ shape: 'figure', glyph: 'key' });
  });

  it('flavor와 caption을 장면으로 넘긴다', () => {
    const d = base([{ id: 'a', label: 'A', group: 1, x: 40, y: 80 }], {
      flavor: 'wks',
      caption: '신뢰 경계',
    });
    const scene = onboardingIsoScene(d);
    expect(scene.flavor).toBe('wks');
    expect(scene.caption).toBe('신뢰 경계');
    expect(drawVisual({ catalogId: 'iso-scene', data: d }, 'ob-wks')).toContain(
      'iso-scene iso-wks',
    );
    expect(onboardingIsoScene(base(d.nodes)).flavor).toBe('dts');
  });
});

describe('스킬 문서의 입체 장면 안내', () => {
  it('ir.md가 스키마가 받는 아이콘 이름을 빠짐없이 적는다', () => {
    const md = readFileSync(
      join(import.meta.dirname, '../../../../../plugin/skills/onboarding/references/ir.md'),
      'utf8',
    );
    const listed = /`glyph`\(([^)]+)\)/.exec(md)?.[1]?.split(/,\s*/) ?? [];
    expect(listed.length, 'ir.md에서 glyph 목록을 못 찾았다').toBeGreaterThan(0);
    expect([...listed].sort()).toEqual([...ISO_GLYPH_NAMES].sort());
  });
});
