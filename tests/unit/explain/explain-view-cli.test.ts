import { afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { buildExplainView } from '../../../src/cli/commands/explain-view.js';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function repo() {
  const base = resolve(tmpdir(), `explain-view-${randomUUID()}`);
  const root = join(base, 'repo');
  mkdirSync(join(root, 'src'), { recursive: true });
  dirs.push(base);
  writeFileSync(join(root, 'src/a.ts'), 'const a = 1;\nconst b = 2;\nexport { a, b };\n');
  writeFileSync(join(base, 'outside.ts'), 'secret\n');
  const explain = join(base, 'explain.md');
  writeFileSync(explain, '# 상수 설명\n\na와 b를 만든다. 둘을 내보낸다.\n');
  const anchors = (list: unknown) => {
    const p = join(base, `anchors-${randomUUID()}.json`);
    writeFileSync(p, JSON.stringify(list));
    return p;
  };
  return { base, root, explain, anchors };
}

describe('buildExplainView', () => {
  it('짝을 검사하고 설명본 옆에 HTML을 쓴다', () => {
    const r = repo();
    const out = buildExplainView({
      explain: r.explain,
      root: r.root,
      anchors: r.anchors([
        { id: 'make', passage: 'a와 b를 만든다', file: 'src/a.ts', lines: { start: 1, end: 2 } },
        {
          id: 'ship',
          passage: '둘을 내보낸다',
          file: 'src/a.ts',
          lines: { start: 3, end: 3 },
          note: '이름 내보내기',
        },
      ]),
    });
    expect(out.out).toBe(join(r.base, 'explain.view.html'));
    expect(out).toMatchObject({ anchors: 2, files: ['src/a.ts'] });
    const html = readFileSync(out.out, 'utf8');
    expect(html).toContain('<title>상수 설명</title>');
    expect(html).toContain('data-anchor="ship"');
  });

  it('파일 끝을 넘는 범위와 설명본에 없는 구절은 HTML을 안 쓰고 이유를 모아 던진다', () => {
    const r = repo();
    expect(() =>
      buildExplainView({
        explain: r.explain,
        root: r.root,
        anchors: r.anchors([
          { id: 'x', passage: '없는 말', file: 'src/a.ts', lines: { start: 1, end: 9 } },
        ]),
      }),
    ).toThrow(/파일 줄 수 3[\s\S]*설명본에 없는 구절/);
  });

  it('레포 밖을 가리키는 심링크는 읽지 않는다', () => {
    const r = repo();
    symlinkSync(join(r.base, 'outside.ts'), join(r.root, 'src/link.ts'));
    expect(() =>
      buildExplainView({
        explain: r.explain,
        root: r.root,
        anchors: r.anchors([
          { id: 'x', passage: '둘을 내보낸다', file: 'src/link.ts', lines: { start: 1, end: 1 } },
        ]),
      }),
    ).toThrow(/src\/link\.ts 파일을 찾지 못했다/);
  });

  it('모르는 보기 이름과 JSON이 아닌 짝 파일을 막는다', () => {
    const r = repo();
    const bad = join(r.base, 'bad.json');
    writeFileSync(bad, '{');
    expect(() => buildExplainView({ explain: r.explain, root: r.root, anchors: bad })).toThrow(
      /JSON/,
    );
    expect(() =>
      buildExplainView({ explain: r.explain, root: r.root, anchors: bad, view: 'wide' }),
    ).toThrow(/--view/);
  });
});
