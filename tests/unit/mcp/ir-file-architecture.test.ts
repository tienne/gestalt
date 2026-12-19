import { randomUUID } from 'node:crypto';
import { chmodSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { architectureInputSchema } from '../../../src/mcp/schemas.js';
import { handleArchitecturePassthrough } from '../../../src/mcp/tools/architecture-passthrough.js';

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

type Json = Record<string, any>;
const call = async (repoRoot: string, params: Json): Promise<Json> =>
  (await handleArchitecturePassthrough(
    architectureInputSchema.parse({ ...params, repoRoot }),
    repoRoot,
  )) as Json;

describe('ges_architecture irPath 읽기', () => {
  it('irPath가 폴더면 파일이 아니라는 IR_READ_ERROR다', async () => {
    const root = tempDir('ir-arch');
    mkdirSync(join(root, 'ir.json'));
    for (const params of [
      { action: 'validate', irPath: 'ir.json' },
      { action: 'merge', irPaths: ['ir.json'] },
    ]) {
      const r = await call(root, params);
      expect(r.errors).toEqual([
        {
          code: 'IR_READ_ERROR',
          message: `IR 파일 "${join(root, 'ir.json')}"를 읽지 못했다: 파일이 아니다`,
        },
      ]);
    }
  });

  it.each([
    ['없는 파일', 'none.json', 'ENOENT: no such file or directory'],
    ['자기를 가리키는 링크', 'loop.json', 'ELOOP: too many symbolic links encountered'],
    ['중간이 폴더가 아닌 경로', 'plain/ir.json', 'ENOTDIR: not a directory'],
  ])(
    'irPath의 stat이 실패하면 그 오류를 실은 IR_READ_ERROR다: %s',
    async (_label, irPath, cause) => {
      const root = tempDir('ir-arch');
      symlinkSync(join(root, 'loop.json'), join(root, 'loop.json'));
      writeFileSync(join(root, 'plain'), '');
      const abs = join(root, irPath);
      for (const params of [
        { action: 'validate', irPath },
        { action: 'merge', irPaths: [irPath] },
      ]) {
        const r = await call(root, params);
        expect(r.errors).toEqual([
          {
            code: 'IR_READ_ERROR',
            message: `IR 파일 "${abs}"를 읽지 못했다: ${cause}, stat '${abs}'`,
          },
        ]);
      }
    },
  );

  it.skipIf(process.getuid?.() === 0)(
    'irPath의 stat이 실패하면 그 오류를 실은 IR_READ_ERROR다: 실행 권한 없는 폴더 안',
    async () => {
      const root = tempDir('ir-arch');
      const locked = join(root, 'locked');
      mkdirSync(locked);
      writeFileSync(join(locked, 'ir.json'), '{}');
      const irPath = 'locked/ir.json';
      const abs = join(root, irPath);
      chmodSync(locked, 0o600);
      try {
        for (const params of [
          { action: 'validate', irPath },
          { action: 'merge', irPaths: [irPath] },
        ]) {
          const r = await call(root, params);
          expect(r.errors).toEqual([
            {
              code: 'IR_READ_ERROR',
              message: `IR 파일 "${abs}"를 읽지 못했다: EACCES: permission denied, stat '${abs}'`,
            },
          ]);
        }
      } finally {
        chmodSync(locked, 0o755);
      }
    },
  );

  it('JSON이 아니면 절대 경로와 파서 메시지를 싣는다', async () => {
    const root = tempDir('ir-arch');
    writeFileSync(join(root, 'bad.json'), 'nope');
    const r = await call(root, { action: 'validate', irPath: 'bad.json' });
    expect(r.errors[0].code).toBe('IR_READ_ERROR');
    expect(r.errors[0].message).toMatch(
      new RegExp(`^IR 파일 "${join(root, 'bad.json')}"를 읽지 못했다: .*JSON`),
    );
  });

  it('repoRoot 밖의 irPath도 읽는다', async () => {
    const root = tempDir('ir-arch');
    const other = tempDir('ir-arch-other');
    writeFileSync(join(other, 'ir.json'), '{}');
    const r = await call(root, { action: 'validate', irPath: join(other, 'ir.json') });
    expect(r.errors[0].code).toBe('IR_PARSE_ERROR');
  });
});

describe('ges_architecture tour 데이터 읽기', () => {
  it('tour.data.json 자리가 폴더면 파일이 아니라는 INVALID_INPUT이다', async () => {
    const root = tempDir('ir-tour');
    mkdirSync(join(root, '.gestalt', 'architecture', 'tour.data.json'), { recursive: true });
    const r = await call(root, { action: 'tour', tourDescriptions: {} });
    expect(r.errors).toEqual([
      { code: 'INVALID_INPUT', message: 'tour.data.json를 못 읽었다: 파일이 아니다' },
    ]);
  });

  it('tour.data.json이 깨진 JSON이면 파서 에러를 싣는다', async () => {
    const root = tempDir('ir-tour');
    mkdirSync(join(root, '.gestalt', 'architecture'), { recursive: true });
    writeFileSync(join(root, '.gestalt', 'architecture', 'tour.data.json'), 'nope');
    const r = await call(root, { action: 'tour', tourDescriptions: {} });
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0].code).toBe('INVALID_INPUT');
    expect(r.errors[0].message).toMatch(/^tour\.data\.json를 못 읽었다: SyntaxError/);
  });
});
