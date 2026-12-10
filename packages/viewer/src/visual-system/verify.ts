import {
  CATALOG,
  COMPONENTS,
  catalogById,
  componentTokens,
} from '#design-system/visual/catalog.js';
import { DESIGN_TOKENS, SHADOW_TONE_TOKENS } from '#design-system/theme/tokens.js';
import { SUBTLE_SAMPLE_IDS, TOKEN_PAGE_NAMES } from './docs-components.js';
import { ACCENT_PRESETS, BACKGROUND_PRESETS, STATUS_CUES } from '#design-system/theme/color.js';
import { checkAllThemes } from '#design-system/visual/contrast.js';
import { buildDocsSite } from './docs-site.js';
import { examplesFor } from './examples.js';
import { SCREENS, SURVEY, type ScreenEntry } from './inventory.js';
import { MOTIONS } from '#design-system/theme/motion.js';
import { PIPELINE_STATUS_ROLE } from '#design-system/theme/status.js';

/**
 * 공통 시스템 전수 검사. 제품 전환에 들어가기 전에 이 결과의 problems가 비어 있어야 한다.
 * 문서 사이트 HTML을 실제로 만든 뒤 그 안에서 찾으므로 "정의는 있는데 문서에 안 나온" 항목도 걸린다.
 */

export interface VerifyReport {
  catalog: number;
  examples: number;
  pages: number;
  themes: number;
  contrastChecks: number;
  contrastFailures: number;
  motions: number;
  screens: number;
  problems: string[];
}

// CSS 규칙에도 클래스 이름이 들어 있어서 문자열만 찾으면 배지를 안 그려도 통과한다. 마크업 속성으로 찾는다
export function statusBadgeProblems(html: string): string[] {
  return Object.keys(STATUS_CUES)
    .filter((k) => !html.includes(`class="vs-badge vs-badge-${k}"`))
    .map((k) => `상태 ${k}가 문서에 안 보임`);
}

const count = (html: string, needle: string) => html.split(needle).length - 1;

/**
 * 토큰 페이지 검사. 토큰마다 라이트와 다크 두 칸에 한 줄씩 그려야 하고
 * 토큰 페이지 목록이 DESIGN_TOKENS와 어긋나면 새 토큰이 문서에서 빠진 것이다
 */
export function tokenPageProblems(html: string): string[] {
  const problems: string[] = [];
  const listed = new Set(TOKEN_PAGE_NAMES);
  for (const name of Object.keys(DESIGN_TOKENS)) {
    if (!listed.has(name)) problems.push(`토큰 ${name}: 토큰 페이지 목록에 없음`);
    else if (count(html, `data-token="${name}"`) < 2)
      problems.push(`토큰 ${name}: 라이트와 다크 양쪽에 안 그려짐`);
  }
  for (const name of listed)
    if (!(name in DESIGN_TOKENS)) problems.push(`토큰 ${name}: DESIGN_TOKENS에 없는 이름`);
  return problems;
}

/** 옅은 상태 바탕 견본 검사. 역할과 활성 견본이 라이트와 다크 두 칸에 다 있어야 한다 */
export function subtleSampleProblems(html: string): string[] {
  return SUBTLE_SAMPLE_IDS.filter((id) => count(html, `data-subtle="${id}"`) < 2).map(
    (id) => `옅은 바탕 ${id}: 라이트와 다크 양쪽에 안 그려짐`,
  );
}

/** 실행 상태 배지 검사. 표의 키마다 라이트와 다크 두 칸에 배지가 있어야 한다 */
export function pipelineStatusProblems(html: string): string[] {
  return Object.keys(PIPELINE_STATUS_ROLE)
    .filter((k) => count(html, `data-pipeline-status="${k}"`) < 2)
    .map((k) => `실행 상태 ${k}: 라이트와 다크 양쪽에 안 그려짐`);
}

/** 진행 중 선 견본 검사. 라이트와 다크 두 칸에 한 벌씩 있어야 한다 */
export function flowSampleProblems(html: string): string[] {
  return count(html, 'data-flow-sample') < 2 ? ['진행 중 선: 라이트와 다크 양쪽에 안 그려짐'] : [];
}

/**
 * 컴포넌트 페이지 검사. 컴포넌트마다 라이트와 다크 칸에 견본이 있고 적어 둔 상태가 칸마다 하나씩 그려져야 한다.
 * 컴포넌트 CSS가 읽는 토큰은 DESIGN_TOKENS나 색 역할, 그림자 단계여야 한다.
 * 그림자 단계는 테마마다 값만 다르고 이름은 같아서(ShadowToken 타입이 묶는다) 다크 쪽 이름으로 본다
 */
export function componentPageProblems(html: string): string[] {
  const problems: string[] = [];
  for (const c of COMPONENTS) {
    const light = html.includes(`data-component="${c.id}" data-pane="light"`);
    const dark = html.includes(`data-component="${c.id}" data-pane="dark"`);
    if (!light && !dark) problems.push(`${c.id}: 컴포넌트 페이지에 안 그려짐`);
    else if (!dark) problems.push(`${c.id}: 라이트에만 그려짐`);
    else if (!light) problems.push(`${c.id}: 다크에만 그려짐`);
    for (const s of c.states)
      if (count(html, `data-component-state="${c.id}:${s}"`) < 2)
        problems.push(`${c.id}: 상태 ${s} 견본이 두 칸에 다 없음`);
    const tokens = componentTokens(c);
    if (!tokens.length) problems.push(`${c.id}: 읽는 토큰 없음`);
    for (const t of tokens)
      if (
        !(t in DESIGN_TOKENS) &&
        !t.startsWith('--gestalt-color-') &&
        !(t in SHADOW_TONE_TOKENS.dark)
      )
        problems.push(`${c.id}: 정의 없는 토큰 ${t}`);
  }
  return problems;
}

export function verifyVisualSystem(): VerifyReport {
  const problems: string[] = [];
  const site = buildDocsSite();
  const rendered = new Set(site.renderedIds);
  let exampleCount = 0;

  for (const c of CATALOG) {
    const exs = examplesFor(c.id);
    exampleCount += exs.length;
    if (!exs.length) problems.push(`${c.id}: 예제 없음`);
    for (const e of exs) if (!e.html.trim()) problems.push(`${c.id}: 빈 예제 "${e.title}"`);
    if (!rendered.has(c.id)) problems.push(`${c.id}: 문서 페이지 없음`);
    for (const b of c.basedOn ?? [])
      if (!catalogById(b)) problems.push(`${c.id}: 기반 요소 ${b} 없음`);
    for (const m of c.motions)
      if (!MOTIONS.some((x) => x.id === m)) problems.push(`${c.id}: 모션 ${m} 정의 없음`);
    if (!c.purpose || !c.data.length) problems.push(`${c.id}: 목적이나 데이터 필드 비어 있음`);
  }
  for (const id of ['overview', 'color', 'motion', 'migration', 'tokens', 'components'])
    if (!rendered.has(id)) problems.push(`문서 ${id} 페이지 없음`);

  for (const m of MOTIONS) {
    if (!catalogById(m.id)) problems.push(`${m.id}: 카탈로그 항목 없음`);
    if (!m.reduced || !m.end || !m.keep.length)
      problems.push(`${m.id}: 최종 상태, 유지 요소, 모션 줄이기 규칙 중 빈 칸`);
  }

  const contrast = checkAllThemes();
  if (contrast.themes !== BACKGROUND_PRESETS.length * ACCENT_PRESETS.length)
    problems.push(`테마 수 ${contrast.themes}`);
  for (const f of contrast.failures.slice(0, 20))
    problems.push(`대비 실패 ${f.id} ${f.role}/${f.on} ${f.ratio.toFixed(2)} < ${f.min}`);

  problems.push(...statusBadgeProblems(site.html));
  problems.push(...tokenPageProblems(site.html));
  problems.push(...subtleSampleProblems(site.html));
  problems.push(...pipelineStatusProblems(site.html));
  problems.push(...flowSampleProblems(site.html));
  problems.push(...componentPageProblems(site.html));

  const surveyIds = new Set(SURVEY.map((s) => s.id));
  for (const s of SCREENS) {
    if (!surveyIds.has(s.survey)) problems.push(`${s.id}: 조사 항목 ${s.survey} 없음`);
    // 범위 밖 화면은 지워졌거나 손대지 않는 화면이라 지킬 값이 없다
    if (
      s.status !== 'out-of-scope' &&
      (!s.baseline.preserve.length || !s.baseline.operations.length)
    )
      problems.push(`${s.id}: 보존 값이나 핵심 조작 비어 있음`);
    for (const v of s.visuals)
      if (!catalogById(v)) problems.push(`${s.id}: 시각화 ${v}가 카탈로그에 없음`);
  }
  problems.push(...screenProgressProblems(SCREENS));

  return {
    catalog: CATALOG.length,
    examples: exampleCount,
    pages: site.renderedIds.length,
    themes: contrast.themes,
    contrastChecks: contrast.checks,
    contrastFailures: contrast.failures.length,
    motions: MOTIONS.length,
    screens: SCREENS.length,
    problems,
  };
}

const STARTED = new Set(['in-progress', 'applied', 'verified']);

/**
 * 이행 순서 검사. 앞 단계 화면이 전부 검증된 뒤에만 다음 단계를 연다.
 * 검증 상태는 근거와 호스트 제약 기록이 있어야 하고 화면이 쓰는 모션은 모션 규칙에 있어야 한다.
 */
export function screenProgressProblems(screens: readonly ScreenEntry[]): string[] {
  const problems: string[] = [];
  for (const s of screens) {
    if (s.status === 'verified' && !s.evidence.length)
      problems.push(`${s.id}: 검증 근거 없이 verified`);
    if (s.status === 'verified' && !s.constraints.length)
      problems.push(`${s.id}: 호스트 제약 기록 없이 verified`);
    for (const m of s.motions)
      if (!MOTIONS.some((x) => x.id === m)) problems.push(`${s.id}: 모션 ${m} 정의 없음`);
  }
  for (const s of screens) {
    if (!STARTED.has(s.status)) continue;
    const open = screens.filter(
      (p) => p.phase < s.phase && p.status !== 'verified' && p.status !== 'out-of-scope',
    );
    if (open.length)
      problems.push(
        `${s.id}: ${s.phase}차를 열었는데 앞 단계에 검증 안 된 화면 있음 (${open.map((p) => p.id).join(', ')})`,
      );
  }
  return problems;
}
