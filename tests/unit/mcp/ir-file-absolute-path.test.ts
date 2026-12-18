import { randomUUID } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { prdInputSchema, researchInputSchema } from '../../../src/mcp/schemas.js';
import { handlePrdPassthrough } from '../../../src/mcp/tools/prd-passthrough.js';
import { handleResearchPassthrough } from '../../../src/mcp/tools/research-passthrough.js';

let dirs: string[] = [];
afterEach(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
  dirs = [];
});
function tempDir(prefix: string): string {
  const d = resolve('.gestalt-test', `${prefix}-${randomUUID()}`);
  mkdirSync(d, { recursive: true });
  dirs.push(d);
  return d;
}

const TOOLS = [
  {
    name: 'ges_prd viewPath',
    notFound: { code: 'VIEW_NOT_FOUND', label: 'prd-view.json이 없다' },
    notJson: 'VIEW_NOT_JSON',
    validate: async (repoRoot: string, path: string): Promise<unknown> =>
      handlePrdPassthrough(
        prdInputSchema.parse({ action: 'validate', repoRoot, viewPath: path }),
        repoRoot,
      ),
  },
  {
    name: 'ges_research irPath',
    notFound: { code: 'IR_NOT_FOUND', label: 'research.json이 없다' },
    notJson: 'IR_NOT_JSON',
    validate: async (repoRoot: string, path: string): Promise<unknown> =>
      handleResearchPassthrough(
        researchInputSchema.parse({ action: 'validate', repoRoot, irPath: path }),
        repoRoot,
        {},
      ),
  },
];

// join과 resolve는 경로를 미리 정리해 버려서 넘기는 경로는 문자열로 이어 붙인다
describe.each(TOOLS)('$name에 정리되지 않은 절대 경로', ({ notFound, notJson, validate }) => {
  it('파일 뒤에 /가 붙어도 그 파일을 읽는다', async () => {
    const root = tempDir('ir-abs');
    const file = join(root, 'ir.json');
    writeFileSync(file, 'nope');
    const r = await validate(root, `${file}/`);
    expect(r).toMatchObject({ ok: false, errors: [{ code: notJson }] });
    expect(r).toEqual(await validate(root, file));
  });

  it('심볼릭 링크 폴더 뒤의 ..는 링크를 따라가지 않고 글자로 푼다', async () => {
    const root = tempDir('ir-abs');
    const other = tempDir('ir-abs-other');
    mkdirSync(join(other, 'deep'));
    symlinkSync(join(other, 'deep'), join(root, 'link'));
    writeFileSync(join(other, 'ir.json'), 'nope');
    const path = `${root}/link/../ir.json`;
    // OS는 같은 경로로 링크가 가리키는 쪽의 파일을 연다
    expect(readFileSync(path, 'utf-8')).toBe('nope');
    expect(await validate(root, path)).toEqual({
      ok: false,
      errors: [{ code: notFound.code, message: `${notFound.label}: ${path}` }],
    });
  });

  it.skipIf(process.getuid?.() === 0)(
    '읽기 권한이 없으면 ..와 //를 정리한 경로를 문구에 적는다',
    async () => {
      const root = tempDir('ir-abs');
      mkdirSync(join(root, 'sub'));
      const file = join(root, 'ir.json');
      writeFileSync(file, '{}');
      chmodSync(file, 0o000);
      for (const path of [`${root}/sub/../ir.json`, `${root}//ir.json`]) {
        expect(await validate(root, path)).toEqual({
          ok: false,
          errors: [
            {
              code: notJson,
              message: `JSON을 읽지 못했다: EACCES: permission denied, open '${file}'`,
            },
          ],
        });
      }
    },
  );
});
