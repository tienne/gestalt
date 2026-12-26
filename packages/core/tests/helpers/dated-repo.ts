import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { runGit } from '#core/utils/git.js';
import type { ExecutionRecord } from '#core/memory/outcome/types.js';

const DAY_ZERO = Date.parse('2026-03-01T00:00:00Z');

/** 테스트 기준일에서 `n`일 뒤 */
export function day(n: number): Date {
  return new Date(DAY_ZERO + n * 24 * 60 * 60 * 1_000);
}

/** 커밋 시각을 직접 정하는 임시 레포. 기본 브랜치는 main이다 */
export class DatedRepo {
  readonly root = realpathSync(mkdtempSync(join(tmpdir(), 'gestalt-outcome-')));
  private revision = 0;

  constructor() {
    this.git(['init', '-q', '-b', 'main'], day(-1));
    // 제품 코드가 이 레포에서 직접 부르는 git도 신원을 찾아야 한다
    this.git(['config', 'user.name', 'test']);
    this.git(['config', 'user.email', 'test@example.com']);
  }

  /** 그 시각에 git을 부른다 */
  git(args: readonly string[], at: Date = day(0)): string {
    const date = at.toISOString();
    return runGit(this.root, args, {
      env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
    }).trim();
  }

  /** 파일마다 새 내용을 써서 커밋하고 sha를 돌려준다 */
  commit(at: Date, message: string, files: readonly string[]): string {
    this.revision++;
    for (const file of files) {
      mkdirSync(dirname(join(this.root, file)), { recursive: true });
      writeFileSync(join(this.root, file), `${file} ${this.revision}\n`);
    }
    this.git(['add', '--', ...files], at);
    this.git(['commit', '-q', '-m', message], at);
    return this.head();
  }

  /** `branch`의 커밋을 머지 커밋으로 main에 넣고 그 sha를 돌려준다 */
  merge(at: Date, branch: string, message = `Merge ${branch}`): string {
    this.git(['checkout', '-q', 'main'], at);
    this.git(['merge', '-q', '--no-ff', '-m', message, branch], at);
    return this.head();
  }

  /** `branch`를 커밋 하나로 합쳐 main에 넣고 그 sha를 돌려준다 */
  squash(at: Date, branch: string, message: string): string {
    this.git(['checkout', '-q', 'main'], at);
    this.git(['merge', '-q', '--squash', branch], at);
    this.git(['commit', '-q', '-m', message], at);
    return this.head();
  }

  head(): string {
    return this.git(['rev-parse', 'HEAD']);
  }

  cleanup(): void {
    rmSync(this.root, { recursive: true, force: true });
  }
}

export function executionRecord(over: Partial<ExecutionRecord> = {}): ExecutionRecord {
  return {
    executeSessionId: 'exec-a',
    specId: 'spec-a',
    goal: '목표',
    resolutionScore: 0.9,
    startedAt: day(1).toISOString(),
    status: 'evaluated',
    evolveGenerations: 0,
    firstScore: 0.8,
    finalScore: 0.9,
    goalAlignment: 0.9,
    terminationReason: null,
    completedTaskCount: 1,
    failedTaskCount: 0,
    worktreePath: '/repo',
    branch: 'feature',
    baselineHead: null,
    files: [],
    fileCount: 0,
    snapshotAt: day(2).toISOString(),
    ...over,
  };
}
