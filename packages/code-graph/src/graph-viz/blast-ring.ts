import { createHash } from 'node:crypto';
import { resolveColorTheme, toColorCssVariables } from '#design-system/theme/color.js';
import { esc } from '#design-system/visual/render.js';
import type { BlastRingSummary } from '../code-graph/blast-radius.js';
import { repoRelativePath } from '../code-graph/hot-spots.js';

export interface BlastRingSvgOptions {
  /** 점에 달 경로의 기준. 주면 레포 기준 상대 경로로 적는다 */
  repoRoot?: string;
  /** 그림 제목. 화면 낭독기가 읽는다 */
  title?: string;
  /** title과 desc의 id 앞말. 비우면 제목과 요약 값으로 만든다 */
  idPrefix?: string;
}

/** 링 하나에 찍는 점의 최대 개수. 넘치면 점은 이만큼만 찍고 숫자로 전부를 말한다 */
export const RING_DOT_LIMITS = [24, 40, 56] as const;

const SIZE = 300;
const CENTER = SIZE / 2;
const RADII = [52, 92, 132] as const;
const CORE_RADIUS = 16;
const LABEL_TOP = SIZE + 28;
const LABEL_GAP = 24;

/**
 * 색은 `--gestalt-color-*` 변수로 쓰고 기본 테마 값을 대체값으로 단다. 화면에 넣으면 그 화면 테마를 따르고
 * SVG 파일 하나로 열어도 색이 빠지지 않는다.
 */
let defaultColors: Record<string, string> | undefined;

function colorVar(role: string): string {
  const name = `--gestalt-color-${role}`;
  defaultColors ??= toColorCssVariables(resolveColorTheme());
  const fallback = defaultColors[name];
  return fallback ? `var(${name}, ${fallback})` : `var(${name})`;
}

/**
 * blast-radius 링 요약을 동심원 SVG 문자열로 그린다. 가운데가 바뀐 파일이고 링 세 개가 안쪽부터 직접 사용처,
 * 두 단계 건너 파일, 세 단계 이상 건너 파일이다. 기본 maxDepth 2에서는 바깥 링이 빈다. 영향 파일 수와 전체 대비 비율, 링마다 파일 수를 글자로 적고
 * 요약의 개수는 전부 data 속성으로도 싣는다. 혼자 서는 SVG라 다른 화면에 그대로 끼워 넣을 수 있다.
 */
export function renderBlastRingSvg(
  summary: BlastRingSummary,
  opts: BlastRingSvgOptions = {},
): string {
  const rings = [summary.directFiles, summary.twoHopFiles, summary.fartherFiles];
  const percent = (summary.ratio * 100).toFixed(1);
  const atLeast = summary.depthExhausted ? ' 이상' : '';

  const labels = [
    `영향 파일 ${summary.impactedCount}개${atLeast} (전체 ${summary.totalCount}개의 ${percent}%)`,
    `직접 사용처 ${summary.directFiles.length}개${atLeast}`,
    `두 단계 건너 ${summary.twoHopFiles.length}개${atLeast}`,
  ];
  if (summary.fartherFiles.length > 0) {
    labels.push(`세 단계 이상 ${summary.fartherFiles.length}개${atLeast}`);
  }
  if (summary.depthExhausted) labels.push('탐색 깊이에서 끊겨 실제보다 적게 셌다');

  const height = LABEL_TOP + LABEL_GAP * (labels.length - 1) + 12;
  const title = opts.title ?? '변경 파급 링';
  // 한 화면에 링이 여럿 들어가도 id가 겹치지 않게 하고 같은 입력이면 같은 id를 낸다
  const idPrefix =
    opts.idPrefix ??
    `blast-ring-${createHash('sha256')
      .update(JSON.stringify([title, summary]))
      .digest('hex')
      .slice(0, 10)}`;
  const titleId = `${idPrefix}-title`;
  const descId = `${idPrefix}-desc`;

  const ringCircles = RADII.map(
    (r, depth) =>
      `<circle class="blast-ring-orbit" data-depth="${depth + 1}" cx="${CENTER}" cy="${CENTER}" r="${r}" fill="none" stroke="${colorVar('line-subtle')}" stroke-width="1"/>`,
  ).join('');

  const dotFills = [colorVar('series-1'), colorVar('series-2'), colorVar('series-3')];
  const dots = rings
    .map((files, depth) => {
      const shown = files.slice(0, RING_DOT_LIMITS[depth]!);
      const r = RADII[depth]!;
      const dotRadius = Math.max(2, Math.min(5, ((Math.PI * r) / Math.max(shown.length, 1)) * 0.5));
      return shown
        .map((filePath, k) => {
          // 링마다 시작 각을 조금씩 틀어 점이 한 줄로 겹쳐 보이지 않게 한다
          const angle = (k / shown.length) * Math.PI * 2 - Math.PI / 2 + depth * 0.4;
          const x = (CENTER + Math.cos(angle) * r).toFixed(2);
          const y = (CENTER + Math.sin(angle) * r).toFixed(2);
          const shownPath = esc(repoRelativePath(filePath, opts.repoRoot));
          return `<circle class="blast-ring-dot" data-depth="${depth + 1}" data-file="${shownPath}" cx="${x}" cy="${y}" r="${dotRadius.toFixed(2)}" fill="${dotFills[depth]!}"><title>${shownPath}</title></circle>`;
        })
        .join('');
    })
    .join('');

  const core = `<circle class="blast-ring-core" cx="${CENTER}" cy="${CENTER}" r="${CORE_RADIUS}" fill="${colorVar('text-primary')}"><title>바뀐 파일 ${summary.changedCount}개</title></circle>`;

  const text = labels
    .map(
      (label, i) =>
        `<text x="${CENTER}" y="${LABEL_TOP + LABEL_GAP * i}" text-anchor="middle" font-size="${i === 0 ? 15 : 13}" fill="${colorVar(i === 0 ? 'text-primary' : 'text-secondary')}">${esc(label)}</text>`,
    )
    .join('');

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" class="blast-ring" role="img" aria-labelledby="${esc(titleId)}" aria-describedby="${esc(descId)}" viewBox="0 0 ${SIZE} ${height}" width="${SIZE}" height="${height}"` +
    ` data-changed="${summary.changedCount}" data-impacted="${summary.impactedCount}" data-total="${summary.totalCount}"` +
    ` data-ratio="${summary.ratio}" data-direct="${summary.directFiles.length}" data-two-hop="${summary.twoHopFiles.length}"` +
    ` data-farther="${summary.fartherFiles.length}" data-depth-exhausted="${summary.depthExhausted}">` +
    `<title id="${esc(titleId)}">${esc(title)}</title><desc id="${esc(descId)}">${esc(labels.join('. '))}</desc>${ringCircles}${dots}${core}${text}</svg>`
  );
}
