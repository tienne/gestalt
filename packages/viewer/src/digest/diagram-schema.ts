import { z } from 'zod';
import { citeSchema, textSchema } from './schema-base.js';
import { maxUnits } from '#core/utils/zod-formats.js';

/**
 * 도식 구조. 대섹션 도식과 확장 리포트의 figure 블록이 같이 쓴다.
 * schema.ts와 blocks.ts가 서로 import하지 않게 여기에 따로 둔다
 */

export interface MindmapNode {
  label: string;
  cite?: z.infer<typeof citeSchema>;
  children?: MindmapNode[];
}

/** 깊이와 노드 수 상한은 lint가 경로와 함께 잡는다. 그림이 화면을 넘지 않게 하려는 것이다 */
export const mindmapNodeSchema: z.ZodType<MindmapNode> = z.lazy(() =>
  z.object({
    label: textSchema,
    cite: citeSchema.optional(),
    children: z.array(mindmapNodeSchema).max(12).optional(),
  }),
);

const diagramNodeSchema = z.object({ label: textSchema, cite: citeSchema.optional() });
const diagramCaption = textSchema.optional();
const nodes = (min: number, max: number) => z.array(diagramNodeSchema).min(min).max(max);
const axisSchema = z.object({ low: textSchema, high: textSchema });
const sideSchema = z.object({ title: textSchema.optional(), items: nodes(1, 6) });
// focus가 둘 이상이면 강조가 강조로 안 읽혀서 lint가 DIAGRAM_FOCUS_MULTI로 막는다. 어느 위성인지 경로로 알리려고 스키마에서 안 잡는다
const hubSatelliteSchema = diagramNodeSchema.extend({ focus: z.boolean().optional() });

// picked 개수는 고르는 그림이 되려면 하나 이상이고 전부는 아니어야 한다. 어느 칸 문제인지 경로로 알리려고 스키마에서 안 잡고 lint가 DIAGRAM_PICK_*로 막는다
const pickCellSchema = diagramNodeSchema.extend({ picked: z.boolean().optional() });

/**
 * 흐름의 조건 분기. 조건 단계의 label이 질문이고 예 분기는 다음 단계로 이어진다.
 * noSteps는 아니오 분기 단계이고 rejoin이면 그 끝이 다음 단계로 돌아온다. 아니면 거기서 끝난다
 */
const flowBranchSchema = z.object({
  yes: textSchema.optional(),
  no: textSchema.optional(),
  noSteps: nodes(1, 3),
  rejoin: z.boolean().optional(),
});
// 마지막 단계의 분기와 분기 개수는 어느 단계 문제인지 경로로 알리려고 스키마에서 안 잡고 lint가 DIAGRAM_BRANCH_*로 막는다
const flowStepSchema = diagramNodeSchema.extend({ branch: flowBranchSchema.optional() });

/** 격자표 열 머리에 붙는 행위자. 배지 글자와 색은 렌더러가 정한다 */
export const GRID_ACTORS = ['human', 'ai', 'code'] as const;
export type GridActor = (typeof GRID_ACTORS)[number];
/** 머리 부제와 칸 라벨 글자 수 상한. 칸 폭이 좁아 길면 말줄임으로 잘려서다 */
export const GRID_NOTE_MAX = 24;
export const GRID_MARK_MAX = 20;
/** 열과 행 개수 상한. 칸 번호 상한도 여기서 나온다 */
export const GRID_COLS_MAX = 8;
export const GRID_ROWS_MAX = 6;
const gridNote = z
  .string()
  .trim()
  .min(1)
  .check(...maxUnits(GRID_NOTE_MAX));

export const DIAGRAM_KINDS = [
  'flow',
  'cycle',
  'compare',
  'tree',
  'timeline',
  'matrix',
  'causal',
  'beforeAfter',
  'hub',
  'stat',
  'pickGrid',
  'swimlane',
  'gantt',
  'fishbone',
  'treemap',
  'sankey',
  'grid',
] as const;

/**
 * 도식은 정해진 종류의 구조만 받고 그림은 svg.ts가 그린다.
 * 모델이 쓴 SVG를 그대로 실으면 스크립트나 외부 링크가 섞일 수 있어서 원문은 받지 않는다
 */
export const diagramSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('flow'),
    caption: diagramCaption,
    steps: z.array(flowStepSchema).min(2).max(8),
  }),
  z.object({ kind: z.literal('cycle'), caption: diagramCaption, steps: nodes(3, 8) }),
  z.object({
    kind: z.literal('compare'),
    caption: diagramCaption,
    columns: z
      .array(z.object({ title: textSchema, items: nodes(1, 6) }))
      .min(2)
      .max(4),
  }),
  z.object({ kind: z.literal('tree'), caption: diagramCaption, root: mindmapNodeSchema }),
  /** when은 영상 속 시점("1998년", "2단계")이다. 재생 시각은 cite가 이미 갖고 있다 */
  z.object({
    kind: z.literal('timeline'),
    caption: diagramCaption,
    events: z
      .array(z.object({ when: textSchema, label: textSchema, cite: citeSchema.optional() }))
      .min(2)
      .max(10),
  }),
  /** cells는 왼쪽 위, 오른쪽 위, 왼쪽 아래, 오른쪽 아래 순서다. 위가 y.high, 오른쪽이 x.high다 */
  z.object({
    kind: z.literal('matrix'),
    caption: diagramCaption,
    x: axisSchema,
    y: axisSchema,
    cells: z.array(z.array(diagramNodeSchema).max(4)).length(4),
  }),
  // 둘 다 비면 그림이 상자 하나라서 lint가 DIAGRAM_EMPTY로 막는다. 어느 쪽이 빈지 경로로 알리려고 스키마에서 안 잡는다
  z.object({
    kind: z.literal('causal'),
    caption: diagramCaption,
    inputs: z.array(diagramNodeSchema).max(6).default([]),
    center: diagramNodeSchema,
    outputs: z.array(diagramNodeSchema).max(6).default([]),
  }),
  z.object({
    kind: z.literal('beforeAfter'),
    caption: diagramCaption,
    before: sideSchema,
    after: sideSchema,
  }),
  z.object({
    kind: z.literal('hub'),
    caption: diagramCaption,
    center: diagramNodeSchema,
    satellites: z.array(hubSatelliteSchema).min(2).max(8),
  }),
  /** value를 숫자가 아닌 텍스트로 받는 건 렌더러가 포맷하거나 세어 올리며 값을 새로 만들지 못하게 하려는 것이다 */
  z.object({
    kind: z.literal('stat'),
    caption: diagramCaption,
    value: textSchema,
    label: textSchema,
    cite: citeSchema.optional(),
  }),
  /** 열 수는 모델이 안 정한다. 렌더러가 칸 수로 정한다 */
  z.object({
    kind: z.literal('pickGrid'),
    caption: diagramCaption,
    cells: z.array(pickCellSchema).min(4).max(16),
  }),
  /** lane은 lanes의 자리 번호다. 단계는 적은 순서대로 한 열씩 놓인다. 없는 줄을 가리키면 lint가 DIAGRAM_LANE_UNKNOWN으로 막는다 */
  z.object({
    kind: z.literal('swimlane'),
    caption: diagramCaption,
    lanes: z.array(textSchema).min(2).max(5),
    steps: z
      .array(diagramNodeSchema.extend({ lane: z.number().int().min(0).max(4) }))
      .min(2)
      .max(10),
  }),
  /**
   * periods는 가로 칸 이름("1주", "3월")이다. start와 end는 periods 자리 번호이고 end 칸까지 막대가 닿는다.
   * after는 먼저 끝나야 하는 앞 작업의 자리 번호다. 칸 범위와 after가 맞는지는 lint가 DIAGRAM_GANTT_*로 본다
   */
  z.object({
    kind: z.literal('gantt'),
    caption: diagramCaption,
    periods: z.array(textSchema).min(2).max(12),
    tasks: z
      .array(
        diagramNodeSchema.extend({
          start: z.number().int().min(0).max(11),
          end: z.number().int().min(0).max(11),
          after: z.number().int().min(0).max(9).optional(),
        }),
      )
      .min(2)
      .max(10),
  }),
  /** 원인 뼈는 적은 순서대로 위, 아래를 번갈아 놓인다. 세부 원인이 전부 비면 lint가 DIAGRAM_FISHBONE_BARE로 경고한다 */
  z.object({
    kind: z.literal('fishbone'),
    caption: diagramCaption,
    effect: diagramNodeSchema,
    causes: z
      .array(z.object({ title: textSchema, items: nodes(0, 4).default([]) }))
      .min(4)
      .max(6),
  }),
  /**
   * 값 크기를 면적으로 보인다. 하위 항목(children)이 없는 묶음은 value가 있어야 하고 있으면 value를 빼도 하위 합을 쓴다.
   * value는 원문 숫자를 그대로 옮기고 렌더러는 비율을 계산해 새 숫자를 만들지 않는다. 하위 항목 수는 lint가 DIAGRAM_SIZE로 본다.
   * 1e400 같은 Infinity는 스키마가 막고 유한한 값끼리 더해 넘치는 하위 합과 전체 합은 lint가 DIAGRAM_VALUE_OVERFLOW로 막는다
   */
  z.object({
    kind: z.literal('treemap'),
    caption: diagramCaption,
    unit: z
      .string()
      .trim()
      .min(1)
      .check(...maxUnits(12))
      .optional(),
    items: z
      .array(
        diagramNodeSchema.extend({
          value: z.number().positive().finite().optional(),
          children: z
            .array(diagramNodeSchema.extend({ value: z.number().positive().finite() }))
            .max(8)
            .optional(),
        }),
      )
      .min(2)
      .max(8),
  }),
  /**
   * links의 from과 to는 nodes 자리 번호이고 value는 흐름 양이다. 띠 두께가 value에 비례한다.
   * 없는 노드와 순환은 lint가 DIAGRAM_SANKEY_NODE, DIAGRAM_SANKEY_CYCLE로 막는다. 링크에는 cite가 없고 출처는 노드에 단다
   */
  z.object({
    kind: z.literal('sankey'),
    caption: diagramCaption,
    unit: z
      .string()
      .trim()
      .min(1)
      .check(...maxUnits(12))
      .optional(),
    nodes: z.array(diagramNodeSchema).min(2).max(12),
    links: z
      .array(
        z.object({
          from: z.number().int().min(0).max(11),
          to: z.number().int().min(0).max(11),
          value: z.number().positive().finite(),
        }),
      )
      .min(1)
      .max(20),
  }),
  /**
   * 행 × 열 표. 열은 단계, 행은 단계가 닿는 자리이고 칸마다 점과 짧은 라벨을 찍는다. 점이 없는 칸은 빈칸으로 둔다.
   * marks의 row와 col은 rows와 columns 자리 번호다. 개수 상한을 넘는 번호만 스키마가 막는다. 상한 안이지만
   * 이 표에 없는 자리와 같은 칸 두 번은 lint가 DIAGRAM_GRID_*로 막고 점이 하나도 없으면 DIAGRAM_EMPTY로 막는다.
   * 어느 점 문제인지 경로로 알리려고 이 셋은 스키마에서 안 잡는다
   */
  z.object({
    kind: z.literal('grid'),
    caption: diagramCaption,
    columns: z
      .array(
        z.object({
          title: textSchema,
          actor: z.enum(GRID_ACTORS).optional(),
          note: gridNote.optional(),
        }),
      )
      .min(2)
      .max(GRID_COLS_MAX),
    rows: z
      .array(z.object({ title: textSchema, note: gridNote.optional() }))
      .min(2)
      .max(GRID_ROWS_MAX),
    marks: z
      .array(
        z.object({
          row: z
            .number()
            .int()
            .min(0)
            .max(GRID_ROWS_MAX - 1),
          col: z
            .number()
            .int()
            .min(0)
            .max(GRID_COLS_MAX - 1),
          label: z
            .string()
            .trim()
            .min(1)
            .check(...maxUnits(GRID_MARK_MAX)),
          cite: citeSchema.optional(),
        }),
      )
      .max(48)
      .default([]),
  }),
]);

export type Diagram = z.infer<typeof diagramSchema>;
export type DiagramKind = Diagram['kind'];
