import {
  CANVAS_PAD,
  CARD_H,
  CARD_W,
  type DetailCard,
  type DetailEdge,
  type DetailPill,
  type DetailTask,
  type FileNode,
  type TrailDetail,
} from './detail-model.js';
import { esc, finite, shortId, stampLabel } from './html.js';
import type { PhaseMark } from './list-model.js';
import { uiAttrs } from '#design-system/ui/contract.js';
import { STEP_ATTRS, stateIcon } from './render-list.js';
import { ROLE_BY_STATE, STATE_LABEL } from './status.js';

const PILL_CLASS: Record<PhaseMark, string> = {
  done: ' is-done',
  active: ' is-active',
  gate: ' is-gate',
  fail: ' is-fail',
  '': ' is-empty',
};

const PILL_WORD: Record<PhaseMark, string> = {
  done: '끝남',
  active: '진행 중',
  gate: '사람 판단 대기',
  fail: '실패',
  '': '아직',
};

/**
 * 계속 도는 표시는 한 화면에 하나만 둔다.
 * 지금 고치는 카드가 있으면 그 카드 링에, 없으면 진행 중이거나 판단을 기다리는 알약에 준다
 */
function spinnerOwner(detail: TrailDetail): 'card' | 'pill' | null {
  if (detail.cards.some((c) => c.active)) return 'card';
  if (detail.state === 'running') return 'pill';
  return null;
}

const SPINNER = '<span class="vs-activity" aria-hidden="true"></span>';

function renderPills(pills: DetailPill[], withSpinner: boolean): string {
  let spun = false;
  const items = pills
    .map((p) => {
      const current = p.mark === 'active' || p.mark === 'gate';
      const spin = withSpinner && !spun && p.mark === 'active';
      if (spin) spun = true;
      return (
        `<li class="ui-step trail-pill${esc(PILL_CLASS[p.mark])}"${STEP_ATTRS[p.mark]} data-phase="${esc(p.key)}"${current ? ' aria-current="step"' : ''}>` +
        `${spin ? SPINNER : ''}<b${uiAttrs('steps', 'label')}>${esc(p.name)}</b>${p.metric ? `<em>${esc(p.metric)}</em>` : ''}` +
        `<span class="sr-only">${esc(PILL_WORD[p.mark])}</span></li>`
      );
    })
    .join('');
  return `<ol class="ui-steps trail-pills"${uiAttrs('steps', 'root')} aria-label="단계">${items}</ol>`;
}

function renderTask(task: DetailTask, activeIds: Set<string>): string {
  const busy = task.state === 'running' && activeIds.has(task.taskId);
  const tags =
    (task.spawned ? '<span class="trail-tag is-evolve">Spawned</span>' : '') +
    (task.generation
      ? `<span class="trail-tag is-evolve">Gen ${finite(task.generation)}</span>`
      : '');
  return (
    `<li class="ui-task-row trail-task${busy ? ' is-busy' : ''}"${uiAttrs('task-row', 'root', { state: busy ? 'active' : 'inactive' })} data-task="${esc(task.taskId)}" data-task-state="${esc(task.state)}" data-role="${esc(ROLE_BY_STATE[task.state])}">` +
    `${stateIcon(task.state, false, uiAttrs('task-row', 'indicator'))}<code>${esc(task.taskId)}</code>` +
    `<span class="trail-task-title"${uiAttrs('task-row', 'label')}>${esc(task.title)}</span>${tags}</li>`
  );
}

function renderCard(card: DetailCard, activeIds: Set<string>, ring: boolean): string {
  const role = ROLE_BY_STATE[card.state];
  const pct = card.total > 0 ? Math.round((card.done / card.total) * 100) : 0;
  const tag = card.principle === 'figure' ? 'FIGURE' : 'GROUND';
  const badge = `<span class="vs-badge vs-badge-${esc(role)}">${ring && card.active ? SPINNER : ''}${esc(STATE_LABEL[card.state])}</span>`;
  return (
    `<div class="trail-card is-${esc(card.state)}${card.active ? ' is-active' : ''} is-${esc(card.principle)}" data-group="${esc(card.groupId)}" data-state="${esc(card.state)}" data-role="${esc(role)}" style="left:${finite(card.x)}px;top:${finite(card.y)}px">` +
    `<button type="button" class="trail-card-head" data-toggle aria-expanded="false">` +
    `<span class="trail-card-tech"><span>#${esc(card.groupId)} · ${esc(card.domain)}</span><span class="trail-tag is-${esc(card.principle)}">${esc(tag)}</span></span>` +
    `<span class="trail-card-title"><b title="${esc(card.name)}">${esc(card.name)}</b>${badge}</span>` +
    `<span class="trail-card-meta"><span class="trail-card-progress">${finite(card.done)}/${finite(card.total)}</span><span>파일 ${finite(card.files)}</span></span>` +
    `<span class="trail-bar" aria-hidden="true"><i style="width:${finite(pct)}%"></i></span>` +
    `</button>` +
    `<ol class="trail-tasks" hidden>${card.tasks.map((t) => renderTask(t, activeIds)).join('')}</ol>` +
    `</div>`
  );
}

function renderEdges(detail: TrailDetail): string {
  const byId = new Map(detail.cards.map((c) => [c.groupId, c]));
  const lines = detail.edges
    .map((e: DetailEdge) => {
      const from = byId.get(e.from);
      const to = byId.get(e.to);
      if (!from || !to) return '';
      const cls = to.active ? ' is-active' : to.state === 'idle' ? ' is-pending' : '';
      return (
        `<g class="vs-edge${cls}" data-from="${esc(e.from)}" data-to="${esc(e.to)}">` +
        `<line x1="${finite(from.x + CARD_W)}" y1="${finite(from.y + CARD_H / 2)}" x2="${finite(to.x)}" y2="${finite(to.y + CARD_H / 2)}"/></g>`
      );
    })
    .join('');
  return `<svg class="trail-edges" width="${finite(detail.width)}" height="${finite(detail.height)}" aria-hidden="true">${lines}</svg>`;
}

// 화면 맞춤이 눌린 동안은 지금 고치는 카드를 따라간다. 끌거나 줌하면 풀리고 다시 누르면 따라간다.
// 줌 퍼센트는 휠과 따라가기마다 바뀌어서 output의 기본 live 알림을 끈다
const BUTTON = uiAttrs('button', 'root');

const CAMERA_BAR =
  '<div class="trail-cam" role="toolbar" aria-label="캔버스 보기">' +
  `<button type="button" class="ui-button"${BUTTON} data-cam="out" aria-label="축소">−</button>` +
  '<output class="trail-cam-zoom" data-cam-zoom aria-live="off">100%</output>' +
  `<button type="button" class="ui-button"${BUTTON} data-cam="in" aria-label="확대">+</button>` +
  `<button type="button" class="ui-button"${uiAttrs('button', 'root', { state: 'on' })} data-cam="fit" aria-pressed="true">화면 맞춤</button>` +
  '</div>';

function renderCanvas(detail: TrailDetail, ring: boolean): string {
  if (detail.cards.length === 0) {
    return `<div class="trail-canvas is-empty"><div class="ui-empty"${uiAttrs('empty', 'root')}>아직 실행 계획이 없어요.</div></div>`;
  }
  const activeIds = new Set(detail.activity.activeTaskIds);
  const w = finite(detail.width);
  const h = finite(detail.height);
  return (
    `<div class="trail-canvas" tabindex="0" role="group" aria-label="실행 계획 캔버스. 방향키로 옮기고 +와 -로 확대, 축소해요" data-w="${w}" data-h="${h}" data-follow="true" style="height:${h + CANVAS_PAD * 2}px">` +
    `<div class="trail-world" style="width:${w}px;height:${h}px;transform:translate(${CANVAS_PAD}px,${CANVAS_PAD}px)">` +
    renderEdges(detail) +
    detail.cards.map((c) => renderCard(c, activeIds, ring)).join('') +
    '</div>' +
    CAMERA_BAR +
    '</div>'
  );
}

function renderTree(nodes: FileNode[]): string {
  return `<ul class="trail-tree">${nodes
    .map((n) =>
      n.children.length > 0
        ? `<li class="is-dir"><span title="${esc(n.path)}">${esc(n.name)}/</span>${renderTree(n.children)}</li>`
        : `<li class="is-file" data-file="${esc(n.path)}"><span title="${esc(n.path)}">${esc(n.name)}</span></li>`,
    )
    .join('')}</ul>`;
}

function renderFiles(detail: TrailDetail): string {
  const body =
    detail.files.length > 0
      ? renderTree(detail.fileTree)
      : '<p class="trail-muted">아직 완료된 태스크가 고친 파일이 없어요.</p>';
  return `<aside class="trail-files" aria-label="고친 파일" tabindex="0"><h3>고친 파일 <span class="trail-count">${detail.files.length}</span></h3>${body}</aside>`;
}

function renderPanel(detail: TrailDetail): string {
  const a = detail.activity;
  const active = a.activeTaskIds.length > 0 ? a.activeTaskIds.map(esc).join(', ') : '—';
  const score = a.score
    ? `<dd class="trail-role-${esc(a.scoreRole)}" data-score>${esc(a.score)}</dd>`
    : '<dd class="trail-muted" data-score>평가 전</dd>';
  return (
    '<aside class="trail-panel" aria-label="지금 상태"><dl>' +
    `<dt>마지막 이벤트</dt><dd><code data-last-event>${esc(a.lastEventType)}</code> <time class="ui-ago"${uiAttrs('ago', 'root')} datetime="${esc(a.lastEventAt)}">${esc(stampLabel(a.lastEventAt))}</time></dd>` +
    `<dt>진행 중 태스크</dt><dd data-active-tasks>${active}</dd>` +
    `<dt>평가 점수</dt>${score}` +
    (detail.origin.branch
      ? `<dt>워크트리</dt><dd class="trail-mono" title="${esc(detail.origin.worktreePath ?? '')}">${esc(detail.origin.branch)}</dd>`
      : '') +
    '</dl></aside>'
  );
}

/** 세션 하나의 상세 화면. 목록과 같은 페이지에 template으로 실어 해시로 바꿔 보인다 */
export function renderDetail(detail: TrailDetail): string {
  const owner = spinnerOwner(detail);
  const role = ROLE_BY_STATE[detail.state];
  return (
    `<section class="trail-detail" data-id="${esc(detail.id)}" data-state="${esc(detail.state)}" data-role="${esc(role)}">` +
    '<div class="trail-d-head">' +
    `<button type="button" class="ui-button trail-back"${BUTTON} data-back>← 목록</button>` +
    `<h2>${esc(detail.title || '(제목 없음)')}</h2>` +
    `<span class="vs-badge vs-badge-${esc(role)}">${esc(STATE_LABEL[detail.state])}</span>` +
    `<small class="trail-mono" title="${esc(detail.id)}">${esc(shortId(detail.id))}</small>` +
    '</div>' +
    renderPills(detail.pills, owner === 'pill') +
    '<div class="trail-d-body">' +
    renderFiles(detail) +
    renderCanvas(detail, owner === 'card') +
    renderPanel(detail) +
    '</div></section>'
  );
}

/** 상세 하나를 template으로 감싼다. 서버는 해시를 붙여 클라이언트가 바뀐 상세만 다시 받게 한다 */
export function renderDetailTemplate(id: string, body: string, hash?: string): string {
  const h = hash !== undefined ? ` data-hash="${esc(hash)}"` : '';
  return `<template data-detail="${esc(id)}"${h}>${body}</template>`;
}

/** 상세 전부를 template으로 싣는다. 보이는 상세 하나만 DOM에 올라가 계속 도는 표시가 겹치지 않는다 */
export function renderDetailTemplates(details: TrailDetail[]): string {
  return details.map((d) => renderDetailTemplate(d.id, renderDetail(d))).join('');
}
