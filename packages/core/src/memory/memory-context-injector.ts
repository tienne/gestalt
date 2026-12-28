import type { ProjectMemory, ArchitectureDecision, SpecHistoryEntry } from '../core/types.js';
import { errorMessage } from '../core/errors.js';
import { log } from '../core/log.js';
import { ProjectMemoryStore } from './project-memory-store.js';
import { decisionsForPrompt } from './prompt-decisions.js';
import { searchSpecs } from './spec-search.js';

const RECENT_SPEC_WINDOW = 5;
const RELATED_SPEC_TOP_K = 3;

interface SpecSummary {
  goal: string;
  specId: string;
  createdAt: string;
  sourceType: string;
}

export interface MemoryContext {
  recentSpecs: SpecSummary[];
  relatedSpecs: SpecSummary[];
  architectureDecisions: ArchitectureDecision[];
  recentExecutions: Array<{
    specId: string;
    completedTasks: number;
    failedTasks: number;
    completedAt: string;
  }>;
  hasContext: boolean;
}

function toSummary(s: SpecHistoryEntry): SpecSummary {
  return { goal: s.goal, specId: s.specId, createdAt: s.createdAt, sourceType: s.sourceType };
}

/** 최근 창 밖으로 밀려난 스펙 중 주제와 비슷한 것을 찾는다. 검색에 실패하면 빈 배열을 돌려준다 */
export function findRelatedSpecs(memory: ProjectMemory, topic: string): SpecSummary[] {
  // 최근 창 안의 스펙은 recentSpecs로 이미 들어가므로 그 앞쪽만 뒤진다
  const older = memory.specHistory.slice(0, -RECENT_SPEC_WINDOW);
  // 손으로 고친 memory.json에는 null이 섞일 수 있다. 그 항목 때문에 나머지 스펙까지 놓치지 않게 한다
  const readable = older.filter((s) => s !== null);
  if (readable.length < older.length) {
    log(`memory: skipped ${older.length - readable.length} broken spec history entries`);
  }

  try {
    return searchSpecs(topic, readable, RELATED_SPEC_TOP_K).map(toSummary);
  } catch (e) {
    log(`memory: related spec search unavailable (${errorMessage(e)})`);
    return [];
  }
}

export function buildMemoryContext(
  memory: ProjectMemory,
  relatedSpecs: SpecSummary[] = [],
): MemoryContext {
  const recentSpecs = memory.specHistory.slice(-RECENT_SPEC_WINDOW).map(toSummary);
  const architectureDecisions = decisionsForPrompt(memory);

  const recentExecutions = memory.executionHistory.slice(-3).map((e) => ({
    specId: e.specId,
    completedTasks: Array.isArray(e.completedTasks) ? e.completedTasks.length : 0,
    failedTasks: Array.isArray(e.failedTasks) ? e.failedTasks.length : 0,
    completedAt: e.completedAt,
  }));

  const hasContext =
    recentSpecs.length > 0 ||
    relatedSpecs.length > 0 ||
    architectureDecisions.length > 0 ||
    recentExecutions.length > 0;

  return {
    recentSpecs,
    relatedSpecs,
    architectureDecisions,
    recentExecutions,
    hasContext,
  };
}

// memory.json은 팀이 커밋해 공유하고 merge driver가 남의 브랜치 항목을 그대로 합친다.
// 값 안의 개행이나 헤더가 시스템 프롬프트의 새 섹션으로 읽히지 않게 한 줄로 접는다
const MAX_FIELD_LENGTH = 300;
// 구조 검증은 merge driver에만 있어 fast-forward로 들어온 파일은 그대로 읽힌다.
// 문자열이 아닌 값이 와도 인터뷰 시작이 죽지 않게 여기서 문자열로 바꾼다.
// 먼저 잘라야 긴 공백 입력에서도 정규식 비용이 길이 상한 안에 머문다
function oneLine(value: unknown, maxLength = MAX_FIELD_LENGTH): string {
  return String(value ?? '')
    .slice(0, maxLength * 2)
    .replace(/\s+/g, ' ')
    .replace(/^ ?#+ ?/, '')
    .trim()
    .slice(0, maxLength);
}

export function formatMemoryContextForPrompt(context: MemoryContext): string {
  if (!context.hasContext) return '';

  const lines: string[] = ['## Prior Project Context'];

  if (context.recentSpecs.length > 0) {
    lines.push('\n### Recent Specs');
    for (const s of context.recentSpecs) {
      lines.push(`- [${oneLine(s.createdAt, 10)}] ${oneLine(s.goal)}`);
    }
  }

  if (context.relatedSpecs.length > 0) {
    lines.push('\n### Related Past Specs');
    for (const s of context.relatedSpecs) {
      lines.push(`- [${oneLine(s.createdAt, 10)}] ${oneLine(s.goal)}`);
    }
  }

  if (context.architectureDecisions.length > 0) {
    lines.push('\n### Architecture Decisions');
    for (const d of context.architectureDecisions) {
      const rationale = d.rationale ? ` (${oneLine(d.rationale)})` : '';
      const outcome = d.outcome ? ` → Outcome: ${oneLine(d.outcome)}` : '';
      lines.push(`- ${oneLine(d.decision)}${rationale}${outcome}`);
    }
  }

  if (context.recentExecutions.length > 0) {
    lines.push('\n### Recent Execution History');
    for (const e of context.recentExecutions) {
      lines.push(
        `- Spec ${oneLine(e.specId, 8)}: ${e.completedTasks} tasks completed, ${e.failedTasks} failed (${oneLine(e.completedAt, 10)})`,
      );
    }
  }

  return lines.join('\n');
}

export class MemoryContextInjector {
  private store: ProjectMemoryStore;

  constructor(cwd?: string) {
    this.store = new ProjectMemoryStore(cwd);
  }

  getContext(): MemoryContext {
    const memory = this.store.read();
    return buildMemoryContext(memory);
  }

  getContextForTopic(topic: string): MemoryContext {
    const memory = this.store.read();
    return buildMemoryContext(memory, findRelatedSpecs(memory, topic));
  }

  formatForPrompt(): string {
    const context = this.getContext();
    return formatMemoryContextForPrompt(context);
  }
}
