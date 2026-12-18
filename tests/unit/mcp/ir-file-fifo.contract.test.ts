import { execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ResearchStore } from '#viewer/research/store.js';
import { architectureInputSchema, researchInputSchema } from '../../../src/mcp/schemas.js';
import { handleArchitecturePassthrough } from '../../../src/mcp/tools/architecture-passthrough.js';
import { handleResearchPassthrough } from '../../../src/mcp/tools/research-passthrough.js';

const NO_MKFIFO = process.platform === 'win32' || spawnSync('mkfifo').error !== undefined;

let dirs: string[] = [];
let writers: ChildProcess[] = [];
afterEach(() => {
  for (const w of writers) w.kill('SIGKILL');
  writers = [];
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
  dirs = [];
});
function tempDir(prefix: string): string {
  const d = resolve('.gestalt-test', `${prefix}-${randomUUID()}`);
  mkdirSync(d, { recursive: true });
  dirs.push(d);
  return d;
}

/**
 * 쓰는 쪽이 없는 FIFO를 readFileSync로 열면 워커가 통째로 멈춰 vitest 타임아웃도 안 걸린다.
 * 로더가 다시 FIFO를 읽게 되더라도 멈추지 않고 실패하도록 `{}`를 쓰는 프로세스를 붙여 둔다
 */
function plantFifo(path: string): void {
  mkdirSync(dirname(path), { recursive: true });
  execFileSync('mkfifo', [path]);
  writers.push(spawn('sh', ['-c', 'printf "{}" > "$0"', path], { stdio: 'ignore' }));
}

const architecture = (repoRoot: string, params: object) =>
  handleArchitecturePassthrough(architectureInputSchema.parse({ ...params, repoRoot }), repoRoot);

describe.skipIf(NO_MKFIFO)('IR 파일 자리의 FIFO', () => {
  it.each([
    ['validate', (irPath: string) => ({ action: 'validate', irPath })],
    ['merge', (irPath: string) => ({ action: 'merge', irPaths: [irPath] })],
  ])('ges_architecture %s는 읽지 않고 IR_READ_ERROR로 끝난다', async (_action, params) => {
    const root = tempDir('ir-fifo');
    const path = join(root, 'ir.json');
    plantFifo(path);
    expect(await architecture(root, params('ir.json'))).toEqual({
      ok: false,
      errors: [
        { code: 'IR_READ_ERROR', message: `IR 파일 "${path}"를 읽지 못했다: 파일이 아니다` },
      ],
    });
  });

  it('ges_architecture tour는 tour.data.json을 읽지 않고 INVALID_INPUT으로 끝난다', async () => {
    const root = tempDir('ir-fifo');
    plantFifo(join(root, '.gestalt', 'architecture', 'tour.data.json'));
    expect(await architecture(root, { action: 'tour', tourDescriptions: {} })).toEqual({
      ok: false,
      errors: [{ code: 'INVALID_INPUT', message: 'tour.data.json를 못 읽었다: 파일이 아니다' }],
    });
  });

  it('ges_research는 slug 저장본을 읽지 않고 IR_NOT_FOUND로 끝난다', async () => {
    const root = tempDir('ir-fifo');
    plantFifo(new ResearchStore(root).jsonPath('sample'));
    const input = researchInputSchema.parse({ action: 'validate', repoRoot: root, slug: 'sample' });
    expect(await handleResearchPassthrough(input, root, {})).toEqual({
      ok: false,
      errors: [{ code: 'IR_NOT_FOUND', message: '저장된 리서치가 없다: sample' }],
    });
  });
});
