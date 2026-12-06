// 좁은 화면에서 단계 캔버스 대신 그리는 꼴. 자료는 browse 상세와 같은 StageCanvas를 그대로 쓴다.
// 사이드바(폭 480px 이하)는 세로 타임라인으로, 폰 보기 페이지는 단계 띠와 숫자로만 그린다.
// 캔버스 렌더 코드는 원본과 대조하는 복사본이라 손대지 않고 이 파일이 따로 읽는다
import { esc, finite, renderStageQa, shortId, STATE_LABEL, ROLE_BY_STATE, type CiState, type StageCanvas, type StageCard } from './stage-canvas'

/** 사이드바 레이아웃으로 바뀌는 폭. terminal-markup.ts의 사이드바 미디어 쿼리와 같은 값이다 */
export const STAGE_NARROW_PX = 480
export const STAGE_NARROW_QUERY = `(max-width: ${STAGE_NARROW_PX}px)`

const UNKNOWN_TEXT = (text: string) => `<span data-unknown>${esc(text)}</span>`

export interface StageGroup {
  /** 분할 부모의 묶음 머리. 단일 주문은 null이다 */
  head: string | null
  cards: StageCard[]
}

/**
 * 타임라인 순서. 단일 주문은 캔버스 왼쪽부터 한 묶음이다.
 * 분할 부모는 자식 주문 카드를 캔버스 열(의존 깊이)마다 묶고 부모의 ship 카드를 맨 아래 묶음에 둔다
 */
export function stageGroups(canvas: StageCanvas): StageGroup[] {
  const byPlace = (a: StageCard, b: StageCard) => a.x - b.x || a.y - b.y
  const children = canvas.cards.filter((c) => c.kind === 'order')
  if (children.length === 0) return [{ head: null, cards: [...canvas.cards].sort(byPlace) }]
  const columns = [...new Set(children.map((c) => c.x))].sort((a, b) => a - b)
  const groups: StageGroup[] = columns.map((x, i) => {
    const cards = children.filter((c) => c.x === x).sort(byPlace)
    return { head: `깊이 ${i + 1}, 주문 ${cards.length}개`, cards }
  })
  const rest = canvas.cards.filter((c) => c.kind !== 'order').sort(byPlace)
  if (rest.length > 0) groups.push({ head: '부모 주문 마무리', cards: rest })
  return groups
}

const CI_TEXT: Record<CiState, string> = { passed: 'CI 통과', failed: 'CI 실패', pending: 'CI 진행 중', none: 'CI 없음' }

/**
 * 카드에 붙는 숫자. 리뷰 n/m은 판정이 난 라운드 수와 연 라운드 수다.
 * 로컬에 기록이 없으면 추정하지 않고 모름으로 둔다
 */
export function stageNumbers(card: StageCard): string[] {
  if (card.kind === 'ship') {
    const s = card.ship
    const rounds = s?.rounds
    const review = rounds ? esc(`리뷰 ${finite(rounds.filter((r) => r.verdict !== null).length)}/${finite(rounds.length)}`) : UNKNOWN_TEXT('리뷰 모름')
    const ci = s && s.ci !== null ? esc(CI_TEXT[s.ci] ?? 'CI 모름') : UNKNOWN_TEXT('CI 모름')
    return [review, ci]
  }
  if (card.kind === 'execute') {
    const e = card.execute
    if (!e || e.done === null || e.total === null) return [UNKNOWN_TEXT('태스크 모름')]
    return [esc(`태스크 ${finite(e.done)}/${finite(e.total)}`)]
  }
  if (card.kind === 'order' && card.order) {
    const steps = card.order.steps
    const done = steps.filter((s) => s.state === 'done').length
    return [esc(shortId(card.order.id)), esc(`단계 ${finite(done)}/${finite(steps.length)}`)]
  }
  return []
}

/** 지금 도는 카드. 사이드바는 카메라 대신 이 카드로 스크롤한다 */
export function activeCard(canvas: StageCanvas): StageCard | null {
  return canvas.cards.find((c) => c.active) ?? null
}

function lineDetail(card: StageCard): string {
  if (card.qa) {
    const items = card.qa.items
    const summary = items === null ? '질문 답변 모름' : `질문 답변 ${items.length}개`
    return `<details class="line-qa" data-line-key="${esc(card.id)}"><summary>${esc(summary)}</summary>${renderStageQa(card.qa)}</details>`
  }
  if (card.kind === 'execute' && card.execute?.href)
    return `<a class="blick-order-link" href="${esc(card.execute.href)}">실행 세션 보기</a>`
  if (card.kind === 'order' && card.order)
    return `<a class="blick-order-link" href="${esc(card.order.href)}" data-child-order="${esc(card.order.id)}">주문 열기</a>`
  return ''
}

/** 사이드바 세로 타임라인. 넓은 화면에서는 CSS가 숨기고 캔버스를 보인다 */
export function renderStageLine(canvas: StageCanvas): string {
  if (canvas.cards.length === 0) return '<ol class="stage-line"><li class="line-empty">아직 단계가 없어요</li></ol>'
  const items = stageGroups(canvas).map((g) => {
    const head = g.head ? `<li class="line-head">${esc(g.head)}</li>` : ''
    const cards = g.cards.map((c) => {
      const nums = stageNumbers(c)
      const detail = lineDetail(c)
      return `<li class="line-item" data-role="${ROLE_BY_STATE[c.state]}" data-line-card="${esc(c.id)}"${c.active ? ' data-line-active' : ''}>
<div class="line-top"><span class="line-dot" aria-hidden="true"></span><b>${esc(c.name)}</b><span class="line-state">${esc(STATE_LABEL[c.state])}</span></div>${nums.length > 0 ? `<div class="line-nums">${nums.map((n) => `<span>${n}</span>`).join('')}</div>` : ''}${detail}</li>`
    })
    return head + cards.join('')
  })
  return `<ol class="stage-line">${items.join('')}</ol>`
}

/** 폰 페이지의 단계 띠. 단계별 상태와 숫자만 싣고 질문 답변이나 워커 글, 캔버스는 싣지 않는다 */
export function renderStageStrip(canvas: StageCanvas): string {
  if (canvas.cards.length === 0) return '<p class="strip-empty">아직 단계가 없어요</p>'
  const items = stageGroups(canvas).flatMap((g) =>
    g.cards.map((c) => {
      const tone = ROLE_BY_STATE[c.state] === 'info' ? 'accent' : ROLE_BY_STATE[c.state]
      const nums = stageNumbers(c)
      const depth = g.head && c.kind === 'order' ? `<span class="strip-depth">${esc(g.head.split(',')[0]!)}</span>` : ''
      return `<li class="tone-${tone}"${c.active ? ' data-active' : ''}><span class="dot"></span>${depth}<span class="strip-name">${esc(c.name)}</span><span class="strip-state">${esc(STATE_LABEL[c.state])}</span>${nums.map((n) => `<span class="strip-num">${n}</span>`).join('')}</li>`
    })
  )
  return `<ol class="strip">${items.join('')}</ol>`
}
