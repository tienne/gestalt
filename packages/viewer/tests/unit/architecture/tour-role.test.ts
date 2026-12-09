import { describe, expect, it } from 'vitest';
import {
  roleFromPath,
  roleOfFile,
  roleOfSketchNode,
  TOUR_ROLE_LABELS,
  TOUR_ROLES,
} from '#viewer/architecture/tour-role.js';
import type { TourSketchNode } from '#viewer/architecture/tour-sketch.js';

const node = (extra: Partial<TourSketchNode>): TourSketchNode => ({
  id: 'x',
  kind: 'part',
  label: 'x',
  displayName: 'x',
  does: '',
  files: [],
  ...extra,
});

describe('투어 역할', () => {
  it('역할은 다섯이고 이름이 다 있다', () => {
    expect(TOUR_ROLES).toEqual(['screen', 'door', 'brain', 'memory', 'backstage']);
    for (const r of TOUR_ROLES) expect(TOUR_ROLE_LABELS[r]).not.toBe('');
  });

  it('레이어 판정이 경로보다 먼저다', () => {
    expect(roleOfFile({ path: 'core/x.ts', layer: 'ui' })).toBe('screen');
    expect(roleOfFile({ path: 'components/x.tsx', layer: 'server' })).toBe('door');
  });

  it.each([
    ['src/components/Button.tsx', 'screen'],
    ['src/pages/home.ts', 'screen'],
    ['src/styles/app.css', 'screen'],
    ['src/api/order.ts', 'door'],
    ['src/cli/commands/run.ts', 'door'],
    ['bin/gestalt.ts', 'door'],
    ['src/db/schema.ts', 'memory'],
    ['prisma/migrations/001.sql', 'memory'],
    ['scripts/build.ts', 'backstage'],
    ['tests/unit/a.test.ts', 'backstage'],
    ['src/a.spec.ts', 'backstage'],
    ['vite.config.ts', 'backstage'],
    ['index.ts', 'brain'],
    ['src/core/order.ts', 'brain'],
  ] as const)('레이어가 없으면 %s는 폴더와 확장자로 %s', (path, role) => {
    expect(roleFromPath(path)).toBe(role);
  });

  it('구조 카드는 사람이면 역할이 없고 도구는 카탈로그 분류를 따른다', () => {
    expect(roleOfSketchNode(node({ kind: 'person' }))).toBeUndefined();
    expect(roleOfSketchNode(node({ kind: 'layer', layer: 'ui' }))).toBe('screen');
    expect(roleOfSketchNode(node({ kind: 'tool', tool: 'postgres' }))).toBe('memory');
    expect(roleOfSketchNode(node({ kind: 'tool', tool: 'no-such-tool' }))).toBe('door');
    expect(roleOfSketchNode(node({ files: ['src/db/a.ts'] }))).toBe('memory');
    expect(roleOfSketchNode(node({ label: 'scripts' }))).toBe('backstage');
  });
});
