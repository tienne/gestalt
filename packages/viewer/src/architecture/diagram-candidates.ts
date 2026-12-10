import { execFileSync } from 'node:child_process';

/**
 * 그림 후보 추천. 최근 커밋이 건드린 파일을 구조 추출기의 sources에 맞대어 "요즘 바뀌는 구조"를 고른다.
 * viewer는 code-graph를 부르지 못하므로 추출기는 DiagramSource로 받고 경로 판정은 apps가 넘긴 함수로 한다.
 * 버전 범프와 체인지로그만 고친 릴리스 커밋은 매니페스트 추출기를 늘 걸리게 하므로 근거에서 뺀다
 */

export const DEFAULT_CANDIDATE_COMMITS = 50;
export const DEFAULT_CANDIDATE_LIMIT = 8;
/** 매니페스트 diff가 이보다 크면 버전 줄만 바뀌었는지 보지 않는다 */
const VERSION_ONLY_MAX_LINES = 6;
const SAMPLE_FILES = 5;
const GIT_MAX_BUFFER = 64 * 1024 * 1024;

export interface DiagramSource {
  id: string;
  family: string;
  description?: string;
  /** 레포 루트 기준 경로가 이 추출기의 sources에 걸리면 true */
  matches(path: string): boolean;
}

export interface CandidateCommitFile {
  path: string;
  added: number;
  deleted: number;
  /** 매니페스트 파일이고 바뀐 줄이 전부 version 줄이면 true */
  versionOnly?: boolean;
}

export interface CandidateCommit {
  sha: string;
  subject: string;
  files: CandidateCommitFile[];
}

export interface CandidateEvidence {
  sha: string;
  subject: string;
  /** 이 추출기 sources에 걸린 파일 중 앞쪽 몇 개 */
  files: string[];
}

export interface DiagramCandidate {
  id: string;
  family: string;
  description?: string;
  /** 근거 커밋 수 */
  commitCount: number;
  /** 근거 커밋에서 걸린 파일 수(중복 제거) */
  fileCount: number;
  /** 최근 커밋부터 */
  commits: CandidateEvidence[];
}

export interface DiagramCandidatesResult {
  candidates: DiagramCandidate[];
  scannedCommits: number;
  /** 릴리스 커밋이라 근거에서 뺀 커밋 */
  releaseCommitsSkipped: CandidateEvidence[];
}

const MANIFEST_NAMES = new Set([
  'package.json',
  'plugin.json',
  'marketplace.json',
  'manifest.json',
  'Cargo.toml',
  'pyproject.toml',
  'setup.cfg',
  'pom.xml',
  'build.gradle',
  'build.gradle.kts',
  'gradle.properties',
  'Chart.yaml',
  'VERSION',
  'version.txt',
  '.version',
]);

const LOCKFILE_NAMES = new Set([
  'pnpm-lock.yaml',
  'package-lock.json',
  'yarn.lock',
  'Cargo.lock',
  'poetry.lock',
  'uv.lock',
]);

const CHANGELOG_NAME = /^(?:changelog|changes|history|release[-_ ]?notes)(?:\.[a-z]+)?$/i;
const CHANGELOG_DIR = /(?:^|\/)(?:changelog\.d|\.changeset)\//i;
const RELEASE_SUBJECT =
  /^(?:chore\(release\)|chore: release|release\b|bump version|version bump|v?\d+\.\d+\.\d+(?:[-+][\w.]+)?$)/i;
const VERSION_LINE =
  /^\s*(?:"version"\s*:|version\s*[:=]|<version>|appVersion\s*:|\d+\.\d+\.\d+\s*$)/i;

function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

function isManifest(path: string): boolean {
  return MANIFEST_NAMES.has(baseName(path));
}

function isChangelog(path: string): boolean {
  return CHANGELOG_NAME.test(baseName(path)) || CHANGELOG_DIR.test(path);
}

/**
 * 릴리스 커밋인지 본다. 파일이 전부 매니페스트나 잠금 파일, 체인지로그여야 하고 그중
 * 체인지로그만 고쳤거나, 매니페스트가 전부 버전 줄만 바뀌었거나, 제목이 릴리스 꼴이어야 한다.
 * 잠금 파일만 바뀐 커밋은 의존성 갱신이라 릴리스로 안 본다
 */
export function isReleaseCommit(commit: CandidateCommit): boolean {
  if (commit.files.length === 0) return false;
  const manifests = commit.files.filter((f) => isManifest(f.path));
  const changelogs = commit.files.filter((f) => isChangelog(f.path));
  const locks = commit.files.filter((f) => LOCKFILE_NAMES.has(baseName(f.path)));
  if (manifests.length + changelogs.length + locks.length !== commit.files.length) return false;
  if (changelogs.length === commit.files.length) return true;
  if (manifests.length === 0) return false;
  if (manifests.every((f) => f.versionOnly)) return true;
  return RELEASE_SUBJECT.test(commit.subject.trim());
}

export function recommendDiagramCandidates(
  commits: readonly CandidateCommit[],
  sources: readonly DiagramSource[],
  opts: { limit?: number } = {},
): DiagramCandidatesResult {
  const releaseCommitsSkipped: CandidateEvidence[] = [];
  const bySource = new Map<string, { commits: CandidateEvidence[]; files: Set<string> }>();
  for (const commit of commits) {
    if (isReleaseCommit(commit)) {
      releaseCommitsSkipped.push({
        sha: commit.sha,
        subject: commit.subject,
        files: commit.files.slice(0, SAMPLE_FILES).map((f) => f.path),
      });
      continue;
    }
    for (const source of sources) {
      const hit = commit.files.map((f) => f.path).filter((p) => source.matches(p));
      if (hit.length === 0) continue;
      let entry = bySource.get(source.id);
      if (!entry) {
        entry = { commits: [], files: new Set() };
        bySource.set(source.id, entry);
      }
      entry.commits.push({
        sha: commit.sha,
        subject: commit.subject,
        files: hit.slice(0, SAMPLE_FILES),
      });
      for (const p of hit) entry.files.add(p);
    }
  }
  const candidates: DiagramCandidate[] = [];
  for (const source of sources) {
    const entry = bySource.get(source.id);
    if (!entry) continue;
    candidates.push({
      id: source.id,
      family: source.family,
      ...(source.description ? { description: source.description } : {}),
      commitCount: entry.commits.length,
      fileCount: entry.files.size,
      commits: entry.commits,
    });
  }
  candidates.sort(
    (a, b) =>
      b.commitCount - a.commitCount ||
      b.fileCount - a.fileCount ||
      (a.id < b.id ? -1 : Number(a.id > b.id)),
  );
  return {
    candidates: candidates.slice(0, Math.max(1, opts.limit ?? DEFAULT_CANDIDATE_LIMIT)),
    scannedCommits: commits.length,
    releaseCommitsSkipped,
  };
}

function git(repoRoot: string, args: string[]): string {
  return execFileSync('git', ['-c', 'core.quotepath=false', ...args], {
    cwd: repoRoot,
    encoding: 'utf8',
    maxBuffer: GIT_MAX_BUFFER,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
}

function versionOnlyChange(repoRoot: string, sha: string, path: string): boolean {
  let diff: string;
  try {
    diff = git(repoRoot, ['show', '-U0', '--format=', '--no-renames', sha, '--', path]);
  } catch {
    return false;
  }
  const changed = diff
    .split('\n')
    .filter((l) => (l.startsWith('+') || l.startsWith('-')) && !/^(?:\+\+\+|---) /.test(l));
  return changed.length > 0 && changed.every((l) => VERSION_LINE.test(l.slice(1)));
}

/**
 * 최근 커밋을 최신부터 읽는다. 머지 커밋은 파일 목록이 비어 빼고 이름 바뀜은 지우기와 추가로 본다.
 * git 레포가 아니거나 커밋이 없으면 빈 배열이다
 */
export function readRecentCommits(
  repoRoot: string,
  opts: { limit?: number } = {},
): CandidateCommit[] {
  const limit = Math.max(1, opts.limit ?? DEFAULT_CANDIDATE_COMMITS);
  let out: string;
  try {
    out = git(repoRoot, [
      'log',
      `-n${limit}`,
      '--no-merges',
      '--no-renames',
      '--numstat',
      '--format=%x1e%H%x00%s',
    ]);
  } catch {
    return [];
  }
  const commits: CandidateCommit[] = [];
  for (const record of out.split('\x1e')) {
    if (!record.trim()) continue;
    const [head, ...rest] = record.split('\n');
    const [sha, subject] = (head ?? '').split('\x00');
    if (!sha) continue;
    const files: CandidateCommitFile[] = [];
    for (const line of rest) {
      const m = /^(-|\d+)\t(-|\d+)\t(.+)$/.exec(line);
      if (!m) continue;
      const added = m[1] === '-' ? 0 : Number(m[1]);
      const deleted = m[2] === '-' ? 0 : Number(m[2]);
      files.push({ path: m[3]!, added, deleted });
    }
    commits.push({ sha, subject: subject ?? '', files });
  }
  for (const commit of commits) {
    const allReleaseFiles = commit.files.every(
      (f) => isManifest(f.path) || isChangelog(f.path) || LOCKFILE_NAMES.has(baseName(f.path)),
    );
    if (!allReleaseFiles) continue;
    for (const f of commit.files) {
      if (!isManifest(f.path) || f.added + f.deleted > VERSION_ONLY_MAX_LINES) continue;
      f.versionOnly = versionOnlyChange(repoRoot, commit.sha, f.path);
    }
  }
  return commits;
}
