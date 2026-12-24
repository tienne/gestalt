import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type {
  ACVerification,
  AcCheckRun,
  AcceptanceCriterion,
  EvidenceCheck,
  EvidenceFailure,
  EvidenceFailureReason,
  EvidenceItem,
  ExecuteSession,
  Spec,
} from '#core/core/types.js';
import { findAc } from '#core/core/ac-refs.js';
import { PlanRepositoryError, errorMessage, type ExecuteError } from '#core/core/errors.js';
import { log } from '#core/core/log.js';
import { type Result, err, ok } from '#core/core/result.js';
import {
  checkLineExcerpt,
  findLineContaining,
  readSourceLines,
  resolveInsideRoot,
  type SourceFileCache,
} from '#core/core/source-location.js';
import { parseGitRemote } from '#core/utils/git-remote.js';
import { redactSecrets } from '#core/utils/redact-secrets.js';

/**
 * 호스트가 낸 근거를 실제 파일과 이미 돌린 명령의 기록에 대조한다.
 *
 * 파일만 읽고 명령은 돌리지 않는다. 읽은 내용은 결과에 싣지 않는다. 이 결과가 응답과 이벤트에 그대로 남아서
 * 경로와 줄 번호, 사유만 적는다.
 */

/** 한 맥락 평가에서 근거를 낼 수 있는 횟수. 마지막 제출의 틀린 근거는 돌려보내지 않고 그 AC를 내린다 */
export const MAX_EVIDENCE_ATTEMPTS = 2;

/** 짧은 excerpt는 닫는 괄호처럼 아무 데나 맞아서 근거가 안 된다 */
const MIN_EXCERPT_LENGTH = 8;

export interface CheckEvidenceInput {
  spec: Spec;
  verifications: readonly ACVerification[];
  /** 근거의 상대 경로를 풀 폴더 */
  repoRoot: string;
  /** 구조 평가 때 돌렸다고 보고한 명령 */
  structuralCommands: readonly { command: string; exitCode: number }[];
  /** 사람 판정까지 반영한 AC 검사 기록 */
  acCheckRuns: readonly AcCheckRun[];
}

export interface CheckEvidenceResult {
  /** 근거마다 check를 채운 사본. 줄이 밀린 code 근거는 line도 고쳤다 */
  verifications: ACVerification[];
  failures: EvidenceFailure[];
}

type Failed = { reason: EvidenceFailureReason; message: string };
type ItemCheck = { item: EvidenceItem; failure?: Failed };

interface CheckContext {
  repoRoot: string;
  files: SourceFileCache;
  /** 명령별로 보고된 종료 코드 */
  exitCodes: Map<string, Set<number>>;
}

export function checkEvidence(input: CheckEvidenceInput): CheckEvidenceResult {
  const ctx: CheckContext = {
    repoRoot: input.repoRoot,
    files: new Map(),
    exitCodes: collectExitCodes(input),
  };
  const checkedAcIds = new Set(
    input.acCheckRuns
      .filter((r) => r.result === 'passed' || r.result === 'failed')
      .map((r) => r.acId),
  );
  const failures: EvidenceFailure[] = [];

  const verifications = input.verifications.map((v) => {
    const ac = findAc(input.spec, v)?.ac;
    if (!ac || !v.satisfied) {
      return {
        ...v,
        evidence: v.evidence.map((item) => redactItem(withCheck(item, { status: 'unchecked' }))),
      };
    }
    const checked = v.evidence.map((item) => checkItem(item, ctx));
    checked.forEach(({ failure }, itemIndex) => {
      if (failure) failures.push({ acId: ac.id, itemIndex, ...failure });
    });
    if (needsLocation(ac, checkedAcIds) && !checked.some(isLocationClaim)) {
      failures.push({
        acId: ac.id,
        reason: 'no_location',
        message: '충족으로 적었는데 파일을 가리키는 code나 test 근거가 없다',
      });
    }
    return { ...v, evidence: checked.map((c) => redactItem(c.item)) };
  });
  return { verifications, failures };
}

/** 명령 검사 결과가 나온 AC는 위치를 안 따진다. 실패한 AC까지 따지면 고칠 근거가 없는데도 다시 내라고 돌려보내게 된다 */
function needsLocation(ac: AcceptanceCriterion, checkedAcIds: ReadonlySet<string>): boolean {
  if (ac.verifyBy === 'command') return !checkedAcIds.has(ac.id);
  return !(ac.verifyBy === 'manual' && ac.humanEye);
}

/** 옮겨 적은 줄이나 명령에 섞인 토큰이 평가 이벤트에 남지 않게 가린다. 대조가 끝난 사본에만 쓴다 */
function redactItem(item: EvidenceItem): EvidenceItem {
  switch (item.kind) {
    case 'code':
      return item.excerpt === undefined ? item : { ...item, excerpt: redactSecrets(item.excerpt) };
    case 'test':
      return { ...item, name: redactSecrets(item.name) };
    case 'command':
      return { ...item, command: redactSecrets(item.command) };
    case 'note':
      return { ...item, text: redactSecrets(item.text) };
  }
}

/**
 * 파일 위치를 댄 근거인지 본다. 틀린 위치도 센다. 그 항목의 실패로 이미 내려가서
 * 위치가 없다는 실패까지 겹치면 고칠 곳이 둘인 것처럼 읽힌다
 */
function isLocationClaim({ item }: ItemCheck): boolean {
  if (item.kind !== 'code' && item.kind !== 'test') return false;
  return item.check?.status !== 'unchecked';
}

function withCheck(item: EvidenceItem, check: EvidenceCheck): EvidenceItem {
  return { ...item, check };
}

function fail(item: EvidenceItem, reason: EvidenceFailureReason, message: string): ItemCheck {
  return { item: withCheck(item, { status: 'failed', reason }), failure: { reason, message } };
}

function checkItem(item: EvidenceItem, ctx: CheckContext): ItemCheck {
  switch (item.kind) {
    case 'code':
      return checkCode(item, ctx);
    case 'test':
      return checkTest(item, ctx);
    case 'command':
      return checkCommand(item, ctx);
    case 'note':
      return { item: withCheck(item, { status: 'unchecked' }) };
  }
}

function readEvidenceFile(
  file: string,
  { repoRoot, files }: CheckContext,
): { lines: string[] } | { failure: Failed } {
  const resolved = resolveInsideRoot(repoRoot, file);
  if (!resolved.ok) {
    return resolved.reason === 'absolute'
      ? {
          failure: {
            reason: 'absolute_path',
            message: '절대 경로다. 레포 기준 상대 경로로 적어야 한다',
          },
        }
      : { failure: { reason: 'outside_root', message: '레포 밖을 가리키는 경로다' } };
  }
  const lines = readSourceLines(resolved.abs, files);
  return lines
    ? { lines }
    : {
        failure: {
          reason: 'missing_file',
          message: `${file}: 파일이 없거나 너무 커서 읽지 못했다`,
        },
      };
}

function checkCode(item: Extract<EvidenceItem, { kind: 'code' }>, ctx: CheckContext): ItemCheck {
  const read = readEvidenceFile(item.file, ctx);
  if ('failure' in read) return fail(item, read.failure.reason, read.failure.message);

  const at = `${item.file}:${item.line}`;
  const excerpt = (item.excerpt ?? '').trim();
  if (excerpt === '') return fail(item, 'no_excerpt', `${at}: 그 줄에서 옮긴 excerpt가 없다`);
  if (excerpt.split('\n')[0]!.trim().length < MIN_EXCERPT_LENGTH) {
    return fail(item, 'short_excerpt', `${at}: excerpt 첫 줄이 ${MIN_EXCERPT_LENGTH}자보다 짧다`);
  }

  if (!Number.isInteger(item.line) || item.line < 1) {
    return fail(item, 'line_out_of_range', `${at}: line은 1 이상의 정수여야 한다`);
  }

  const found = checkLineExcerpt(read.lines, item.line, item.excerpt, { searchPastEnd: true });
  switch (found.status) {
    case 'match':
      return { item: withCheck(item, { status: 'verified' }) };
    case 'moved':
      return {
        item: {
          ...item,
          line: found.candidates[0]!,
          check: {
            status: 'relocated',
            originalLine: item.line,
            candidates: found.candidates,
          },
        },
      };
    case 'out_of_range':
      return fail(
        item,
        'line_out_of_range',
        `${at}: 파일은 ${found.lineCount}줄이고 끝 근처에도 excerpt가 없다`,
      );
    default:
      return fail(item, 'excerpt_mismatch', `${at}: 그 줄과 근처 줄이 excerpt와 다르다`);
  }
}

function checkTest(item: Extract<EvidenceItem, { kind: 'test' }>, ctx: CheckContext): ItemCheck {
  if (!item.file) return { item: withCheck(item, { status: 'unchecked' }) };
  const read = readEvidenceFile(item.file, ctx);
  if ('failure' in read) return fail(item, read.failure.reason, read.failure.message);
  const line = findLineContaining(read.lines, item.name.trim());
  return line === undefined
    ? fail(item, 'test_name_not_found', `${item.file}: 적은 테스트 이름이 파일에 없다`)
    : { item: withCheck(item, { status: 'verified', line }) };
}

function collectExitCodes({
  structuralCommands,
  acCheckRuns,
}: CheckEvidenceInput): Map<string, Set<number>> {
  const exitCodes = new Map<string, Set<number>>();
  const add = (command: string, exitCode: number | undefined) => {
    const key = command.trim();
    // 옛 구조 평가 이벤트는 명령을 빈 문자열로 되살린다
    if (key === '' || exitCode === undefined) return;
    exitCodes.set(key, (exitCodes.get(key) ?? new Set()).add(exitCode));
  };
  for (const c of structuralCommands) add(c.command, c.exitCode);
  for (const r of acCheckRuns) add(r.run, r.exitCode);
  return exitCodes;
}

function checkCommand(
  item: Extract<EvidenceItem, { kind: 'command' }>,
  { exitCodes }: CheckContext,
): ItemCheck {
  const command = item.command.trim();
  // 다른 프로세스가 되살린 세션에는 토큰을 가린 명령만 남아 있어 원문으로 못 찾으면 가린 값으로 한 번 더 찾는다
  const reported = exitCodes.get(command) ?? exitCodes.get(redactSecrets(command));
  if (!reported) {
    return fail(item, 'command_not_run', '이번 평가에서 돌렸다고 보고한 명령에 없다');
  }
  if (!reported.has(item.exitCode)) {
    return fail(
      item,
      'exit_code_mismatch',
      `종료 코드를 ${item.exitCode}로 적었는데 보고된 값은 ${[...reported].join(', ')}이다`,
    );
  }
  return { item: withCheck(item, { status: 'supported' }) };
}

function enclosingRepoRoot(start: string): string {
  for (let dir = resolve(start); ; dir = dirname(dir)) {
    if (existsSync(join(dir, '.git'))) return dir;
    if (dirname(dir) === dir) return start;
  }
}

/** 워크트리끼리 같이 쓰는 .git 폴더. 근거를 확인할 때는 명령을 안 돌리려고 git 대신 파일로 읽는다 */
function sharedGitDir(dir: string): string | undefined {
  const root = enclosingRepoRoot(dir);
  const dotGit = join(root, '.git');
  if (!existsSync(dotGit)) return undefined;
  try {
    if (statSync(dotGit).isDirectory()) return realpathSync(dotGit);
    const pointer = readFileSync(dotGit, 'utf8').replace(/^gitdir:\s*/, '');
    const gitDir = resolve(root, pointer.trim());
    const common = join(gitDir, 'commondir');
    if (!existsSync(common)) return realpathSync(gitDir);
    return realpathSync(resolve(gitDir, readFileSync(common, 'utf8').trim()));
  } catch (e) {
    log(`[evaluate] failed to read the git directory of ${root}: ${errorMessage(e)}`);
    return undefined;
  }
}

/**
 * .git이 그 폴더에 바로 있고 읽히는 체크아웃인지. 지워졌거나 .git이 없는 폴더는 상위 레포로 올라가지 않게,
 * .git이 읽히지 않는 폴더는 기준이나 후보가 되지 않게 거른다
 */
function isCheckout(dir?: string): dir is string {
  return !!dir && existsSync(join(dir, '.git')) && sharedGitDir(dir) !== undefined;
}

/** 비교에만 쓰는 origin. 주소에 토큰이 들어 있을 수 있어 사용자 정보를 떼고 로그와 오류에도 싣지 않는다 */
interface Origin {
  host: string;
  path: string;
  /** `git@github-work:owner/name`처럼 점 없는 SSH 호스트. 실제 호스트는 ssh를 돌려야 알 수 있다 */
  alias: boolean;
}

const GITHUB = 'github.com';
const DEFAULT_PORTS = new Set(['22', '80', '443']);

/** include와 insteadOf, 워크트리별 config는 풀지 않는다 */
function readOriginUrl(gitDir: string): string | undefined {
  let config: string;
  try {
    config = readFileSync(join(gitDir, 'config'), 'utf8');
  } catch (e) {
    log(`[evaluate] failed to read the git config in ${gitDir}: ${errorMessage(e)}`);
    return undefined;
  }
  let inOrigin = false;
  for (const line of config.split('\n')) {
    const section = /^\s*\[\s*([\w.-]+)(?:\s+"([^"]*)")?\s*\]/.exec(line);
    if (section) inOrigin = section[1]!.toLowerCase() === 'remote' && section[2] === 'origin';
    const entry = section ? line.slice(section[0].length) : line;
    const url = inOrigin && /^\s*url\s*=\s*(?:"([^"]*)"|([^#;]*))/i.exec(entry);
    if (url) return (url[1] ?? url[2]!).trim();
  }
  return undefined;
}

function originOf(dir: string): Origin | undefined {
  const gitDir = sharedGitDir(dir);
  const remote = parseGitRemote((gitDir && readOriginUrl(gitDir)) ?? '');
  if (!remote?.path) return undefined;
  // 상대 경로 원격은 레포마다 가리키는 곳이 달라 글자가 같아도 같은 레포가 아니다
  if (remote.form === 'path' && remote.host) return undefined;
  const name = remote.host.slice(remote.host.lastIndexOf('@') + 1).toLowerCase();
  const host = name === `www.${GITHUB}` ? GITHUB : name;
  const port = remote.port && !DEFAULT_PORTS.has(remote.port) ? `:${remote.port}` : '';
  const ssh = remote.form === 'scp' || !!remote.scheme?.endsWith('ssh');
  return { host: host + port, path: remote.path, alias: ssh && !!host && !host.includes('.') };
}

function sameOrigin(a?: Origin, b?: Origin): boolean {
  if (!a || !b) return false;
  if (a.host !== GITHUB && b.host !== GITHUB) return a.host === b.host && a.path === b.path;
  const onGithub = [a, b].every((o) => o.host === GITHUB || o.alias);
  return onGithub && a.path.toLowerCase() === b.path.toLowerCase();
}

/** 워크트리면 공용 .git이 같고 따로 클론했으면 origin이 같다. origin을 못 읽으면 다른 레포로 본다 */
function sameRepository(dir: string, reference: string): boolean {
  const gitDir = sharedGitDir(dir);
  if (!gitDir) return false;
  return gitDir === sharedGitDir(reference) || sameOrigin(originOf(dir), originOf(reference));
}

/**
 * 근거의 상대 경로를 풀 레포 루트. 하위 폴더에서 불러도 형제 패키지의 파일을 읽을 수 있게 최상위로 올린다.
 * 계획은 메인 체크아웃에서 세우고 구현은 워크트리에서 할 수 있어 cwd와 실행을 시작한 체크아웃을 계획 체크아웃보다 먼저 본다.
 * 세션에 적힌 레포와 다른 폴더는 건너뛴다. 엉뚱한 폴더에 대조하면 맞는 근거가 틀린 것으로 내려간다.
 * 계획 폴더가 git 레포가 아니면 그 폴더를 그대로 쓴다. 비교할 기준 폴더도 대상 레포 기록도 없으면
 * 받은 cwd를 그대로 믿고 로그를 남긴다
 */
export function resolveEvidenceRoot(
  session: ExecuteSession,
  cwd?: string,
): Result<string, ExecuteError> {
  const { assignedWorktree: worktree, codeGraphRepoRoot: planned, origin } = session;
  if (worktree && existsSync(worktree)) return ok(enclosingRepoRoot(worktree));

  const plannedGone = !!planned && !existsSync(planned);
  if (planned && !plannedGone && !sharedGitDir(planned)) return ok(planned);

  const started = session.workingTreeBaseline?.repoRoot;
  // 실행을 시작한 경로에서 git 레포를 찾지 못했으면 어느 레포에서 작업했는지 알 수 없어 세션을 연 체크아웃을 기준으로 삼지 않는다
  const originDirs =
    session.workingTreeBaselineSkipped === 'no_baseline'
      ? []
      : [origin?.worktreePath, origin?.repoRoot];
  const reference = planned && !plannedGone ? planned : [started, ...originDirs].find(isCheckout);
  const target = plannedGone ? session.targetRepository?.name : undefined;
  const usable = (dir?: string): dir is string => {
    if (!dir || !existsSync(dir)) return false;
    if (target) return sameOrigin(originOf(dir), { host: GITHUB, path: target, alias: false });
    return !reference || sameRepository(dir, reference);
  };

  // 계획 체크아웃이 지워지고 대상 레포 기록도 없으면 세션을 연 체크아웃이 계획과 같은 레포인지 알 수 없다.
  // 그래서 그 체크아웃은 대조할 폴더 후보에서 뺀다
  const originDir = plannedGone && !target ? undefined : origin?.worktreePath;
  const found = [
    cwd,
    isCheckout(started) ? started : undefined,
    planned,
    isCheckout(originDir) ? originDir : undefined,
  ].find(usable);
  if (found) {
    if (!target && !reference) {
      log(`[evaluate] no recorded checkout to compare with; using ${found} without a check`);
    }
    return ok(enclosingRepoRoot(found));
  }

  const gone = worktree ?? planned ?? started ?? origin?.worktreePath ?? cwd;
  if (!gone) return ok(enclosingRepoRoot(process.cwd()));
  const skipped =
    cwd && existsSync(cwd) ? `. cwd ${cwd}는 세션의 레포와 같은지 확인하지 못했어요` : '';
  return err(
    new PlanRepositoryError(
      `근거를 대조할 폴더가 없어요: ${gone}${skipped}`,
      `${target ? `origin이 ${target}인` : '같은 레포를 체크아웃한'} 경로를 cwd로 실어 evaluate를 다시 불러 주세요`,
    ),
  );
}
