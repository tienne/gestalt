import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DIGEST_VAR_BRIDGE } from '#design-system/theme/css.js';
import { ROLE_TOKENS } from '#viewer/architecture/html-theme.js';
import { DIARY_CSS } from '#viewer/digest/theme-diary.js';

const names = (decls: string) =>
  [...decls.matchAll(/(?:^|[;{\s])(--[\w-]+)\s*:/g)].map((m) => m[1]!).filter(Boolean);

const diaryRoot = () => {
  const m = /\.is-diary\{([^}]*)\}/.exec(DIARY_CSS);
  expect(m).not.toBeNull();
  return m![1]!;
};

describe('옛 변수 별칭', () => {
  it('공통 별칭, 구조도, 다이어리 사이에 같은 이름을 두 번 잇지 않는다', () => {
    const tables = {
      bridge: names(DIGEST_VAR_BRIDGE),
      architecture: names(ROLE_TOKENS),
      diary: names(diaryRoot()),
    };
    const owner = new Map<string, string>();
    const conflicts: string[] = [];
    for (const [table, list] of Object.entries(tables))
      for (const n of list) {
        const prev = owner.get(n);
        if (prev) conflicts.push(`${n}: ${prev}, ${table}`);
        else owner.set(n, table);
      }
    expect(tables.bridge.length).toBeGreaterThan(0);
    expect(conflicts).toEqual([]);
  });

  it('공통 별칭 밖에서는 공통 별칭 이름을 다시 정의하지 않는다', () => {
    const bridge = new Set(names(DIGEST_VAR_BRIDGE));
    const root = resolve(import.meta.dirname, '../../../../');
    const srcDirs = readdirSync(root)
      .filter((p) => p !== 'design-system')
      .map((p) => join(root, p, 'src'));
    const hits: string[] = [];
    for (const d of srcDirs.flatMap((dir) =>
      readdirSync(dir, { recursive: true, withFileTypes: true }),
    )) {
      if (!d.isFile() || !d.name.endsWith('.ts')) continue;
      const path = join(d.parentPath, d.name);
      const text = readFileSync(path, 'utf8');
      for (const m of text.matchAll(/(?:^|[;{]\s*)(--[\w-]+)\s*:/gm))
        if (bridge.has(m[1]!)) hits.push(`${path.slice(root.length)} ${m[1]}`);
    }
    expect(hits).toEqual([]);
  });
});
