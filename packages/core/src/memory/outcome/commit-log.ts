import { GIT_OFFLINE_ENV, GIT_READ_CONFIG, runGitAsync } from '../../utils/git.js';

const LOG_FORMAT = '%x01%H%x00%P%x00%at%x00%ct%x00%B%x00';
const COMMIT_MARK = '\x01';
const COMMIT_SHA = /^[0-9a-f]{40,64}$/;

export const MS_PER_SEC = 1_000;

/** 레포에서 읽은 값을 git 인자로 넘기기 전에 본다. 줄표로 시작하는 값은 옵션으로 읽힌다 */
export function isCommitSha(value: string | null | undefined): value is string {
  return COMMIT_SHA.test(value ?? '');
}

/** 레포 하나에 git 읽기 명령을 보낸다 */
export interface GitReader {
  run(args: readonly string[]): Promise<string>;
  /** git이 0이 아닌 코드로 끝나면 null. 중단됐거나 git을 못 띄웠으면 던진다 */
  tryRun(args: readonly string[]): Promise<string | null>;
}

export function gitReader(repoRoot: string, signal?: AbortSignal): GitReader {
  const run = (args: readonly string[]): Promise<string> =>
    runGitAsync(repoRoot, args, {
      // 서명 확인은 커밋마다 gpg를 띄우고 diff.relative는 하위 폴더 밖의 파일을 뺀다
      config: { ...GIT_READ_CONFIG, 'log.showSignature': 'false', 'diff.relative': 'false' },
      env: { ...process.env, ...GIT_OFFLINE_ENV },
      ...(signal ? { signal } : {}),
    });
  return {
    run,
    async tryRun(args) {
      try {
        return await run(args);
      } catch (e) {
        if (typeof (e as { code?: unknown }).code === 'number') return null;
        throw e;
      }
    },
  };
}

export interface DefaultBranch {
  /** `refs/remotes/origin/main`이나 `refs/heads/main` 꼴 */
  ref: string;
  tip: string;
}

/** 원격의 기본 브랜치. 없으면 로컬 main, master 순이다. fetch는 하지 않는다 */
export async function resolveDefaultBranch(git: GitReader): Promise<DefaultBranch | null> {
  const remote = await git.tryRun(['symbolic-ref', '-q', 'refs/remotes/origin/HEAD']);
  for (const ref of [remote?.trim(), 'refs/heads/main', 'refs/heads/master']) {
    if (!ref) continue;
    const tip = await git.tryRun(['rev-parse', '--verify', '-q', `${ref}^{commit}`]);
    if (tip) return { ref, tip: tip.trim() };
  }
  return null;
}

export interface LoggedCommit {
  sha: string;
  parents: string[];
  authoredAt: number;
  committedAt: number;
  message: string;
  /** 레포 상대 경로. 머지 커밋은 비어 있다 */
  files: string[];
}

/** 커밋이 기본 브랜치에 들어온 자리 */
export interface Landing {
  /** 첫 부모 줄에서 그 커밋을 처음 담은 커밋 */
  sha: string;
  at: number;
  /** 첫 부모 줄에서의 순서. 클수록 나중이다 */
  order: number;
}

/** 기본 브랜치에서 읽은 커밋 구간 */
export class CommitLog {
  private readonly landings = new Map<string, Landing>();

  constructor(
    readonly tip: string,
    /** 이 커밋과 그 조상은 구간에 없다. null이면 이력 전체다 */
    readonly base: string | null,
    readonly commits: ReadonlyMap<string, LoggedCommit>,
  ) {
    this.land();
  }

  landingOf(sha: string): Landing | undefined {
    return this.landings.get(sha);
  }

  /** 커밋이 바꾼 파일. 기본 브랜치에 들어온 머지 커밋이면 함께 들어온 커밋들의 파일이다 */
  filesOf(sha: string): string[] {
    const commit = this.commits.get(sha);
    if (!commit) return [];
    if (!isMerge(commit) || this.landingOf(sha)?.sha !== sha) return commit.files;
    const landed = [...this.commits.values()].filter((c) => this.landingOf(c.sha)?.sha === sha);
    return [...new Set(landed.flatMap((c) => c.files))];
  }

  // 첫 부모 줄을 오래된 것부터 밟으며 아직 자리가 없는 조상에 그 커밋을 적는다
  private land(): void {
    const mainline: LoggedCommit[] = [];
    for (let c = this.commits.get(this.tip); c; c = this.commits.get(c.parents[0] ?? '')) {
      mainline.push(c);
    }
    mainline.reverse().forEach((merge, order) => {
      const landing: Landing = { sha: merge.sha, at: merge.committedAt, order };
      const pending = [merge.sha];
      for (let sha = pending.pop(); sha !== undefined; sha = pending.pop()) {
        const commit = this.commits.get(sha);
        if (!commit || this.landings.has(sha)) continue;
        this.landings.set(sha, landing);
        pending.push(...commit.parents);
      }
    });
  }
}

export function isMerge(commit: LoggedCommit): boolean {
  return commit.parents.length > 1;
}

/** `base` 뒤로 `tip`까지의 커밋을 읽는다. `base`가 null이면 이력 전체다 */
export async function readCommitLog(
  git: GitReader,
  tip: string,
  base: string | null,
): Promise<CommitLog> {
  if (base === tip) return new CommitLog(tip, base, new Map());
  const out = await git.run([
    'log',
    '-z',
    // 시각이 뒤섞여도 조상이 자손보다 뒤에 나온다
    '--topo-order',
    '--encoding=UTF-8',
    '--name-only',
    // 이름을 바꾼 파일은 옛 이름과 새 이름이 다 나오게 한다
    '--no-renames',
    `--format=${LOG_FORMAT}`,
    tip,
    ...(base ? [`^${base}`] : []),
    '--',
  ]);
  return new CommitLog(tip, base, parseLog(out));
}

/** 커밋 하나가 시작되는 칸이면 그 커밋의 sha */
function startedCommit(field: string): string | null {
  if (!field.startsWith(COMMIT_MARK)) return null;
  const sha = field.slice(COMMIT_MARK.length);
  return isCommitSha(sha) ? sha : null;
}

function parseLog(out: string): Map<string, LoggedCommit> {
  const commits = new Map<string, LoggedCommit>();
  const fields = out.split('\0');
  let i = 0;
  while (i < fields.length) {
    const sha = startedCommit(fields[i]!);
    if (!sha) {
      i++;
      continue;
    }
    const [parents = '', authored, committed, message = ''] = fields.slice(i + 1, i + 5);
    i += 5;
    const files: string[] = [];
    for (; i < fields.length && !startedCommit(fields[i]!); i++) {
      // git은 메시지와 파일 목록 사이에 줄바꿈을 하나 넣는다
      const file = files.length === 0 ? fields[i]!.replace(/^\n/, '') : fields[i]!;
      if (file) files.push(file);
    }
    commits.set(sha, {
      sha,
      parents: parents.split(' ').filter(Boolean),
      authoredAt: Number(authored) * MS_PER_SEC,
      committedAt: Number(committed) * MS_PER_SEC,
      message,
      files,
    });
  }
  return commits;
}
