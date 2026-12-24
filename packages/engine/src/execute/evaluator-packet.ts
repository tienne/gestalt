import { relative } from 'node:path';
import type { AcCommandCheck, AcVerifyBy, ClassifiedAC, ExecuteSession } from '#core/core/types.js';
import { findAc } from '#core/core/ac-refs.js';
import { GIT_READ_CONFIG, gitErrorLine, spawnGit } from '#core/utils/git.js';
import { redactSecrets } from '#core/utils/redact-secrets.js';
import {
  AC_CHECK_NOTE,
  EXECUTE_EVALUATION_SYSTEM_PROMPT,
  acCheckStatus,
  buildGradingInstructions,
  humanEyeNote,
} from './prompts.js';
import { collectChangedFiles } from './structural-commands.js';

/** 패킷에 싣는 바뀐 파일의 상한. 넘는 파일은 개수만 알린다 */
export const MAX_CHANGED_FILES = 200;

const GIT_TIMEOUT_MS = 30_000;

export interface EvaluatorPacketAc {
  acIndex: number;
  acId: string;
  criterion: string;
  verifyBy: AcVerifyBy;
  check?: string | AcCommandCheck;
  humanEye?: true;
  /** 계획에 없던 AC면 classification과 priority가 없다 */
  classification?: ClassifiedAC['classification'];
  priority?: ClassifiedAC['priority'];
}

/**
 * 채점자에게 건넬 자료. 구현한 쪽이 보고한 태스크 결과와 파일 내용, diff 본문, 명령 출력은 싣지 않는다.
 */
export interface EvaluatorPacket {
  /** 채점 규칙과 돌려줄 JSON 모양 */
  instructions: string;
  goal: string;
  constraints: string[];
  acceptanceCriteria: EvaluatorPacketAc[];
  /** 서버가 근거를 대조할 폴더. 지금 정할 수 없으면 없다 */
  repoRoot?: string;
  /** repoRoot 기준 상대 경로 */
  changedFiles: string[];
  /** 상한을 넘어 뺀 파일 수. 다 실었으면 없다 */
  omittedCount?: number;
  /** changedFiles가 비었거나 일부만 담긴 이유. 상한 초과는 omittedCount로 알리고 여기에는 안 적는다 */
  changedFilesError?: string;
  /** 채점자가 repoRoot에서 돌릴 명령. 서버는 돌리지 않는다 */
  diffCommands: string[];
  structuralChecks: { name: string; command: string; exitCode: number; passed: boolean }[];
  acCheckRuns: { acId: string; run: string; exitCode?: number; status: string }[];
}

const PACKET_GUIDE = `How to read this packet:
- acceptanceCriteria is the AC list. An AC with humanEye: true is marked [사람 확인]
- Judge from the files under repoRoot, not from any description of the work. Run diffCommands there to see the change
- changedFiles can include files from the last commit that diffCommands do not show. git diff does not show new untracked files, so open those directly
- When omittedCount or changedFilesError is present, changedFiles is incomplete. Find the related files yourself
- structuralChecks and acCheckRuns are the commands already run in this evaluation. Cite command evidence only from them
- *** in a command is a masked token. The server may not match a masked command, so do not cite it as command evidence. Mention it in a note instead`;

/** 기준부터 HEAD까지 빠짐없이 비교할 수 있는지 본다. 레포가 아니거나 비교할 수 없으면 던진다 */
function assertComparable(repoRoot: string, since: string | undefined): void {
  // 이벤트에서 읽은 값이라 git 옵션이나 셸 명령으로 읽힐 문자열을 쓰지 않는다
  if (since && !/^[0-9a-f]{7,64}$/i.test(since)) {
    throw new Error('기준 커밋이 커밋 해시가 아니에요');
  }
  const probe = spawnGit(repoRoot, ['merge-base', '--is-ancestor', since ?? 'HEAD', 'HEAD'], {
    config: GIT_READ_CONFIG,
    timeout: GIT_TIMEOUT_MS,
  });
  if (probe.status === 0) return;
  if (probe.status === 1) throw new Error(`기준 커밋(${since})이 HEAD의 조상이 아니에요`);
  throw probe.error ?? new Error(gitErrorLine(probe));
}

const NO_BASELINE =
  '실행을 시작한 커밋 기록이 없어 직전 커밋과 작업 트리의 변경만 담았어요. 그 전 커밋의 변경은 빠졌을 수 있어요';

function describeChanges(
  repoRoot: string | undefined,
  since: string | undefined,
): Pick<EvaluatorPacket, 'changedFiles' | 'omittedCount' | 'changedFilesError' | 'diffCommands'> {
  const diffCommands = (base: string) => ['git status --short', `git diff ${base}`];
  if (!repoRoot) {
    return {
      changedFiles: [],
      changedFilesError: '레포 폴더를 정하지 못했어요. 작업한 체크아웃을 cwd로 실어 주세요',
      diffCommands: diffCommands('HEAD'),
    };
  }
  try {
    // collectChangedFiles는 비교할 수 없는 since를 조용히 건너뛴다. 그러면 일부만 뽑힌 목록이 전부로 읽힌다
    assertComparable(repoRoot, since);
    const files = collectChangedFiles(repoRoot, since).map((f) => relative(repoRoot, f));
    const omittedCount = files.length - MAX_CHANGED_FILES;
    return {
      changedFiles: files.slice(0, MAX_CHANGED_FILES),
      ...(omittedCount > 0 ? { omittedCount } : {}),
      ...(since ? {} : { changedFilesError: NO_BASELINE }),
      diffCommands: diffCommands(since ?? 'HEAD'),
    };
  } catch (e) {
    return {
      changedFiles: [],
      changedFilesError: gitErrorLine(e),
      diffCommands: diffCommands('HEAD'),
    };
  }
}

function describeAcs({ spec, executionPlan }: ExecuteSession): EvaluatorPacketAc[] {
  const classified = new Map(
    executionPlan?.classifiedACs.map((c) => [findAc(spec, c)?.ac.id, c] as const),
  );
  return spec.acceptanceCriteria.map((ac, acIndex) => {
    const plan = classified.get(ac.id);
    const check =
      ac.verifyBy === 'command'
        ? { ...ac.check, run: redactSecrets(ac.check.run) }
        : ac.check && redactSecrets(ac.check);
    return {
      acIndex,
      acId: ac.id,
      criterion: ac.criterion,
      verifyBy: ac.verifyBy,
      ...(check ? { check } : {}),
      ...(ac.humanEye ? { humanEye: true } : {}),
      ...(plan ? { classification: plan.classification, priority: plan.priority } : {}),
    };
  });
}

/** repoRoot는 서버가 근거를 대조하는 폴더(resolveEvidenceRoot)를 넘긴다. git이 실패해도 던지지 않는다 */
export function buildEvaluatorPacket(
  session: ExecuteSession,
  repoRoot: string | undefined,
  systemPrompt: string = EXECUTE_EVALUATION_SYSTEM_PROMPT,
): EvaluatorPacket {
  const { spec, structuralResult, workingTreeBaseline } = session;
  const acCheckRuns = session.acCheckRuns ?? [];
  return {
    instructions: [
      systemPrompt,
      PACKET_GUIDE,
      ...(acCheckRuns.length > 0 ? [`acCheckRuns: ${AC_CHECK_NOTE}`] : []),
      humanEyeNote(spec).trim(),
      buildGradingInstructions(spec, repoRoot),
    ]
      .filter(Boolean)
      .join('\n\n'),
    goal: spec.goal,
    constraints: spec.constraints,
    acceptanceCriteria: describeAcs(session),
    ...(repoRoot ? { repoRoot } : {}),
    ...describeChanges(repoRoot, workingTreeBaseline?.head ?? undefined),
    structuralChecks: (structuralResult?.commands ?? []).map((c) => ({
      name: c.name,
      command: redactSecrets(c.command),
      exitCode: c.exitCode,
      passed: c.exitCode === 0,
    })),
    acCheckRuns: acCheckRuns.map((r) => ({
      acId: r.acId,
      run: redactSecrets(r.run),
      ...(r.exitCode === undefined ? {} : { exitCode: r.exitCode }),
      status: acCheckStatus(r),
    })),
  };
}
