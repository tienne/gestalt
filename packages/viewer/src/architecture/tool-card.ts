/**
 * 도구 카드. 하는 일, 언제 고르는지, 대안 세 칸을 카탈로그 항목에서 그대로 읽어 그린다.
 * 카드 문구를 여기 따로 적지 않는다. 칸 제목만 화면 말이다.
 * 카드 구성은 Bento(MIT)의 Atlas 도구 카드를 따랐다.
 */
import { escapeHtml } from './html-renderer.js';
import { STACK_CATALOG_BY_ID, STACK_CATEGORIES, type StackCatalogEntry } from './stack-catalog.js';
import type { StackEvidence } from './stack-match.js';

export const TOOL_CARD_FIELDS = {
  what: '하는 일',
  when: '언제 고르나',
  alternatives: '대안',
} as const;

export interface ToolCardModel {
  toolId: string;
  name: string;
  category: string;
  what: string;
  when: string;
  /** 대안 도구 이름. 카탈로그 순서가 아니라 항목에 적힌 순서다 */
  alternatives: string[];
  /** 이 레포에서 이 도구를 알아본 자리. 매처가 맞은 경로나 이름이다 */
  evidence: string[];
}

export function toolCardModel(
  entry: StackCatalogEntry,
  evidence: readonly StackEvidence[] = [],
  byId: ReadonlyMap<string, StackCatalogEntry> = STACK_CATALOG_BY_ID,
): ToolCardModel {
  return {
    toolId: entry.id,
    name: entry.name,
    category: STACK_CATEGORIES[entry.category].name,
    what: entry.role,
    when: entry.when,
    alternatives: entry.alternatives.map((id) => byId.get(id)?.name ?? id),
    evidence: [...new Set(evidence.map((e) => e.source))],
  };
}

const EVIDENCE_SHOWN = 3;

export function renderToolCard(model: ToolCardModel): string {
  const shown = model.evidence.slice(0, EVIDENCE_SHOWN);
  const more = model.evidence.length - shown.length;
  const evidence =
    shown.length > 0
      ? `<p class="tool-ev">${shown.map((s) => `<code>${escapeHtml(s)}</code>`).join(' ')}` +
        (more > 0 ? ` <span class="more">외 ${more}곳</span>` : '') +
        '</p>'
      : '';
  return (
    `<article class="tool-card" data-tool="${escapeHtml(model.toolId)}">` +
    `<header><span class="tool-cat">${escapeHtml(model.category)}</span>` +
    `<h3 class="tool-name">${escapeHtml(model.name)}</h3></header>` +
    '<dl>' +
    `<div class="tool-what"><dt>${TOOL_CARD_FIELDS.what}</dt><dd>${escapeHtml(model.what)}</dd></div>` +
    `<div class="tool-when"><dt>${TOOL_CARD_FIELDS.when}</dt><dd>${escapeHtml(model.when)}</dd></div>` +
    `<div class="tool-alt"><dt>${TOOL_CARD_FIELDS.alternatives}</dt><dd>${model.alternatives.map((a) => `<span class="alt">${escapeHtml(a)}</span>`).join('')}</dd></div>` +
    '</dl>' +
    evidence +
    '</article>'
  );
}

export const TOOL_CARD_CSS = `.tool-card { display: grid; gap: 8px; padding: 12px 14px; border: 1px solid var(--border); border-radius: var(--gestalt-radius-panel); background: var(--surface); color: var(--text); }
.tool-card header { display: grid; gap: 2px; }
.tool-card .tool-cat { font-size: var(--gestalt-type-caption-size); color: var(--text-3); }
.tool-card .tool-name { margin: 0; font-size: var(--gestalt-type-body-size); }
.tool-card dl { display: grid; gap: 6px; margin: 0; }
.tool-card dt { font-size: var(--gestalt-type-caption-size); color: var(--text-3); }
.tool-card dd { margin: 0; font-size: var(--gestalt-type-body-size); color: var(--text-2); }
.tool-card .alt { display: inline-block; margin: 0 var(--gestalt-gap-inline) 2px 0; padding: 1px 6px; border: 1px solid var(--border); border-radius: var(--gestalt-radius-pill); font-size: var(--gestalt-type-caption-size); }
.tool-card .tool-ev { margin: 0; font-size: var(--gestalt-type-caption-size); color: var(--text-3); }
.tool-card .tool-ev code { font-family: var(--mono); }
`;
