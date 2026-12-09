import {
  digestThemeCss,
  THEME_BOOT_JS,
  THEME_SWITCH_JS,
  themeSwitchHtml,
} from '#design-system/theme/theme-color.js';
import { boardMarkup, CANVAS_CSS, CANVAS_JS } from './canvas-view.js';
import type { BasisKind, EvidenceRef } from './evidence.js';
import { metricCasesByProduct, type Capture, type Finding, type Research } from './schema.js';
import type { ResearchAudience } from './store.js';
import { targetView, type TargetCell } from './target-view.js';

export interface LoadedImage {
  mime: string;
  data: Buffer;
}

export interface RenderOptions {
  audience: ResearchAudience;
  /** research 폴더 안 상대 경로의 이미지. 없거나 못 읽으면 null */
  loadImage: (relativePath: string) => LoadedImage | null;
}

export type RenderResult =
  | { ok: true; html: string; warnings: string[] }
  | { ok: false; code: 'SHARE_BLOCKED'; message: string; captureIds: string[] };

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_TOTAL_IMAGE_BYTES = 15 * 1024 * 1024;
const MAX_THUMB_BYTES = 1024 * 1024;
const MAX_TOTAL_THUMB_BYTES = 4 * 1024 * 1024;

export const AXIS_LABEL = {
  'same-market': '같은 시장',
  'same-problem': '같은 문제',
  'own-service': '우리 서비스',
} as const;
export const DOMAIN_FIT_LABEL = {
  same: '같은 도메인',
  adjacent: '이웃 도메인',
  different: '다른 도메인',
} as const;
/** 축 뒤에 도메인 일치를 붙인다. 다른 도메인 사례는 수치를 그대로 빌려오면 안 돼서 표에서 바로 보이게 한다 */
export const axisText = (p: Research['productCandidates'][number]): string =>
  p.domainFit ? `${AXIS_LABEL[p.axis]}, ${DOMAIN_FIT_LABEL[p.domainFit]}` : AXIS_LABEL[p.axis];
export const SOURCE_LABEL = {
  'app-explore': '앱 탐색',
  uibowl: '유아이볼',
  'site-search': '사이트 검색',
  youtube: '영상',
  'store-screenshot': '스토어 스크린샷',
  'tech-blog': '기술 블로그',
  'own-app': '우리 앱 캡처',
  'own-web': '우리 웹 캡처',
  figma: '피그마',
  none: '출처 없음',
} as const;
export const CAPTURE_STATE_LABEL = {
  captured: '캡처함',
  'reference-image': '레퍼런스 이미지',
  'stopped-before-payment': '결제나 확정 직전에 멈춤',
  'not-captured': '캡처 못 함',
} as const;
export const CAPTURE_KIND_LABEL = {
  direct: '직접 캡처',
  'reference-db': '레퍼런스 DB',
  'video-frame': '영상 프레임',
  store: '스토어',
  'own-app': '우리 앱 캡처',
  'own-web': '우리 웹 캡처',
  figma: '피그마',
} as const;
export const PII_LABEL = {
  replaced: '개인정보를 가짜 값으로 바꿈',
  none: '탐지 0건',
  unchecked: '개인정보 미확인',
} as const;
export const EVIDENCE_LABEL = {
  observation: '관찰',
  'company-statement': '회사 발언',
  interpretation: '해석',
} as const;
export const CONFIDENCE_LABEL = {
  likely: '유력',
  trial: '시험',
  hold: '보류',
  out: '제외',
} as const;
export const ROW_KIND_LABEL = { graded: '기준', burden: '구현 부담', risk: '위험' } as const;
export const BASIS_LABEL = {
  observation: '관찰',
  'company-statement': '회사 발언',
  interpretation: '해석',
  unconfirmed: '확인 못함',
  absent: '없음',
} as const satisfies Record<BasisKind, string>;
export const PATTERN_LABEL = {
  common: '동일 패턴',
  split: '서비스별 분기',
  unique: '단독 구현',
} as const;
export const FINDING_KIND_LABEL = {
  wow: '와우',
  pain: '페인',
  insight: '인사이트',
  design: '설계 힌트',
} as const;
export const VIEWPOINT_LABEL = { user: '사용자', biz: '비즈니스' } as const;
export const OWNER_LABEL = {
  immediate: '바로 정함',
  data: '데이터 확인 선행',
  'other-team': '다른 직군 확인',
} as const;
export const ADOPTION_LABEL = {
  adopted: '채택',
  candidate: '채택 후보',
  rejected: '채택하지 않음',
} as const;
export const VIDEO_KIND_LABEL = {
  'screen-recording': '화면 녹화',
  seminar: '세미나',
  mixed: '섞임',
} as const;
export const VIDEO_ORIGIN_LABEL = { public: '공개 영상', recorded: '직접 녹화' } as const;
export const VIDEO_GROUP_LABEL = {
  flow: '제품별 흐름',
  slot: '구좌별',
  type: '유형별',
  summary: '종합',
} as const;
export const VIDEO_NATURE_LABEL = { direction: '방향성', convention: '관례' } as const;
export const VIDEO_CADENCE_LABEL = { always: '상시', seasonal: '분기', exclusive: '단독' } as const;

export interface VideoTable {
  heading: string;
  head: string[];
  rows: string[][];
}

export const PLATFORM_LABEL = { ios: 'iOS', aos: 'AOS', web: '웹' } as const;
export const GESTURE_LABEL = {
  tap: '탭',
  swipe: '스와이프',
  drag: '드래그',
  scroll: '스크롤',
  press: '길게 누름',
  pan: '팬',
  input: '입력',
} as const;
export const ATTEMPT_LABEL = {
  found: '찾음',
  partial: '일부만 찾음',
  'not-found': '못 찾음',
  'too-many': '너무 많아 못 고름',
} as const;
/** 역기획의 화면 주석 카드 이름. 발견의 종류를 그대로 옮긴다 */
export const ANNOTATION_LABEL = {
  wow: 'WOW',
  pain: 'BAD',
  insight: 'INSIGHT',
  design: 'Design',
} as const;

/**
 * 근거 여러 개를 괄호 하나로 묶는다. 프레임이 이어지면 "(프레임 08, 09)"처럼 접두어를 한 번만 쓴다.
 * 링크는 글자만으로 갈 곳을 알 수 없어 뺀다(HTML이 따로 건다)
 */
export function evidenceGroupLabel(
  research: Research,
  list: EvidenceRef[],
  shared: boolean,
): string {
  const seen = new Set<string>();
  const labels: string[] = [];
  let prevFrame = false;
  for (const ev of list) {
    if (ev.type === 'url') continue;
    const label = evidenceLabel(research, ev, shared);
    if (seen.has(label)) continue;
    seen.add(label);
    const isFrame = label.startsWith('프레임 ');
    labels.push(isFrame && prevFrame ? label.slice('프레임 '.length) : label);
    prevFrame = isFrame;
  }
  return labels.length > 0 ? `(${labels.join(', ')})` : '';
}

const SYMBOL_POINT = { '◎': 2, '○': 1, '△': 0 } as const;

/** 격자 칸에 붙일 와우와 페인. 발견의 구좌(slot)가 행의 기준 이름과 같은 것만 모은다 */
export function gridFindings(
  research: Research,
  referenceId: string,
  criterion: string,
): Finding[] {
  return research.wowPain.findings.filter(
    (f) =>
      f.referenceId === referenceId &&
      f.slot === criterion &&
      (f.kind === 'wow' || f.kind === 'pain'),
  );
}

/**
 * 종합 표. 비교표 기호와 판단 순위와 발견에서 코드가 모은 것이라 새 주장은 없다.
 * 두 렌더러가 같은 표를 쓴다
 */
export function buildSummaryTables(research: Research): VideoTable[] {
  const tables: VideoTable[] = [];
  const refs = research.references;
  const refName = (id: string): string => {
    const r = refs.find((x) => x.id === id);
    return r ? `${r.symbol}. ${r.typeName}` : id;
  };

  const graded = research.comparison.filter(
    (row) => row.kind === 'graded' && row.cells.some((c) => c.symbol),
  );
  if (graded.length > 0 && refs.length > 0) {
    const score = new Map<string, { got: number; max: number; none: number }>(
      refs.map((r) => [r.id, { got: 0, max: 0, none: 0 }]),
    );
    const rows = graded.map((row) => [
      row.phase,
      row.criterion,
      ...refs.map((r) => {
        const cell = row.cells.find((c) => c.referenceId === r.id);
        const acc = score.get(r.id)!;
        if (cell?.symbol) {
          acc.got += SYMBOL_POINT[cell.symbol];
          acc.max += 2;
          return cell.symbol;
        }
        acc.none += 1;
        return '-';
      }),
    ]);
    rows.push([
      '',
      '합계',
      ...refs.map((r) => {
        const acc = score.get(r.id)!;
        return `${acc.got}/${acc.max}${acc.none > 0 ? ` (기호 없음 ${acc.none}개)` : ''}`;
      }),
    ]);
    tables.push({
      heading: '기준별 점수 (◎ 2점, ○ 1점, △ 0점, 가중치 없음)',
      head: ['단계', '기준', ...refs.map((r) => refName(r.id))],
      rows,
    });
  }

  const ranked = research.judgment
    .filter((j) => j.rank !== undefined)
    .sort((a, b) => a.rank! - b.rank!);
  if (ranked.length > 0) {
    tables.push({
      heading: '우선순위',
      head: ['순위', '영역', '확신', '결론', '할 일'],
      rows: ranked.map((j) => [
        String(j.rank),
        j.area,
        CONFIDENCE_LABEL[j.confidence],
        j.conclusion,
        j.todo ?? '',
      ]),
    });
  }

  const seen = research.wowPain.findings.filter(
    (f) => f.basis !== 'unconfirmed' && f.basis !== 'absent',
  );
  const ownProducts = new Set(
    research.productCandidates.filter((p) => p.axis === 'own-service').map((p) => p.id),
  );
  const ownRefs = new Set(
    research.references
      .filter((r) => r.productIds.some((id) => ownProducts.has(id)))
      .map((r) => r.id),
  );
  const findingRows = (kind: 'wow' | 'pain', own: boolean): string[][] =>
    seen
      .filter((f) => f.kind === kind && ownRefs.has(f.referenceId) === own)
      .map((f) => [refName(f.referenceId), f.slot ?? '', f.text, f.concrete ?? '']);
  for (const [kind, own, heading] of [
    ['wow', false, '가져올 와우'],
    ['pain', false, '피할 페인'],
    ['wow', true, '지킬 우리 와우'],
    ['pain', true, '고칠 우리 페인'],
  ] as const) {
    const rows = findingRows(kind, own);
    if (rows.length > 0) {
      tables.push({ heading, head: ['레퍼런스', '구좌나 단계', '발견', '조작과 수치'], rows });
    }
  }
  return tables;
}

/** 화면 흐름 섹션이 그릴 내용이 있는지 */
export function hasFlowSection(research: Research): boolean {
  const f = research.flow;
  return (
    f.transitions.length > 0 ||
    f.markers.length > 0 ||
    f.attempts.length > 0 ||
    f.userTypes.length > 0
  );
}

/**
 * 역기획의 화면 흐름을 표 목록으로 푼다. 전이, 번호 마커, 화면 주석, 시도 기록, 사용자 유형 순이다.
 * 두 렌더러가 같은 표를 쓴다
 */
export function buildFlowTables(research: Research, shared: boolean): VideoTable[] {
  if (!hasFlowSection(research)) return [];
  const screens = [...research.screenMap]
    .map((s, i) => ({ s, i }))
    .sort((a, b) => (a.s.order ?? a.i) - (b.s.order ?? b.i) || a.i - b.i)
    .map((x) => x.s);
  const screenName = (id: string): string => {
    const s = research.screenMap.find((x) => x.id === id);
    if (!s) return id;
    return s.platform ? `${s.screen} (${PLATFORM_LABEL[s.platform]})` : s.screen;
  };
  const evid = (list: EvidenceRef[]): string => evidenceGroupLabel(research, list, shared);
  const tables: VideoTable[] = [];
  const { transitions, markers, attempts, userTypes } = research.flow;

  if (transitions.length > 0) {
    tables.push({
      heading: '화면 전이',
      head: ['출발', '사용자 행동', '도착', '조건', '근거'],
      rows: transitions.map((t) => {
        const grey = t.basis === 'unconfirmed' || t.basis === 'absent';
        const act = `${GESTURE_LABEL[t.gesture]}: ${t.trigger}${t.loop ? ' (반복)' : ''}`;
        const basis = t.basis === 'observation' ? '' : `[${BASIS_LABEL[t.basis]}] `;
        const note = t.note ? `\n${t.note}` : '';
        return [
          screenName(t.from),
          act,
          screenName(t.to),
          t.condition ?? '',
          `${basis}${grey ? '' : evid(t.evidence)}${note}`.trim(),
        ];
      }),
    });
  }

  if (markers.length > 0) {
    const rows: string[][] = [];
    for (const s of screens) {
      for (const m of markers.filter((x) => x.screenMapId === s.id)) {
        rows.push([screenName(s.id), m.no, m.element, m.behavior, m.limit ?? '']);
      }
    }
    tables.push({
      heading: '번호 마커 명세',
      head: ['화면', '번호', '요소', '동작', '상한과 조건'],
      rows,
    });
  }

  const annotated = research.wowPain.findings.filter((f) => f.screenMapId);
  if (annotated.length > 0) {
    const rows: string[][] = [];
    for (const s of screens) {
      for (const f of annotated.filter((x) => x.screenMapId === s.id)) {
        rows.push([
          screenName(s.id),
          ANNOTATION_LABEL[f.kind],
          `${f.text}${evid(f.evidence)}`,
          f.concrete ?? '',
        ]);
      }
    }
    tables.push({ heading: '화면 주석', head: ['화면', '구분', '내용', '조작과 수치'], rows });
  }

  if (attempts.length > 0) {
    tables.push({
      heading: '시도 기록',
      head: ['무엇을 찾았나', '결과', '내용', '상한'],
      rows: attempts.map((a) => [a.what, ATTEMPT_LABEL[a.result], a.text, a.limit ?? '']),
    });
  }

  tables.push({
    heading: '사용자 유형',
    head: userTypes.length > 0 ? ['유형', '설명', '자료'] : ['유형'],
    rows:
      userTypes.length > 0
        ? userTypes.map((u) => [u.name, u.summary, u.source])
        : [['인터뷰 없음']],
  });
  return tables;
}

/** 영상 분석 섹션의 제목. 단독 문서는 0, 1번 뒤에 바로 오므로 2번이다 */
export function videoSectionTitle(research: Research): string {
  return research.meta.kind === 'video-analysis' ? '2. 영상 분석' : '9. 영상 분석';
}

/** 영상 블록이 있거나 영상 분석 문서일 때만 섹션을 낸다 */
export function hasVideoSection(research: Research): boolean {
  return research.meta.kind === 'video-analysis' || research.video !== undefined;
}

function formatSeconds(sec: number): string {
  return `${Number.isInteger(sec) ? sec : sec.toFixed(1)}초`;
}

/**
 * 영상 섹션을 표 목록으로 푼다. 첫 표는 영상 목록이고 뒤는 design.md 8.2절의 묶음 순서
 * (제품별 흐름, 구좌별, 유형별, 종합)대로 발견을 모은다. 두 렌더러가 같은 표를 쓴다
 */
export function buildVideoTables(research: Research): VideoTable[] {
  const video = research.video;
  if (!video || video.clips.length === 0) return [];
  const productName = new Map(research.productCandidates.map((p) => [p.id, p.name]));
  const captureLabel = new Map(
    research.captures.map((c) => {
      const screen = c.screenMapId
        ? research.screenMap.find((s) => s.id === c.screenMapId)?.screen
        : undefined;
      return [c.id, c.label ?? screen ?? c.id];
    }),
  );
  const clipById = new Map(video.clips.map((c) => [c.id, c]));

  const tables: VideoTable[] = [
    {
      heading: '영상 목록',
      head: ['제품', '영상', '종류', '출처', '길이'],
      rows: video.clips.map((c) => [
        productName.get(c.productId) ?? c.productId,
        c.url ? `${c.title}\n${c.url}` : c.title,
        VIDEO_KIND_LABEL[c.kind],
        VIDEO_ORIGIN_LABEL[c.origin],
        c.durationSec === undefined ? '-' : formatSeconds(c.durationSec),
      ]),
    },
  ];
  for (const group of ['flow', 'slot', 'type', 'summary'] as const) {
    const found = video.findings.filter((f) => f.group === group);
    if (found.length === 0) continue;
    tables.push({
      heading: VIDEO_GROUP_LABEL[group],
      head: ['영상', '주제', '내용', '근거', '프레임'],
      rows: found.map((f) => {
        const tags = [
          ...(f.nature ? [`[${VIDEO_NATURE_LABEL[f.nature]}]`] : []),
          ...(f.cadence ? [`[${VIDEO_CADENCE_LABEL[f.cadence]}]`] : []),
        ];
        const evidence =
          f.at === undefined
            ? EVIDENCE_LABEL[f.evidence]
            : `${EVIDENCE_LABEL[f.evidence]} (영상 ${formatSeconds(f.at)})`;
        return [
          clipById.get(f.clipId)?.title ?? f.clipId,
          f.topic,
          [...tags, f.text].join(' '),
          evidence,
          f.captureId ? (captureLabel.get(f.captureId) ?? f.captureId) : '-',
        ];
      }),
    });
  }
  return tables;
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const e = escapeHtml;

const role = (name: string) => `var(--gestalt-color-${name})`;

// 영상 요약과 같은 테마를 깔고 리포트가 쓰던 변수 이름(--ok)만 역할에 더 잇는다
const RESEARCH_THEME_CSS = digestThemeCss() + `:root{--ok:${role('success-text')}}`;

// 테마 선택기는 캔버스 도구 막대 맨 앞으로 옮긴다. 스크립트가 없으면 막대도 없어서 선택기도 안 보인다
const RESEARCH_THEME_JS = `
(function(){
  var pop = document.querySelector('.theme-pop'), bar = document.querySelector('.cv-bar');
  if (pop && bar) bar.insertBefore(pop, bar.firstChild);
${THEME_SWITCH_JS}
})();`;

const CSS = `
${RESEARCH_THEME_CSS}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font:var(--gestalt-type-body-size)/1.65 -apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Pretendard","Noto Sans KR",sans-serif}
main{max-width:1080px;margin:0 auto;padding:32px 16px 96px}
h1{font-size:var(--gestalt-type-headline-size);margin:0 0 4px}
h2{font-size:var(--gestalt-type-title-size);margin:44px 0 12px;padding-top:20px;border-top:1px solid var(--line)}
h3{font-size:var(--gestalt-type-body-size);margin:24px 0 8px}
p{margin:6px 0}
.sub{color:var(--muted);font-size:var(--gestalt-type-body-size)}
.fnd{margin-top:6px;font-size:var(--gestalt-type-body-size)}
.notice{background:var(--chip);border-left:3px solid var(--warn);padding:10px 14px;margin:16px 0;border-radius:var(--gestalt-radius-tab)}
.wrap{overflow-x:auto}
table{border-collapse:collapse;width:100%;font-size:var(--gestalt-type-body-size);background:var(--card)}
th,td{border:1px solid var(--line);padding:8px 10px;vertical-align:top;text-align:left}
th{background:var(--chip);font-weight:var(--gestalt-weight-semibold)}
td{white-space:pre-line}
.cmp th:first-child,.cmp td:first-child{white-space:nowrap}
.chip{display:inline-block;background:var(--chip);border:1px solid var(--line);border-radius:var(--gestalt-radius-pill);padding:0 8px;font-size:var(--gestalt-type-caption-size);color:var(--muted);margin-right:4px}
.sym{font-weight:var(--gestalt-weight-semibold);margin-right:4px}
.cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:12px}
figure{margin:0;background:var(--card);border:1px solid var(--line);border-radius:var(--gestalt-radius-tab);padding:8px}
figure img{display:block;width:100%;height:auto;border-radius:var(--gestalt-radius-tab)}
figcaption{font-size:var(--gestalt-type-caption-size);color:var(--muted);margin-top:6px;white-space:pre-line}
.card{background:var(--card);border:1px solid var(--line);border-radius:var(--gestalt-radius-tab);padding:12px 14px;margin:10px 0}
.card h3{margin:0 0 6px}
ul{margin:4px 0;padding-left:20px}
.pii-unchecked{color:var(--warn)}
.pii-replaced{color:var(--ok)}
.todo{color:var(--muted)}
.def{margin-top:2px}
.grey{background:var(--chip);color:var(--muted)}
.cell .ev{color:var(--muted);font-size:var(--gestalt-type-caption-size);margin-left:4px}
.cell .why{color:var(--muted);font-size:var(--gestalt-type-caption-size);margin-top:4px}
.thumbs{display:flex;gap:4px;margin-top:6px;flex-wrap:wrap}
.thumbs a{display:block;width:56px;border:1px solid var(--line);border-radius:var(--gestalt-radius-tab);overflow:hidden}
.thumbs img{display:block;width:100%;height:80px;object-fit:cover;object-position:top}
.chip.basis-unconfirmed,.chip.basis-absent{color:var(--warn)}
.chip.own-immediate{color:var(--ok)}
.chip.own-data{color:var(--warn)}
.chip.own-other-team{color:var(--accent)}
.chip.kind-pain{color:var(--warn)}
.chip.kind-wow{color:var(--ok)}
a{color:var(--accent)}
a:focus-visible,button:focus-visible,select:focus-visible,summary:focus-visible{outline:2px solid ${role('focus')};outline-offset:2px}
.cmp thead th:nth-child(n+3){border-top:3px solid ${role('series-6')}}
.cmp thead th:nth-child(3){border-top-color:${role('series-1')}}
.cmp thead th:nth-child(4){border-top-color:${role('series-2')}}
.cmp thead th:nth-child(5){border-top-color:${role('series-3')}}
.cmp thead th:nth-child(6){border-top-color:${role('series-4')}}
.cmp thead th:nth-child(7){border-top-color:${role('series-5')}}
.chip.basis-unconfirmed,.chip.basis-absent,.chip.own-immediate,.chip.own-data,.chip.own-other-team,.chip.kind-pain,.chip.kind-wow{background:transparent;border-color:currentColor}
.card{border-left:3px solid var(--accent-fill)}
.theme-pop{display:none;position:relative}
.cv-bar .theme-pop{display:block}
.theme-pop>summary{list-style:none;cursor:pointer;border-radius:var(--gestalt-radius-input);padding:4px 8px;color:var(--fg)}
.theme-pop>summary:hover,.theme-pop[open]>summary{background:var(--chip)}
.theme-pop>summary::-webkit-details-marker{display:none}
.theme-pop .theme-switch{position:absolute;top:calc(100% + 8px);right:-4px;display:grid;gap:8px;width:220px;padding:12px;background:var(--bg);border:1px solid var(--line);border-radius:var(--gestalt-radius-panel);box-shadow:var(--gestalt-shadow-raised)}
.theme-pop .theme-switch label{display:grid;gap:4px;font-size:var(--gestalt-type-caption-size);color:var(--muted)}
.theme-pop .theme-switch select,.theme-pop .theme-switch button{font:inherit;font-size:var(--gestalt-type-body-size);color:var(--fg);background:var(--bg);border:1px solid var(--line);border-radius:var(--gestalt-radius-input);padding:4px 8px}
.theme-pop .theme-switch button[aria-pressed="true"]{border-color:var(--accent);color:var(--accent)}
`;

function list(items: string[]): string {
  if (items.length === 0) return '<p class="todo">없음</p>';
  return `<ul>${items.map((i) => `<li>${e(i)}</li>`).join('')}</ul>`;
}

function table(head: string[], rows: string[][]): string {
  const th = head.map((h) => `<th>${e(h)}</th>`).join('');
  const body = rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('');
  return `<div class="wrap"><table><thead><tr>${th}</tr></thead><tbody>${body}</tbody></table></div>`;
}

class ImageBudget {
  private total = 0;
  readonly warnings: string[] = [];

  constructor(private readonly loadImage: RenderOptions['loadImage']) {}

  dataUri(capture: Capture): string | null {
    const img = this.loadImage(capture.path);
    if (!img) {
      this.warnings.push(`캡처를 읽지 못했다: ${capture.id}`);
      return null;
    }
    if (img.data.length > MAX_IMAGE_BYTES) {
      this.warnings.push(`캡처가 5MB를 넘어 건너뛰었다: ${capture.id}`);
      return null;
    }
    if (this.total + img.data.length > MAX_TOTAL_IMAGE_BYTES) {
      this.warnings.push(`이미지 합계가 15MB를 넘어 건너뛰었다: ${capture.id}`);
      return null;
    }
    this.total += img.data.length;
    return `data:${img.mime};base64,${img.data.toString('base64')}`;
  }
}

/** 근거 한 줄의 괄호 안 글자. 비교표와 발견 끝에 "(프레임 08)"처럼 붙는다 */
export function evidenceLabel(research: Research, ev: EvidenceRef, shared: boolean): string {
  if (ev.type === 'capture') {
    const c = research.captures.find((x) => x.id === ev.captureId);
    return c?.frameNo ? `프레임 ${c.frameNo}` : (c?.label ?? ev.captureId);
  }
  if (ev.type === 'video') {
    const title = research.video?.clips.find((x) => x.id === ev.clipId)?.title;
    return title && !shared ? `영상 ${ev.at}초, ${title}` : `영상 ${ev.at}초`;
  }
  if (ev.type === 'internal') return ev.source;
  return '링크';
}

export function renderResearchHtml(research: Research, opts: RenderOptions): RenderResult {
  const shared = opts.audience === 'shared';
  const unchecked = research.captures.filter((c) => c.pii === 'unchecked');
  if (shared && unchecked.length > 0) {
    return {
      ok: false,
      code: 'SHARE_BLOCKED',
      captureIds: unchecked.map((c) => c.id),
      message: `개인정보를 확인하지 않은 캡처가 ${unchecked.length}개 있어 공유용 HTML을 만들지 않는다. redact_image로 치환하거나 화면을 확인해 pii 상태를 정한 뒤 다시 렌더한다`,
    };
  }

  const budget = new ImageBudget(opts.loadImage);
  const productName = new Map(research.productCandidates.map((p) => [p.id, p.name]));
  const refById = new Map(research.references.map((r) => [r.id, r]));
  const screenById = new Map(research.screenMap.map((s) => [s.id, s]));
  const refLabel = (id: string): string => {
    const r = refById.get(id);
    return r ? `${r.symbol}. ${r.typeName}` : id;
  };
  const warnings: string[] = [];
  const capById = new Map(research.captures.map((c) => [c.id, c]));

  // 같은 이미지를 격자에도 한 번 더 싣는다. 파일이 불어나지 않게 따로 상한을 둔다
  let thumbBytes = 0;
  const thumbUri = (c: Capture): string | null => {
    const img = opts.loadImage(c.path);
    if (!img || img.data.length > MAX_THUMB_BYTES) return null;
    if (thumbBytes + img.data.length > MAX_TOTAL_THUMB_BYTES) return null;
    thumbBytes += img.data.length;
    return `data:${img.mime};base64,${img.data.toString('base64')}`;
  };
  const thumbsHtml = (ids: string[]): string => {
    const items = ids.flatMap((id) => {
      const c = capById.get(id);
      if (!c) return [];
      const name = c.caption ?? c.label ?? c.id;
      const uri = thumbUri(c);
      const inner = uri ? `<img src="${uri}" alt="${e(name)}" loading="lazy">` : e(c.id);
      return [`<a href="#cap-${e(c.id)}" title="${e(name)}">${inner}</a>`];
    });
    return items.length > 0 ? `<div class="thumbs">${items.join('')}</div>` : '';
  };
  const evidenceHtml = (list: EvidenceRef[]): string => {
    const group = evidenceGroupLabel(research, list, shared);
    const links = list
      .filter((ev) => ev.type === 'url')
      .map((ev) =>
        ev.type === 'url'
          ? `<a class="ev" href="${e(ev.url)}" rel="noopener noreferrer">(링크)</a>`
          : '',
      );
    return (group ? `<span class="ev">${e(group)}</span>` : '') + links.join('');
  };
  const basisChip = (basis: BasisKind | undefined): string =>
    basis && basis !== 'observation'
      ? `<span class="chip basis-${basis}">${BASIS_LABEL[basis]}</span>`
      : '';

  const parts: string[] = [];
  parts.push(`<h1>${e(research.meta.title)}</h1>`);
  parts.push(`<p class="sub">${e(research.meta.task)}</p>`);
  if (!research.plan.confirmedAt) {
    parts.push(
      '<p class="notice">리서치 구성(제품 후보와 화면 지도)을 아직 확인받지 않았습니다. 확인 전의 결과입니다.</p>',
    );
  }
  if (!shared && research.plan.note) parts.push(`<p class="sub">${e(research.plan.note)}</p>`);

  // 종합. 번호 섹션 앞에 둔다
  const summaryTables = buildSummaryTables(research);
  if (summaryTables.length > 0) {
    parts.push('<h2>종합</h2>');
    parts.push(
      '<p class="sub">아래 표는 비교표의 기호와 판단 순위와 발견에서 모은 것이다. 새 주장은 없다.</p>',
    );
    for (const t of summaryTables) {
      parts.push(`<h3>${e(t.heading)}</h3>`);
      parts.push(
        table(
          t.head,
          t.rows.map((row) => row.map((cell) => e(cell))),
        ),
      );
    }
  }

  // 0. 전제
  const pr = research.premise;
  parts.push('<h2>0. 전제</h2>');
  parts.push(
    table(
      ['항목', '내용'],
      [
        ['목표 지표', e(pr.goalMetric)],
        ...(pr.attachTo
          ? [
              [
                '붙는 흐름',
                `${e(pr.attachTo.flow)} (${e(pr.attachTo.domain)})${pr.attachTo.note ? `<div class="why">${e(pr.attachTo.note)}</div>` : ''}`,
              ],
            ]
          : []),
        [
          '규모 가정',
          pr.scaleAssumption ? e(pr.scaleAssumption) : '<span class="todo">없음</span>',
        ],
        ['구조 제약', list(pr.structureConstraints)],
        ['아직 안 온 입력', list(pr.pendingInputs)],
        ['근거의 한계', list(pr.evidenceLimits)],
        ['기호 범례', e(pr.symbolLegend)],
      ],
    ),
  );
  const tv = targetView(research, shared);
  const targetCell = (c: TargetCell): string => {
    const grey = c.basis === 'unconfirmed' || c.basis === 'absent';
    const why = c.note ? `<div class="why">${e(c.note)}</div>` : '';
    const sub = c.sub ? `<div class="sub">${e(c.sub)}</div>` : '';
    return `<div class="cell${grey ? ' grey' : ''}">${basisChip(c.basis)}${e(c.text)}${c.evidence ? evidenceHtml(c.evidence) : ''}${why}${sub}</div>`;
  };
  if (tv) {
    parts.push('<h3>목표치 근거</h3>');
    parts.push(
      table(
        ['항목', '내용'],
        tv.rows.map(([k, c]) => [e(k), targetCell(c)]),
      ),
    );
    if (tv.steps.length > 0) {
      parts.push(
        table(
          ['단계', '값', '어디서 온 숫자'],
          tv.steps.map((s) => [e(s.label), targetCell(s.value), e(s.method)]),
        ),
      );
    }
    if (tv.coverage) parts.push(`<p>${e(tv.coverage)}</p>`);
    if (tv.shortfall) parts.push(`<p>${e(tv.shortfall)}</p>`);
    if (tv.power.length > 0) {
      parts.push(
        table(
          ['가설', '기대 효과', '군당 표본', '걸리는 일수', '기대 효과 근거'],
          tv.power.map((row) => [...row.cells.map((x) => e(x)), targetCell(row.liftBasis)]),
        ),
      );
    }
  }

  // 1. 레퍼런스 선정
  parts.push('<h2>1. 레퍼런스 선정</h2>');
  const casesByProduct = metricCasesByProduct(research);
  const caseLines = (productIds: string[]): string =>
    productIds
      .flatMap((id) => casesByProduct.get(id) ?? [])
      .map((m) => e(`${m.metric} ${m.value}`))
      .join('<br>');
  if (research.references.length > 0) {
    const withCases = research.references.some((r) =>
      r.productIds.some((id) => casesByProduct.has(id)),
    );
    parts.push(
      table(
        ['유형', '제품', '고른 이유', ...(withCases ? ['지표 사례'] : [])],
        research.references.map((r) => [
          `<span class="sym">${e(r.symbol)}</span>${e(r.typeName)}`,
          e(r.productIds.map((id) => productName.get(id) ?? id).join(', ')),
          e(r.reason),
          ...(withCases ? [caseLines(r.productIds)] : []),
        ]),
      ),
    );
  }
  if (research.productCandidates.length > 0) {
    parts.push('<h3>제품 후보</h3>');
    parts.push(
      table(
        ['제품', '축', '이유', '규모', ...(casesByProduct.size > 0 ? ['지표 사례'] : [])],
        research.productCandidates.map((p) => [
          e(p.name),
          e(axisText(p)),
          e(p.reason),
          p.scale
            ? `${e(p.scale.value)}<br><span class="chip">${e(EVIDENCE_LABEL[p.scale.evidence])}</span>${e(p.scale.source)}`
            : '<span class="todo">확인 못함</span>',
          ...(casesByProduct.size > 0 ? [caseLines([p.id])] : []),
        ]),
      ),
    );
  }
  if (research.screenMap.length > 0) {
    parts.push('<h3>화면 지도</h3>');
    parts.push(
      table(
        ['제품', '화면', '들어가는 길', '출처', '상태'],
        research.screenMap.map((s) => [
          e(productName.get(s.productId) ?? s.productId),
          e(s.screen),
          e(s.entryPath.join(' > ')),
          e(SOURCE_LABEL[s.source]),
          e(CAPTURE_STATE_LABEL[s.capture]),
        ]),
      ),
    );
  }

  // 캡처
  if (research.captures.length > 0) {
    parts.push('<h3>캡처</h3>');
    const byProduct = new Map<string, Capture[]>();
    for (const c of research.captures) {
      byProduct.set(c.productId, [...(byProduct.get(c.productId) ?? []), c]);
    }
    for (const [productId, caps] of byProduct) {
      parts.push(`<p><strong>${e(productName.get(productId) ?? productId)}</strong></p>`);
      const figs = caps.map((c) => {
        const uri = budget.dataUri(c);
        const screen = c.screenMapId ? screenById.get(c.screenMapId)?.screen : undefined;
        const first = c.label ?? screen ?? c.id;
        const lines = [
          ...(c.caption ? [e(c.caption)] : []),
          ...(c.frameNo ? [`프레임 ${e(c.frameNo)}`] : []),
          e(CAPTURE_KIND_LABEL[c.kind]),
          `<span class="pii-${c.pii}">${PII_LABEL[c.pii]}</span>`,
          ...(c.sourceNote ? [e(c.sourceNote)] : []),
          ...(shared || !c.figmaUrl ? [] : [`<a href="${e(c.figmaUrl)}">피그마 노드</a>`]),
          ...(shared ? [] : [e(c.path)]),
        ];
        const body = uri
          ? `<img src="${uri}" alt="${e(first)}" loading="lazy">`
          : '<p class="todo">이미지 없음</p>';
        return `<figure id="cap-${e(c.id)}">${body}<figcaption><strong>${e(first)}</strong>\n${lines.join('\n')}</figcaption></figure>`;
      });
      parts.push(`<div class="cards">${figs.join('')}</div>`);
    }
  }

  // 영상 분석 문서는 2~8번을 쓰지 않는다. 아래 구간을 만든 뒤 버린다
  const standalone = research.meta.kind === 'video-analysis';
  const bodyStart = parts.length;

  // 2. 시안
  parts.push('<h2>2. 시안</h2>');
  if (research.mockups.length === 0) {
    parts.push(
      '<p class="todo">시안이 없는 조사라 3번 비교표의 열은 시안 대신 레퍼런스 화면이다.</p>',
    );
  } else {
    parts.push(
      table(
        ['레퍼런스', '시안', '메모'],
        research.mockups.map((m) => [
          e(refLabel(m.referenceId)),
          m.url ? `<a href="${e(m.url)}" rel="noopener noreferrer">${e(m.url)}</a>` : '',
          m.note ? e(m.note) : '',
        ]),
      ),
    );
  }

  if (research.adoptions.length > 0) {
    const findingById = new Map(research.wowPain.findings.map((f) => [f.id, f]));
    const findingList = (ids: string[]): string =>
      list(ids.map((id) => findingById.get(id)?.text ?? id));
    const hasPlacement = research.adoptions.some((a) => a.placement?.trim());
    parts.push('<h3>시안이 가져온 것과 푼 것</h3>');
    parts.push(
      table(
        [
          '시안',
          ...(hasPlacement ? ['자리'] : []),
          '레퍼런스',
          '판단',
          '가져온 것',
          '덜어낸 것',
          '가져오는 와우',
          '푸는 페인',
        ],
        research.adoptions.map((a) => [
          e(a.variant),
          ...(hasPlacement ? [e(a.placement ?? '')] : []),
          e(a.referenceIds.map(refLabel).join(', ')),
          `<span class="chip">${ADOPTION_LABEL[a.status]}</span>${a.reason ? e(a.reason) : ''}`,
          list(a.adopted),
          list(a.mitigated),
          findingList(a.takesFindingIds),
          findingList(a.solvesFindingIds),
        ]),
      ),
    );
  }

  // 3. 비교표
  parts.push('<h2>3. 비교표</h2>');
  if (research.comparison.length === 0) {
    parts.push('<p class="todo">비교표가 없습니다.</p>');
  } else {
    const refs = research.references;
    const head = ['단계', '기준', ...refs.map((r) => `${r.symbol}. ${r.typeName}`)];
    const rows = research.comparison.map((row) => {
      const cells = refs.map((r) => {
        const cell = row.cells.find((c) => c.referenceId === r.id);
        if (!cell) return '<div class="cell grey">-</div>';
        const grey = cell.basis === 'unconfirmed' || cell.basis === 'absent';
        const sym = cell.symbol ? `<span class="sym">${e(cell.symbol)}</span>` : '';
        const why = grey && cell.note ? `<div class="why">${e(cell.note)}</div>` : '';
        const found = gridFindings(research, r.id, row.criterion)
          .map(
            (f) =>
              `<div class="fnd"><span class="chip kind-${f.kind}">${FINDING_KIND_LABEL[f.kind]}</span>${e(f.text)}</div>`,
          )
          .join('');
        return (
          `<div class="cell${grey ? ' grey' : ''}">${basisChip(cell.basis)}${sym}${e(cell.text)}` +
          `${evidenceHtml(cell.evidence)}${why}${found}${thumbsHtml(cell.captureIds)}</div>`
        );
      });
      const chips =
        (row.kind === 'graded' ? '' : `<span class="chip">${ROW_KIND_LABEL[row.kind]}</span>`) +
        (row.pattern ? `<span class="chip">${PATTERN_LABEL[row.pattern]}</span>` : '');
      const def = row.definition ? `<div class="sub def">${e(row.definition)}</div>` : '';
      return [e(row.phase), `${chips}${e(row.criterion)}${def}`, ...cells];
    });
    parts.push(`<div class="cmp">${table(head, rows)}</div>`);
  }

  // 4. 와우 포인트와 페인 포인트
  parts.push('<h2>4. 와우 포인트와 페인 포인트</h2>');
  if (research.wowPain.userViewpoint)
    parts.push(`<p>사용자 관점: ${e(research.wowPain.userViewpoint)}</p>`);
  if (research.wowPain.bizViewpoint)
    parts.push(`<p>비즈니스 관점: ${e(research.wowPain.bizViewpoint)}</p>`);
  const findingRow = (f: Finding): string[] => {
    const where = [f.slot, f.screenMapId ? screenById.get(f.screenMapId)?.screen : undefined]
      .filter((x): x is string => Boolean(x))
      .join(' / ');
    const refs = f.captureId ? [{ type: 'capture' as const, captureId: f.captureId }] : [];
    const grey = f.basis === 'unconfirmed' || f.basis === 'absent';
    const why = grey && f.note ? `<div class="why">${e(f.note)}</div>` : '';
    const excluded = f.excludedReason
      ? `<div class="why">이번 시안에서 뺌: ${e(f.excludedReason)}</div>`
      : '';
    return [
      `<span class="chip kind-${f.kind}">${FINDING_KIND_LABEL[f.kind]}</span>${e(VIEWPOINT_LABEL[f.viewpoint])}`,
      `<div class="cell${grey ? ' grey' : ''}">${basisChip(f.basis)}${e(f.text)}${evidenceHtml([...f.evidence, ...refs])}${why}${excluded}${f.captureId ? thumbsHtml([f.captureId]) : ''}</div>`,
      e(where),
      f.concrete ? e(f.concrete) : '',
    ];
  };
  for (const ref of research.references) {
    const items = research.wowPain.items.filter((w) => w.referenceId === ref.id);
    const found = research.wowPain.findings.filter((f) => f.referenceId === ref.id);
    if (items.length === 0 && found.length === 0) continue;
    parts.push(`<div class="card"><h3>${e(refLabel(ref.id))}</h3>`);
    for (const w of items) {
      parts.push(
        table(
          ['', '와우 포인트', '페인 포인트'],
          [
            ['사용자 관점', list(w.userWow), list(w.userPain)],
            ['비즈니스 관점', list(w.bizWow), list(w.bizPain)],
          ],
        ),
      );
    }
    if (found.length > 0) {
      parts.push(table(['구분', '발견', '구좌나 단계', '조작과 수치'], found.map(findingRow)));
    }
    parts.push('</div>');
  }

  // 5. 레퍼런스가 그렇게 한 이유
  parts.push('<h2>5. 레퍼런스가 그렇게 한 이유</h2>');
  for (const r of research.reasons) {
    parts.push(
      `<div class="card"><h3>${e(refLabel(r.referenceId))}</h3>` +
        table(
          ['항목', '내용'],
          [
            ['비즈니스', e(r.business)],
            ['화면', e(r.screens)],
            ['우리와 다른 점', e(r.difference)],
            ['가져올 것', list(r.take)],
            ['가져오지 않을 것', list(r.skip)],
          ],
        ) +
        '</div>',
    );
  }

  if (hasFlowSection(research)) {
    for (const t of buildFlowTables(research, opts.audience === 'shared')) {
      parts.push(`<h3>${e(t.heading)}</h3>`);
      parts.push(
        table(
          t.head,
          t.rows.map((row) => row.map((cell) => e(cell).replace(/\n/g, '<br>'))),
        ),
      );
    }
  }

  // 6. 판단
  parts.push('<h2>6. 판단 (해석)</h2>');
  for (const j of research.judgment) {
    const hold = j.confidence === 'hold' && j.holdUntil ? ` (${e(j.holdUntil)} 결정)` : '';
    const rank = j.rank ? `<span class="chip">우선순위 ${j.rank}</span>` : '';
    const todo = j.todo ? `<p>할 일: ${e(j.todo)}</p>` : '';
    parts.push(
      `<div class="card"><h3>${e(j.area)} <span class="chip">${CONFIDENCE_LABEL[j.confidence]}</span>${rank}</h3>` +
        `<p><strong>${e(j.conclusion)}</strong>${hold}</p><p>${e(j.rationale)}${evidenceHtml(j.evidence)}</p>${todo}</div>`,
    );
  }

  // 7. 검증 제안
  parts.push('<h2>7. 검증 제안</h2>');
  const caseById = new Map(research.metricCases.map((m) => [m.id, m]));
  if (research.metricCases.length > 0) {
    parts.push('<h3>타사 지표 사례</h3>');
    parts.push(
      table(
        ['회사', '지표', '분모', '값', '바꾼 것', '시점'],
        research.metricCases.map((m) => {
          const grey = m.basis === 'unconfirmed' || m.basis === 'absent';
          const why = grey && m.note ? `<div class="why">${e(m.note)}</div>` : '';
          return [
            e(m.company),
            e(m.metric),
            e(m.denominator ?? ''),
            `<div class="cell${grey ? ' grey' : ''}">${basisChip(m.basis)}${e(m.value)}${evidenceHtml(m.evidence)}${why}</div>`,
            e(m.change ?? ''),
            e(m.period ?? ''),
          ];
        }),
      ),
    );
  }
  research.verification.forEach((v, i) => {
    const cases = v.metricCaseIds
      .map((id) => caseById.get(id))
      .filter((m): m is NonNullable<typeof m> => Boolean(m))
      .map((m) => `${m.company} ${m.metric} ${m.value}`);
    parts.push(
      `<div class="card"><h3>가설 ${i + 1}. ${e(v.hypothesis)}</h3>` +
        `<p>볼 지표: ${e(v.metric)}</p><p>나눠 볼 조건: ${e(v.splitBy)}</p>` +
        (cases.length > 0 ? `<p>근거 사례: ${e(cases.join(', '))}</p>` : '') +
        (v.sample ? `<p>표본: ${e(v.sample)}</p>` : '') +
        (v.period ? `<p>기간: ${e(v.period)}</p>` : '') +
        (v.successCriteria ? `<p>성공 기준: ${e(v.successCriteria)}</p>` : '') +
        (v.expectedLiftPp !== undefined ? `<p>기대 효과: +${v.expectedLiftPp}%p</p>` : '') +
        (v.events.length > 0 ? `<p>볼 이벤트: ${e(v.events.join(', '))}</p>` : '') +
        (v.caveat ? `<p class="sub">${e(v.caveat)}</p>` : '') +
        '</div>',
    );
  });

  if (tv && tv.tracking.length > 0) {
    parts.push('<h3>심어야 할 이벤트</h3>');
    parts.push(
      table(
        ['이벤트', '단계', '상태', '메모'],
        tv.tracking.map((row) => row.map((x) => e(x))),
      ),
    );
  }

  // 8. 열린 질문
  parts.push('<h2>8. 열린 질문</h2>');
  if (research.openQuestions && research.openQuestions.items.length > 0) {
    parts.push(
      `<p>${e(research.openQuestions.recipient)}</p><p>${e(research.openQuestions.intro)}</p>`,
    );
    const withOwner = research.openQuestions.items.some((q) => q.owner);
    parts.push(
      table(
        withOwner
          ? ['질문', '임시로 둔 가정', '영향', '확인 주체']
          : ['질문', '임시로 둔 가정', '영향'],
        research.openQuestions.items.map((q) => {
          const base = [e(q.question), e(q.temporary), e(q.affects)];
          if (!withOwner) return base;
          const owner = q.owner
            ? `<span class="chip own-${q.owner}">${OWNER_LABEL[q.owner]}</span>${q.ownerNote ? e(q.ownerNote) : ''}`
            : '';
          return [...base, owner];
        }),
      ),
    );
  } else {
    parts.push('<p class="todo">열린 질문이 없습니다.</p>');
  }

  if (standalone) parts.length = bodyStart;

  // 영상 분석
  if (hasVideoSection(research)) {
    parts.push(`<h2>${e(videoSectionTitle(research))}</h2>`);
    const tables = buildVideoTables(research);
    if (tables.length === 0) parts.push('<p class="todo">영상 분석이 없습니다.</p>');
    for (const t of tables) {
      parts.push(`<h3>${e(t.heading)}</h3>`);
      parts.push(
        table(
          t.head,
          t.rows.map((row) => row.map((cell) => e(cell).replace(/\n/g, '<br>'))),
        ),
      );
    }
  }

  warnings.push(...budget.warnings);

  const html =
    '<!doctype html>\n<html lang="ko">\n<head>\n<meta charset="utf-8">\n' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">\n' +
    `<title>${e(research.meta.title)}</title>\n<script>${THEME_BOOT_JS}</script>\n` +
    `<style>${CSS}${CANVAS_CSS}</style>\n</head>\n<body>\n` +
    `<details class="theme-pop" data-scope="popover" data-part="root" data-state="closed"><summary data-scope="popover" data-part="trigger">테마</summary>${themeSwitchHtml()}</details>\n<main>\n` +
    boardMarkup(parts, e(research.meta.title)) +
    `\n</main>\n<script>${CANVAS_JS}${RESEARCH_THEME_JS}</script>\n</body>\n</html>\n`;
  return { ok: true, html, warnings };
}
