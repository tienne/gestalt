import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

// 진입점이 기준 ref를 baselineRef()로 정하는지 본다. run(root, ref)만 부르는 unit 테스트로는
// 진입점이 BASELINE_REF를 넘겨도 안 걸린다
describe('래칫 검사 진입점의 기준 ref', () => {
  let root = '';
  afterEach(() => {
    if (root) rmSync(root, { recursive: true, force: true });
  });

  const git = (args: string[]) => execFileSync('git', ['-C', root, ...args], { stdio: 'pipe' });
  const write = (file: string, text: string) => {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  };

  // origin/main은 count 2, origin/feat는 count 1로 두고 작업 트리는 count 2로 돌려 둔다
  function setup(writeCount: (count: number) => void) {
    root = mkdtempSync(join(tmpdir(), 'ratchet-entry-'));
    git(['init', '-q', '-b', 'main']);
    git(['config', 'user.email', 't@example.com']);
    git(['config', 'user.name', 't']);
    writeCount(2);
    git(['add', '.']);
    git(['commit', '-q', '-m', 'main']);
    git(['update-ref', 'refs/remotes/origin/main', 'HEAD']);
    writeCount(1);
    git(['commit', '-q', '-am', 'feat']);
    git(['update-ref', 'refs/remotes/origin/feat', 'HEAD']);
    writeCount(2);
  }

  function runEntry(script: string, baseRef?: string) {
    const env: NodeJS.ProcessEnv = { ...process.env };
    delete env['GITHUB_BASE_REF'];
    if (baseRef !== undefined) env['GITHUB_BASE_REF'] = baseRef;
    return spawnSync(process.execPath, ['--import', 'tsx', join(ROOT, script), '--root', root], {
      cwd: ROOT,
      env,
      encoding: 'utf8',
    });
  }

  it('verify-silent-catch는 PR CI에서 GITHUB_BASE_REF 브랜치와 비교한다', () => {
    const swallow = '.catch(() => undefined)';
    setup((count) => {
      write('packages/conductor/src/a.ts', `p${swallow};\n`.repeat(count));
      write(
        'scripts/silent-catch-allowlist.json',
        JSON.stringify([{ file: 'packages/conductor/src/a.ts', count, reason: 'x' }]),
      );
    });

    const pr = runEntry('scripts/verify-silent-catch.ts', 'feat');
    expect(pr.status).toBe(1);
    expect(pr.stderr).toContain('origin/feat 기준(1개)보다 많다');

    expect(runEntry('scripts/verify-silent-catch.ts').status).toBe(0);
  });

  it('verify-design-tokens는 PR CI에서 GITHUB_BASE_REF 브랜치와 비교한다', () => {
    setup((count) => {
      write('packages/viewer/src/a.ts', "export const a = 'color: #123456';\n".repeat(count));
      write(
        'scripts/design-tokens-allowlist.json',
        JSON.stringify([
          { file: 'packages/viewer/src/a.ts', value: '#123456', count, reason: 'pending' },
        ]),
      );
    });

    const pr = runEntry('scripts/verify-design-tokens.ts', 'feat');
    expect(pr.status).toBe(1);
    expect(pr.stderr).toContain('origin/feat 기준(1개)보다 많다');

    expect(runEntry('scripts/verify-design-tokens.ts').status).toBe(0);
  });
});
