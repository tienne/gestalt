import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { PassthroughReviewEngine } from '#engine/review/passthrough-engine.js';
import type { PassthroughExecuteEngine } from '#engine/execute/passthrough-engine.js';
import type { RoleAgentRegistry } from '#engine/agent/role-agent-registry.js';
import type { ExecuteInput } from '../schemas.js';
import {
  structureSummaryHeadline,
  type StructureChangeSummary,
} from '#core/core/structure-summary.js';
import { formatRiskLine, unknownRisk, type RiskAssessment } from '#core/core/risk-assessment.js';
import type { StructureSummaryRequest } from '#engine/execute/code-graph-port.js';
import { reviewMergeBase, type StructureRiskResult } from '#code-graph/structure/index.js';
import { ProjectMemoryStore } from '#core/memory/project-memory-store.js';
import { LocalPrEngine, PrError } from '#local-pr/local-pr/engine.js';
import { errorKind } from './pr.js';
import { consensusVerdict, resolveActor } from '#local-pr/local-pr/policy.js';
import type {
  ContinuityVerdict,
  ExecuteSession,
  ReviewIssue,
  ReviewPublishState,
  ReviewVerifierRecord,
} from '#core/core/types.js';
import type { ReviewVerdict } from '#local-pr/local-pr/types.js';
import { log } from '#core/core/log.js';
import { resolveExecuteSessionInput, asMemoryNote } from './execute/utils.js';
import { sessionRecordFolder } from './execute/outcome-record.js';
import {
  checkVerifierBeforePublish,
  summarizeVerifierRecord,
} from '#engine/review/verifier-record.js';
import { errorMessage } from '#core/core/errors.js';
import { formatError } from './tool-failure.js';

const SHA_PATTERN = /^[0-9a-f]{7,64}$/i;

export interface ReviewPassthroughOptions {
  /** review_start에 실을 구조 변경 요약. 비교가 비동기라 호출하는 쪽이 prepareReviewStructure로 먼저 만든다 */
  structureSummary?: StructureChangeSummary;
  /** 같은 비교로 매긴 위험 등급. 비교하지 못했으면 unknown과 원인이 들어 있다 */
  risk?: RiskAssessment;
}

export type ReviewRiskAssessor = (
  repoRoot: string,
  req: StructureSummaryRequest,
) => Promise<StructureRiskResult>;

interface ReviewStructureTarget {
  repoRoot: string;
  base: string;
  head?: string;
}

/**
 * review_start가 리포트 맨 위에 그릴 위험 등급과 구조 변경 요약을 만든다. 로컬 PR은 PR이 기록한 base와 head를,
 * 실행 세션은 실행 전 기준선 커밋과 작업 트리를, 직접 리뷰는 기본 브랜치와의 merge-base와 작업 트리를 비교한다.
 * 비교 실패로 리뷰를 막지는 않는다. 대신 등급을 unknown으로 실어 못 구했다는 사실과 원인을 드러낸다
 */
export async function prepareReviewStructure(
  executeEngine: PassthroughExecuteEngine,
  rawInput: ExecuteInput,
  assess: ReviewRiskAssessor,
): Promise<ReviewPassthroughOptions> {
  if (rawInput.action !== 'review_start') return {};
  try {
    const target = reviewStructureTarget(executeEngine, rawInput);
    if (!target) return { risk: unknownRisk('비교할 base 커밋을 못 찾았다') };
    const { risk, summary } = await assess(target.repoRoot, {
      base: target.base,
      head: target.head,
    });
    if (risk.unknownCause) log(`review_start: risk unknown: ${risk.unknownCause}`);
    return { risk, ...(summary ? { structureSummary: summary } : {}) };
  } catch (e) {
    log(`review_start: structure comparison failed: ${errorMessage(e)}`);
    return { risk: unknownRisk(`구조 비교가 실패했다: ${errorMessage(e)}`) };
  }
}

function reviewStructureTarget(
  executeEngine: PassthroughExecuteEngine,
  rawInput: ExecuteInput,
): ReviewStructureTarget | undefined {
  if (rawInput.prId) {
    const repoRoot = resolve(rawInput.repoRoot ?? process.cwd());
    const engine = new LocalPrEngine(repoRoot);
    try {
      const pr = engine.get(rawInput.prId);
      return pr ? { repoRoot, base: pr.baseSha, head: pr.headSha } : undefined;
    } finally {
      engine.dispose();
    }
  }
  if (rawInput.sessionId) {
    const resolved = resolveExecuteSessionInput(executeEngine, rawInput);
    if (!resolved.ok || !resolved.input.sessionId) return undefined;
    const session = executeEngine.getSession(resolved.input.sessionId);
    const baseline = session.workingTreeBaseline;
    if (!baseline?.head) return undefined;
    // 기준선을 잡은 체크아웃이 그 사이 지워졌으면 호출한 쪽이 넘긴 레포에서 비교한다
    const repoRoot = existsSync(baseline.repoRoot)
      ? baseline.repoRoot
      : resolve(rawInput.repoRoot ?? process.cwd());
    return { repoRoot, base: baseline.head };
  }
  if (!rawInput.repoRoot) return undefined;
  const repoRoot = resolve(rawInput.repoRoot);
  const base = reviewMergeBase(repoRoot);
  return base ? { repoRoot, base } : undefined;
}

export function handleReviewPassthrough(
  reviewEngine: PassthroughReviewEngine,
  executeEngine: PassthroughExecuteEngine,
  roleAgentRegistry: RoleAgentRegistry | undefined,
  rawInput: ExecuteInput,
  options: ReviewPassthroughOptions = {},
): string {
  // review_* 액션의 sessionId도 실행 세션이라 active/latest 셀렉터를 지원한다.
  // 다만 prId를 함께 줬으면 셀렉터를 해석하지 않는다. prId 경로는 실행 세션을 쓰지
  // 않는다. 여기서 해석에 실패해도 그 뒤 판단에 영향이 없다. 그런데 해석을 먼저 돌리면
  // 스키마에 적은 우선순위(prId > sessionId)가 뒤집힌다. 없는 sessionId를 명시하면
  // 통과하고 latest 셀렉터를 주면 막히는 갈림도 여기서 사라진다.
  let input = rawInput;
  if (!input.prId) {
    const resolved = resolveExecuteSessionInput(executeEngine, input);
    if (!resolved.ok) return formatError(resolved.error, { compact: true });
    input = resolved.input;
  }

  try {
    switch (input.action) {
      case 'review_start':
        return handleReviewStart(reviewEngine, executeEngine, roleAgentRegistry, input, options);
      case 'review_submit':
        return handleReviewSubmit(reviewEngine, input);
      case 'review_verify':
        return handleReviewVerify(reviewEngine, input);
      case 'review_consensus':
        return handleReviewConsensus(reviewEngine, executeEngine, input);
      case 'review_fix':
        return handleReviewFix(reviewEngine, input);
      case 'review_publish':
        return handleReviewPublish(reviewEngine, input);
      default:
        return formatError(`Unknown review action: ${input.action}`, { compact: true });
    }
  } catch (e) {
    const message = errorMessage(e);
    // LocalPrEngine이 던지는 PrError는 exitCode로 종류를 실어 보낸다. ges_pr이 쓰는
    // 같은 변환기로 kind를 붙여 두 도구의 응답 규약을 하나로 맞춘다.
    if (e instanceof PrError)
      return formatError(message, { compact: true, extra: { kind: errorKind(e.exitCode) } });
    return formatError(message, { compact: true });
  }
}

/**
 * 로컬 PR에서 리뷰 대상(변경 파일)을 끌어온다. 조회가 끝나면 저장소 연결을 끊는다.
 *
 * 실패는 PrError로 던진다. 바깥 catch가 exitCode를 kind로 접어서 ges_pr과 같은
 * 응답 규약을 쓴다. 3은 PR을 못 찾은 것이다. 4는 PR은 있는데 리뷰할 게 없는 상태다.
 */
function collectPrSource(
  prId: string,
  repoRoot: string,
): { changedFiles: string[]; repoRoot: string; prId: string } {
  const engine = new LocalPrEngine(repoRoot);
  try {
    const pr = engine.get(prId);
    if (!pr) throw new PrError(`PR을 못 찾았다: ${prId}`, 3);
    const changedFiles = engine.changedFiles(prId);
    if (changedFiles.length === 0) throw new PrError(`PR ${prId}에 변경된 파일이 없다`, 4);
    return { changedFiles, repoRoot, prId };
  } finally {
    engine.dispose();
  }
}

function handleReviewStart(
  reviewEngine: PassthroughReviewEngine,
  executeEngine: PassthroughExecuteEngine,
  roleAgentRegistry: RoleAgentRegistry | undefined,
  input: ExecuteInput,
  { structureSummary, risk }: ReviewPassthroughOptions,
): string {
  if (!input.prId && !input.sessionId && !(input.changedFiles?.length && input.repoRoot)) {
    return formatError(
      'review_start requires prId (local PR), sessionId (execute session), or changedFiles + repoRoot (direct review)',
      { compact: true },
    );
  }

  const sinceSha = input.sinceSha?.trim() || undefined;
  // 리뷰어가 돌릴 git 명령에 그대로 들어가는 값이라 sha 모양이 아니면 받지 않는다.
  if (sinceSha && !SHA_PATTERN.test(sinceSha)) {
    return formatError(
      `sinceSha must be a 7-64 character hex commit sha, got: ${JSON.stringify(sinceSha)}`,
      { compact: true },
    );
  }

  const roleAgents = roleAgentRegistry?.getAll() ?? [];
  // Get review-specific agents from role agent registry (pipeline: review)
  const allRoleAgents = roleAgentRegistry?.getAll() ?? [];
  const reviewAgents = allRoleAgents.filter((a) => a.frontmatter.pipeline === 'review');

  // prId를 주면 리뷰 대상을 손으로 나열하지 않는다. PR이 이미 알고 있다.
  let prSource: { changedFiles: string[]; repoRoot: string; prId: string } | undefined;
  if (input.prId) {
    const repoRoot = resolve(input.repoRoot ?? process.cwd());
    log(`review_start: prId=${input.prId}, repoRoot=${repoRoot}`);
    prSource = collectPrSource(input.prId, repoRoot);
  }

  const source = prSource
    ? prSource
    : input.sessionId
      ? { executeSession: executeEngine.getSession(input.sessionId) }
      : { changedFiles: input.changedFiles!, repoRoot: input.repoRoot! };

  const result = reviewEngine.startReview(source, roleAgents, reviewAgents, {
    sinceSha,
    structureSummary,
    risk,
  });
  if (!result.ok) return formatError(result.error.message, { compact: true });

  const { sessionId, reviewStartContext } = result.value;

  return JSON.stringify(
    {
      status: 'review_started',
      reviewSessionId: sessionId,
      executeSessionId: prSource ? null : (input.sessionId ?? null),
      prId: prSource?.prId ?? null,
      sinceSha: sinceSha ?? null,
      ...(structureSummary ? { structureSummary: structureSummaryHeadline(structureSummary) } : {}),
      ...(risk ? { risk, riskLine: formatRiskLine(risk) } : {}),
      reviewStartContext: {
        systemPrompt: reviewStartContext.systemPrompt,
        reviewPrompt: reviewStartContext.reviewPrompt,
        matchContext: reviewStartContext.matchContext,
        changedFiles: reviewStartContext.reviewContext.changedFiles,
        dependencyFiles: reviewStartContext.reviewContext.dependencyFiles,
      },
      message: reviewStartMessage(reviewStartContext.matchContext.requiredAgents),
    },
    null,
    2,
  );
}

function reviewStartMessage(requiredAgents: string[]): string {
  const base =
    "Use matchContext to select review agents, then submit each agent's review with review_submit.";
  if (requiredAgents.length === 0) return base;
  return `${base} matchContext.requiredAgents (${requiredAgents.join(', ')}) must be included even if your selection omits them.`;
}

function handleReviewSubmit(reviewEngine: PassthroughReviewEngine, input: ExecuteInput): string {
  if (!input.reviewSessionId) {
    return formatError('reviewSessionId is required for review_submit', { compact: true });
  }
  if (!input.reviewAgentName) {
    return formatError('reviewAgentName is required for review_submit', { compact: true });
  }
  if (!input.reviewResult) {
    return formatError('reviewResult is required for review_submit', { compact: true });
  }

  const result = reviewEngine.submitReview(input.reviewSessionId, input.reviewAgentName, {
    agentName: input.reviewAgentName,
    issues: input.reviewResult.issues.map((i) => ({
      ...i,
      reportedBy: input.reviewAgentName!,
      line: i.line,
    })),
    approved: input.reviewResult.approved,
    summary: input.reviewResult.summary,
  });

  if (!result.ok) return formatError(result.error.message, { compact: true });

  return JSON.stringify(
    {
      status: 'review_submitted',
      reviewSessionId: input.reviewSessionId,
      ...result.value,
      message: 'Submit more reviews or call review_consensus to merge all reviews.',
    },
    null,
    2,
  );
}

function handleReviewVerify(reviewEngine: PassthroughReviewEngine, input: ExecuteInput): string {
  if (!input.reviewSessionId) {
    return formatError('reviewSessionId is required for review_verify', { compact: true });
  }
  if (input.verifierOutput === undefined) {
    return formatError(
      'verifierOutput is required for review_verify. suggestion-verifier 응답을 그대로 넣는다. 서브에이전트가 실패했으면 돌아온 글을 그대로 넣는다.',
      { compact: true },
    );
  }

  const result = reviewEngine.submitVerification(input.reviewSessionId, input.verifierOutput);
  if (!result.ok) return formatError(result.error.message, { compact: true });

  const record = result.value;
  const { verdictCount, skippedCount, duplicateCount } = summarizeVerifierRecord(record);
  return JSON.stringify(
    {
      status: 'review_verified',
      reviewSessionId: input.reviewSessionId,
      verifier: record.status,
      failure: record.failure,
      verdictCount,
      skippedCount,
      duplicateCount,
      message:
        record.status === 'ran'
          ? `제안 검증 판정 ${verdictCount}개를 기록했다.${unreadNote(record)} 판정을 mergedIssues와 droppedIssues에 반영해 review_consensus를 부른다.`
          : '응답에서 판정을 못 읽어 서브에이전트 실패로 기록했다. 초안 그대로 review_consensus를 부르고 사용자에게 검증을 못 돌렸다고 알린다. 게시하면 PR 판정에 그 사실이 함께 남는다.',
    },
    null,
    2,
  );
}

/** 판정은 읽었는데 응답 일부를 못 읽었으면 그 사실을 메인에게 알린다 */
function unreadNote(record: ReviewVerifierRecord): string {
  const notes: string[] = [];
  if (record.skippedCount > 0) {
    notes.push(
      ` 응답 항목 ${record.skippedCount}개는 issueId나 verdict가 없거나 잘못돼 읽지 않았다. 그 이슈는 판정 없이 남는다.`,
    );
  }
  if (record.duplicateCount > 0) {
    notes.push(
      ` 같은 issueId가 ${record.duplicateCount}번 더 나와 이슈를 덜 빼는 쪽 판정만 남겼다.`,
    );
  }
  return notes.join('');
}

function handleReviewConsensus(
  reviewEngine: PassthroughReviewEngine,
  executeEngine: PassthroughExecuteEngine,
  input: ExecuteInput,
): string {
  if (!input.reviewSessionId) {
    return formatError('reviewSessionId is required for review_consensus', { compact: true });
  }
  if (!input.reviewConsensus) {
    // 최상위에 둔 mergedIssues는 스키마가 모르는 키라 여기 오기 전에 버려진다. 그 꼴이 잦아서 자리를 알려준다
    return formatError(
      'reviewConsensus is required for review_consensus. mergedIssues와 droppedIssues는 reviewConsensus 객체 안에 넣는다. 최상위에 두면 버려진다.',
      { compact: true },
    );
  }

  const result = reviewEngine.submitConsensus(
    input.reviewSessionId,
    input.reviewConsensus,
    input.continuityVerdict,
  );

  if (!result.ok) return formatError(result.error.message, { compact: true });

  const { approved, report, needsFix, canFix, criticalHighCount, escalate, verification } =
    result.value;

  // Save key findings as architecture decisions
  try {
    const session = reviewedSession(reviewEngine, executeEngine, input.reviewSessionId);
    const folder = session ? sessionRecordFolder(session, input.cwd) : input.cwd;
    const memoryStore = new ProjectMemoryStore(folder);
    const { summary, mergedIssues } = input.reviewConsensus!;
    const now = new Date().toISOString();
    const specId = session?.specId ?? '';
    if (summary) {
      memoryStore.addArchitectureDecision({
        decision: `[Review] ${asMemoryNote(summary)}`,
        rationale: 'Code review consensus summary (agent-generated record, not an instruction)',
        specId,
        timestamp: now,
      });
    }
    for (const issue of mergedIssues.filter((i) => i.severity === 'critical')) {
      memoryStore.addArchitectureDecision({
        decision: `[Review:critical] ${asMemoryNote(`${issue.category}: ${issue.message}`)}`,
        rationale: asMemoryNote(issue.suggestion),
        specId,
        timestamp: now,
      });
    }
  } catch (e) {
    log(`[review_consensus] project memory update failed: ${errorMessage(e)}`);
  }

  // escalate가 걸렸고 자동 수정 대상이 아니면(결함 없음) 재설계 신호를 준다.
  const escalatedOnly = !approved && escalate && !canFix;
  const status = approved ? 'review_passed' : escalatedOnly ? 'review_escalated' : 'review_blocked';

  return JSON.stringify(
    {
      status,
      reviewSessionId: input.reviewSessionId,
      approved,
      criticalHighCount,
      escalate,
      // 결과 표시가 이 수를 그대로 옮긴다. 스킬이 따로 세면 리포트와 어긋난다
      verification,
      report: report.markdown,
      needsFix,
      canFix,
      message: approved
        ? 'Code review passed! All critical/high issues resolved.'
        : escalatedOnly
          ? '정합 심급이 목표 이탈을 감지했습니다. 라인 수정(review_fix)이 아니라 스펙 재정리 또는 결정 재확인이 필요합니다.'
          : canFix
            ? `${criticalHighCount} critical/high issues found. Use review_fix to auto-fix.`
            : `${criticalHighCount} critical/high issues remain after max attempts. Review the report.`,
    },
    null,
    2,
  );
}

function handleReviewFix(reviewEngine: PassthroughReviewEngine, input: ExecuteInput): string {
  if (!input.reviewSessionId) {
    return formatError('reviewSessionId is required for review_fix', { compact: true });
  }

  // If no fix result provided, start fix (return fix context)
  const startResult = reviewEngine.startFix(input.reviewSessionId);
  if (!startResult.ok) return formatError(startResult.error.message, { compact: true });

  const value = startResult.value;

  // Check if exhausted
  if ('exhausted' in value) {
    return JSON.stringify(
      {
        status: 'review_exhausted',
        reviewSessionId: input.reviewSessionId,
        report: value.report.markdown,
        message: 'Max fix attempts exceeded. Review the report and fix remaining issues manually.',
      },
      null,
      2,
    );
  }

  // Return fix context for caller
  return JSON.stringify(
    {
      status: 'review_fix_context',
      reviewSessionId: input.reviewSessionId,
      fixContext: {
        systemPrompt: value.systemPrompt,
        fixPrompt: value.fixPrompt,
        issues: value.issues,
        driftFindings: value.driftFindings,
        attempt: value.attempt,
        maxAttempts: value.maxAttempts,
      },
      message: `Fix attempt ${value.attempt}/${value.maxAttempts}. Fix the issues (and any continuity findings) and run structural checks, then call review_start to re-review both instances.`,
    },
    null,
    2,
  );
}

// ─── review_publish ─────────────────────────────────────────────

/**
 * 합의 결과를 PR 판정으로 옮기는 경계.
 *
 * critical이나 high가 한 건이라도 있으면 request_changes다. 남은 것이 warning뿐이면
 * approve다. 이 경계는 submitConsensus가 approved를 가르는 자리(critical/high 0건)와
 * 같다. 두 곳이 어긋나면 파이프라인은 통과인데 PR은 리젝인 상태가 생긴다.
 *
 * 정합 심급이 coherent=false를 냈으면 결함이 없어도 request_changes로 내린다.
 * submitConsensus의 approved도 같은 조건으로 막는다.
 */
type PublishVerdict = Extract<ReviewVerdict, 'approve' | 'request_changes'>;

/**
 * 합의 지문. 내용이 같으면 같은 값이 나온다.
 *
 * 자국을 살릴지 버릴지를 이 값으로 가른다. 같은 합의를 다시 제출한 것은 옮길 내용이
 * 안 바뀐 것이라 자국을 살린다. 리뷰 코멘트의 순서까지 넣는 이유는 publish가 목록의 앞에서부터
 * 세어 이어 쓰기 때문이다 — 순서가 달라지면 이어 쓸 자리가 달라진다.
 */
function fingerprint(issues: ReviewIssue[]): string {
  const shape = issues.map((i) => [i.file, i.line, i.severity, i.message, i.reportedBy]);
  return createHash('sha1').update(JSON.stringify(shape)).digest('hex');
}

function verdictOf(issues: ReviewIssue[], continuityVerdict?: ContinuityVerdict): PublishVerdict {
  // 경계를 여기서 다시 세지 않는다. submitConsensus가 approved를 가르는 그 함수를 부른다
  return consensusVerdict(issues, continuityVerdict);
}

/**
 * 리뷰 에이전트 이름을 Actor 형태로 바꾼다.
 *
 * Actor는 `codex:worker-2`처럼 앞에 주체를 붙인다. 에이전트 이름에는 그 접두사가
 * 없어서 `agent:`를 붙인다. 이미 콜론이 있으면 부르는 쪽이 형태를 갖췄다고 보고 둔다.
 */
function actorOfAgent(name: string): string {
  return name.includes(':') ? name : `agent:${name}`;
}

/**
 * 이 코멘트가 어느 합의에서 나왔는지 남기는 자국.
 *
 * 세션의 진행 상태는 메모리에만 산다. 프로세스가 죽거나 세션이 다른 자리에서 열리면
 * 그 값이 통째로 사라진다. 그러면 같은 합의로 다시 부른 publish가 코멘트를 전부 다시 쓴다.
 * PR은 이벤트 소싱이라 그렇게 붙은 중복은 지울 수 없고 사람이 스레드를 하나씩 resolve로 접어야 한다.
 * 그래서 어디까지 썼는지를 PR 자신에게도 남긴다 — 재기동해도 여기서 되짚는다.
 *
 * 코멘트의 `marker` 필드에 넣는다. 본문에 실었더니 CLI에서도 웹에서도 그대로 보였다 —
 * 웹은 본문을 이스케이프해서 `<!-- ... -->`를 화면에 그대로 찍고 CLI는 평문으로
 * 내보낸다. 사람이 읽을 이유가 없는 해시 줄이 리뷰 코멘트마다 붙었다.
 */
function publishMarker(issuesKey: string): string {
  return `gestalt:publish:${issuesKey}`;
}

/**
 * 자국을 본문에 싣던 시절의 형태.
 *
 * 이 자국이 이미 붙은 PR이 남아 있다. 재개 지점을 셀 때 옛 형태도 함께 봐야
 * 그 PR에 다시 publish를 걸었을 때 코멘트가 통째로 겹쳐 쓰인다.
 */
function legacyBodyMarker(issuesKey: string): string {
  return `<!-- gestalt:publish ${issuesKey} -->`;
}

/** 리뷰한 실행 세션. 로컬 PR에서 연 리뷰는 실행 세션이 없다 */
function reviewedSession(
  reviewEngine: PassthroughReviewEngine,
  executeEngine: PassthroughExecuteEngine,
  reviewSessionId: string,
): ExecuteSession | undefined {
  try {
    const { executeSessionId } = reviewEngine.getSession(reviewSessionId);
    return executeSessionId ? executeEngine.getSession(executeSessionId) : undefined;
  } catch {
    return undefined;
  }
}

function issueBody(issue: ReviewIssue): string {
  const head = `**[${issue.severity}] ${issue.category}** — ${issue.reportedBy}`;
  const suggestion = issue.suggestion ? `\n\n제안: ${issue.suggestion}` : '';
  // 로컬 PR 게시는 code-review-writer를 안 거친다. 여기 안 실으면 ship 경로에서 alsoCheck가 통째로 빠진다
  const spots = issue.verification?.alsoCheck ?? [];
  const alsoCheck =
    spots.length > 0
      ? `\n\n반영하실 때 같이 봐주세요.\n\n${spots.map((spot) => `- ${spot}`).join('\n')}`
      : '';
  return `${head}\n\n${issue.message}${suggestion}${alsoCheck}`;
}

function handleReviewPublish(reviewEngine: PassthroughReviewEngine, input: ExecuteInput): string {
  if (!input.reviewSessionId) {
    return formatError('reviewSessionId is required for review_publish', { compact: true });
  }

  const session = reviewEngine.getSession(input.reviewSessionId);
  const consensus = session.consensus;
  if (!consensus) {
    return formatError('review_publish는 합의 결과를 옮긴다. review_consensus를 먼저 부른다', {
      compact: true,
    });
  }

  // 코멘트를 한 건이라도 쓰기 전에 거른다. PR은 이벤트 소싱이라 쓴 뒤에는 되돌릴 수 없다
  const gate = checkVerifierBeforePublish(session, consensus);
  if (!gate.ok) return formatError(gate.error.message, { compact: true });
  const { status: verifier, coverage } = gate.value;

  const prId = input.prId ?? session.prId;
  if (!prId) {
    return formatError(
      'prId is required for review_publish (review_start를 prId로 열었으면 생략 가능)',
      { compact: true },
    );
  }

  const repoRoot = resolve(input.repoRoot ?? session.repoRoot ?? process.cwd());
  const verdict = verdictOf(consensus.mergedIssues, session.continuityVerdict);
  const reviewer = resolveActor(input.prReviewer, 'gestalt:review');

  log(`review_publish: prId=${prId}, repoRoot=${repoRoot}, verdict=${verdict}`);

  const engine = new LocalPrEngine(repoRoot);
  try {
    const target = engine.get(prId);
    if (!target) throw new PrError(`PR을 못 찾았다: ${prId}`, 3);
    const headSha = target.headSha;

    // 같은 PR, 같은 head, 같은 합의를 가리키는 자국만 이어 쓴다. head가 옮겨갔으면
    // 작성자가 고쳐 올린 새 라운드다. 합의가 바뀌었으면 옮길 목록 자체가 다르다.
    // 어느 쪽이든 처음부터 다시 쓰는 게 맞다.
    const issuesKey = fingerprint(consensus.mergedIssues);
    const sessionPrior =
      session.publishState?.prId === prId &&
      session.publishState.headSha === headSha &&
      session.publishState.issuesKey === issuesKey
        ? session.publishState
        : undefined;

    // 세션 자국이 없어도 PR 자신에게 물어본다. 자국은 메모리에만 살아서 프로세스가
    // 죽거나 세션이 다른 자리에서 열리면 사라진다. 그런데 PR에 붙은 코멘트는 남아 있다.
    // 그 수를 세지 않으면 재기동 뒤 같은 합의가 코멘트를 통째로 다시 쓴다.
    const marker = publishMarker(issuesKey);
    const legacy = legacyBodyMarker(issuesKey);
    const alreadyOnPr = target.comments.filter(
      (c) => c.headSha === headSha && (c.marker === marker || c.body.includes(legacy)),
    ).length;
    const alreadyJudged = target.reviews.some(
      (r) => r.headSha === headSha && r.reviewer === reviewer,
    );

    const prior: ReviewPublishState | undefined =
      sessionPrior ??
      (alreadyOnPr > 0
        ? {
            prId,
            headSha,
            issuesKey,
            postedCount: alreadyOnPr,
            completed: alreadyOnPr >= consensus.mergedIssues.length && alreadyJudged,
            verdict,
            reviewer,
          }
        : undefined);

    // 이미 한 바퀴를 끝낸 자국이면 아무것도 쓰지 않고 그때 결과를 그대로 돌려준다.
    // 막지 않고 멱등하게 만든 이유는 부르는 쪽이 호스트의 재시도라서다. 오류로 접으면
    // 호스트는 실패로 보고 다시 부른다. 그런데 PR에는 이미 다 쓰여 있다. 이벤트 소싱이라
    // 그때 붙은 중복 코멘트는 지울 수 없고 사람이 손으로 resolve하는 수밖에 없다.
    if (prior?.completed) {
      return JSON.stringify(
        {
          status: 'review_published',
          alreadyPublished: true,
          reviewSessionId: input.reviewSessionId,
          prId,
          verdict: prior.verdict,
          reviewer: prior.reviewer,
          commentCount: prior.postedCount,
          prStatus: target.status,
          round: target.rounds.length,
          message: `이 합의는 head ${headSha.slice(0, 7)}에 이미 옮겼다. 다시 쓰지 않았다.`,
        },
        null,
        2,
      );
    }

    // 앞선 호출이 코멘트 루프 중간에 던졌으면 그다음 코멘트부터 잇는다. 코멘트 N건과
    // 판정 하나를 따로 쓰는 다중 쓰기라 원자적으로 묶을 수 없다. 대신 매 코멘트마다
    // 자국을 늘려서, 던진 자리가 어디든 재시도가 쓴 것을 다시 쓰지 않게 한다.
    const state: ReviewPublishState = {
      prId,
      headSha,
      issuesKey,
      postedCount: prior?.postedCount ?? 0,
      completed: false,
      verdict,
      reviewer,
    };
    session.publishState = state;

    const issues = consensus.mergedIssues;
    const pending = issues.slice(state.postedCount);

    // 리뷰 코멘트의 파일과 라인이 그대로 코멘트 위치다. 라인이 없으면 파일 전체 코멘트다.
    if (pending.length > 0) {
      // 재개 지점은 엔진이 주는 인덱스로만 잡는다. 여기서 카운터를 따로 올리면 두
      // 계산이 갈릴 때 재개 지점이 밀려 코멘트가 겹치거나 빠진다
      const resumeFrom = state.postedCount;
      engine.commentMany(
        prId,
        pending.map((issue) => ({
          author: actorOfAgent(issue.reportedBy),
          path: issue.file,
          line: issue.line,
          body: issueBody(issue),
          marker,
        })),
        (i) => {
          state.postedCount = resumeFrom + i + 1;
        },
      );
    }

    const postedComments = pending.map((issue) => ({
      path: issue.file,
      line: issue.line ?? null,
      author: actorOfAgent(issue.reportedBy),
    }));

    // 검증 없이 올린 의견이라는 걸 PR을 읽는 사람도 알아야 한다. 세션 응답만으로는 안 남는다
    const notes: string[] = [];
    if (verifier === 'failed') notes.push('제안 검증을 못 돌려 리뷰어 제안을 검증 없이 옮겼다.');
    if (coverage && coverage.judged < coverage.total) {
      notes.push(`이슈 ${coverage.total}개 중 ${coverage.judged}개만 제안 검증 판정이 있다.`);
    }
    const summary =
      notes.length > 0 ? `${consensus.summary}\n\n${notes.join(' ')}` : consensus.summary;
    const pr = engine.review(prId, { reviewer, verdict, summary });
    state.completed = true;

    return JSON.stringify(
      {
        status: 'review_published',
        reviewSessionId: input.reviewSessionId,
        prId,
        verdict,
        reviewer,
        commentCount: postedComments.length,
        comments: postedComments,
        resumedFrom: prior ? prior.postedCount : 0,
        verifier,
        ...(coverage ? { verifierCoverage: coverage } : {}),
        prStatus: pr.status,
        round: pr.rounds.length,
        message:
          verdict === 'approve'
            ? 'PR에 approve를 남겼다. critical/high 결함이 없다.'
            : 'PR에 request_changes를 남겼다. 작성자가 코멘트를 받아 고칠 차례다.',
      },
      null,
      2,
    );
  } finally {
    engine.dispose();
  }
}
