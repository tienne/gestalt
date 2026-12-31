import {
  checkLineExcerpt,
  readSourceLines,
  resolveInsideRoot,
  type SourceFileCache,
} from '#core/core/source-location.js';
import { classifyCliCommand } from '#core/utils/read-only-tools.js';
import { blueprintCounts, blueprintOverBudget, deriveBlueprint } from './blueprint-layout.js';
import { deriveEr, erCounts, erOverBudget, isUnconfirmedFk } from './er-layout.js';
import { deriveLifecycle, lifecycleCounts, lifecycleOverBudget } from './lifecycle-layout.js';
import { resolveInfraPlacement } from './infra-placement.js';
import { indexMicroApps } from './micro-app.js';
import { SECRET_MASK, maskIrSecrets } from './secret-mask.js';
import type { IGNORED_FILE_TRACKED } from './commit-policy.js';
import { ALL_PACKS_VOCABULARY, irVocabulary, packById } from './packs/index.js';
import { KNOWLEDGE_DOC_KINDS } from './packs/knowledge.js';
import {
  FLOW_REF_KINDS,
  HARNESS_KINDS,
  PARENT_KINDS,
  PLACED_IN_TARGET_KINDS,
  hasCardDescription,
  type ArchitectureEdge,
  type ArchitectureFlow,
  type ArchitectureProjection,
  type ProjectionMessage,
  type ArchitectureIr,
  type ArchitectureNode,
  type DocInfo,
  type Evidence,
  type LineStyle,
  type NodeKind,
  type Platform,
  type UnresolvedQuestion,
} from './types.js';
import { suggestOne } from './did-you-mean.js';
import { drillLevelOwners, shouldDrillDown } from './drilldown.js';

/**
 * IR 전체를 거부하는 에러 코드. 문서(docs/architecture-view/validation.md) 표가 이 배열과 같은지 테스트가 본다
 */
export const ARCHITECTURE_VALIDATION_ERROR_CODES = [
  'SOLID_EDGE_WITHOUT_EVIDENCE',
  'CODE_EVIDENCE_NOT_FOUND',
  'PRIVATE_EXCERPT_PRESENT',
  'DANGLING_EDGE',
  'PARENT_NOT_FOUND',
  'PARENT_CYCLE',
  'INVALID_PARENT_KIND',
  'LIVE_COMMAND_NOT_READ_ONLY',
  'ACCOUNT_NOT_FOUND',
  'INVALID_ACCOUNT_KIND',
  'PLACED_IN_NOT_FOUND',
  'INVALID_PLACED_IN_KIND',
  'CLOUD_ID_IN_ID',
  'GROUP_MEMBER_NOT_FOUND',
  'DUPLICATE_GROUP_ID',
  'SERVES_SERVICE_WITH_APPS',
  'INVALID_LOADS_ENDS',
  'INVALID_HARNESS_EDGE_ENDS',
  'INVALID_CALL_ACTIONS',
  'UNKNOWN_MCP_ACTION',
  'MD_CODE_EVIDENCE',
  'FLOW_SERVICE_NOT_FOUND',
  'DUPLICATE_FLOW_ID',
  'FLOW_ACTOR_NOT_FOUND',
  'FLOW_STEP_NOT_FOUND',
  'FLOW_REF_NOT_FOUND',
  'INVALID_FLOW_REF_KIND',
  'SOLID_TRANSITION_WITHOUT_EVIDENCE',
  'DUPLICATE_STAGE_ID',
  'STAGE_NODE_NOT_FOUND',
  'STAGE_NODE_TWICE',
  'UNKNOWN_PACK',
  'KIND_NOT_IN_PACKS',
  'CODE_EVIDENCE_IN_DOC_REPO',
  'DUPLICATE_PROJECTION_ID',
  'DUPLICATE_MESSAGE_ID',
  'PROJECTION_NODE_NOT_FOUND',
  'PROJECTION_EDGE_NOT_FOUND',
  'PROJECTION_EDGE_MISMATCH',
  'PROJECTION_BLOCK_NOT_FOUND',
  'PROJECTION_BLOCK_SPLIT',
  'SOLID_MESSAGE_WITHOUT_EVIDENCE',
  'PROJECTION_EMPTY',
  'PROJECTION_SHAPE_FIELD',
  'PROJECTION_FLOW_NOT_FOUND',
  'DUPLICATE_PHASE_ID',
  'PROJECTION_PHASE_MESSAGE_NOT_FOUND',
  'PROJECTION_PHASE_REVERSED',
  'PROJECTION_PHASE_OVERLAP',
  'PROJECTION_PHASE_GAP',
  'INVALID_DESCRIBES_FROM',
  'SOLID_DESCRIBES',
  'COLUMN_REFERENCE_NOT_FOUND',
  'INVALID_COLUMN_REFERENCE_KIND',
] as const;

export type ArchitectureValidationErrorCode = (typeof ARCHITECTURE_VALIDATION_ERROR_CODES)[number];

export interface ArchitectureValidationError {
  code: ArchitectureValidationErrorCode;
  message: string;
  nodeId?: string;
  edgeId?: string;
  flowId?: string;
  stepId?: string;
  transitionId?: string;
  projectionId?: string;
  messageId?: string;
  phaseId?: string;
  /** 노드 컬럼의 근거나 외래 키에서 난 오류. nodeId와 함께 온다 */
  column?: string;
  evidenceIndex?: number;
  /** 못 찾은 id나 경로 대신 쓰려던 것으로 보이는 값 하나. 가까운 후보가 없으면 비운다 */
  suggestion?: string;
  /** CODE_EVIDENCE_NOT_FOUND에서 파일이 git으로 옮겨졌을 때 고쳐 쓸 위치 후보 */
  movedTo?: string[];
}

/**
 * 못 찾은 id 가운데 첫 번째로 가까운 후보가 있는 것에 제안 하나를 붙인다.
 * 여러 개를 한꺼번에 못 찾아도 제안은 하나만 싣는다(고치는 쪽이 하나씩 확인하게).
 */
function withNodeIdSuggestion(
  error: ArchitectureValidationError,
  missingIds: readonly string[],
  known: { keys(): Iterable<string> },
): ArchitectureValidationError {
  for (const id of missingIds) {
    const suggestion = suggestOne(id, known.keys());
    if (suggestion === undefined) continue;
    return {
      ...error,
      message: `${error.message} "${suggestion}"를 가리키려던 건지 확인한다.`,
      suggestion,
    };
  }
  return error;
}

/** 렌더를 막지 않는 알림. 저장하지 않고 validate와 render 응답에만 싣는다 */
export type ArchitectureValidationWarning =
  | DescriptionWarning
  | BudgetWarning
  | ExcerptMismatchWarning
  | InfraPlacementWarning
  | SecretMaskedWarning
  | IgnoredFileTrackedWarning
  | NodeTitlePathlikeWarning
  | DisplayNameLanguageWarning
  | LevelSummaryMissingWarning
  | FlowStepDescriptionMissingWarning;

/** 카드 제목(displayName이 없으면 label)이 경로나 파일 이름 꼴이다. 엔드포인트는 뺀다 */
export interface NodeTitlePathlikeWarning {
  code: 'NODE_TITLE_PATHLIKE';
  message: string;
  nodeIds: string[];
}

/** 설명 글 대부분이 한글인데 displayName에 한글이 없다 */
export interface DisplayNameLanguageWarning {
  code: 'DISPLAY_NAME_LANGUAGE';
  message: string;
  nodeIds: string[];
}

/** 드릴다운 레벨에 요약이 없다. root는 IR 최상위 summary, 나머지는 그 레벨을 여는 노드의 summary로 채운다 */
export interface LevelSummaryMissingWarning {
  code: 'LEVEL_SUMMARY_MISSING';
  message: string;
  levelIds: string[];
  /** 요약이 빠진 레벨을 여는 노드. root는 여는 노드가 없어 들지 않는다 */
  nodeIds: string[];
}

/** 흐름 단계에 description이 없다. 흐름마다 한 건씩 낸다 */
export interface FlowStepDescriptionMissingWarning {
  code: 'FLOW_STEP_DESCRIPTION_MISSING';
  message: string;
  flowId: string;
  stepIds: string[];
}

/** 공개 레포에서 .gitignore에 넣은 산출물을 git이 이미 추적하고 있다. 파일이 몇 개든 한 건으로 낸다 */
export interface IgnoredFileTrackedWarning {
  code: typeof IGNORED_FILE_TRACKED;
  message: string;
  /** 레포 루트 기준 경로 */
  paths: string[];
}

/** 산출물에 싣기 전에 비밀값을 가린 자리. 위치만 담고 값이나 값의 일부는 담지 않는다 */
export interface SecretMaskedWarning {
  code: 'SECRET_MASKED';
  message: string;
  nodeId?: string;
  edgeId?: string;
  flowId?: string;
  projectionId?: string;
  questionId?: string;
  stageId?: string;
  groupId?: string;
  repoId?: string;
  field: string;
}

/** 노드에 적은 provider나 region이 placedIn, parent, account에서 물려받을 값과 다르다. 그림은 노드에 적은 값을 따른다 */
export interface InfraPlacementWarning {
  code: 'INFRA_PLACEMENT_CONFLICT';
  message: string;
  field: 'provider' | 'region';
  nodeIds: string[];
}

export interface DescriptionWarning {
  code: 'NODE_DESCRIPTION_MISSING';
  message: string;
  nodeIds: string[];
}

/** public code 근거의 excerpt가 그 줄과 다르다. 코드가 바뀌어 줄이 밀렸을 때 난다 */
export interface ExcerptMismatchWarning {
  code: 'CODE_EVIDENCE_EXCERPT_MISMATCH';
  message: string;
  /** 근처에서 excerpt와 맞는 줄 번호. 가까운 순이고 못 찾았으면 비어 있다 */
  candidates: number[];
  nodeId?: string;
  edgeId?: string;
  flowId?: string;
  stepId?: string;
  transitionId?: string;
  projectionId?: string;
  messageId?: string;
  column?: string;
  evidenceIndex: number;
}

export type BudgetWarningCode =
  | 'LIFECYCLE_OVER_BUDGET'
  | 'BLUEPRINT_OVER_BUDGET'
  | 'ER_OVER_BUDGET'
  | 'DELTA_OVER_BUDGET';

/** 그림 한 장이 읽히는 양을 넘었다. 그리기는 하고 나누라고만 알린다 */
export interface BudgetWarning {
  code: BudgetWarningCode;
  message: string;
  /** 예산을 넘은 그림. 투영이면 투영 id다 */
  subjectId: string;
  counts: Record<string, number>;
}

export interface ValidatedIr {
  ir: ArchitectureIr;
  drawableNodeIds: Set<string>;
  drawableEdgeIds: Set<string>;
  /** 근거가 있는 흐름 단계. 없는 단계는 그리지 않고 질문으로 간다 */
  drawableStepIds: Set<string>;
  /** 근거가 있고 양 끝 단계가 그려지는 전이 */
  drawableTransitionIds: Set<string>;
  /** 근거가 있고 양 끝 노드가 그려지는 투영 메시지. 투영이 없으면 비어 있다 */
  drawableMessageIds?: Set<string>;
  /** 그릴 것이 하나라도 남는 투영. compare는 묶음 노드 중 하나라도 그려지면 남는다 */
  drawableProjectionIds?: Set<string>;
  autoUnresolved: UnresolvedQuestion[];
  warnings: ArchitectureValidationWarning[];
}

export interface ValidateArchitectureIrOptions {
  /** 비우면 ir.repos의 root를 쓴다 */
  repoRoots?: Record<string, string>;
  /** 기본 true. false면 code 근거의 파일 존재와 줄 범위를 확인하지 않는다 */
  checkFiles?: boolean;
  /**
   * 근거 파일이 없을 때 git에서 옮겨 간 경로를 찾는다. 레포 루트 기준 상대 경로 목록을 돌려준다.
   * validator는 git을 직접 부르지 않는다. 호출하는 쪽(MCP 도구)이 git 기반 구현을 넣는다
   */
  findMoved?: FindMovedFile;
}

export type FindMovedFile = (repoId: string, root: string, relPath: string) => readonly string[];

export type ValidateArchitectureIrResult =
  | { ok: true; value: ValidatedIr }
  | { ok: false; errors: ArchitectureValidationError[] };

export const CODE_LOCATION_RE = /^([^:]+):(.+):(\d+)$/;
/** AWS 계정 ID 꼴(숫자 12자리). 앞뒤가 숫자면 더 긴 수의 일부라 계정 ID로 보지 않는다 */
export const ACCOUNT_ID_RE = /(?<!\d)\d{12}(?!\d)/g;
// CloudFront 배포 ID 꼴. 대문자 id나 이름과 헷갈릴 수 있어 이름은 cdn 노드에서만, 질문 글자는 통째로 가린다
const DISTRIBUTION_ID_RE = /\bE[0-9A-Z]{12,13}\b/g;

// live 근거만 있는 선은 점선이다. 조회는 지금 그렇다는 사실이지 코드가 그렇게 만든다는 증거가 아니라서
// 다음 배포에 바뀔 수 있다. 코드나 스펙이 함께 있어야 실선이 된다
export function deriveLineStyle(evidence: Evidence[]): LineStyle {
  return evidence.some((e) => e.type === 'code' || e.type === 'spec') ? 'solid' : 'dashed';
}

interface CodeLocationVerdict {
  /** 파일이나 줄 범위가 틀렸다. 오류로 낸다 */
  problem?: string;
  /** 파일이 없을 때 옮겨 간 자리로 고쳐 쓴 위치 후보(<repo>:<새 경로>:<줄>) */
  movedTo?: string[];
  /** excerpt가 그 줄과 다르다. 경고로 낸다 */
  mismatch?: { message: string; candidates: number[] };
}

/** code 근거 위치가 실제 파일의 실제 줄을 가리키는지 본다. 문제가 없으면 빈 객체 */
function checkCodeLocation(
  location: string,
  excerpt: string | undefined,
  repoRoots: Record<string, string>,
  cache: SourceFileCache,
  findMoved?: FindMovedFile,
): CodeLocationVerdict {
  const match = CODE_LOCATION_RE.exec(location);
  if (!match) {
    return { problem: `code 근거 위치 "${location}"가 <repoId>:<relPath>:<line> 꼴이 아니다.` };
  }
  const repoId = match[1]!;
  const relPath = match[2]!;
  const line = Number(match[3]!);
  const root = repoRoots[repoId];
  if (!root) {
    return { problem: `code 근거 위치 "${location}"의 레포 "${repoId}"를 repos에서 찾지 못했다.` };
  }
  const resolved = resolveInsideRoot(root, relPath);
  if (!resolved.ok) {
    return {
      problem:
        resolved.reason === 'absolute'
          ? `code 근거 위치 "${location}"의 경로가 절대 경로다. 레포 루트 기준 상대 경로여야 한다.`
          : `code 근거 위치 "${location}"의 경로가 레포 루트 밖을 가리킨다.`,
    };
  }
  // 저장 IR에서 다시 들어온 가린 excerpt는 코드 줄과 같을 수 없다. 가린 자리 앞까지만 맞춘다
  // 맨 앞이 가려졌으면 줄 범위만 보고 여러 줄 excerpt면 가린 자리 뒤 줄도 대조에서 빠진다
  const maskAt = excerpt?.indexOf(SECRET_MASK) ?? -1;
  const comparable = maskAt === -1 ? excerpt : excerpt!.slice(0, maskAt);
  const check = checkLineExcerpt(readSourceLines(resolved.abs, cache), line, comparable);
  switch (check.status) {
    case 'missing_file': {
      const problem = `code 근거 위치 "${location}"의 파일이 레포 "${repoId}"에 없다.`;
      const movedTo = movedLocations(repoId, root, relPath, line, cache, findMoved);
      if (movedTo.length === 0) return { problem };
      return { problem: `${problem} git에서 ${movedTo.join(', ')}(으)로 옮겨진 것 같다.`, movedTo };
    }
    case 'out_of_range':
      return {
        problem: `code 근거 위치 "${location}"의 줄 번호 ${line}이 파일 범위(1~${check.lineCount}) 밖이다.`,
      };
    case 'moved':
      return {
        mismatch: {
          message: `code 근거 위치 "${location}"의 줄이 excerpt와 다르다. 줄이 밀린 것 같다. 후보 줄: ${check.candidates.join(', ')}.`,
          candidates: check.candidates,
        },
      };
    case 'mismatch':
      return {
        mismatch: {
          message: `code 근거 위치 "${location}"의 줄이 excerpt와 다르고 위아래 200줄 안에서도 같은 줄을 찾지 못했다.`,
          candidates: [],
        },
      };
    default:
      return {};
  }
}

/**
 * code 근거가 모두 지금 있는 파일의 범위 안 줄을 가리키는지 보는 함수를 만든다.
 * validate가 CODE_EVIDENCE_NOT_FOUND로 막는 경우만 false다. excerpt 불일치는 경고라 따지지 않는다.
 * 병합이 지난 흐름과 투영을 이어 싣기 전에 거르는 데 쓴다. 만든 함수끼리 파일 캐시를 함께 쓴다
 */
export function createCodeEvidenceCheck(
  repoRoots: Record<string, string>,
): (evidence: readonly Evidence[]) => boolean {
  const cache: SourceFileCache = new Map();
  return (evidence) =>
    evidence.every(
      (ev) =>
        ev.type !== 'code' ||
        checkCodeLocation(ev.location, undefined, repoRoots, cache).problem === undefined,
    );
}

/** 옮겨 간 후보 중 지금 실제로 있는 파일만 남긴다. 줄 번호는 그대로 두고 세션이 excerpt로 다시 맞춘다 */
function movedLocations(
  repoId: string,
  root: string,
  relPath: string,
  line: number,
  cache: SourceFileCache,
  findMoved: FindMovedFile | undefined,
): string[] {
  if (!findMoved) return [];
  let candidates: readonly string[];
  try {
    candidates = findMoved(repoId, root, relPath);
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const candidate of candidates) {
    if (candidate === relPath) continue;
    const resolved = resolveInsideRoot(root, candidate);
    if (!resolved.ok || readSourceLines(resolved.abs, cache) === null) continue;
    const location = `${repoId}:${candidate}:${line}`;
    if (!out.includes(location)) out.push(location);
  }
  return out;
}

function checkEvidenceList(
  evidence: Evidence[],
  owner:
    | { nodeId: string }
    | { nodeId: string; column: string }
    | { edgeId: string }
    | { flowId: string; stepId: string }
    | { flowId: string; transitionId: string }
    | { projectionId: string; messageId: string },
  ctx: {
    checkFiles: boolean;
    repoRoots: Record<string, string>;
    cache: SourceFileCache;
    warnings: ExcerptMismatchWarning[];
    findMoved?: FindMovedFile;
  },
  errors: ArchitectureValidationError[],
): void {
  evidence.forEach((ev, evidenceIndex) => {
    if (ev.visibility === 'private' && ev.excerpt !== undefined) {
      errors.push({
        code: 'PRIVATE_EXCERPT_PRESENT',
        message:
          ev.type === 'live'
            ? `private live 근거 "${ev.location}"에 조회 응답 원문(excerpt)이 들어 있다. 명령과 조회 시각만 남긴다.`
            : `private 근거 "${ev.location}"에 excerpt가 들어 있다. private 근거는 원문을 싣지 않는다.`,
        ...owner,
        evidenceIndex,
      });
    }
    if (ev.type === 'live' && ev.command !== undefined) {
      const verdict = classifyCliCommand(ev.command);
      if (verdict !== 'allow') {
        errors.push({
          code: 'LIVE_COMMAND_NOT_READ_ONLY',
          message: `live 근거의 명령 "${ev.command}"이 읽기 전용 조회로 판정되지 않는다(${verdict}). 하위 명령은 list, get, describe만 쓴다.`,
          ...owner,
          evidenceIndex,
        });
      }
    }
    if (ev.type === 'code' && ctx.checkFiles) {
      const verdict = checkCodeLocation(
        ev.location,
        ev.visibility === 'public' ? ev.excerpt : undefined,
        ctx.repoRoots,
        ctx.cache,
        ctx.findMoved,
      );
      if (verdict.problem) {
        errors.push({
          code: 'CODE_EVIDENCE_NOT_FOUND',
          message: verdict.problem,
          ...owner,
          evidenceIndex,
          ...(verdict.movedTo ? { movedTo: verdict.movedTo } : {}),
        });
      } else if (verdict.mismatch) {
        ctx.warnings.push({
          code: 'CODE_EVIDENCE_EXCERPT_MISMATCH',
          message: verdict.mismatch.message,
          candidates: verdict.mismatch.candidates,
          ...owner,
          evidenceIndex,
        });
      }
    }
  });
}

/**
 * 외래 키는 db_table 노드를 가리켜야 한다. 대상이 컬럼을 적었으면 가리킨 컬럼도 거기 있어야 한다.
 * 대상이 컬럼을 하나도 안 적었으면 없다고 단정할 수 없어 거부하지 않는다
 */
function checkColumnReferences(ir: ArchitectureIr, errors: ArchitectureValidationError[]): void {
  const byId = new Map(ir.nodes.map((n) => [n.id, n]));
  for (const node of ir.nodes) {
    for (const c of node.columns ?? []) {
      const ref = c.references;
      if (ref === undefined) continue;
      const where = `노드 "${node.id}"의 컬럼 "${c.name}"`;
      const target = byId.get(ref.table);
      if (target === undefined) {
        errors.push({
          code: 'COLUMN_REFERENCE_NOT_FOUND',
          message: `${where}가 가리킨 테이블 "${ref.table}"가 nodes에 없다.`,
          nodeId: node.id,
          column: c.name,
        });
        continue;
      }
      if (target.kind !== 'db_table') {
        errors.push({
          code: 'INVALID_COLUMN_REFERENCE_KIND',
          message: `${where}가 가리킨 "${ref.table}"는 ${target.kind} 노드다. 외래 키는 db_table을 가리킨다.`,
          nodeId: node.id,
          column: c.name,
        });
        continue;
      }
      if (
        ref.column !== undefined &&
        target.columns !== undefined &&
        target.columns.length > 0 &&
        !target.columns.some((tc) => tc.name === ref.column)
      ) {
        errors.push({
          code: 'COLUMN_REFERENCE_NOT_FOUND',
          message: `${where}가 가리킨 컬럼 "${ref.table}.${ref.column}"가 그 테이블의 columns에 없다.`,
          nodeId: node.id,
          column: c.name,
        });
      }
    }
  }
}

function checkGroups(ir: ArchitectureIr, errors: ArchitectureValidationError[]): void {
  const nodeIds = new Set(ir.nodes.map((n) => n.id));
  const seen = new Set<string>();
  for (const group of ir.groups ?? []) {
    if (seen.has(group.id)) {
      errors.push({ code: 'DUPLICATE_GROUP_ID', message: `그룹 id "${group.id}"가 겹친다.` });
    }
    seen.add(group.id);
    for (const member of group.members) {
      if (nodeIds.has(member)) continue;
      errors.push({
        code: 'GROUP_MEMBER_NOT_FOUND',
        message: `그룹 "${group.id}"의 member "${member}"가 nodes에 없다.`,
        nodeId: member,
      });
    }
  }
}

// 한 노드를 두 구간에 이름으로 올리면 어느 칸에 설지 입력 순서가 정하게 된다. 세션이 의도를 밝히게 거부한다
function checkStages(ir: ArchitectureIr, errors: ArchitectureValidationError[]): void {
  const nodeIds = new Set(ir.nodes.map((n) => n.id));
  const seen = new Set<string>();
  const listedIn = new Map<string, string>();
  for (const stage of ir.stages ?? []) {
    if (seen.has(stage.id)) {
      errors.push({ code: 'DUPLICATE_STAGE_ID', message: `구간 id "${stage.id}"가 겹친다.` });
    }
    seen.add(stage.id);
    for (const id of stage.nodes ?? []) {
      if (!nodeIds.has(id)) {
        errors.push({
          code: 'STAGE_NODE_NOT_FOUND',
          message: `구간 "${stage.id}"의 노드 "${id}"가 nodes에 없다.`,
          nodeId: id,
        });
        continue;
      }
      const other = listedIn.get(id);
      if (other !== undefined && other !== stage.id) {
        errors.push({
          code: 'STAGE_NODE_TWICE',
          message: `노드 "${id}"가 구간 "${other}"와 "${stage.id}"에 함께 올라 있다. 한 구간에만 둔다.`,
          nodeId: id,
        });
      }
      listedIn.set(id, stage.id);
    }
  }
}

function checkAccounts(ir: ArchitectureIr, errors: ArchitectureValidationError[]): void {
  const byId = new Map(ir.nodes.map((n) => [n.id, n]));
  for (const node of ir.nodes) {
    if (node.account === undefined) continue;
    const account = byId.get(node.account);
    if (!account) {
      errors.push(
        withNodeIdSuggestion(
          {
            code: 'ACCOUNT_NOT_FOUND',
            message: `노드 "${node.id}"의 account "${node.account}"가 nodes에 없다.`,
            nodeId: node.id,
          },
          [node.account],
          byId,
        ),
      );
    } else if (account.kind !== 'cloud_account') {
      errors.push({
        code: 'INVALID_ACCOUNT_KIND',
        message: `노드 "${node.id}"의 account는 cloud_account 노드여야 하는데 ${account.kind}다.`,
        nodeId: node.id,
      });
    }
  }
}

function checkPlacedIn(ir: ArchitectureIr, errors: ArchitectureValidationError[]): void {
  const byId = new Map(ir.nodes.map((n) => [n.id, n]));
  for (const node of ir.nodes) {
    if (node.placedIn === undefined) continue;
    const target = byId.get(node.placedIn);
    if (!target) {
      errors.push(
        withNodeIdSuggestion(
          {
            code: 'PLACED_IN_NOT_FOUND',
            message: `노드 "${node.id}"의 placedIn "${node.placedIn}"가 nodes에 없다.`,
            nodeId: node.id,
          },
          [node.placedIn],
          byId,
        ),
      );
    } else if (!PLACED_IN_TARGET_KINDS.includes(target.kind)) {
      errors.push({
        code: 'INVALID_PLACED_IN_KIND',
        message: `노드 "${node.id}"의 placedIn은 ${PLACED_IN_TARGET_KINDS.join(', ')} 노드여야 하는데 ${target.kind}다.`,
        nodeId: node.id,
      });
    }
  }
}

// 노드마다 한 건씩 내면 큰 그림에서 응답이 그만큼 불어나 필드 하나에 묶는다
function infraPlacementWarnings(nodes: readonly ArchitectureNode[]): InfraPlacementWarning[] {
  const { conflicts } = resolveInfraPlacement(nodes);
  return (['provider', 'region'] as const).flatMap((field) => {
    const ids = conflicts[field];
    if (ids.length === 0) return [];
    return [
      {
        code: 'INFRA_PLACEMENT_CONFLICT' as const,
        message: `${ids.length}개 노드의 ${field}가 placedIn, parent, account에서 물려받을 값과 다르다. 그림은 노드에 적은 값을 따른다.`,
        field,
        nodeIds: ids,
      },
    ];
  });
}

// id는 HTML 속성과 주소창 해시에 그대로 실려 공유본에서도 못 가린다. 계정 ID와 배포 ID는 label에만 두고 id는 별칭으로 짓게 한다
const accountLike = (id: string): boolean => new RegExp(ACCOUNT_ID_RE.source).test(id);
const distributionLike = (id: string): boolean => new RegExp(DISTRIBUTION_ID_RE.source).test(id);

/** 이 id가 공유본에서 못 가리는 클라우드 식별자를 담는지. kind를 모르면(엣지) 계정 ID만 본다 */
export function idCarriesCloudId(id: string, kind?: NodeKind): boolean {
  return accountLike(id) || (kind === 'cdn' && distributionLike(id));
}

function checkIdsForCloudIds(ir: ArchitectureIr, errors: ArchitectureValidationError[]): void {
  for (const node of ir.nodes) {
    const what = accountLike(node.id)
      ? '계정 ID로 보이는 12자리 숫자'
      : idCarriesCloudId(node.id, node.kind)
        ? 'CDN 배포 ID'
        : undefined;
    if (what === undefined) continue;
    errors.push({
      code: 'CLOUD_ID_IN_ID',
      message: `노드 id "${node.id}"에 ${what}가 들어 있다. id는 별칭(prod-customer 같은)으로 짓고 실제 ID는 label에 둔다.`,
      nodeId: node.id,
    });
  }
  for (const edge of ir.edges) {
    if (!accountLike(edge.id)) continue;
    errors.push({
      code: 'CLOUD_ID_IN_ID',
      message: `엣지 id "${edge.id}"에 계정 ID로 보이는 12자리 숫자가 들어 있다. id는 별칭으로 짓는다.`,
      edgeId: edge.id,
    });
  }
}

function checkParents(ir: ArchitectureIr, errors: ArchitectureValidationError[]): void {
  const byId = new Map(ir.nodes.map((n) => [n.id, n]));
  for (const node of ir.nodes) {
    if (node.parent === undefined) continue;
    const parent = byId.get(node.parent);
    if (!parent) {
      errors.push(
        withNodeIdSuggestion(
          {
            code: 'PARENT_NOT_FOUND',
            message: `노드 "${node.id}"의 parent "${node.parent}"가 nodes에 없다.`,
            nodeId: node.id,
          },
          [node.parent],
          byId,
        ),
      );
      continue;
    }
    // 고리에 걸린 노드마다 한 번씩만 알린다. 고리 밖에서 고리로 들어가는 노드는 고리 쪽 에러로 충분하다
    const seen = new Set<string>([node.id]);
    let cursor: ArchitectureNode | undefined = parent;
    while (cursor) {
      if (cursor.id === node.id) {
        errors.push({
          code: 'PARENT_CYCLE',
          message: `노드 "${node.id}"의 parent를 따라가면 자기 자신으로 돌아온다.`,
          nodeId: node.id,
        });
        break;
      }
      if (seen.has(cursor.id) || cursor.parent === undefined) break;
      seen.add(cursor.id);
      cursor = byId.get(cursor.parent);
    }
    const allowed =
      node.kind === 'endpoint' && node.protocol !== 'mcp' ? undefined : PARENT_KINDS[node.kind];
    if (!allowed?.includes(parent.kind)) {
      errors.push({
        code: 'INVALID_PARENT_KIND',
        message: allowed
          ? `${node.kind} 노드 "${node.id}"의 parent는 ${allowed.join(' 또는 ')}여야 하는데 ${parent.kind}다.`
          : `${node.kind} 노드 "${node.id}"는 parent를 가질 수 없다.`,
        nodeId: node.id,
      });
    }
  }
}

/**
 * 마이크로 프론트엔드 규칙. 호스트와 리모트는 버킷, CDN, 도메인을 따로 가지므로 서빙 사슬은 자기 앱을 가리켜야 한다.
 * 앱이 달린 서비스를 serves로 가리키면 어느 앱 인프라인지 구조에서 사라져 거부한다
 */
function checkMicroApps(ir: ArchitectureIr, errors: ArchitectureValidationError[]): void {
  const byId = new Map(ir.nodes.map((n) => [n.id, n]));
  const grouped = new Set(
    ir.nodes.filter((n) => n.kind === 'micro_app' && n.parent !== undefined).map((n) => n.parent!),
  );
  for (const edge of ir.edges) {
    if (edge.kind === 'serves' && grouped.has(edge.to)) {
      errors.push({
        code: 'SERVES_SERVICE_WITH_APPS',
        message: `엣지 "${edge.id}"가 micro_app이 달린 서비스 "${edge.to}"를 serves로 가리킨다. 서빙 사슬은 그 인프라를 쓰는 호스트나 리모트 micro_app을 가리켜야 한다.`,
        edgeId: edge.id,
      });
    }
    if (edge.kind !== 'loads') continue;
    const ends = [edge.from, edge.to].map((id) => byId.get(id)?.kind);
    if (ends.every((k) => k === 'micro_app' || k === undefined)) continue;
    // 하네스 클라이언트가 플러그인을 읽어 들이는 것도 런타임 로드다
    if (ends[0] === 'client' && (ends[1] === 'service' || ends[1] === undefined)) continue;
    // MCP 서버의 레지스트리가 AGENT.md를 읽어 세션에 넘기는 자리다. 스킬이 안 띄우는 에이전트는 이 선으로만 그림에 닿는다
    if (ends[0] === 'app_module' && (ends[1] === 'agent' || ends[1] === undefined)) continue;
    errors.push({
      code: 'INVALID_LOADS_ENDS',
      message: `loads 엣지 "${edge.id}"는 micro_app에서 micro_app으로, client에서 service로, app_module에서 agent로만 이을 수 있는데 ${ends.join(' → ')}다.`,
      edgeId: edge.id,
    });
  }
}

/** root 없는 레포는 문서 묶음이다. 그 레포를 가리키는 code 근거는 확인할 파일이 없으니 실선 근거로 못 쓴다 */
function checkDocRepos(ir: ArchitectureIr, errors: ArchitectureValidationError[]): void {
  const docRepos = new Set(ir.repos.filter((r) => r.root === undefined).map((r) => r.id));
  if (docRepos.size === 0) return;
  const check = (
    evidence: Evidence[],
    owner:
      | { nodeId: string }
      | { nodeId: string; column: string }
      | { edgeId: string }
      | { flowId: string; stepId: string }
      | { flowId: string; transitionId: string }
      | { projectionId: string; messageId: string },
  ): void =>
    evidence.forEach((ev, evidenceIndex) => {
      const repoId = ev.type === 'code' ? CODE_LOCATION_RE.exec(ev.location)?.[1] : undefined;
      if (repoId === undefined || !docRepos.has(repoId)) return;
      errors.push({
        code: 'CODE_EVIDENCE_IN_DOC_REPO',
        message: `code 근거 "${ev.location}"가 root 없는 문서 묶음 "${repoId}"를 가리킨다. 문서면 doc 근거로 적는다.`,
        ...owner,
        evidenceIndex,
      });
    });
  for (const n of ir.nodes) {
    check(n.evidence, { nodeId: n.id });
    for (const list of Object.values(n.platformEvidence ?? {})) check(list, { nodeId: n.id });
    for (const c of n.columns ?? []) check(c.evidence ?? [], { nodeId: n.id, column: c.name });
  }
  for (const e of ir.edges) check(e.evidence, { edgeId: e.id });
  for (const f of ir.flows ?? []) {
    for (const st of f.steps) check(st.evidence, { flowId: f.id, stepId: st.id });
    for (const t of f.transitions) check(t.evidence, { flowId: f.id, transitionId: t.id });
  }
  for (const p of ir.projections ?? []) {
    for (const m of p.messages) check(m.evidence, { projectionId: p.id, messageId: m.id });
  }
}

/** 노드와 엣지 kind는 IR이 적은 팩(requires 포함)에 있어야 한다. 안 적은 팩의 kind가 섞이면 어떤 범례로 읽을지 정할 수 없다 */
function checkPacks(ir: ArchitectureIr, errors: ArchitectureValidationError[]): void {
  for (const id of ir.packs ?? []) {
    if (packById(id) === undefined) {
      errors.push({ code: 'UNKNOWN_PACK', message: `packs의 "${id}"는 없는 팩이다.` });
    }
  }
  const vocab = irVocabulary(ir);
  const declared = vocab.packIds.join(', ');
  for (const node of ir.nodes) {
    if (!(node.kind in vocab.nodeKinds)) {
      errors.push({
        code: 'KIND_NOT_IN_PACKS',
        message: `노드 "${node.id}"의 kind ${node.kind}는 이 IR의 팩(${declared})에 없다. packs에 그 kind가 든 팩을 더한다.`,
        nodeId: node.id,
      });
    }
  }
  for (const edge of ir.edges) {
    if (!(edge.kind in vocab.edgeKinds)) {
      errors.push({
        code: 'KIND_NOT_IN_PACKS',
        message: `엣지 "${edge.id}"의 kind ${edge.kind}는 이 IR의 팩(${declared})에 없다. packs에 그 kind가 든 팩을 더한다.`,
        edgeId: edge.id,
      });
    }
  }
}

/** 양 끝 kind를 정해둔 엣지. 규칙은 팩의 edgeKinds.ends에 있고 키에 없는 엣지 kind는 여기서 보지 않는다 */
const HARNESS_EDGE_ENDS: Partial<
  Record<ArchitectureEdge['kind'], { from: readonly string[]; to: readonly string[] }>
> = Object.fromEntries(
  Object.entries(ALL_PACKS_VOCABULARY.edgeKinds).flatMap(([k, d]) =>
    d.ends === undefined ? [] : [[k, d.ends]],
  ),
);

function isMcpEndpoint(node: ArchitectureNode | undefined): boolean {
  return node?.kind === 'endpoint' && node.protocol === 'mcp';
}

function checkHarnessEdges(ir: ArchitectureIr, errors: ArchitectureValidationError[]): void {
  const byId = new Map(ir.nodes.map((n) => [n.id, n]));
  for (const edge of ir.edges) {
    const from = byId.get(edge.from);
    const to = byId.get(edge.to);
    // 끝점이 없는 엣지는 DANGLING_EDGE가 따로 잡는다
    if (from === undefined || to === undefined) continue;
    const ends = HARNESS_EDGE_ENDS[edge.kind];
    if (ends !== undefined && (!ends.from.includes(from.kind) || !ends.to.includes(to.kind))) {
      errors.push({
        code: 'INVALID_HARNESS_EDGE_ENDS',
        message: `${edge.kind} 엣지 "${edge.id}"는 ${ends.from.join(', ')}에서 ${ends.to.join(', ')}로만 이을 수 있는데 ${from.kind} → ${to.kind}다.`,
        edgeId: edge.id,
      });
    }
    if (edge.kind === 'calls' && (from.kind === 'skill' || from.kind === 'agent')) {
      if (to.kind !== 'endpoint') {
        errors.push({
          code: 'INVALID_HARNESS_EDGE_ENDS',
          message: `calls 엣지 "${edge.id}"는 ${from.kind}에서 endpoint로만 이을 수 있는데 ${to.kind}를 가리킨다. 다른 스킬은 invokes, 에이전트는 spawns로 잇는다.`,
          edgeId: edge.id,
        });
      }
    }
    if (edge.actions === undefined) continue;
    if (edge.kind !== 'calls' || !isMcpEndpoint(to)) {
      errors.push({
        code: 'INVALID_CALL_ACTIONS',
        message: `엣지 "${edge.id}"에 actions가 있다. actions는 mcp endpoint로 가는 calls에만 단다.`,
        edgeId: edge.id,
      });
      continue;
    }
    if (to.actions === undefined) continue;
    const unknown = edge.actions.filter((a) => !to.actions!.includes(a));
    if (unknown.length === 0) continue;
    errors.push({
      code: 'UNKNOWN_MCP_ACTION',
      message: `엣지 "${edge.id}"가 도구 "${to.label}"에 없는 action ${unknown.map((a) => `"${a}"`).join(', ')}을 부른다. 도구의 actions는 ${to.actions.join(', ')}이다.`,
      edgeId: edge.id,
    });
  }
}

/**
 * describes는 문서가 말한 연결이다. 보내는 쪽은 문서여야 하고 선은 늘 점선이다.
 * 가리킨 파일이 있어도 문서 서술이 코드와 맞는지는 모르기 때문이다. 확인 여부는 docLink.refs의 verified로 따로 보인다
 */
function checkDescribes(ir: ArchitectureIr, errors: ArchitectureValidationError[]): void {
  const byId = new Map(ir.nodes.map((n) => [n.id, n]));
  for (const edge of ir.edges) {
    if (edge.kind !== 'describes') continue;
    const from = byId.get(edge.from);
    if (from !== undefined && from.kind !== 'document' && from.kind !== 'design_screen') {
      errors.push({
        code: 'INVALID_DESCRIBES_FROM',
        message: `describes 엣지 "${edge.id}"는 document나 design_screen에서 나가야 하는데 ${from.kind}에서 나간다.`,
        edgeId: edge.id,
      });
    }
    if (edge.lineStyle === 'solid') {
      errors.push({
        code: 'SOLID_DESCRIBES',
        message: `describes 엣지 "${edge.id}"가 실선이다. 문서가 가리킨 연결은 파일이 있어도 점선으로 그린다.`,
        edgeId: edge.id,
      });
    }
  }
}

const MD_PATH_RE = /\.mdx?$/i;

/**
 * 하네스 IR에서 md 파일 줄을 code 근거로 받는 자리를 스킬과 에이전트로 좁힌다. 세션이 실행하는 지시문만 코드로 친다.
 * README나 docs의 언급까지 실선이 되면 문서에 적힌 계획과 실제 동작이 그림에서 안 갈린다.
 * 웹 IR은 README 줄을 code로 써 온 결과가 있어 하네스 kind가 있을 때만 건다
 */
function checkMdCodeEvidence(ir: ArchitectureIr, errors: ArchitectureValidationError[]): void {
  if (!ir.nodes.some((n) => HARNESS_KINDS.includes(n.kind))) return;
  const byId = new Map(ir.nodes.map((n) => [n.id, n]));
  const instructionKind = (id: string): boolean => {
    const kind = byId.get(id)?.kind;
    return kind === 'skill' || kind === 'agent';
  };
  const mdIndexes = (evidence: Evidence[]): number[] =>
    evidence.flatMap((ev, i) => {
      if (ev.type !== 'code') return [];
      const match = CODE_LOCATION_RE.exec(ev.location);
      return match && MD_PATH_RE.test(match[2]!) ? [i] : [];
    });
  const message = (location: string, subject: string): string =>
    `${subject}의 code 근거 "${location}"가 md 파일이다. md 줄을 code로 받는 건 skill, agent 노드와 그 둘에서 나가는 엣지뿐이다. 문서 언급이면 doc 근거로 바꾼다.`;
  for (const node of ir.nodes) {
    if (instructionKind(node.id)) continue;
    for (const i of mdIndexes(node.evidence)) {
      errors.push({
        code: 'MD_CODE_EVIDENCE',
        message: message(node.evidence[i]!.location, `노드 "${node.id}"`),
        nodeId: node.id,
        evidenceIndex: i,
      });
    }
  }
  for (const edge of ir.edges) {
    if (instructionKind(edge.from)) continue;
    for (const i of mdIndexes(edge.evidence)) {
      errors.push({
        code: 'MD_CODE_EVIDENCE',
        message: message(edge.evidence[i]!.location, `엣지 "${edge.id}"`),
        edgeId: edge.id,
        evidenceIndex: i,
      });
    }
  }
}

// 자동 질문은 페이지에 그대로 보이므로 사람이 부르는 이름으로 묻는다
function nameOf(node: ArchitectureNode): string {
  return node.displayName ?? node.label;
}

const PLATFORM_QUESTION: Record<Platform, string> = {
  web: '웹',
  android: 'Android 앱',
  ios: 'iOS 앱',
};

/** 서비스나 그 서비스에 달린 micro_app을 버킷이나 서버가 서빙하는지 */
function isServedByWebHost(
  serviceId: string,
  edges: ArchitectureEdge[],
  nodeById: Map<string, ArchitectureNode>,
  drawableEdgeIds: Set<string>,
): boolean {
  const target = (id: string): boolean => {
    const n = nodeById.get(id);
    return id === serviceId || (n?.kind === 'micro_app' && n.parent === serviceId);
  };
  return edges.some(
    (e) =>
      e.kind === 'serves' &&
      target(e.to) &&
      drawableEdgeIds.has(e.id) &&
      (nodeById.get(e.from)?.kind === 'bucket' || nodeById.get(e.from)?.kind === 'deploy_target'),
  );
}

function hasQuestionFor(
  unresolved: UnresolvedQuestion[],
  subject: UnresolvedQuestion['subject'],
): boolean {
  return unresolved.some(
    (q) =>
      q.subject.nodeId === subject.nodeId &&
      q.subject.edgeId === subject.edgeId &&
      q.subject.stepId === subject.stepId &&
      q.subject.transitionId === subject.transitionId &&
      q.subject.messageId === subject.messageId,
  );
}

type EvidenceCtx = Parameters<typeof checkEvidenceList>[2];

/** 메시지가 기대는 근거. 자기 근거에 가리킨 엣지의 근거를 더한다 */
function messageEvidence(
  m: ProjectionMessage,
  edgeById: ReadonlyMap<string, ArchitectureEdge>,
): Evidence[] {
  const edge = m.edge !== undefined ? edgeById.get(m.edge) : undefined;
  return edge ? [...m.evidence, ...edge.evidence] : m.evidence;
}

/**
 * 투영 구조 검사. 투영은 지도를 가리키기만 하므로 지도에 없는 노드와 엣지를 적으면 거부한다.
 * 메시지 id는 투영을 넘어 겹치면 안 된다. 질문의 messageId가 투영 id 없이 가리키기 때문이다
 */
function checkProjections(
  ir: ArchitectureIr,
  ctx: EvidenceCtx,
  errors: ArchitectureValidationError[],
): void {
  const nodeIds = new Set(ir.nodes.map((n) => n.id));
  const edgeById = new Map(ir.edges.map((e) => [e.id, e]));
  const projectionIds = new Set<string>();
  const messageIds = new Set<string>();
  for (const p of ir.projections ?? []) {
    if (projectionIds.has(p.id)) {
      errors.push({
        code: 'DUPLICATE_PROJECTION_ID',
        message: `투영 id "${p.id}"가 두 번 나온다.`,
        projectionId: p.id,
      });
    }
    projectionIds.add(p.id);
    const missingNode = (id: string, where: string, messageId?: string): void => {
      if (nodeIds.has(id)) return;
      errors.push({
        code: 'PROJECTION_NODE_NOT_FOUND',
        message: `투영 "${p.id}"의 ${where} "${id}"가 nodes에 없다. 지도에 근거와 함께 먼저 넣는다.`,
        projectionId: p.id,
        ...(messageId !== undefined ? { messageId } : {}),
      });
    };
    for (const id of p.participants ?? []) missingNode(id, 'participants');
    checkProjectionShape(p, errors);
    if (p.shape === 'er') {
      const kindById = new Map(ir.nodes.map((n) => [n.id, n.kind]));
      for (const id of erNonTableParticipants(p, kindById)) {
        errors.push({
          code: 'PROJECTION_SHAPE_FIELD',
          message: `투영 "${p.id}"는 er인데 participants의 "${id}"가 ${kindById.get(id)} 노드다. er은 db_table만 그린다.`,
          projectionId: p.id,
        });
      }
    }
    if (FLOW_SHAPES.has(p.shape) && p.flow !== undefined) checkProjectionFlow(ir, p, errors);
    for (const side of p.sides ?? []) {
      for (const id of side.nodes) missingNode(id, `묶음 "${side.id}"의 nodes`);
    }
    const participants = p.participants !== undefined ? new Set(p.participants) : undefined;
    const blockIds = new Set((p.blocks ?? []).map((b) => b.id));
    const closedBlocks = new Set<string>();
    let openBlock: string | undefined;
    for (const m of p.messages) {
      const at = { projectionId: p.id, messageId: m.id };
      if (messageIds.has(m.id)) {
        errors.push({
          code: 'DUPLICATE_MESSAGE_ID',
          message: `메시지 id "${m.id}"가 두 번 나온다. 투영을 넘어서도 겹치면 안 된다.`,
          ...at,
        });
      }
      messageIds.add(m.id);
      missingNode(m.from, `메시지 "${m.id}"의 from`, m.id);
      missingNode(m.to, `메시지 "${m.id}"의 to`, m.id);
      for (const end of [m.from, m.to]) {
        if (participants && nodeIds.has(end) && !participants.has(end)) {
          errors.push({
            code: 'PROJECTION_NODE_NOT_FOUND',
            message: `메시지 "${m.id}"의 "${end}"가 투영 "${p.id}"의 participants에 없다.`,
            ...at,
          });
        }
      }
      if (m.edge !== undefined) {
        const edge = edgeById.get(m.edge);
        if (!edge) {
          errors.push({
            code: 'PROJECTION_EDGE_NOT_FOUND',
            message: `메시지 "${m.id}"의 edge "${m.edge}"가 edges에 없다.`,
            ...at,
          });
        } else {
          const same =
            (edge.from === m.from && edge.to === m.to) ||
            (edge.from === m.to && edge.to === m.from);
          if (!same) {
            errors.push({
              code: 'PROJECTION_EDGE_MISMATCH',
              message: `메시지 "${m.id}"는 "${m.from}"와 "${m.to}"를 잇는데 edge "${m.edge}"는 "${edge.from}"에서 "${edge.to}"로 간다.`,
              ...at,
            });
          }
        }
      }
      // 묶음은 이어진 메시지 한 덩이다. 중간에 끊겼다가 다시 나오면 사각형 하나로 못 그린다
      if (m.block !== undefined && !blockIds.has(m.block)) {
        errors.push({
          code: 'PROJECTION_BLOCK_NOT_FOUND',
          message: `메시지 "${m.id}"의 block "${m.block}"가 투영 "${p.id}"의 blocks에 없다.`,
          ...at,
        });
      }
      if (openBlock !== m.block) {
        if (openBlock !== undefined) closedBlocks.add(openBlock);
        if (m.block !== undefined && closedBlocks.has(m.block)) {
          errors.push({
            code: 'PROJECTION_BLOCK_SPLIT',
            message: `투영 "${p.id}"의 묶음 "${m.block}" 메시지가 이어져 있지 않다. 한 묶음의 메시지는 붙여 적는다.`,
            ...at,
          });
        }
        openBlock = m.block;
      }
      if (m.lineStyle === 'solid' && deriveLineStyle(messageEvidence(m, edgeById)) !== 'solid') {
        errors.push({
          code: 'SOLID_MESSAGE_WITHOUT_EVIDENCE',
          message: `메시지 "${m.id}"가 실선인데 자기 근거와 가리킨 엣지 근거 어디에도 code나 spec이 없다.`,
          ...at,
        });
      }
      checkEvidenceList(m.evidence, at, ctx, errors);
    }
    checkProjectionPhases(p, errors);
  }
}

/**
 * 구간은 메시지를 빈틈없이 순서대로 나눈다. 인덱스는 근거로 거르기 전 원본 messages 기준이다.
 * 없는 id를 가리킨 구간은 순서 검사에서 건너뛴다. 같은 자리를 두 번 알리지 않으려고다.
 * 구간 경계가 묶음 한가운데를 지나는 건 허용한다. 카드마다 묶음 조각을 따로 그리면 된다
 */
function checkProjectionPhases(
  p: ArchitectureProjection,
  errors: ArchitectureValidationError[],
): void {
  if (p.phases === undefined || p.shape !== 'sequence') return;
  const index = new Map(p.messages.map((m, i) => [m.id, i]));
  const seen = new Set<string>();
  const spans: { id: string; from: number; to: number }[] = [];
  for (const ph of p.phases) {
    const at = { projectionId: p.id, phaseId: ph.id };
    if (seen.has(ph.id)) {
      errors.push({
        code: 'DUPLICATE_PHASE_ID',
        message: `투영 "${p.id}"의 구간 id "${ph.id}"가 두 번 나온다.`,
        ...at,
      });
    }
    seen.add(ph.id);
    const from = index.get(ph.from);
    const to = index.get(ph.to);
    for (const [field, id, i] of [
      ['from', ph.from, from],
      ['to', ph.to, to],
    ] as const) {
      if (i !== undefined) continue;
      errors.push({
        code: 'PROJECTION_PHASE_MESSAGE_NOT_FOUND',
        message: `투영 "${p.id}"의 구간 "${ph.id}" ${field} "${id}"가 이 투영의 messages에 없다.`,
        ...at,
      });
    }
    if (from === undefined || to === undefined) continue;
    if (from > to) {
      errors.push({
        code: 'PROJECTION_PHASE_REVERSED',
        message: `투영 "${p.id}"의 구간 "${ph.id}"는 from "${ph.from}"가 to "${ph.to}"보다 뒤에 있다.`,
        ...at,
      });
      continue;
    }
    spans.push({ id: ph.id, from, to });
  }
  // 빠진 구간 자리를 빈틈으로 세면 멀쩡한 이웃 구간에 엉뚱한 오류가 붙는다. 앞 오류부터 고치게 한다
  if (spans.length === 0 || spans.length !== p.phases.length) return;
  const gap = (phaseId: string, message: string): void => {
    errors.push({ code: 'PROJECTION_PHASE_GAP', message, projectionId: p.id, phaseId });
  };
  const first = spans[0]!;
  const last = spans[spans.length - 1]!;
  if (first.from !== 0) {
    gap(
      first.id,
      `투영 "${p.id}"의 첫 구간 "${first.id}"가 첫 메시지 "${p.messages[0]!.id}"에서 시작하지 않는다.`,
    );
  }
  spans.slice(1).forEach((cur, i) => {
    const prev = spans[i]!;
    if (cur.from <= prev.to) {
      errors.push({
        code: 'PROJECTION_PHASE_OVERLAP',
        message: `투영 "${p.id}"의 구간 "${prev.id}"와 "${cur.id}"가 겹친다. 구간은 메시지 순서대로 적고 한 메시지는 한 구간에만 든다.`,
        projectionId: p.id,
        phaseId: cur.id,
      });
    } else if (cur.from > prev.to + 1) {
      gap(
        cur.id,
        `투영 "${p.id}"의 구간 "${prev.id}"와 "${cur.id}" 사이에 어느 구간에도 안 든 메시지가 있다.`,
      );
    }
  });
  if (last.to !== p.messages.length - 1) {
    gap(
      last.id,
      `투영 "${p.id}"의 마지막 구간 "${last.id}"가 마지막 메시지 "${p.messages[p.messages.length - 1]!.id}"에서 끝나지 않는다.`,
    );
  }
}

/** 모양마다 쓰는 필드가 다르다. 안 쓰는 필드에 값이 있으면 세션이 모양을 잘못 고른 것이라 거부한다 */
function checkProjectionShape(
  p: ArchitectureProjection,
  errors: ArchitectureValidationError[],
): void {
  const misuse = (field: string): void => {
    errors.push({
      code: 'PROJECTION_SHAPE_FIELD',
      message: `투영 "${p.id}"는 ${p.shape}인데 ${field}`,
      projectionId: p.id,
    });
  };
  if (p.shape === 'lifecycle') {
    if (p.messages.length > 0)
      misuse('messages가 있다. lifecycle은 flow 단계의 상태에서 선을 뽑는다.');
    if (p.participants !== undefined)
      misuse('participants가 있다. lifecycle은 지도 노드를 안 쓴다.');
  }
  if (p.shape === 'blueprint') {
    if (p.messages.length > 0) misuse('messages가 있다. blueprint는 선을 긋지 않는다.');
    if (p.participants !== undefined)
      misuse('participants가 있다. blueprint는 flow 단계가 가리킨 노드에서 칸을 채운다.');
  }
  if (FLOW_SHAPES.has(p.shape)) {
    if (p.blocks !== undefined) misuse('blocks가 있다. 묶음은 sequence만 쓴다.');
    if (p.phases !== undefined) misuse('phases가 있다. 구간은 sequence만 쓴다.');
    if (p.sides !== undefined) misuse('sides가 있다. 묶음 견주기는 compare만 쓴다.');
    if (p.flow === undefined)
      misuse(
        p.shape === 'lifecycle'
          ? 'flow가 없다. 상태를 뽑을 도메인 흐름 id를 적는다.'
          : 'flow가 없다. 단계 열을 뽑을 도메인 흐름 id를 적는다.',
      );
    return;
  }
  if (p.flow !== undefined) misuse('flow가 있다. 흐름을 가리키는 건 lifecycle과 blueprint만 쓴다.');
  if (p.shape === 'er') {
    if (p.messages.length > 0)
      misuse('messages가 있다. er은 컬럼의 references에서 외래 키 선을 뽑는다.');
    if (p.blocks !== undefined) misuse('blocks가 있다. 묶음은 sequence만 쓴다.');
    if (p.phases !== undefined) misuse('phases가 있다. 구간은 sequence만 쓴다.');
    if (p.sides !== undefined) misuse('sides가 있다. 묶음 견주기는 compare만 쓴다.');
    if ((p.participants ?? []).length === 0) {
      errors.push({
        code: 'PROJECTION_EMPTY',
        message: `투영 "${p.id}"에 participants가 없다. er은 그릴 db_table 노드 id를 participants에 적는다.`,
        projectionId: p.id,
      });
    }
    return;
  }
  if (p.shape === 'compare') {
    if (p.messages.length > 0) misuse('messages가 있다. compare는 sides만 쓴다.');
    if (p.blocks !== undefined) misuse('blocks가 있다. 묶음은 sequence만 쓴다.');
    if (p.phases !== undefined) misuse('phases가 있다. 구간은 sequence만 쓴다.');
    const sides = p.sides ?? [];
    if (sides.length !== 2) misuse(`sides가 ${sides.length}개다. 두 개를 견준다.`);
    else if (sides[0]!.id === sides[1]!.id) misuse(`두 sides의 id가 "${sides[0]!.id}"로 같다.`);
    return;
  }
  if (p.sides !== undefined) misuse('sides가 있다. 묶음 견주기는 compare만 쓴다.');
  if (p.messages.length === 0) {
    errors.push({
      code: 'PROJECTION_EMPTY',
      message: `투영 "${p.id}"에 메시지가 없다. ${p.shape}는 메시지를 하나 이상 적는다.`,
      projectionId: p.id,
    });
  }
  if (p.shape === 'dataflow') {
    if (p.blocks !== undefined) misuse('blocks가 있다. 묶음은 sequence만 쓴다.');
    if (p.phases !== undefined) misuse('phases가 있다. 구간은 sequence만 쓴다.');
    const seqOnly = p.messages.find(
      (m) => m.reply !== undefined || m.block !== undefined || m.branch !== undefined,
    );
    if (seqOnly)
      misuse(`메시지 "${seqOnly.id}"에 reply, block, branch가 있다. 순서 표시는 sequence만 쓴다.`);
  }
}

/** 흐름 하나를 가리켜 그리는 모양. 지도 노드 대신 흐름에서 그림을 뽑는다 */
const FLOW_SHAPES: ReadonlySet<ArchitectureProjection['shape']> = new Set([
  'lifecycle',
  'blueprint',
]);

/**
 * 가리킨 흐름이 있어야 한다. lifecycle은 상태를 단 단계가, blueprint는 갈림길이 아닌 단계가 하나라도 있어야 그릴 것이 생긴다
 */
function checkProjectionFlow(
  ir: ArchitectureIr,
  p: ArchitectureProjection,
  errors: ArchitectureValidationError[],
): void {
  const flow = (ir.flows ?? []).find((f) => f.id === p.flow);
  if (flow === undefined) {
    errors.push({
      code: 'PROJECTION_FLOW_NOT_FOUND',
      message: `투영 "${p.id}"의 flow "${p.flow}"가 flows에 없다.`,
      projectionId: p.id,
    });
    return;
  }
  if (!flowHasNothingToDraw(p, flow)) return;
  errors.push({
    code: 'PROJECTION_EMPTY',
    message:
      p.shape === 'blueprint'
        ? `투영 "${p.id}"가 가리킨 흐름 "${flow.id}"에 갈림길 말고 단계가 없다. blueprint는 단계를 열로 세운다.`
        : `투영 "${p.id}"가 가리킨 흐름 "${flow.id}"에 state를 단 단계가 없다. lifecycle은 단계의 state로 상태를 그린다.`,
    projectionId: p.id,
    flowId: flow.id,
  });
}

/**
 * er 그림의 participants 가운데 db_table이 아닌 노드 id를 돌려준다. nodes에 없는 id는 PROJECTION_NODE_NOT_FOUND가 따로 잡으니 넣지 않는다.
 * 재실행 이월(store.ts carryProjections)도 이 기준으로 걸러야 이어 실은 그림이 검증에서 render 전체를 막지 않는다
 */
export function erNonTableParticipants(
  p: Pick<ArchitectureProjection, 'shape' | 'participants'>,
  kindById: ReadonlyMap<string, ArchitectureNode['kind']>,
): string[] {
  if (p.shape !== 'er') return [];
  return (p.participants ?? []).filter((id) => {
    const kind = kindById.get(id);
    return kind !== undefined && kind !== 'db_table';
  });
}

/**
 * lifecycle과 blueprint 그림이 가리킨 흐름에서 그릴 단계를 못 찾으면 true다.
 * 재실행 이월(store.ts carryProjections)도 이 기준으로 걸러야 이어 실은 그림이 검증에서 render 전체를 막지 않는다
 */
export function flowHasNothingToDraw(
  p: Pick<ArchitectureProjection, 'shape'>,
  flow: ArchitectureFlow,
): boolean {
  if (p.shape === 'blueprint') return !flow.steps.some((st) => st.kind !== 'decision');
  return !flow.steps.some((st) => st.state !== undefined);
}

/**
 * 투영에서 그릴 메시지를 고른다. 근거가 없으면 그리지 않고 질문으로 돌린다.
 * 양 끝 노드가 안 그려지는 메시지도 뺀다. 선은 근거로 다시 정한다
 */
function settleProjections(
  projections: readonly ArchitectureProjection[],
  edgeById: ReadonlyMap<string, ArchitectureEdge>,
  drawableNodeIds: ReadonlySet<string>,
  nameById: (id: string) => string,
  ask: (q: UnresolvedQuestion) => void,
  flows: DrawnFlows,
): { projections: ArchitectureProjection[]; messages: Set<string>; drawable: Set<string> } {
  const messages = new Set<string>();
  const drawable = new Set<string>();
  const settled = projections.map((p) => ({
    ...p,
    messages: p.messages.map((m) => {
      const evidence = messageEvidence(m, edgeById);
      if (evidence.length === 0) {
        const verb = p.shape === 'dataflow' ? '옮겨 가나요' : '주고받나요';
        ask({
          id: `auto:message:${m.id}`,
          subject: { messageId: m.id },
          question: `"${nameById(m.from)}"에서 "${nameById(m.to)}"로 가는 "${m.label}"를 코드나 문서에서 확인하지 못했어요. 실제로 ${verb}?`,
        });
      } else if (drawableNodeIds.has(m.from) && drawableNodeIds.has(m.to)) {
        messages.add(m.id);
        drawable.add(p.id);
      }
      return { ...m, lineStyle: deriveLineStyle(evidence) };
    }),
  }));
  // compare는 선이 없다. 견줄 노드가 하나라도 그려지면 그린다
  for (const p of projections) {
    if (p.sides?.some((side) => side.nodes.some((id) => drawableNodeIds.has(id)))) {
      drawable.add(p.id);
    }
  }
  for (const p of projections) {
    if (p.shape === 'lifecycle' && lifecycleOf(p, flows) !== undefined) drawable.add(p.id);
    if (p.shape === 'blueprint' && blueprintOf(p, flows) !== undefined) drawable.add(p.id);
    if (p.shape === 'er' && erOf(p, flows) !== undefined) drawable.add(p.id);
  }
  return { projections: settled, messages, drawable };
}

/** 그리는 흐름에서 뽑은 상태가 하나라도 있으면 그 모델. 흐름 레벨이 안 서는 흐름은 서랍을 못 열어 그리지 않는다 */
function lifecycleOf(p: ArchitectureProjection, flows: DrawnFlows) {
  const flow = flows.flows.find((f) => f.id === p.flow);
  if (flow === undefined || !flows.drawn.has(flow.id)) return undefined;
  const model = deriveLifecycle(flow, flows.steps, flows.transitions);
  return model.states.length > 0 ? model : undefined;
}

/** 그리는 흐름에서 정상 흐름 단계 열이 하나라도 서면 그 모델. 흐름 레벨이 안 서는 흐름은 단계 서랍을 못 열어 그리지 않는다 */
function blueprintOf(p: ArchitectureProjection, flows: DrawnFlows) {
  const flow = flows.flows.find((f) => f.id === p.flow);
  if (flow === undefined || !flows.drawn.has(flow.id)) return undefined;
  const model = deriveBlueprint(flow, {
    nodes: flows.nodes,
    edges: flows.edges,
    drawableNodeIds: flows.nodeIds,
    drawableEdgeIds: flows.edgeIds,
    drawableStepIds: flows.steps,
    drawableTransitionIds: flows.transitions,
  });
  return model.columns.length > 0 ? model : undefined;
}

/** 그려지는 테이블이 하나라도 서면 그 모델. 근거 없는 테이블은 지도처럼 질문으로만 남는다 */
function erOf(p: ArchitectureProjection, flows: DrawnFlows) {
  const model = deriveEr(p, { nodes: flows.nodes, drawableNodeIds: flows.nodeIds });
  return model.tables.length > 0 ? model : undefined;
}

interface DrawnFlows {
  flows: readonly ArchitectureFlow[];
  /** 흐름 레벨이 서는 흐름 id. 서비스에 딸렸으면 그 서비스가 그려져야 한다 */
  drawn: ReadonlySet<string>;
  steps: ReadonlySet<string>;
  transitions: ReadonlySet<string>;
  /** blueprint가 단계에서 지도로 따라 내려가는 데 쓴다 */
  nodes: readonly ArchitectureNode[];
  edges: readonly ArchitectureEdge[];
  nodeIds: ReadonlySet<string>;
  edgeIds: ReadonlySet<string>;
}

// 렌더러와 같은 모델에서 세야 경고 숫자와 그림이 어긋나지 않는다
function budgetWarnings(
  projections: readonly ArchitectureProjection[],
  drawable: ReadonlySet<string>,
  flows: DrawnFlows,
): BudgetWarning[] {
  const out: BudgetWarning[] = [];
  for (const p of projections) {
    if (p.shape === 'er' && drawable.has(p.id)) {
      const model = erOf(p, flows);
      if (model === undefined) continue;
      const counts = erCounts(model);
      const over = erOverBudget(counts);
      if (over.length === 0) continue;
      out.push({
        code: 'ER_OVER_BUDGET',
        message: `테이블 그림 "${p.title}"이 한 장에 읽히는 양을 넘는다. ${over.join(', ')}. 질문에 걸린 테이블만 남기거나 그림을 나눈다.`,
        subjectId: p.id,
        counts: { ...counts },
      });
      continue;
    }
    if (p.shape === 'blueprint' && drawable.has(p.id)) {
      const model = blueprintOf(p, flows);
      if (model === undefined) continue;
      const counts = blueprintCounts(model);
      const over = blueprintOverBudget(counts);
      if (over.length === 0) continue;
      out.push({
        code: 'BLUEPRINT_OVER_BUDGET',
        message: `서비스 블루프린트 "${p.title}"이 한 장에 읽히는 양을 넘는다. ${over.join(', ')}. 단계를 합치거나 흐름을 나눈다.`,
        subjectId: p.id,
        counts: { ...counts },
      });
      continue;
    }
    if (p.shape !== 'lifecycle' || !drawable.has(p.id)) continue;
    const model = lifecycleOf(p, flows);
    if (model === undefined) continue;
    const counts = lifecycleCounts(model);
    const over = lifecycleOverBudget(counts);
    if (over.length === 0) continue;
    out.push({
      code: 'LIFECYCLE_OVER_BUDGET',
      message: `상태 흐름 "${p.title}"이 한 장에 읽히는 양을 넘는다. ${over.join(', ')}. 세부 상태를 합치거나 흐름을 나눈다.`,
      subjectId: p.id,
      counts: { ...counts },
    });
  }
  return out;
}

/**
 * 흐름 구조 검사. 단계와 전이 id는 흐름을 넘어 겹치면 안 된다. 질문의 stepId, transitionId가 흐름 id 없이 가리키기 때문이다.
 * refs는 기술 그림으로 내려가는 입구라 없는 노드나 화면, API가 아닌 노드를 가리키면 거부한다
 */
function checkFlows(
  ir: ArchitectureIr,
  ctx: EvidenceCtx,
  errors: ArchitectureValidationError[],
): void {
  const byId = new Map(ir.nodes.map((n) => [n.id, n]));
  const seen = new Set<string>();
  const dup = (flowId: string, id: string, what: string): void => {
    if (!seen.has(`${what}\u0000${id}`)) {
      seen.add(`${what}\u0000${id}`);
      return;
    }
    errors.push({
      code: 'DUPLICATE_FLOW_ID',
      message: `흐름 "${flowId}"의 ${what} id "${id}"가 다른 곳에서도 쓰인다. 흐름 전체에서 겹치지 않아야 한다.`,
      flowId,
    });
  };
  for (const flow of ir.flows ?? []) {
    dup(flow.id, flow.id, '흐름');
    if (flow.service !== undefined && byId.get(flow.service)?.kind !== 'service') {
      errors.push({
        code: 'FLOW_SERVICE_NOT_FOUND',
        message: `흐름 "${flow.id}"의 service "${flow.service}"가 service 노드가 아니거나 nodes에 없다.`,
        flowId: flow.id,
      });
    }
    const actorIds = new Set<string>();
    for (const a of flow.actors) {
      if (actorIds.has(a.id)) {
        errors.push({
          code: 'DUPLICATE_FLOW_ID',
          message: `흐름 "${flow.id}"에 행위자 id "${a.id}"가 두 번 있다.`,
          flowId: flow.id,
        });
      }
      actorIds.add(a.id);
    }
    const stepIds = new Set<string>();
    for (const step of flow.steps) {
      dup(flow.id, step.id, '단계');
      stepIds.add(step.id);
      const where = { flowId: flow.id, stepId: step.id };
      if (!actorIds.has(step.actor)) {
        errors.push({
          code: 'FLOW_ACTOR_NOT_FOUND',
          message: `단계 "${step.id}"의 actor "${step.actor}"가 흐름 "${flow.id}"의 actors에 없다.`,
          ...where,
        });
      }
      for (const ref of step.refs ?? []) {
        const target = byId.get(ref);
        if (!target) {
          errors.push({
            code: 'FLOW_REF_NOT_FOUND',
            message: `단계 "${step.id}"의 refs "${ref}"가 nodes에 없다.`,
            ...where,
          });
        } else if (!FLOW_REF_KINDS.includes(target.kind)) {
          errors.push({
            code: 'INVALID_FLOW_REF_KIND',
            message: `단계 "${step.id}"의 refs "${ref}"는 ${target.kind}다. ${FLOW_REF_KINDS.join(', ')}만 가리킬 수 있다.`,
            ...where,
          });
        }
      }
      checkEvidenceList(step.evidence, where, ctx, errors);
    }
    for (const t of flow.transitions) {
      dup(flow.id, t.id, '전이');
      const where = { flowId: flow.id, transitionId: t.id };
      const missing = [t.from, t.to].filter((id) => !stepIds.has(id));
      if (missing.length > 0) {
        errors.push({
          code: 'FLOW_STEP_NOT_FOUND',
          message: `전이 "${t.id}"가 흐름 "${flow.id}"에 없는 단계 ${missing.map((id) => `"${id}"`).join(', ')}를 가리킨다.`,
          ...where,
        });
      }
      for (const actor of t.actors ?? []) {
        if (actorIds.has(actor)) continue;
        errors.push({
          code: 'FLOW_ACTOR_NOT_FOUND',
          message: `전이 "${t.id}"의 actors "${actor}"가 흐름 "${flow.id}"의 actors에 없다.`,
          ...where,
        });
      }
      // 엣지와 같은 규칙이다. 실선은 상태를 바꾸는 코드를 봤다는 주장이라 기획서만으로는 못 긋는다
      if (t.lineStyle === 'solid' && deriveLineStyle(t.evidence) !== 'solid') {
        errors.push({
          code: 'SOLID_TRANSITION_WITHOUT_EVIDENCE',
          message:
            t.evidence.length === 0
              ? `전이 "${t.id}"가 실선인데 근거가 하나도 없다. 근거를 달거나 점선으로 바꿔 미해결 질문으로 돌려야 한다.`
              : `전이 "${t.id}"가 실선인데 code나 spec 근거가 없다. 기획서나 지식베이스(doc)만 있으면 점선이어야 한다.`,
          ...where,
        });
      }
      checkEvidenceList(t.evidence, where, ctx, errors);
    }
  }
}

/**
 * 사람이 두 단계 사이를 잇기만 하는 단계를 찾아 전이로 적을지 묻는다.
 * 들어오고 나가는 선이 하나씩이고 나간 선이 이미 다른 길로 닿는 단계로 합류할 때가 그렇다.
 * 그중 상태 값이 없거나 앞 단계로 되돌아가는 것만 고른다. 상태가 남고 앞으로 나아가는 단계는 진짜 단계라서다
 */
function askStepsAsTransitions(
  flow: ArchitectureFlow,
  drawable: Set<string>,
  ask: (q: UnresolvedQuestion) => void,
): void {
  const people = new Set(flow.actors.filter((a) => a.kind === 'person').map((a) => a.id));
  const name = new Map(flow.steps.map((s) => [s.id, s.label]));
  const reaches = (from: string, target: string): boolean => {
    const seen = new Set([from]);
    const queue = [from];
    while (queue.length > 0) {
      const at = queue.shift()!;
      if (at === target) return true;
      for (const t of flow.transitions) {
        if (t.from !== at || seen.has(t.to)) continue;
        seen.add(t.to);
        queue.push(t.to);
      }
    }
    return false;
  };
  for (const step of flow.steps) {
    if (!drawable.has(step.id) || !people.has(step.actor)) continue;
    // 갈림길은 머무는 자리가 아니라 길을 고르는 자리라 원래 전이처럼 생겼다
    if (step.kind === 'decision') continue;
    const ins = flow.transitions.filter((t) => t.to === step.id);
    const outs = flow.transitions.filter((t) => t.from === step.id);
    if (ins.length !== 1 || outs.length !== 1) continue;
    const from = ins[0]!.from;
    const to = outs[0]!.to;
    // 들어온 단계로 바로 돌아가는 건 그 단계를 되돌린 것이지 이 단계가 잇는 게 아니다
    if (from === to) continue;
    const rejoins = flow.transitions.some((t) => t.to === to && t.from !== step.id);
    if (!rejoins) continue;
    if (step.state !== undefined && !reaches(to, from)) continue;
    ask({
      id: `auto:as-transition:${step.id}`,
      subject: { stepId: step.id },
      question: `"${step.label}" 단계는 "${name.get(from) ?? from}"에서 "${name.get(to) ?? to}"로 넘어가는 동작이라 전이로 적을 수 있어요. 이 단계에 머무는 상태가 따로 있나요? 없으면 전이의 label과 actors로 옮기는 게 읽기 편해요.`,
    });
  }
}

/**
 * 나가는 전이가 없는데 끝 단계로 표시하지 않은 단계를 묻는다.
 * 미루기처럼 다시 줄로 돌아가는 단계가 선을 빠뜨리면 그림만 봐서는 흐름이 거기서 끝난 것처럼 읽힌다
 */
function askDeadEnds(
  flow: ArchitectureFlow,
  drawable: Set<string>,
  ask: (q: UnresolvedQuestion) => void,
): void {
  const hasOut = new Set(flow.transitions.map((t) => t.from));
  for (const step of flow.steps) {
    if (step.terminal || hasOut.has(step.id) || !drawable.has(step.id)) continue;
    ask({
      id: `auto:dead-end:${step.id}`,
      subject: { stepId: step.id },
      question: `"${step.label}" 단계 다음에 어디로 가는지 못 찾았어요. 흐름이 여기서 끝나나요, 아니면 이어지는 단계가 있나요?`,
    });
  }
}

/**
 * 갈림길이 제 역할을 하는지 묻는다. 나가는 길이 하나뿐이면 나머지 조건의 행선지가 빠진 것이고
 * 조건 없는 길은 그림만 봐서는 언제 그쪽으로 가는지 모른다. 나가는 길이 없는 경우는 dead-end가 묻는다
 */
function askDecisions(
  flow: ArchitectureFlow,
  drawable: Set<string>,
  ask: (q: UnresolvedQuestion) => void,
): void {
  const name = new Map(flow.steps.map((s) => [s.id, s.label]));
  for (const step of flow.steps) {
    if (step.kind !== 'decision' || !drawable.has(step.id)) continue;
    const outs = flow.transitions.filter((t) => t.from === step.id);
    if (outs.length === 1) {
      ask({
        id: `auto:branch:${step.id}`,
        subject: { stepId: step.id },
        question: `"${step.label}"에서 갈리는 길이 하나뿐이에요. 다른 조건일 때는 어디로 가나요?`,
      });
    }
    for (const t of outs) {
      // 근거 없는 길은 auto:transition이 먼저 묻는다
      if (t.evidence.length === 0 || t.condition !== undefined || t.label !== undefined) continue;
      ask({
        id: `auto:condition:${t.id}`,
        subject: { transitionId: t.id },
        question: `"${step.label}"에서 "${name.get(t.to) ?? t.to}"로 가는 길은 어떤 조건일 때인가요?`,
      });
    }
  }
}

/** 근거로 다시 정한 선 모양을 싣는다. 그릴 단계와 전이를 고르고 근거 없는 것은 질문으로 돌린다 */
function settleFlows(
  flows: ArchitectureFlow[],
  ask: (q: UnresolvedQuestion) => void,
  askById: (q: UnresolvedQuestion) => void,
): { flows: ArchitectureFlow[]; steps: Set<string>; transitions: Set<string> } {
  const steps = new Set<string>();
  const transitions = new Set<string>();
  const settled = flows.map((flow) => {
    const stepName = new Map(flow.steps.map((s) => [s.id, s.label]));
    for (const step of flow.steps) {
      if (step.evidence.length > 0) {
        steps.add(step.id);
        continue;
      }
      ask({
        id: `auto:step:${step.id}`,
        subject: { stepId: step.id },
        question: `"${flow.title}"의 "${step.label}" 단계를 코드나 지식베이스, 기획서에서 확인하지 못했어요. 실제로 있는 단계인가요?`,
      });
    }
    // 세션이 그 단계에 다른 질문을 이미 달았어도 이 질문은 따로 선다
    askStepsAsTransitions(flow, steps, askById);
    askDeadEnds(flow, steps, askById);
    askDecisions(flow, steps, askById);
    const transitionsOut = flow.transitions.map((t) => ({
      ...t,
      lineStyle: deriveLineStyle(t.evidence),
    }));
    for (const t of transitionsOut) {
      if (t.evidence.length === 0) {
        ask({
          id: `auto:transition:${t.id}`,
          subject: { transitionId: t.id },
          question: `"${stepName.get(t.from) ?? t.from}"에서 "${stepName.get(t.to) ?? t.to}"로 넘어가는 걸 코드나 문서에서 확인하지 못했어요. 실제로 이렇게 넘어가나요?`,
        });
        continue;
      }
      if (steps.has(t.from) && steps.has(t.to)) transitions.add(t.id);
    }
    return { ...flow, transitions: transitionsOut };
  });
  return { flows: settled, steps, transitions };
}

/**
 * ArchitectureIr를 그리기 전에 검증한다.
 * 근거가 없는 노드나 엣지는 에러로 보지 않고 그리기 대상에서 빼며 미해결 질문을 만든다.
 * 엣지의 lineStyle은 근거 종류로 다시 계산해 반환하는 ir에 덮어쓴다. 입력은 바꾸지 않는다.
 */
export function validateArchitectureIr(
  ir: ArchitectureIr,
  opts: ValidateArchitectureIrOptions = {},
): ValidateArchitectureIrResult {
  const checkFiles = opts.checkFiles ?? true;
  const repoRoots =
    opts.repoRoots ??
    Object.fromEntries(ir.repos.flatMap((r) => (r.root === undefined ? [] : [[r.id, r.root]])));
  const excerptWarnings: ExcerptMismatchWarning[] = [];
  const ctx = {
    checkFiles,
    repoRoots,
    cache: new Map<string, string[] | null>(),
    warnings: excerptWarnings,
    ...(opts.findMoved ? { findMoved: opts.findMoved } : {}),
  };
  const errors: ArchitectureValidationError[] = [];
  const nodeIds = new Set(ir.nodes.map((n) => n.id));

  for (const node of ir.nodes) {
    checkEvidenceList(node.evidence, { nodeId: node.id }, ctx, errors);
    for (const platform of Object.keys(node.platformEvidence ?? {}).sort() as Platform[]) {
      checkEvidenceList(node.platformEvidence![platform]!, { nodeId: node.id }, ctx, errors);
    }
    for (const c of node.columns ?? []) {
      checkEvidenceList(c.evidence ?? [], { nodeId: node.id, column: c.name }, ctx, errors);
    }
  }
  checkPacks(ir, errors);
  checkColumnReferences(ir, errors);
  checkDocRepos(ir, errors);
  checkParents(ir, errors);
  checkAccounts(ir, errors);
  checkPlacedIn(ir, errors);
  checkGroups(ir, errors);
  checkStages(ir, errors);
  checkIdsForCloudIds(ir, errors);
  checkMicroApps(ir, errors);
  checkHarnessEdges(ir, errors);
  checkMdCodeEvidence(ir, errors);
  checkDescribes(ir, errors);
  checkFlows(ir, ctx, errors);
  checkProjections(ir, ctx, errors);

  for (const edge of ir.edges) {
    const missing = [edge.from, edge.to].filter((id) => !nodeIds.has(id));
    if (missing.length > 0) {
      errors.push(
        withNodeIdSuggestion(
          {
            code: 'DANGLING_EDGE',
            message: `엣지 "${edge.id}"가 nodes에 없는 노드 ${missing.map((id) => `"${id}"`).join(', ')}를 가리킨다.`,
            edgeId: edge.id,
          },
          missing,
          nodeIds,
        ),
      );
    }
    // 실선은 "코드나 스펙으로 확인했다"는 주장이라 근거 없이 내면 그림 전체를 믿을 수 없게 된다.
    // 그래서 미해결로 조용히 돌리지 않고 거부한다. 근거 없는 점선 엣지만 (e)에서 미해결로 간다.
    if (edge.lineStyle === 'solid' && deriveLineStyle(edge.evidence) !== 'solid') {
      errors.push({
        code: 'SOLID_EDGE_WITHOUT_EVIDENCE',
        message:
          edge.evidence.length === 0
            ? `엣지 "${edge.id}"가 실선인데 근거가 하나도 없다. 근거를 달거나 점선으로 바꿔 미해결 질문으로 돌려야 한다.`
            : `엣지 "${edge.id}"가 실선인데 code나 spec 근거가 없다. doc, user, live 근거만 있으면 점선이어야 한다.`,
        edgeId: edge.id,
      });
    }
    checkEvidenceList(edge.evidence, { edgeId: edge.id }, ctx, errors);
  }

  if (errors.length > 0) return { ok: false, errors };

  const drawableNodeIds = new Set<string>();
  const drawableEdgeIds = new Set<string>();
  const autoUnresolved: UnresolvedQuestion[] = [];
  const known = [...ir.unresolved];
  const ask = (q: UnresolvedQuestion): void => {
    if (hasQuestionFor(known, q.subject)) return;
    known.push(q);
    autoUnresolved.push(q);
  };
  // 한 대상에 질문이 여럿 설 수 있는 자리다. 대상이 아니라 id로 겹침을 본다
  const askById = (q: UnresolvedQuestion): void => {
    if (known.some((k) => k.id === q.id)) return;
    known.push(q);
    autoUnresolved.push(q);
  };

  // 지식과 아키텍처 그림에서 문서는 카드가 아니라 기술 카드의 배지와 서랍으로 보인다. 근거가 있어도 레이아웃에 넣지 않는다
  const overlayOnly = (node: ArchitectureNode): boolean =>
    ir.view === 'knowledge-link' && KNOWLEDGE_DOC_KINDS.includes(node.kind);
  for (const node of ir.nodes) {
    if (overlayOnly(node)) continue;
    if (node.evidence.length > 0) {
      drawableNodeIds.add(node.id);
      continue;
    }
    ask({
      id: `auto:node:${node.id}`,
      subject: { nodeId: node.id },
      question: `"${nameOf(node)}"가 어디에 정의돼 있는지 못 찾았어요. 위치를 알려주실 수 있나요?`,
    });
  }

  const nodeById = new Map(ir.nodes.map((n) => [n.id, n]));
  const nameById = (id: string): string => {
    const n = nodeById.get(id);
    return n ? nameOf(n) : id;
  };
  const edges: ArchitectureEdge[] = ir.edges.map((edge) => ({
    ...edge,
    lineStyle: deriveLineStyle(edge.evidence),
  }));
  for (const edge of edges) {
    if (edge.evidence.length === 0) {
      ask({
        id: `auto:edge:${edge.id}`,
        subject: { edgeId: edge.id },
        question: `"${nameById(edge.from)}"에서 "${nameById(edge.to)}"로 가는 연결을 코드나 문서에서 확인하지 못했어요. 실제로 이어져 있나요?`,
      });
      continue;
    }
    if (drawableNodeIds.has(edge.from) && drawableNodeIds.has(edge.to)) {
      drawableEdgeIds.add(edge.id);
    }
  }

  for (const node of ir.nodes) {
    if (node.kind !== 'service' || !drawableNodeIds.has(node.id)) continue;
    for (const platform of node.platforms ?? []) {
      if ((node.platformEvidence?.[platform] ?? []).length > 0) continue;
      if (platform === 'web' && isServedByWebHost(node.id, edges, nodeById, drawableEdgeIds))
        continue;
      askById({
        id: `auto:platform:${node.id}:${platform}`,
        subject: { nodeId: node.id },
        question: `"${nameOf(node)}"를 ${PLATFORM_QUESTION[platform]}으로 배포한다는 근거를 못 찾았어요. 배포 워크플로나 스토어 설정이 어디 있나요?`,
      });
    }
  }

  // 근거 없는 외래 키는 선으로 긋지 않는다. 테이블 하나에 컬럼마다 질문이 설 수 있어 id로 겹침을 본다
  for (const node of ir.nodes) {
    if (node.kind !== 'db_table' || !drawableNodeIds.has(node.id)) continue;
    for (const c of node.columns ?? []) {
      if (!isUnconfirmedFk(c)) continue;
      const ref = c.references!;
      const target =
        ref.column !== undefined ? `${nameById(ref.table)}.${ref.column}` : nameById(ref.table);
      askById({
        id: `auto:fk:${node.id}:${c.name}`,
        subject: { nodeId: node.id },
        question: `"${nameOf(node)}"의 "${c.name}" 컬럼이 "${target}"를 가리킨다는 근거를 못 찾았어요. 마이그레이션이나 엔티티 정의가 어디 있나요?`,
      });
    }
  }

  // 진입 앱을 못 정하면 사용자가 받는 도메인이 어느 사슬인지 그림이 말하지 못한다
  const drawn = ir.nodes.filter((n) => drawableNodeIds.has(n.id));
  const apps = indexMicroApps(
    drawn,
    edges.filter((e) => drawableEdgeIds.has(e.id)),
  );
  for (const [service, list] of [...apps.appsOf].sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (apps.entryOf.has(service) || list.length < 2) continue;
    const hosts = list.filter((a) => apps.hosts.has(a)).map(nameById);
    ask({
      id: `auto:entry:${service}`,
      subject: { nodeId: service },
      question:
        hosts.length === 0
          ? `"${nameById(service)}"의 앱이 모두 다른 앱에 불려 와요. 사용자가 처음 받는 호스트 앱은 어느 것인가요?`
          : `"${nameById(service)}"에서 호스트로 보이는 앱이 여럿이에요 (${hosts.map((h) => `"${h}"`).join(', ')}). 리모트를 불러오는 remotes 설정은 어느 앱에 있나요?`,
    });
  }

  const flowResult = settleFlows(ir.flows ?? [], ask, askById);
  const drawnFlows: DrawnFlows = {
    flows: flowResult.flows,
    drawn: new Set(
      flowResult.flows
        .filter((f) => f.service === undefined || drawableNodeIds.has(f.service))
        .map((f) => f.id),
    ),
    steps: flowResult.steps,
    transitions: flowResult.transitions,
    nodes: ir.nodes,
    edges,
    nodeIds: drawableNodeIds,
    edgeIds: drawableEdgeIds,
  };
  const projectionResult =
    ir.projections !== undefined
      ? settleProjections(
          ir.projections,
          new Map(ir.edges.map((e) => [e.id, e])),
          drawableNodeIds,
          nameById,
          ask,
          drawnFlows,
        )
      : undefined;
  const value: ValidatedIr = {
    ir: {
      ...ir,
      edges,
      ...(ir.flows !== undefined ? { flows: flowResult.flows } : {}),
      ...(projectionResult !== undefined ? { projections: projectionResult.projections } : {}),
    },
    drawableNodeIds,
    drawableEdgeIds,
    drawableStepIds: flowResult.steps,
    drawableTransitionIds: flowResult.transitions,
    ...(projectionResult !== undefined
      ? {
          drawableMessageIds: projectionResult.messages,
          drawableProjectionIds: projectionResult.drawable,
        }
      : {}),
    autoUnresolved,
    warnings: [
      ...excerptWarnings,
      ...descriptionWarnings(ir.nodes, drawableNodeIds),
      ...infraPlacementWarnings(ir.nodes),
      ...(projectionResult !== undefined
        ? budgetWarnings(projectionResult.projections, projectionResult.drawable, drawnFlows)
        : []),
      ...nodeTitleWarnings(ir.nodes, drawableNodeIds),
      ...flowStepDescriptionWarnings(flowResult.flows, drawnFlows.drawn, flowResult.steps),
    ],
  };
  // 레벨 판정은 그릴 노드가 정해진 뒤라야 해서 마지막에 붙인다
  value.warnings.push(...levelSummaryWarnings(value));
  return { ok: true, value };
}

// 노드마다 한 건씩 내면 큰 그림에서 응답이 그만큼 불어나 코드 하나에 묶는다
function descriptionWarnings(
  nodes: readonly ArchitectureNode[],
  drawableNodeIds: ReadonlySet<string>,
): DescriptionWarning[] {
  const missing = nodes
    .filter((n) => drawableNodeIds.has(n.id) && !hasCardDescription(n.description))
    .map((n) => n.id)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  if (missing.length === 0) return [];
  return [
    {
      code: 'NODE_DESCRIPTION_MISSING',
      message: `description이 빈 노드 ${missing.length}개는 카드에 설명 줄이 없고 서랍에도 무엇인지가 안 나온다. 한 줄씩 채운다.`,
      nodeIds: missing,
    },
  ];
}

const HANGUL_RE = /[\uac00-\ud7a3]/;
const PATH_EXTENSIONS = new Set([
  'ts',
  'tsx',
  'js',
  'jsx',
  'mjs',
  'cjs',
  'json',
  'jsonl',
  'md',
  'mdx',
  'yml',
  'yaml',
  'toml',
  'py',
  'go',
  'rs',
  'java',
  'kt',
  'swift',
  'rb',
  'php',
  'sh',
  'sql',
  'db',
  'html',
  'css',
  'scss',
  'vue',
  'svelte',
  'txt',
  'env',
  'lock',
  'xml',
  'proto',
]);

// 콜론 뒤에 슬래시 없이 경로가 바로 붙는 scheme. kafka:orders나 redis:cache 같은 카드 이름과 가르려고 아는 것만 둔다
const BARE_PATH_SCHEME_RE = /^(?:sqlite|file|classpath|jdbc|s3|gs):\S+$/i;

/** 공백과 한글이 없고 슬래시가 있거나 파일 확장자로 끝나거나 아는 scheme:경로 꼴이면 경로로 본다 */
export function isPathlikeTitle(title: string): boolean {
  const t = title.trim();
  if (t === '' || /\s/.test(t) || HANGUL_RE.test(t)) return false;
  if (/[\\/]/.test(t)) return true;
  if (BARE_PATH_SCHEME_RE.test(t)) return true;
  const ext = /\.([A-Za-z0-9]+)$/.exec(t);
  if (ext === null || !PATH_EXTENSIONS.has(ext[1]!.toLowerCase())) return false;
  // Next.js, Node.js처럼 대문자로 시작하는 프레임워크 이름은 파일이 아니다
  return !/^[A-Z][A-Za-z]*\.js$/.test(t);
}

function sortedIds(ids: string[]): string[] {
  return ids.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

// 노드마다 한 건씩 내면 응답이 불어나 코드마다 한 건으로 묶는다
function nodeTitleWarnings(
  nodes: readonly ArchitectureNode[],
  drawableNodeIds: ReadonlySet<string>,
): Array<NodeTitlePathlikeWarning | DisplayNameLanguageWarning> {
  const drawn = nodes.filter((n) => drawableNodeIds.has(n.id));
  const out: Array<NodeTitlePathlikeWarning | DisplayNameLanguageWarning> = [];
  const pathlike = sortedIds(
    drawn
      .filter((n) => n.kind !== 'endpoint' && isPathlikeTitle(n.displayName ?? n.label))
      .map((n) => n.id),
  );
  if (pathlike.length > 0) {
    out.push({
      code: 'NODE_TITLE_PATHLIKE',
      message: `카드 제목이 경로나 파일 이름인 노드 ${pathlike.length}개는 무엇인지 안 읽힌다. 하는 일을 담은 displayName을 단다.`,
      nodeIds: pathlike,
    });
  }
  const described = drawn.filter((n) => hasCardDescription(n.description));
  const korean = described.filter((n) => HANGUL_RE.test(n.description!)).length;
  // 설명 글이 한글 쪽으로 기울어야 사용자 언어를 한국어로 본다
  if (described.length > 0 && korean * 2 > described.length) {
    const foreign = sortedIds(
      drawn
        .filter(
          (n) =>
            n.displayName !== undefined &&
            n.displayName.trim() !== '' &&
            !HANGUL_RE.test(n.displayName),
        )
        .map((n) => n.id),
    );
    if (foreign.length > 0) {
      out.push({
        code: 'DISPLAY_NAME_LANGUAGE',
        message: `설명 글은 한글인데 displayName에 한글이 없는 노드 ${foreign.length}개가 있다. 사용자 언어로 옮겨 쓰고 옮기면 안 되는 고유명사면 그대로 둔다.`,
        nodeIds: foreign,
      });
    }
  }
  return out;
}

function flowStepDescriptionWarnings(
  flows: readonly ArchitectureFlow[],
  drawnFlowIds: ReadonlySet<string>,
  drawableStepIds: ReadonlySet<string>,
): FlowStepDescriptionMissingWarning[] {
  const out: FlowStepDescriptionMissingWarning[] = [];
  for (const flow of [...flows].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    if (!drawnFlowIds.has(flow.id)) continue;
    const missing = flow.steps
      .filter((st) => drawableStepIds.has(st.id) && !hasCardDescription(st.description))
      .map((st) => st.id);
    if (missing.length === 0) continue;
    out.push({
      code: 'FLOW_STEP_DESCRIPTION_MISSING',
      message: `"${flow.title}" 흐름의 단계 ${missing.length}개에 description이 없어 단계 서랍에 거기서 하는 일이 안 나온다. 단계마다 한 문장을 단다.`,
      flowId: flow.id,
      stepIds: missing,
    });
  }
  return out;
}

function levelSummaryWarnings(validated: ValidatedIr): LevelSummaryMissingWarning[] {
  if (!shouldDrillDown(validated)) return [];
  const nodeById = new Map(validated.ir.nodes.map((n) => [n.id, n]));
  const levelIds: string[] = [];
  const nodeIds: string[] = [];
  for (const level of drillLevelOwners(validated)) {
    let text: string | undefined;
    if (level.kind === 'root') {
      text = validated.ir.summary;
    } else {
      const owner = level.ownerId !== undefined ? nodeById.get(level.ownerId) : undefined;
      // 여는 노드가 IR에 없는 레벨(질문별 그림 같은)은 채울 자리가 없어 묻지 않는다
      if (owner === undefined) continue;
      text = owner.summary;
    }
    if (hasCardDescription(text)) continue;
    levelIds.push(level.levelId);
    if (level.ownerId !== undefined) nodeIds.push(level.ownerId);
  }
  if (levelIds.length === 0) return [];
  return [
    {
      code: 'LEVEL_SUMMARY_MISSING',
      message: `요약이 없는 레벨 ${levelIds.length}개는 들어갔을 때 무엇을 보는 화면인지 안 나온다. root는 IR 최상위 summary, 나머지는 nodeIds 노드의 summary를 1~2문장으로 채운다.`,
      levelIds,
      nodeIds: [...new Set(nodeIds)],
    },
  ];
}

function mapEvidence(ir: ArchitectureIr, fn: (ev: Evidence) => Evidence): ArchitectureIr {
  const mapNode = (n: ArchitectureNode): ArchitectureNode => ({
    ...n,
    evidence: n.evidence.map(fn),
    ...(n.platformEvidence !== undefined
      ? {
          platformEvidence: Object.fromEntries(
            Object.entries(n.platformEvidence).map(([p, list]) => [p, list.map(fn)]),
          ),
        }
      : {}),
    ...(n.columns !== undefined
      ? {
          columns: n.columns.map((c) =>
            c.evidence !== undefined ? { ...c, evidence: c.evidence.map(fn) } : { ...c },
          ),
        }
      : {}),
  });
  const mapEdge = (e: ArchitectureEdge): ArchitectureEdge => ({
    ...e,
    evidence: e.evidence.map(fn),
  });
  const mapFlow = (f: ArchitectureFlow): ArchitectureFlow => ({
    ...f,
    steps: f.steps.map((st) => ({ ...st, evidence: st.evidence.map(fn) })),
    transitions: f.transitions.map((t) => ({ ...t, evidence: t.evidence.map(fn) })),
  });
  return {
    ...ir,
    nodes: ir.nodes.map(mapNode),
    edges: ir.edges.map(mapEdge),
    ...(ir.flows !== undefined ? { flows: ir.flows.map(mapFlow) } : {}),
    ...(ir.projections !== undefined
      ? {
          projections: ir.projections.map((p) => ({
            ...p,
            messages: p.messages.map((m) => ({ ...m, evidence: m.evidence.map(fn) })),
          })),
        }
      : {}),
  };
}

function maskProjectionText(p: ArchitectureProjection): ArchitectureProjection {
  return {
    ...p,
    title: maskSharedText(p.title),
    question: maskSharedText(p.question),
    messages: p.messages.map((m) => ({
      ...m,
      label: maskSharedText(m.label),
      ...(m.branch !== undefined ? { branch: maskSharedText(m.branch) } : {}),
    })),
    ...(p.blocks !== undefined
      ? { blocks: p.blocks.map((b) => ({ ...b, label: maskSharedText(b.label) })) }
      : {}),
    ...(p.sides !== undefined
      ? { sides: p.sides.map((side) => ({ ...side, label: maskSharedText(side.label) })) }
      : {}),
    ...(p.phases !== undefined
      ? { phases: p.phases.map((ph) => ({ ...ph, label: maskSharedText(ph.label) })) }
      : {}),
  };
}

// 흐름 글자도 노드 이름처럼 아무 글이나 들어올 수 있어 질문과 같은 기준으로 가린다
function maskFlowText(f: ArchitectureFlow): ArchitectureFlow {
  const opt = (t: string | undefined): { description?: string } =>
    t !== undefined ? { description: maskSharedText(t) } : {};
  return {
    ...f,
    title: maskSharedText(f.title),
    ...opt(f.description),
    ...(f.stateLabels !== undefined
      ? {
          stateLabels: Object.fromEntries(
            Object.entries(f.stateLabels).map(([k, v]) => [k, maskSharedText(v)]),
          ),
        }
      : {}),
    actors: f.actors.map((a) => ({ ...a, label: maskSharedText(a.label) })),
    steps: f.steps.map((st) => ({
      ...st,
      label: maskSharedText(st.label),
      ...opt(st.description),
    })),
    transitions: f.transitions.map((t) => ({
      ...t,
      ...(t.trigger !== undefined ? { trigger: maskSharedText(t.trigger) } : {}),
      ...(t.condition !== undefined ? { condition: maskSharedText(t.condition) } : {}),
      ...(t.label !== undefined ? { label: maskSharedText(t.label) } : {}),
    })),
  };
}

const MASKED_ACCOUNT_ID = '[계정 ID]';
const MASKED_DISTRIBUTION_ID = '[배포 ID]';

/** 공유본에 실을 글자에서 계정 ID 꼴 숫자를 가린다 */
export function maskAccountIds(text: string): string {
  return text.replace(ACCOUNT_ID_RE, MASKED_ACCOUNT_ID);
}

/** 질문처럼 어느 노드 이름이 섞였는지 모르는 글자. 계정 ID와 배포 ID 꼴을 둘 다 가린다 */
export function maskSharedText(text: string): string {
  return maskAccountIds(text).replace(DISTRIBUTION_ID_RE, MASKED_DISTRIBUTION_ID);
}

/**
 * 공유본의 문서 정보. 문서 제목(displayName)과 경로(label, doc.path)는 공유본에도 남긴다.
 * 본문에서 온 글자(절 제목, 구멍 설명과 담당, 안내 키워드, 화면 이름과 썸네일)는 빼고 숫자와 날짜, 참거짓만 둔다
 */
function maskDocInfo(doc: DocInfo): DocInfo {
  const {
    sections: _sections,
    keywords: _keywords,
    gaps,
    routes,
    screen,
    evidenceMix,
    ...rest
  } = doc;
  return {
    ...rest,
    path: doc.path,
    ...(evidenceMix !== undefined ? { evidenceMix: { ...evidenceMix } } : {}),
    ...(gaps !== undefined ? { gaps: gaps.map((g) => ({ kind: g.kind })) } : {}),
    ...(routes !== undefined
      ? {
          routes: routes.map((r) => ({
            keywords: [MASKED_KEYWORD],
            targetPath: r.targetPath,
            ...(r.target !== undefined ? { target: r.target } : {}),
          })),
        }
      : {}),
    ...(screen !== undefined
      ? {
          screen: {
            ...(screen.route !== undefined ? { route: screen.route } : {}),
            ...(screen.screenType !== undefined ? { screenType: screen.screenType } : {}),
            ...(screen.symbolized !== undefined ? { symbolized: screen.symbolized } : {}),
            ...(screen.hasSpec !== undefined ? { hasSpec: screen.hasSpec } : {}),
          },
        }
      : {}),
  };
}

const MASKED_KEYWORD = '(공유본이라 가림)';

/** describes가 가리킨 파일 경로는 문서 밖 레포의 경로라 공유본에서 가리고 확인 여부만 남긴다 */
function maskDocLink(edge: ArchitectureEdge): ArchitectureEdge {
  if (edge.docLink === undefined) return edge;
  return {
    ...edge,
    docLink: {
      via: edge.docLink.via,
      refs: edge.docLink.refs.map((r) => ({
        target: MASKED_KEYWORD,
        verified: r.verified,
        ...(r.pinned !== undefined ? { pinned: r.pinned } : {}),
        ...(r.committedAt !== undefined ? { committedAt: r.committedAt } : {}),
      })),
    },
  };
}

function maskNodeText(node: ArchitectureNode): ArchitectureNode {
  const mask = (t: string): string => {
    const masked = maskAccountIds(t);
    return node.kind === 'cdn'
      ? masked.replace(DISTRIBUTION_ID_RE, MASKED_DISTRIBUTION_ID)
      : masked;
  };
  const { owners: _owners, capture: _capture, doc, ...rest } = node;
  return {
    ...rest,
    label: mask(node.label),
    ...(node.displayName !== undefined ? { displayName: mask(node.displayName) } : {}),
    ...(node.description !== undefined ? { description: mask(node.description) } : {}),
    ...(node.summary !== undefined ? { summary: mask(node.summary) } : {}),
    ...(node.region !== undefined ? { region: mask(node.region) } : {}),
    ...(doc !== undefined ? { doc: maskDocInfo(doc) } : {}),
    ...(node.columns !== undefined
      ? {
          columns: node.columns.map((c) => ({
            ...c,
            name: mask(c.name),
            ...(c.type !== undefined ? { type: mask(c.type) } : {}),
            ...(c.references !== undefined
              ? {
                  references: {
                    ...c.references,
                    ...(c.references.column !== undefined
                      ? { column: mask(c.references.column) }
                      : {}),
                    ...(c.references.onDelete !== undefined
                      ? { onDelete: mask(c.references.onDelete) }
                      : {}),
                  },
                }
              : {}),
          })),
        }
      : {}),
  };
}

/**
 * 공유용 사본. 입력은 바꾸지 않는다.
 * private 근거는 type과 visibility만 남긴다. 계정 ID를 가린 뒤 남은 글자 칸의 비밀값도 가린다. live 근거는 public이어도 명령과 리소스 식별자에 계정 ID나
 * 리소스 ID가 담기므로 조회 시각만 남긴다. 노드 이름과 질문 글자의 계정 ID 꼴 숫자도 가린다
 */
export function redactForSharing(ir: ArchitectureIr): ArchitectureIr {
  const redacted = mapEvidence(ir, (ev) => {
    if (ev.type === 'live') {
      return {
        type: ev.type,
        visibility: ev.visibility,
        ...(ev.observedAt !== undefined ? { observedAt: ev.observedAt } : {}),
      } as Evidence;
    }
    return ev.visibility === 'private'
      ? ({ type: ev.type, visibility: ev.visibility } as Evidence)
      : { ...ev };
  });
  return maskIrSecrets({
    ...redacted,
    nodes: redacted.nodes.map(maskNodeText),
    edges: redacted.edges.map(maskDocLink),
    ...(redacted.flows !== undefined ? { flows: redacted.flows.map(maskFlowText) } : {}),
    ...(redacted.projections !== undefined
      ? { projections: redacted.projections.map(maskProjectionText) }
      : {}),
    ...(redacted.stages !== undefined
      ? { stages: redacted.stages.map((s) => ({ ...s, label: maskSharedText(s.label) })) }
      : {}),
    ...(redacted.groups !== undefined
      ? { groups: redacted.groups.map((g) => ({ ...g, name: maskSharedText(g.name) })) }
      : {}),
    unresolved: redacted.unresolved.map(maskSharedQuestion),
    ...(redacted.summary !== undefined ? { summary: maskSharedText(redacted.summary) } : {}),
    ...(redacted.note !== undefined ? { note: maskSharedText(redacted.note) } : {}),
  }).ir;
}

/** 공유본의 질문. 저장된 질문과 그릴 때 만든 자동 질문이 같은 규칙으로 가려지게 한 곳에 둔다 */
export function maskSharedQuestion(q: UnresolvedQuestion): UnresolvedQuestion {
  return {
    ...q,
    // 다른 질문 id는 노드 id만 담지만 외래 키 질문 id는 컬럼 이름을 담는다
    ...(q.id.startsWith('auto:fk:') ? { id: maskSharedText(q.id) } : {}),
    question: maskSharedText(q.question),
    ...(q.answer !== undefined ? { answer: maskSharedText(q.answer) } : {}),
  };
}

/** 저장용 사본. private 근거의 excerpt만 지운다. 입력은 바꾸지 않는다 */
export function stripPrivateExcerpts(ir: ArchitectureIr): ArchitectureIr {
  return mapEvidence(ir, (ev) => {
    if (ev.visibility !== 'private' || ev.excerpt === undefined) return { ...ev };
    const { excerpt: _excerpt, ...rest } = ev;
    return rest;
  });
}
