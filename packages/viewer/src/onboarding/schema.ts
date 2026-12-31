import { z } from 'zod';
import {
  ISO_FLAVORS,
  ISO_GLYPH_NAMES,
  ISO_SHAPE_KINDS,
  type IsoFlavor,
  type IsoGlyph,
  type IsoShapeKind,
} from '#design-system/visual/iso-scene/index.js';
import { diagramSchema, type Diagram } from '../digest/diagram-schema.js';
import { widgetSchema, type Widget } from '../digest/lens-widget-schema.js';
import { SLUG_PATTERN, idSchema, textSchema } from '../digest/schema-base.js';
import {
  DEFAULT_REPO_KIND,
  FACT_COLUMN_PRESETS,
  REPO_KINDS,
  type FactColumnPreset,
  type RepoKind,
} from './presets.js';
import { maxUnits } from '#core/utils/zod-formats.js';

/**
 * 레포 온보딩 IR. 세션(모델)은 이 JSON만 채우고 HTML은 서버가 정해진 틀로 그린다.
 * 그림은 카탈로그 id와 데이터만 받는다. 모델이 쓴 SVG나 HTML을 받으면 레포마다 화면이 갈라지고
 * 스크립트가 섞일 수 있어서다. 레포 성격(traits)은 글자로만 실리고 렌더러는 성격에 따라 다르게 그리지 않는다
 */

export const ONBOARDING_VERSION = 1;

export const READERS = ['developer', 'nontech'] as const;
export type Reader = (typeof READERS)[number];

/** 기능 하나는 이 네 단계를 이 순서로 설명한다. 순서는 lint가 FEATURE_STAGE_*로 본다 */
export const FEATURE_STAGES = ['flow', 'example', 'why', 'more'] as const;
export type FeatureStage = (typeof FEATURE_STAGES)[number];

/** 고정 질문 네 개. 화면에서는 기능과 명령 장면이 사이에 끼므로 장면 순서는 render.ts의 SCENES를 본다 */
export const QUESTION_KEYS = ['what', 'principle', 'why', 'start'] as const;
export type QuestionKey = (typeof QUESTION_KEYS)[number];

export const EVIDENCE_KINDS = ['doc', 'commit', 'pr', 'code'] as const;

/** 같은 말을 개발자와 비개발자에게 따로 쓴다. 토글이 둘 중 하나만 보인다 */
export const copySchema = z.object({ developer: textSchema, nontech: textSchema });
export type Copy = z.infer<typeof copySchema>;

const label = z
  .string()
  .min(1)
  .check(...maxUnits(40));
const anchorHref = z.string().regex(/^#[A-Za-z0-9_-]{1,64}$/, '링크는 페이지 안 앵커(#id)만 쓴다');

/** 판별 union에서 kind가 맞는 객체 스키마를 고른다 */
function optionOf(union: { options: readonly z.ZodType[] }, kind: string): z.ZodObject | undefined {
  return (union.options as z.ZodObject[]).find((option) => {
    const literal = option.shape['kind'] as z.ZodLiteral<string>;
    return literal.value === kind;
  });
}

/** 디지스트 도식에서 kind를 뺀 데이터. 모양은 디지스트 스키마를 그대로 따른다 */
function diagramData<K extends Diagram['kind']>(
  kind: K,
): z.ZodType<Omit<Extract<Diagram, { kind: K }>, 'kind'>, unknown> {
  const option = optionOf(diagramSchema, kind);
  if (!option) throw new Error(`디지스트 도식에 ${kind}가 없다`);
  return option.omit({ kind: true }) as never;
}

type WidgetData<K extends Widget['kind']> = Omit<
  Extract<Widget, { kind: K }>,
  'kind' | 'id' | 'class' | 'cite' | 'figure' | 'differences'
>;

/** 렌즈 위젯에서 원문 출처와 구분 칸을 뺀 데이터. 근거는 설명 단위 evidence가 맡는다 */
function widgetData<K extends 'stepper' | 'sequence'>(kind: K): z.ZodType<WidgetData<K>, unknown> {
  const option = optionOf(widgetSchema, kind);
  if (!option) throw new Error(`렌즈 위젯에 ${kind}가 없다`);
  return option.omit({
    kind: true,
    id: true,
    class: true,
    cite: true,
    figure: true,
    differences: true,
  }) as never;
}

type SequenceMessage = WidgetData<'sequence'>['messages'][number];

/** 온보딩 시퀀스 데이터. 렌즈 시퀀스에 메시지 설명 줄(note)이 더 있다 */
export type OnboardingSequence = Omit<WidgetData<'sequence'>, 'messages'> & {
  messages: Array<SequenceMessage & { note?: string }>;
};

/** 메시지 설명 줄의 길이 한도. 그림에서 두 줄 안에 들어가는 길이다 */
export const SEQUENCE_NOTE_MAX = 32;

/**
 * 렌즈 시퀀스에 메시지 설명 줄을 더한다. 없어도 되는 칸이라 설명 줄 없이 쓴 IR도 그대로 통과한다.
 * 메시지 수 한도는 렌즈 배열 정의를 그대로 물려받는다
 */
function sequenceData(): z.ZodType<OnboardingSequence, unknown> {
  const option = optionOf(widgetSchema, 'sequence');
  if (!option) throw new Error('렌즈 위젯에 sequence가 없다');
  const messages = option.shape['messages'] as z.ZodArray<z.ZodObject>;
  const withNote = messages.clone({
    ...messages._zod.def,
    element: messages.element.extend({
      note: z
        .string()
        .min(1)
        .check(...maxUnits(SEQUENCE_NOTE_MAX))
        .optional(),
    }) as unknown as z.ZodObject,
  });
  return (widgetData('sequence') as unknown as z.ZodObject).extend({
    messages: withNote,
  }) as never;
}

const graphNodeSchema = z.object({
  id: idSchema,
  label,
  group: z.number().int().min(0),
  x: z.number().min(0).max(560),
  y: z.number().min(0).max(260),
  at: z.number().int().min(1).optional(),
  human: z.boolean().optional(),
});

/** 입체 장면은 노드 그래프 데이터에 도형과 아이콘만 더 받는다. 좌표는 노드 그래프 칸을 그대로 쓴다 */
const isoNodeSchema = graphNodeSchema.extend({
  shape: z.enum(ISO_SHAPE_KINDS as [IsoShapeKind, ...IsoShapeKind[]]).optional(),
  glyph: z.enum(ISO_GLYPH_NAMES as [IsoGlyph, ...IsoGlyph[]]).optional(),
});

const graphEdgeSchema = z.object({
  from: idSchema,
  to: idSchema,
  label: label.optional(),
  pending: z.boolean().optional(),
  active: z.boolean().optional(),
  at: z.number().int().min(1).optional(),
});

/** 카탈로그 id별 그림 데이터. 새 id를 받으려면 여기와 visuals.ts의 그리는 자리를 같이 늘린다 */
export const VISUAL_DATA_SCHEMAS = {
  flow: diagramData('flow'),
  cycle: diagramData('cycle'),
  hub: diagramData('hub'),
  tree: diagramData('tree'),
  timeline: diagramData('timeline'),
  'stat-card': diagramData('stat'),
  'compare-columns': diagramData('compare'),
  'group-map': z.object({
    title: textSchema.optional(),
    caption: textSchema.optional(),
    groups: z
      .array(
        z.object({
          name: label,
          when: textSchema,
          items: z.array(label).min(1).max(10),
          href: anchorHref.optional(),
        }),
      )
      .min(1)
      .max(8),
  }),
  'node-graph': z.object({
    title: textSchema.optional(),
    groups: z.array(label).min(1).max(6),
    nodes: z.array(graphNodeSchema).min(2).max(12),
    edges: z.array(graphEdgeSchema).max(16),
    steps: z.array(label).max(8).optional(),
    focus: z.array(idSchema).max(8).optional(),
  }),
  'iso-scene': z.object({
    title: textSchema.optional(),
    caption: textSchema.optional(),
    flavor: z.enum(ISO_FLAVORS as [IsoFlavor, ...IsoFlavor[]]).optional(),
    groups: z.array(label).min(1).max(6),
    nodes: z.array(isoNodeSchema).min(2).max(12),
    edges: z.array(graphEdgeSchema).max(16),
    steps: z.array(label).max(8).optional(),
    focus: z.array(idSchema).max(8).optional(),
  }),
  'bar-horizontal': z.object({
    title: textSchema.optional(),
    unit: z.string(),
    max: z.number().positive(),
    items: z
      .array(z.object({ label, value: z.number().nonnegative() }))
      .min(1)
      .max(10),
    focus: z.array(label).max(4).optional(),
  }),
  'layer-stack': z.object({
    layers: z
      .array(z.object({ name: label, value: textSchema }))
      .min(2)
      .max(8),
  }),
  'combo-converge': z.object({
    inputs: z.array(label).min(2).max(6),
    result: label,
  }),
  'source-cite': z.object({
    text: textSchema,
    cites: z
      .array(z.object({ label, href: anchorHref.optional() }))
      .min(1)
      .max(6),
  }),
  stepper: widgetData('stepper'),
  sequence: sequenceData(),
} as const;

export type VisualCatalogId = keyof typeof VISUAL_DATA_SCHEMAS;
export const VISUAL_CATALOG_IDS = Object.keys(VISUAL_DATA_SCHEMAS) as VisualCatalogId[];

export type OnboardingVisual = {
  [K in VisualCatalogId]: { catalogId: K; data: z.infer<(typeof VISUAL_DATA_SCHEMAS)[K]> };
}[VisualCatalogId];

/**
 * IR 단계에서는 catalogId를 글자로만 받는다. 없는 id나 데이터 모양은 lint가 경로를 달아 알린다.
 * 스키마에서 막으면 판별 실패 한 줄만 나와서 어느 설명의 그림인지 알 수 없다
 */
export const visualSchema = z.object({
  catalogId: z.string().min(1),
  data: z.unknown().optional(),
});

const explanationShape = {
  head: copySchema,
  body: copySchema,
  visual: visualSchema.optional(),
  /** evidence 목록의 id. 확인한 근거만 단다 */
  evidence: z.array(idSchema).max(8).default([]),
  /** 근거를 직접 열어 확인했는지. 아니면 화면에 "확인 안 됨" 표시가 붙는다 */
  verified: z.boolean(),
};

export const explanationSchema = z.object(explanationShape);
export type Explanation = z.infer<typeof explanationSchema>;

export const stageSchema = z.object({ kind: z.enum(FEATURE_STAGES), ...explanationShape });
export type Stage = z.infer<typeof stageSchema>;

/** 어디서 시작할지 표의 한 줄. place는 레포 기준 상대 경로다 */
export const startEntrySchema = z.object({
  task: copySchema,
  place: textSchema,
  command: textSchema.optional(),
  evidence: z.array(idSchema).max(4).default([]),
});

export const evidenceSchema = z.object({
  id: idSchema,
  kind: z.enum(EVIDENCE_KINDS),
  /** doc과 code는 레포 기준 상대 경로, commit은 해시, pr은 번호나 주소 */
  location: textSchema,
  note: textSchema.optional(),
});
export type Evidence = z.infer<typeof evidenceSchema>;

export const commandSchema = z.object({
  name: textSchema,
  /** 비개발자가 읽는 쉬운 말. 비거나 이름과 같으면 lint가 COMMAND_PLAIN_MISSING으로 막는다 */
  plain: z.string().optional(),
  /** 개발자에게 덧붙이는 말 */
  detail: textSchema.optional(),
});
export type Command = z.infer<typeof commandSchema>;

/** 칩 하나. 개념 칩의 evidence는 그 개념을 정의하는 코드나 문서를 가리킨다 */
export const factChipSchema = z.object({
  text: z
    .string()
    .min(1)
    .check(...maxUnits(60)),
  evidence: z.array(idSchema).max(4).default([]),
  verified: z.boolean(),
});
export type FactChip = z.infer<typeof factChipSchema>;

/** 칸 이름을 한 줄로 주면 두 쪽에 같이 보인다. 두 쪽 말을 따로 주면 토글을 따라 바뀐다 */
const factLabelSchema = z.union([label, z.object({ developer: label, nontech: label })]);

export const factColumnSchema = z.object({ key: idSchema, label: factLabelSchema });

export const factsSchema = z.object({
  /** 비면 repo.kind의 기본 칸 목록(presets.ts)을 쓴다 */
  columns: z.array(factColumnSchema).max(6).default([]),
  rows: z
    .array(z.object({ column: idSchema, chips: z.array(factChipSchema).min(1).max(12) }))
    .min(1)
    .max(6),
});
export type Facts = z.infer<typeof factsSchema>;

export const featureSchema = z.object({
  id: idSchema,
  name: label,
  summary: copySchema,
  /** commands의 name */
  commands: z.array(textSchema).max(10).default([]),
  /** 기능이 기대는 도구, 코드, 에이전트 같은 부품을 칸별 칩으로 보인다 */
  facts: factsSchema.optional(),
  stages: z
    .array(stageSchema)
    .min(1)
    .max(FEATURE_STAGES.length + 2),
});
export type Feature = z.infer<typeof featureSchema>;

/** 기능 지도의 묶음 하나. 명령을 하는 일로 묶는다 */
export const mapGroupSchema = z.object({
  id: idSchema,
  name: label,
  summary: copySchema,
  /** features의 id. 지도 카드가 이 기능 섹션으로 이어진다 */
  features: z.array(idSchema).min(1).max(12),
  evidence: z.array(idSchema).max(8).default([]),
  /** 묶음 근거(디렉토리 구성, 매니페스트, 문서 목차)를 찾았는지. 전체 흐름을 보고 묶었으면 false */
  verified: z.boolean(),
});
export type MapGroup = z.infer<typeof mapGroupSchema>;

/** 칸 이름을 두 쪽 말로 편다. 문자열 하나면 두 쪽에 같은 말을 둔다 */
export function factColumnsOf(facts: Facts, kind: RepoKind | undefined): FactColumnPreset[] {
  if (facts.columns.length === 0) return [...FACT_COLUMN_PRESETS[kind ?? DEFAULT_REPO_KIND]];
  return facts.columns.map((c) => ({
    key: c.key,
    label: typeof c.label === 'string' ? { developer: c.label, nontech: c.label } : c.label,
  }));
}

const onboardingShape = z.object({
  version: z.literal(ONBOARDING_VERSION),
  slug: z.string().regex(SLUG_PATTERN),
  repo: z.object({
    name: label,
    /** 레포 성격 꼬리표(plugin, web-app 같은). 화면에는 글자로만 나온다 */
    traits: z.array(label).min(1).max(6),
    /** 칩 표 기본 칸을 고르는 레포 종류. 없으면 generic */
    kind: z.enum(REPO_KINDS).optional(),
  }),
  /** 화면 맨 앞의 기능 지도. 없으면 지도 섹션을 안 그린다 */
  map: z.object({ groups: z.array(mapGroupSchema).min(1).max(8) }).optional(),
  /** 처음 열었을 때 보이는 쪽 */
  reader: z.enum(READERS).default('developer'),
  evidence: z.array(evidenceSchema).max(80).default([]),
  commands: z.array(commandSchema).max(40).default([]),
  questions: z.object({
    what: explanationSchema,
    principle: explanationSchema,
    why: explanationSchema,
    start: explanationSchema.extend({
      entries: z.array(startEntrySchema).min(1).max(10),
    }),
  }),
  features: z.array(featureSchema).min(1).max(12),
});

type OnboardingShape = z.infer<typeof onboardingShape>;

/**
 * 지도와 칩 표가 가리키는 id가 실제로 있는지 본다. 나머지 참조(설명의 근거, 명령 이름)는 lint가 보는데
 * 이 둘은 lint.ts를 따로 고치는 작업과 겹치지 않게 스키마 단계에서 막는다. validate가 INVALID_ONBOARDING으로 경로를 달아 돌려준다
 */
function checkMapAndFacts(ir: OnboardingShape, ctx: z.RefinementCtx): void {
  const issue = (path: Array<string | number>, message: string) =>
    ctx.addIssue({ code: z.ZodIssueCode.custom, path, message });
  const evidenceIds = new Set(ir.evidence.map((e) => e.id));
  const featureIds = new Set(ir.features.map((f) => f.id));
  const evidenceRefs = (ids: readonly string[], path: Array<string | number>) =>
    ids.forEach((id, j) => {
      if (!evidenceIds.has(id)) issue([...path, j], `근거 ${id}가 evidence에 없다`);
    });

  const groupIds = new Set<string>();
  ir.map?.groups.forEach((g, i) => {
    const gp = ['map', 'groups', i];
    if (groupIds.has(g.id)) issue([...gp, 'id'], `지도 묶음 id ${g.id}가 두 번 나온다`);
    groupIds.add(g.id);
    g.features.forEach((id, j) => {
      if (!featureIds.has(id)) issue([...gp, 'features', j], `기능 ${id}가 features에 없다`);
    });
    evidenceRefs(g.evidence, [...gp, 'evidence']);
  });

  ir.features.forEach((f, i) => {
    if (!f.facts) return;
    const fp = ['features', i, 'facts'];
    const seenKeys = new Set<string>();
    f.facts.columns.forEach((c, j) => {
      if (seenKeys.has(c.key)) issue([...fp, 'columns', j, 'key'], `칸 ${c.key}가 두 번 나온다`);
      seenKeys.add(c.key);
    });
    const keys = new Set(factColumnsOf(f.facts, ir.repo.kind).map((c) => c.key));
    const seenRows = new Set<string>();
    f.facts.rows.forEach((r, j) => {
      const rp = [...fp, 'rows', j];
      if (!keys.has(r.column)) {
        issue(
          [...rp, 'column'],
          `칸 ${r.column}가 없다. 쓸 수 있는 칸은 ${[...keys].join(', ')}다`,
        );
      } else if (seenRows.has(r.column)) {
        issue([...rp, 'column'], `칸 ${r.column}의 줄이 두 번 나온다. 칩을 한 줄에 모은다`);
      }
      seenRows.add(r.column);
      r.chips.forEach((chip, k) => evidenceRefs(chip.evidence, [...rp, 'chips', k, 'evidence']));
    });
  });
}

export const onboardingSchema = onboardingShape.superRefine(checkMapAndFacts);

export type Onboarding = z.infer<typeof onboardingSchema>;
export type OnboardingInput = z.input<typeof onboardingSchema>;
