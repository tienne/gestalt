import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

// isDirectRun 비교가 실제 tsx 실행의 process.argv[1]과 어긋나면 명령이 아무것도 안 하고 0으로 끝난다
describe('isDirectRun 진입점', () => {
  it('tsx로 직접 실행한 스크립트는 본문을 돈다', () => {
    const result = spawnSync(
      process.execPath,
      ['--import', 'tsx', join(ROOT, 'scripts/which-generated.ts'), 'agents/code-review-writer.md'],
      { cwd: ROOT, encoding: 'utf8' },
    );
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('pnpm build:agents');
  });
});
