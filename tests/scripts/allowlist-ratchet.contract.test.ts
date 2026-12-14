import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  type RatchetSpec,
  findBaselineTotalProblems,
} from '../../scripts/lib/allowlist-ratchet.js';

const LIST = 'allow.json';
const SPEC: RatchetSpec = {
  subject: () => '빈 catch가',
  unlisted: (file, _key, count) => `${file}: 허용 목록에 없는 빈 catch ${count}개`,
};

describe('findBaselineTotalProblems', () => {
  let root = '';
  afterEach(() => {
    if (root) rmSync(root, { recursive: true, force: true });
  });

  const git = (args: string[]) => execFileSync('git', ['-C', root, ...args], { stdio: 'pipe' });

  function setup(withList: boolean) {
    root = mkdtempSync(join(tmpdir(), 'ratchet-baseline-'));
    git(['init', '-q', '-b', 'main']);
    git(['config', 'user.email', 't@example.com']);
    git(['config', 'user.name', 't']);
    writeFileSync(join(root, 'README'), 'x\n');
    if (withList) {
      writeFileSync(join(root, LIST), JSON.stringify([{ file: 'a.ts', count: 1, reason: 'x' }]));
    }
    git(['add', '.']);
    git(['commit', '-q', '-m', 'base']);
    git(['update-ref', 'refs/remotes/origin/main', 'HEAD']);
  }

  const check = (ref: string, total: number) =>
    findBaselineTotalProblems(SPEC, { root, ref, path: LIST, label: '빈 catch 허용', total });

  it('기준 ref에 목록 파일이 없으면 비교하지 않는다', () => {
    setup(false);
    expect(check('origin/main', 5)).toEqual([]);
  });

  it('기준 ref를 못 읽으면 그 이유를 문제로 돌려준다', () => {
    setup(true);
    const problems = check('origin/nope', 1);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('origin/nope가 없다');
  });

  it('합계가 기준보다 많을 때만 문제다', () => {
    setup(true);
    expect(check('origin/main', 1)).toEqual([]);
    const problems = check('origin/main', 2);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('origin/main 기준(1개)보다 많다');
  });
});
