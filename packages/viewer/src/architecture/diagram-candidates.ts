import { execFileSync } from 'node:child_process';

/**
 * 그림 후보 추천. 최근 커밋이 건드린 파일을 구조 추출기의 sources에 맞대어 먼저 거르고 걸린 추출기만
 * 그 커밋과 첫 부모를 실제로 비교해 구조 변경 수를 센다. 변경이 0이면 근거에서 빼고 변경 수가 많은 순으로 낸다.
 * viewer는 code-graph를 부르지 못하므로 추출기는 DiagramSource로, 비교는 apps가 넘긴 measure 함수로 받는다.
 * 버전 범프와 체인지로그만 고친 릴리스 커밋은 매니페스트 추출기를 늘 걸리게 하므로 재지 않고 뺀다
 */

export const DEFAULT_CANDIDATE_COMMITS = 50;
export const DEFAULT_CANDIDATE_LIMIT = 8;
/** 파일 하나의 diff가 이보다 크면 버전만 바뀌었는지 보지 않는다 */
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
  /**
   * 버전만 바뀐 파일이면 true. 매니페스트는 바뀐 줄이 전부 version 줄일 때,
   * 다른 파일은 버전 숫자를 빼면 지운 줄과 더한 줄이 같을 때(`pkg@1.2.0` 핀 갱신)다
   */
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
  /** 이 커밋이 이 추출기 구조를 바꾼 수. 릴리스 커밋과 못 잰 커밋에는 없다 */
  changes?: number;
}

export interface DiagramCandidate {
  id: string;
  family: string;
  description?: string;
  /** 근거 커밋들의 구조 변경 수 합. 순위의 첫 기준 */
  changeCount: number;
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
  /** sources에 걸렸지만 비교할 부모가 없거나 비교가 실패해 못 잰 커밋 */
  unmeasuredCommits: CandidateEvidence[];
}

/**
 * 커밋 하나를 첫 부모와 비교해 추출기별 구조 변경 수를 돌려준다. ids는 sources에 걸린 추출기다.
 * 부모가 없거나 비교하지 못하면 undefined
 */
export type MeasureCommitChanges = (
  commit: CandidateCommit,
  extractorIds: string[],
) => Promise<Record<string, number> | undefined>;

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
const SEMVER = /\d+\.\d+\.\d+(?:-[\w.]+)?/g;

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
 * 릴리스 커밋인지 본다. 버전만 바뀐 파일로만 이뤄졌고 그중 매니페스트가 있으면 제목과 무관하게 릴리스다
 * (설정 파일의 `pkg@1.2.0` 핀을 같이 올리는 범프 커밋). 아니면 파일이 전부 매니페스트나 잠금 파일,
 * 체인지로그여야 하고 그중 체인지로그만 고쳤거나, 매니페스트가 전부 버전 줄만 바뀌었거나, 제목이 릴리스 꼴이어야 한다.
 * 잠금 파일만 바뀐 커밋과 매니페스트 없이 다른 파일의 버전 핀만 바꾼 커밋은 의존성 갱신이라 릴리스로 안 본다
 */
export function isReleaseCommit(commit: CandidateCommit): boolean {
  if (commit.files.length === 0) return false;
  const manifests = commit.files.filter((f) => isManifest(f.path));
  if (commit.files.every((f) => f.versionOnly) && manifests.length > 0) return true;
  const changelogs = commit.files.filter((f) => isChangelog(f.path));
  const locks = commit.files.filter((f) => LOCKFILE_NAMES.has(baseName(f.path)));
  if (manifests.length + changelogs.length + locks.length !== commit.files.length) return false;
  if (changelogs.length === commit.files.length) return true;
  if (manifests.length === 0) return false;
  if (manifests.every((f) => f.versionOnly)) return true;
  return RELEASE_SUBJECT.test(commit.subject.trim());
}

function evidence(commit: CandidateCommit, files: string[], changes?: number): CandidateEvidence {
  return {
    sha: commit.sha,
    subject: commit.subject,
    files: files.slice(0, SAMPLE_FILES),
    ...(changes === undefined ? {} : { changes }),
  };
}

export async function recommendDiagramCandidates(
  commits: readonly CandidateCommit[],
  sources: readonly DiagramSource[],
  measure: MeasureCommitChanges,
  opts: { limit?: number } = {},
): Promise<DiagramCandidatesResult> {
  const releaseCommitsSkipped: CandidateEvidence[] = [];
  const unmeasuredCommits: CandidateEvidence[] = [];
  const bySource = new Map<
    string,
    { commits: CandidateEvidence[]; files: Set<string>; changes: number }
  >();
  for (const commit of commits) {
    const paths = commit.files.map((f) => f.path);
    if (isReleaseCommit(commit)) {
      releaseCommitsSkipped.push(evidence(commit, paths));
      continue;
    }
    const hits = new Map<string, string[]>();
    for (const source of sources) {
      const hit = paths.filter((p) => source.matches(p));
      if (hit.length > 0) hits.set(source.id, hit);
    }
    if (hits.size === 0) continue;
    const counts = await measure(commit, [...hits.keys()]);
    if (!counts) {
      unmeasuredCommits.push(evidence(commit, paths));
      continue;
    }
    for (const [id, hit] of hits) {
      const changes = counts[id] ?? 0;
      if (changes <= 0) continue;
      let entry = bySource.get(id);
      if (!entry) {
        entry = { commits: [], files: new Set(), changes: 0 };
        bySource.set(id, entry);
      }
      entry.commits.push(evidence(commit, hit, changes));
      entry.changes += changes;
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
      changeCount: entry.changes,
      commitCount: entry.commits.length,
      fileCount: entry.files.size,
      commits: entry.commits,
    });
  }
  candidates.sort(
    (a, b) =>
      b.changeCount - a.changeCount ||
      b.commitCount - a.commitCount ||
      b.fileCount - a.fileCount ||
      (a.id < b.id ? -1 : Number(a.id > b.id)),
  );
  return {
    candidates: candidates.slice(0, Math.max(1, opts.limit ?? DEFAULT_CANDIDATE_LIMIT)),
    scannedCommits: commits.length,
    releaseCommitsSkipped,
    unmeasuredCommits,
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

/** 커밋 diff를 파일별 바뀐 줄(+/- 접두어 포함)로 나눈다 */
function changedLinesByFile(repoRoot: string, sha: string): Map<string, string[]> | undefined {
  let diff: string;
  try {
    diff = git(repoRoot, ['show', '-U0', '--format=', '--no-renames', '--no-color', sha]);
  } catch {
    return undefined;
  }
  const byFile = new Map<string, string[]>();
  let current: string[] | undefined;
  for (const line of diff.split('\n')) {
    const header = /^diff --git a\/.+ b\/(.+)$/.exec(line);
    if (header) {
      current = [];
      byFile.set(header[1]!, current);
      continue;
    }
    if (!current || /^(?:\+\+\+|---) /.test(line)) continue;
    if (line.startsWith('+') || line.startsWith('-')) current.push(line);
  }
  return byFile;
}

function sameAfterVersionMask(lines: string[]): boolean {
  const mask = (l: string) => l.slice(1).replace(SEMVER, '<v>');
  const removed = lines
    .filter((l) => l.startsWith('-'))
    .map(mask)
    .sort();
  const added = lines
    .filter((l) => l.startsWith('+'))
    .map(mask)
    .sort();
  return removed.length > 0 && removed.join('\n') === added.join('\n');
}

function versionOnlyLines(path: string, lines: string[]): boolean {
  if (lines.length === 0) return false;
  if (isManifest(path)) return lines.every((l) => VERSION_LINE.test(l.slice(1)));
  return sameAfterVersionMask(lines);
}

/** 버전만 바뀌었을 수 있는 커밋. 파일마다 diff가 작고 지운 줄과 더한 줄 수가 같다 */
function mayBeVersionOnly(commit: CandidateCommit): boolean {
  const allReleaseFiles = commit.files.every(
    (f) => isManifest(f.path) || isChangelog(f.path) || LOCKFILE_NAMES.has(baseName(f.path)),
  );
  if (allReleaseFiles) return true;
  return commit.files.every(
    (f) => f.added === f.deleted && f.added + f.deleted <= VERSION_ONLY_MAX_LINES,
  );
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
    if (commit.files.length === 0 || !mayBeVersionOnly(commit)) continue;
    const lines = changedLinesByFile(repoRoot, commit.sha);
    if (!lines) continue;
    for (const f of commit.files) {
      if (isChangelog(f.path) || LOCKFILE_NAMES.has(baseName(f.path))) continue;
      if (f.added + f.deleted > VERSION_ONLY_MAX_LINES) continue;
      f.versionOnly = versionOnlyLines(f.path, lines.get(f.path) ?? []);
    }
  }
  return commits;
}
