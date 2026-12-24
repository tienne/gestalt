import type {
  ACVerification,
  AcCheckRun,
  AcceptanceCriterion,
  EvidenceCheck,
  EvidenceFailure,
  EvidenceFailureReason,
  EvidenceItem,
  Spec,
} from '#core/core/types.js';
import { findAc } from '#core/core/ac-refs.js';
import {
  checkLineExcerpt,
  findLineContaining,
  readSourceLines,
  resolveInsideRoot,
  type SourceFileCache,
} from '#core/core/source-location.js';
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
  const passedAcIds = new Set(
    input.acCheckRuns.filter((r) => r.result === 'passed').map((r) => r.acId),
  );
  const failures: EvidenceFailure[] = [];

  const verifications = input.verifications.map((v) => {
    const ac = findAc(input.spec, v)?.ac;
    if (!ac || !v.satisfied) {
      return { ...v, evidence: v.evidence.map((item) => withCheck(item, { status: 'unchecked' })) };
    }
    const checked = v.evidence.map((item) => checkItem(item, ctx));
    checked.forEach(({ failure }, itemIndex) => {
      if (failure) failures.push({ acId: ac.id, itemIndex, ...failure });
    });
    if (needsLocation(ac, passedAcIds) && !checked.some(isLocationClaim)) {
      failures.push({
        acId: ac.id,
        reason: 'no_location',
        message: '충족으로 적었는데 파일을 가리키는 code나 test 근거가 없다',
      });
    }
    return { ...v, evidence: checked.map((c) => c.item) };
  });
  return { verifications, failures };
}

function needsLocation(ac: AcceptanceCriterion, passedAcIds: ReadonlySet<string>): boolean {
  if (ac.verifyBy === 'command') return !passedAcIds.has(ac.id);
  return !(ac.verifyBy === 'manual' && ac.humanEye);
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

// 구조 평가 이벤트는 명령의 토큰을 가리고 저장한다. 다른 프로세스가 되살린 세션에서도 맞도록 양쪽을 가려 비교한다
function commandKey(command: string): string {
  return redactSecrets(command.trim());
}

function collectExitCodes({
  structuralCommands,
  acCheckRuns,
}: CheckEvidenceInput): Map<string, Set<number>> {
  const exitCodes = new Map<string, Set<number>>();
  const add = (command: string, exitCode: number | undefined) => {
    const key = commandKey(command);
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
  const reported = exitCodes.get(commandKey(item.command));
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
