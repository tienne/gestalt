/**
 * `.gestalt/architecture/tour.data.json`을 다시 읽을 때의 검사. 이 파일은 레포 안에 놓이므로 남이 미리 넣어 둔 값일 수 있다.
 * 렌더러가 클래스와 data 속성에 이스케이프 없이 넣는 값(role, kind, layer, 개수)은 enum과 정수로 좁히고
 * 링 SVG는 code-graph가 그리는 요소와 속성만 받는다
 */
import { z } from 'zod';
import { AUDIENCES, type Audience } from '#engine/explain/audience.js';
import { EVIDENCED_LAYERS, MATCHER_KINDS } from '#viewer/architecture/stack-catalog.js';
import { TOUR_SCHEMA_VERSION, type TourData } from '#viewer/architecture/tour.js';

/** 코드 파일 스캔이 상한에 걸렸는지. 결과와 HTML에 같이 싣는다 */
export interface TourScan {
  /** 줄 수와 import를 읽은 코드 파일 수 */
  scanned: number;
  /** 그래프의 코드 파일 수 */
  total: number;
  /** scanned < total이면 true */
  truncated: boolean;
  /** 레포 파일 목록(스택 신호 입력)이 상한에 걸렸으면 true */
  repoFilesTruncated: boolean;
}

/**
 * 저장본. 그림 데이터에 apps 층이 쓰는 값을 덧붙인다.
 * reader는 설명을 붙이는 두 번째 호출이 reader를 다시 안 넘겨도 처음 연 쪽을 지키려고 둔다.
 * entryFrom은 tourFiles에 넘긴 진입점이 사용자 입력인지 package.json에서 읽은 후보인지다
 */
export interface StoredTour extends TourData {
  reader?: Audience;
  scan?: TourScan;
  entryFrom?: 'input' | 'manifest';
}

const SVG_ELEMENTS = new Set(['svg', 'circle', 'text', 'title', 'desc']);
const SVG_ATTRS = new Set([
  'xmlns',
  'class',
  'role',
  'viewBox',
  'width',
  'height',
  'cx',
  'cy',
  'r',
  'x',
  'y',
  'fill',
  'stroke',
  'stroke-width',
  'text-anchor',
  'font-size',
  'id',
  'aria-labelledby',
  'aria-describedby',
]);
const TAG = /<[^<>]*>/g;
const TAG_PARTS =
  /^<(?<close>\/?)(?<name>[A-Za-z][\w-]*)(?<attrs>(?:\s+[A-Za-z_:][\w:.-]*="[^"<>]*")*)\s*(?<self>\/?)>$/;
const ATTR = /\s+(?<name>[A-Za-z_:][\w:.-]*)="(?<value>[^"<>]*)"/g;

/**
 * 링 SVG가 허용 목록 안의 요소와 속성만으로 된 하나의 svg 요소인지. 블랙리스트로는 `<circle/onclick=…>`나
 * `</svg><a …>` 같은 꼴을 못 막아서 허용 목록으로 본다
 */
export function isSafeRingSvg(svg: string): boolean {
  if (!svg.startsWith('<svg') || !svg.endsWith('</svg>')) return false;
  const stack: string[] = [];
  let last = 0;
  for (const m of svg.matchAll(TAG)) {
    // 태그 사이 글자에 꺾쇠가 남았으면 태그로 못 읽은 조각이 있다는 뜻이다
    if (/[<>]/.test(svg.slice(last, m.index))) return false;
    last = m.index + m[0].length;
    const parts = TAG_PARTS.exec(m[0])?.groups;
    if (parts === undefined) return false;
    const name = parts['name'] ?? '';
    if (!SVG_ELEMENTS.has(name)) return false;
    for (const a of (parts['attrs'] ?? '').matchAll(ATTR)) {
      const attr = a.groups?.['name'] ?? '';
      if (!SVG_ATTRS.has(attr) && !/^data-[a-z][a-z0-9-]*$/.test(attr)) return false;
      if (/javascript:|url\s*\(/i.test(a.groups?.['value'] ?? '')) return false;
    }
    if (parts['close'] === '/') {
      if (stack.pop() !== name) return false;
      if (stack.length === 0 && last !== svg.length) return false;
    } else if (parts['self'] !== '/') {
      if (stack.length === 0 && m.index !== 0) return false;
      stack.push(name);
    } else if (stack.length === 0) {
      return false;
    }
  }
  return stack.length === 0 && last === svg.length;
}

const count = z.number().int().nonnegative();
const layer = z.enum(EVIDENCED_LAYERS);
const hotSpotKind = z.enum(['hub', 'large', 'cycle', 'untested']);

const ringSchema = z.object({
  changedCount: count,
  impactedCount: count,
  totalCount: count,
  ratio: z.number().finite().min(0),
  directCount: count,
  twoHopCount: count,
  fartherCount: count,
  depthExhausted: z.boolean(),
  // 허용 목록 밖 SVG는 오류로 막지 않고 버린다. 렌더러는 빈 SVG면 링을 그리지 않는다
  svg: z.string().transform((s) => (isSafeRingSvg(s) ? s : '')),
});

const stopSchema = z.object({
  path: z.string(),
  role: z.enum(['entry', 'hub', 'step', 'risk']),
  hotSpotKinds: z.array(hotSpotKind),
  fanIn: count,
  fanOut: count,
  hops: count.optional(),
  lines: count.optional(),
  code: z.string(),
  codeTruncated: z.boolean(),
  facts: z.array(z.string()),
  ring: ringSchema.optional(),
  changed: z.boolean().optional(),
  description: z.string().optional(),
});

const layerEvidenceSchema = z.object({
  layer,
  evidenceType: z.enum(['manifest', 'import']),
  evidenceSource: z.string(),
  tool: z.string(),
  matcher: z.string(),
});

const sketchSchema = z.object({
  shape: z.enum(['app', 'folders', 'files']),
  nodes: z.array(
    z.object({
      id: z.string(),
      kind: z.enum(['person', 'layer', 'part', 'tool']),
      label: z.string(),
      displayName: z.string(),
      does: z.string(),
      files: z.array(z.string()),
      tool: z.string().optional(),
      layer: layer.optional(),
      description: z.string().optional(),
    }),
  ),
  edges: z.array(z.object({ from: z.string(), to: z.string() })),
});

const storedTourSchema = z.object({
  schemaVersion: z.literal(TOUR_SCHEMA_VERSION),
  repoName: z.string(),
  baseCommit: z
    .string()
    .regex(/^[0-9a-f]{4,64}$/i)
    .optional(),
  generatedAt: z.string(),
  entrySource: z.enum(['given', 'name', 'no-importer', 'none']),
  counts: z.object({ codeFiles: count, testFiles: count, reachable: count }),
  layers: z.object({
    layers: z.array(layer),
    evidence: z.object({ ui: z.array(layerEvidenceSchema), server: z.array(layerEvidenceSchema) }),
  }),
  sketch: sketchSchema,
  tools: z.array(
    z.object({
      toolId: z.string().regex(/^[\w.-]+$/),
      evidence: z.array(
        z.object({
          matcher: z.string(),
          kind: z.enum(MATCHER_KINDS),
          source: z.string(),
          dev: z.boolean().optional(),
        }),
      ),
    }),
  ),
  hotSpots: z.object({
    sentences: z.array(z.string()),
    items: z.array(
      z.object({
        kind: hotSpotKind,
        files: z.array(z.string()),
        value: z.number().finite(),
        sentence: z.string(),
      }),
    ),
  }),
  stops: z.array(stopSchema),
  scenarios: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      question: z.string().optional(),
      source: z.enum(['sketch', 'session']),
      steps: z.array(z.object({ from: z.string(), to: z.string(), label: z.string() })),
    }),
  ),
  treemap: z.array(z.object({ path: z.string(), lines: count, layer: layer.optional() })),
  overview: z.string().optional(),
  reader: z.enum(AUDIENCES as [Audience, ...Audience[]]).optional(),
  scan: z
    .object({
      scanned: count,
      total: count,
      truncated: z.boolean(),
      repoFilesTruncated: z.boolean(),
    })
    .optional(),
  entryFrom: z.enum(['input', 'manifest']).optional(),
});

// 스키마가 StoredTour 모양에서 벗어나면 여기서 타입 오류가 난다
const _shape: z.ZodType<StoredTour, z.ZodTypeDef, unknown> = storedTourSchema;
void _shape;

export type StoredTourResult = { ok: true; data: StoredTour } | { ok: false; message: string };

/** JSON.parse한 저장본을 검사한다. 실패하면 어느 칸이 틀렸는지 첫 몇 개만 알린다 */
export function parseStoredTour(raw: unknown): StoredTourResult {
  const r = storedTourSchema.safeParse(raw);
  if (r.success) return { ok: true, data: r.data };
  const where = r.error.issues
    .slice(0, 3)
    .map((i) => `${i.path.join('.') || '(전체)'}: ${i.message}`)
    .join('; ');
  return { ok: false, message: where };
}
