import { createHash } from 'node:crypto';
import { ORDER_STATUS_ROLE, statusRole } from '#design-system/theme/status.js';
import { esc } from '#design-system/ui/blick/html.js';
import { renderActivityPanel, renderFilesPane } from '#design-system/ui/blick/render-detail.js';
import { renderStageCanvas } from '#design-system/ui/blick/stage-canvas.js';
import { MODEL_SOURCE_LABEL, modelText } from '../conductor/model-request.js';
import { renderMarkdown } from '../conductor/results-markdown.js';
import type { LoadedResults, OrderDetail } from '../conductor/results.js';
import type { ModelRequest, Worker } from '../conductor/types.js';
import type { OrderStageView } from './stage.js';

/**
 * browse 주문 상세의 결과 탭 조각. 서버가 그려 template으로 내주고 화면은 열 때와 해시가 바뀔 때만 받아 간다.
 *
 * 주문 제목, 요약, 경로 같은 값은 워커와 바깥이 적은 글자라 전부 esc로 넣는다.
 * 이스케이프 없이 싣는 건 마크다운 렌더러가 만든 HTML(주문 설명, 보고 요약)뿐이다. 렌더러가 원시 HTML을 글자로 바꾼다.
 * 시각은 서버 시간대를 타지 않게 ISO로 싣고 화면이 브라우저 시간대로 바꿔 보인다
 */

const KIND: Record<string, string> = {
  file: '파일',
  dir: '디렉토리',
  url: '링크',
  outside: '허용 범위 밖',
  missing: '없는 파일',
  unsupported: '못 읽는 형식',
  reference: '참조',
};

function badge(status: string): string {
  return `<span class="vs-badge vs-badge-${statusRole(ORDER_STATUS_ROLE, status)}">${esc(status)}</span>`;
}

function time(iso: string): string {
  return `<time data-stamp="full" datetime="${esc(iso)}">${esc(iso)}</time>`;
}

function safeUrl(u: string): string | null {
  return /^https?:\/\//i.test(u) ? u : null;
}

function prUrl(ref: string): string | null {
  const m = /^([\w.-]+)\/([\w.-]+)#(\d+)$/.exec(ref);
  if (m) return `https://github.com/${m[1]!}/${m[2]!}/pull/${m[3]!}`;
  return safeUrl(ref);
}

function outLink(href: string, text: string): string {
  return `<a href="${esc(href)}" rel="noreferrer noopener" target="_blank">${esc(text)}</a>`;
}

function prLink(ref: string): string {
  const u = prUrl(ref);
  return u ? outLink(u, ref) : `<span>${esc(ref)}</span>`;
}

/** 본문을 열 때 화면이 data-body 주소에서 받아 채우는 카드 */
function bodyCard(summary: string, url: string, attrs: string): string {
  return `<details class="vs-card"${attrs} data-body="${esc(url)}"><summary>${summary}</summary><div class="body"></div></details>`;
}

/** 워커가 실제로 도는 모델이 아니라 주문이 요청한 값이라 그렇게 적는다 */
function modelRequest(req: ModelRequest): string {
  const reason = req.reason ? `<span>${esc(req.reason)}</span>` : '';
  return `<div class="meta" data-model-request><span>요청한 모델 ${esc(modelText(req))}</span><span>${MODEL_SOURCE_LABEL[req.source]}</span>${reason}</div>`;
}

function head(d: OrderDetail): string {
  const o = d.order;
  const id = encodeURIComponent(o.id);
  const meta = [
    `<span>${esc(o.id)}</span>`,
    badge(o.status),
    `<span>${esc(o.repo)}</span>`,
    `<span>범위 ${esc(o.scope)}</span>`,
    o.issueKey ? `<span>${esc(o.issueKey)}</span>` : '',
    o.prRef ? prLink(o.prRef) : '',
    `<span>생성 ${time(o.createdAt)}</span>`,
    `<span>갱신 ${time(o.updatedAt)}</span>`,
  ].join('');
  return (
    `<div class="order-head" data-order="${esc(o.id)}"><h1>${esc(o.title)}</h1><div class="meta">${meta}</div>` +
    (o.modelRequest ? modelRequest(o.modelRequest) : '') +
    `<nav class="vs-tabs" aria-label="주문 보기"><a data-tab="result" href="#order/${id}">결과</a><a data-tab="work" href="#order/${id}/work">작업 내용</a></nav></div>`
  );
}

function reports(d: OrderDetail): string {
  const items = d.reports
    .map((r) => {
      const bits = [
        `<strong>#${r.index} </strong>`,
        badge(r.status),
        ` ${time(r.at)}  ${esc(r.workerId)}${r.skill ? `  ${esc(r.skill)}` : ''}`,
        r.prRef ? `  ${prLink(r.prRef)}` : '',
        r.need
          ? `<span class="muted">  필요: ${esc(r.need.kind)} ${esc(r.need.detail)}</span>`
          : '',
      ].join('');
      return `<li id="report-${r.index}"><div class="small">${bits}</div><div class="md">${renderMarkdown(r.summary)}</div></li>`;
    })
    .join('');
  return `<section><h2>보고 이력 (${d.reports.length})</h2><ul class="timeline">${items}</ul></section>`;
}

function gates(d: OrderDetail): string {
  if (!d.gates.length) return '';
  const items = d.gates
    .map(
      (g) =>
        `<div class="small"><strong>${esc(g.type)} </strong>${badge(g.status)} ${esc(g.decision ?? '')}  ${time(g.openedAt)}</div>` +
        `<div class="summary">${esc(g.reason + (g.answer ? `\n답: ${g.answer}` : ''))}</div>`,
    )
    .join('');
  return `<section><h2>사람 확인 (${d.gates.length})</h2>${items}</section>`;
}

function bypasses(d: OrderDetail): string {
  if (!d.bypasses.length) return '';
  const items = d.bypasses
    .map(
      (b) =>
        `<li class="small">${time(b.at)}  ${esc(b.need + (b.step ? `/${b.step}` : ''))}  ${esc(b.action)}</li>`,
    )
    .join('');
  return `<section><h2>bypass (${d.bypasses.length})</h2><ul>${items}</ul></section>`;
}

function refs(d: OrderDetail): string {
  const id = encodeURIComponent(d.order.id);
  const cards = d.refs
    .map((r) => {
      const label =
        `<span><span class="vs-badge vs-badge-neutral">${esc(KIND[r.kind] ?? r.kind)}</span> [${r.index}] ` +
        `<span>${esc(r.display)}</span><span class="muted small">  보고 #${r.firstReport}</span></span>`;
      const base = `/api/orders/${id}/refs/${r.index}`;
      if (r.kind === 'file') {
        return bodyCard(label, base, ` id="ref-${r.index}" data-keep="ref-${r.index}"`);
      }
      if (r.kind === 'dir') {
        const entries = r.entries ?? [];
        const cut =
          (r.entriesTotal ?? 0) > entries.length
            ? `<p class="muted small">파일 ${r.entriesTotal}개 중 ${entries.length}개만 보여요</p>`
            : '';
        const items = entries
          .map((e, i) =>
            bodyCard(
              esc(e.name),
              `${base}?entry=${i}`,
              ` data-entry="${i}" data-keep="ref-${r.index}-${i}"`,
            ),
          )
          .join('');
        return `<div class="vs-card" id="ref-${r.index}"><div class="body">${label}</div>${cut}${items}</div>`;
      }
      const url = r.kind === 'url' ? safeUrl(r.display) : null;
      const open = url ? ` ${outLink(url, '열기')}` : '';
      return `<div class="vs-card"><div class="body">${label}${open}</div></div>`;
    })
    .join('');
  return `<section><h2>참조 (${d.refs.length})</h2>${cards}</section>`;
}

function related(d: OrderDetail): string {
  if (!d.related.length) return '';
  const cards = d.related
    .map((f) =>
      bodyCard(
        esc(f.rel),
        `/api/file?id=${encodeURIComponent(f.key)}`,
        ` id="file-${esc(f.key)}" data-keep="file-${esc(f.key)}"`,
      ),
    )
    .join('');
  return (
    `<section><h2>관련 파일 (${d.related.length})</h2>` +
    `<p class="muted small">보고 refs에는 없지만 이름에 이 주문 id가 있는 저장소 파일</p>${cards}</section>`
  );
}

/**
 * 단계 캔버스와 그 아래 파일 칸, 활동 칸. Blick 상세와 같은 조각을 쓰고 id도 같게 둬서 카메라와 펼침 스크립트가 그대로 돈다.
 * 눈에 보이는 순서대로 Tab이 돌게 캔버스를 먼저 둔다.
 * 계속 도는 애니메이션은 목록 행의 것 하나만 두려고 캔버스에는 스피너를 그리지 않는다
 */
function stage(v: OrderStageView): string {
  return (
    `<div id="blick-detail" class="order-stage"><div class="blick-d-body">` +
    renderStageCanvas(v.canvas, { spinner: false }) +
    renderFilesPane(v.files, v.tree) +
    renderActivityPanel(v.activity, v.origin) +
    '</div></div>'
  );
}

export function renderOrderDetail(d: OrderDetail, view?: OrderStageView): string {
  const o = d.order;
  // 설명은 주문 지시문이라 길다. 보고 이력이 먼저 보이게 접어 두고 보고가 없을 때만 펼친다
  const desc = o.description
    ? `<details class="vs-card" data-keep="desc"${d.reports.length ? '' : ' open'}><summary>설명</summary><div class="body md">${renderMarkdown(o.description)}</div></details>`
    : '';
  return (
    head(d) +
    `<div class="order-result">${view ? stage(view) : ''}${desc}${reports(d)}${gates(d)}${bypasses(d)}${refs(d)}${related(d)}</div>`
  );
}

function groupBy<T>(items: Iterable<T>, key: (item: T) => string | undefined): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const item of items) {
    const k = key(item);
    if (k === undefined) continue;
    const list = out.get(k);
    if (list) list.push(item);
    else out.set(k, [item]);
  }
  return out;
}

/**
 * 주문별 상세 해시. 상세를 다 그려서 해시하면 목록을 다시 모을 때마다 모든 주문의 마크다운을 렌더하게 되니
 * renderOrderDetail이 그리는 값(주문, 사람 확인, bypass, refs 분류, 관련 파일, 워커, 캔버스에 넘길 모델, 워커 보고)과
 * 작업 내용 파일의 상태로 해시한다.
 * 상세가 새 값을 그리기 시작하면 여기 payload에도 넣는다. 빠지면 그 값이 바뀌어도 화면이 상세를 다시 받지 않는다
 */
export function detailHashes(
  results: LoadedResults,
  workKey: (w: Worker) => string,
  stageKey: (orderId: string) => unknown = () => null,
): Record<string, string> {
  const s = results.snapshot;
  const workers = groupBy(Object.values(s.workers), (w) => w.orderId);
  const gates = groupBy(Object.values(s.gates), (g) => g.orderId);
  const bypasses = groupBy(s.bypasses, (b) => b.orderId);
  // 주문 id를 키로 쓰는 객체라 __proto__ 같은 id가 프로토타입을 건드리지 않게 fromEntries로 만든다
  return Object.fromEntries(
    Object.values(s.orders).map((o) => {
      const ws = workers.get(o.id) ?? [];
      const related = (results.filesByOrder.get(o.id) ?? []).map((f) => [
        f.key,
        f.rel,
        f.size,
        f.mtime,
      ]);
      const payload = JSON.stringify([
        o,
        s.reports[o.id] ?? [],
        gates.get(o.id) ?? [],
        bypasses.get(o.id) ?? [],
        results.orderRefs.get(o.id) ?? null,
        related,
        ws,
        ws.map(workKey),
        stageKey(o.id),
      ]);
      return [o.id, createHash('sha256').update(payload, 'utf8').digest('base64url').slice(0, 16)];
    }),
  );
}
