import { disclosureHtml } from '../html.js';
import { esc } from './html.js';
import type { StageDetail, StageKey, StageQa } from './view.js';

// Blick 상세와 컨덕터 단계 카드가 같은 세션에서 같은 질문 답변 조각을 그려야 해서 세션을 조각 모델로 바꾸는 일도 여기 하나만 둔다.
// design-system은 core 타입을 못 불러서 쓰는 필드만 모양으로 받는다

export interface InterviewSource {
  rounds: readonly { question: string; userResponse: string | null }[];
}

export interface SpecSource {
  goal: string;
  constraints: readonly string[];
  acceptanceCriteria: readonly string[];
}

/** 인터뷰 라운드를 질문 답변으로 옮긴다. 세션을 못 찾았으면 items가 null이다 */
export function interviewStage(source: InterviewSource | undefined): StageDetail {
  if (!source) return { key: 'interview', items: null };
  return {
    key: 'interview',
    items: source.rounds.map(
      (r): StageQa =>
        r.userResponse === null
          ? { question: r.question }
          : { question: r.question, answer: r.userResponse },
    ),
  };
}

/** 스펙에는 질문이 따로 없어서 목표, 제약, AC를 항목 이름과 내용으로 싣는다 */
export function specStage(source: SpecSource | undefined): StageDetail {
  if (!source) return { key: 'spec', items: null };
  return {
    key: 'spec',
    items: [
      { question: '목표', answer: source.goal },
      ...source.constraints.map((c, i) => ({ question: `제약 ${i + 1}`, answer: c })),
      ...source.acceptanceCriteria.map((a, i) => ({ question: `AC ${i + 1}`, answer: a })),
    ],
  };
}

/** 질문 답변 목록. 컨덕터 단계 카드도 이 조각을 그대로 싣는다 */
export function renderStageQa(stage: StageDetail): string {
  if (stage.items === null) return '<p class="blick-qa-none" data-unknown>모름</p>';
  if (stage.items.length === 0) return '<p class="blick-qa-none">기록된 질문이 없어요.</p>';
  const items = stage.items
    .map(
      (item) =>
        `<li><p class="blick-qa-q">${esc(item.question)}</p>` +
        (item.answer === undefined
          ? '<p class="blick-qa-a is-empty">답 없음</p>'
          : `<p class="blick-qa-a">${esc(item.answer)}</p>`) +
        '</li>',
    )
    .join('');
  return `<ol class="blick-qa">${items}</ol>`;
}

const STAGE_LABEL: Record<StageKey, { name: string; what: string }> = {
  interview: { name: 'Interview', what: '질문 답변' },
  spec: { name: 'Spec', what: '목표와 기준' },
};

/** 단계 하나를 접어 둔 칸. 펼친 상태는 client.ts의 상세 스크립트가 상세를 다시 그려도 이어 쓴다 */
export function renderStageDisclosure(stage: StageDetail): string {
  const label = STAGE_LABEL[stage.key];
  const count = stage.items === null ? '모름' : String(stage.items.length);
  const summary = `<b>${esc(label.name)}</b> ${esc(label.what)}<span class="blick-count">${esc(count)}</span>`;
  return `<div class="blick-stage" data-stage="${esc(stage.key)}">${disclosureHtml(summary, renderStageQa(stage))}</div>`;
}

/** Blick 상세의 단계 띠 아래 줄. 실을 단계가 없으면 아무것도 그리지 않는다 */
export function renderStageDetails(stages: StageDetail[]): string {
  if (stages.length === 0) return '';
  return `<div class="blick-stages" role="group" aria-label="단계 세부">${stages.map(renderStageDisclosure).join('')}</div>`;
}
