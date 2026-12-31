import { z } from 'zod';
import { ValidationError } from '#core/core/errors.js';
import { err, ok, type Result } from '#core/core/result.js';
import { maxUnits, offsetDateTimeString } from '#core/utils/zod-formats.js';
import { KNOWLEDGE_DOC_KINDS } from './packs/knowledge.js';
import { RENDER_CLASSES } from './packs/types.js';
import { suggestOne } from './did-you-mean.js';
import {
  ARCHITECTURE_IR_SCHEMA_VERSION,
  ARCHITECTURE_VIEWS,
  CLOUD_PROVIDERS,
  CONTEXT_SOURCE_VIAS,
  DOC_GAP_KINDS,
  EDGE_KINDS,
  ENDPOINT_PROTOCOLS,
  ENGINE_KINDS,
  ENVIRONMENT_KINDS,
  EVIDENCE_TYPES,
  FLOW_ACTOR_KINDS,
  FLOW_PATHS,
  FLOW_STEP_KINDS,
  FLOW_STEP_OUTCOMES,
  INFRA_LEVEL_KINDS,
  PLACED_IN_SOURCE_KINDS,
  PROJECTION_SHAPES,
  SEQUENCE_BLOCK_KINDS,
  LINE_STYLES,
  NODE_KINDS,
  PLATFORMS,
  SUBNET_EXPOSURES,
  VISIBILITIES,
  type ArchitectureIr,
} from './types.js';

export const architectureViewSchema = z.enum(ARCHITECTURE_VIEWS);
export const nodeKindSchema = z.enum(NODE_KINDS);
export const edgeKindSchema = z.enum(EDGE_KINDS);
export const evidenceTypeSchema = z.enum(EVIDENCE_TYPES);
export const visibilitySchema = z.enum(VISIBILITIES);
export const lineStyleSchema = z.enum(LINE_STYLES);
export const contextSourceViaSchema = z.enum(CONTEXT_SOURCE_VIAS);
export const platformSchema = z.enum(PLATFORMS);

const evidenceSchema = z
  .object({
    type: evidenceTypeSchema,
    location: z.string().min(1),
    updatedAt: z.string().optional(),
    visibility: visibilitySchema,
    excerpt: z.string().optional(),
    command: z.string().min(1).optional(),
    observedAt: offsetDateTimeString().optional(),
  })
  .superRefine((ev, ctx) => {
    if (ev.type === 'live') {
      if (ev.command === undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['command'],
          message: 'live 근거에는 실행한 명령(command)이 있어야 한다',
        });
      }
      if (ev.observedAt === undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['observedAt'],
          message: 'live 근거에는 조회 시각(observedAt)이 있어야 한다',
        });
      }
      return;
    }
    for (const key of ['command', 'observedAt'] as const) {
      if (ev[key] !== undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [key],
          message: `${key}는 live 근거에만 쓸 수 있다`,
        });
      }
    }
  });

/** data URI 글자 수 상한. HTML에 그대로 박히니 화면 수십 장이어도 산출물이 무거워지지 않게 묶는다 */
export const CAPTURE_MAX_CHARS = 120_000;

const captureSchema = z.object({
  image: z
    .string()
    .regex(/^data:image\/(png|jpeg|webp);base64,/)
    .check(
      ...maxUnits(
        CAPTURE_MAX_CHARS,
        `캡처는 ${CAPTURE_MAX_CHARS}자 이하여야 한다. 폭 360px JPEG로 줄인다`,
      ),
    ),
  capturedAt: z.string().min(1),
  env: z.string().min(1),
  source: z.enum(['browser', 'figma']),
  commit: z.string().min(1).optional(),
});

const docInfoSchema = z.object({
  path: z.string().min(1),
  updatedAt: z.string().min(1).optional(),
  committedAt: z.string().min(1).optional(),
  sections: z.array(z.string().min(1)).optional(),
  gaps: z
    .array(
      z.object({
        kind: z.enum(DOC_GAP_KINDS),
        text: z.string().optional(),
        owner: z.string().min(1).optional(),
        line: z.number().int().positive().optional(),
      }),
    )
    .optional(),
  evidenceMix: z.record(z.string().min(1), z.number().int().nonnegative()).optional(),
  links: z
    .object({
      total: z.number().int().nonnegative(),
      broken: z.number().int().nonnegative(),
      branchOnly: z.number().int().nonnegative(),
      pinned: z.number().int().nonnegative(),
      unchecked: z.number().int().nonnegative(),
    })
    .optional(),
  routes: z
    .array(
      z.object({
        keywords: z.array(z.string().min(1)).min(1),
        targetPath: z.string().min(1),
        target: z.string().min(1).optional(),
      }),
    )
    .optional(),
  screen: z
    .object({
      route: z.string().min(1).optional(),
      screenType: z.string().min(1).optional(),
      frame: z.string().min(1).optional(),
      frameNode: z.string().min(1).optional(),
      symbolized: z.boolean().optional(),
      hasSpec: z.boolean().optional(),
      synonyms: z.array(z.string().min(1)).optional(),
      thumbnail: z
        .string()
        .regex(/^data:image\/(png|jpeg|webp);base64,/)
        .optional(),
    })
    .optional(),
  reads: z.number().int().nonnegative().optional(),
  staleSince: z.string().min(1).optional(),
  orphan: z.literal(true).optional(),
  aged: z.literal(true).optional(),
  keywords: z.array(z.string().min(1)).optional(),
});

const docLinkSchema = z.object({
  via: z.enum(['code-ref', 'api-path', 'screen-route', 'session']),
  refs: z.array(
    z.object({
      target: z.string().min(1),
      verified: z.boolean(),
      pinned: z.enum(['branch', 'commit', 'none']).optional(),
      committedAt: z.string().min(1).optional(),
    }),
  ),
});

const columnSchema = z.object({
  name: z.string().min(1),
  type: z.string().min(1).optional(),
  pk: z.boolean().optional(),
  nullable: z.boolean().optional(),
  unique: z.boolean().optional(),
  references: z
    .object({
      table: z.string().min(1),
      column: z.string().min(1).optional(),
      onDelete: z.string().min(1).optional(),
    })
    .optional(),
  evidence: z.array(evidenceSchema).optional(),
});

const nodeSchema = z
  .object({
    id: z.string().min(1),
    kind: nodeKindSchema,
    label: z.string().min(1),
    displayName: z.string().min(1).optional(),
    displayNameInferred: z.boolean().optional(),
    group: z.string().min(1).optional(),
    repo: z.string(),
    parent: z.string().min(1).optional(),
    description: z.string().optional(),
    summary: z.string().optional(),
    evidence: z.array(evidenceSchema),
    environment: z.string().min(1).optional(),
    engine: z.string().min(1).optional(),
    account: z.string().min(1).optional(),
    provider: z.enum(CLOUD_PROVIDERS).optional(),
    region: z.string().min(1).optional(),
    exposure: z.enum(SUBNET_EXPOSURES).optional(),
    placedIn: z.string().min(1).optional(),
    platforms: z.array(platformSchema).optional(),
    platformEvidence: z.partialRecord(platformSchema, z.array(evidenceSchema)).optional(),
    protocol: z.enum(ENDPOINT_PROTOCOLS).optional(),
    mcpServer: z.string().min(1).optional(),
    actions: z.array(z.string().min(1)).optional(),
    displayKind: z.string().min(1).optional(),
    renderClass: z.enum(RENDER_CLASSES).optional(),
    doc: docInfoSchema.optional(),
    capture: captureSchema.optional(),
    owners: z.array(z.string().min(1)).optional(),
    columns: z.array(columnSchema).optional(),
  })
  .superRefine((node, ctx) => {
    const custom = (path: string, message: string): void =>
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: [path], message });
    if (node.kind === 'component') {
      if (node.displayKind === undefined)
        custom('displayKind', 'component 노드는 displayKind가 있어야 한다');
      if (node.renderClass === undefined)
        custom('renderClass', 'component 노드는 renderClass가 있어야 한다');
    } else {
      if (node.displayKind !== undefined)
        custom('displayKind', 'displayKind는 component 노드에만 쓸 수 있다');
      if (node.renderClass !== undefined)
        custom('renderClass', 'renderClass는 component 노드에만 쓸 수 있다');
    }
    if (node.kind !== 'service') {
      if (node.platforms !== undefined)
        custom('platforms', 'platforms는 service 노드에만 쓸 수 있다');
      if (node.platformEvidence !== undefined) {
        custom('platformEvidence', 'platformEvidence는 service 노드에만 쓸 수 있다');
      }
    }
    if (node.platforms !== undefined && new Set(node.platforms).size !== node.platforms.length) {
      custom('platforms', 'platforms에 같은 값이 두 번 들어 있다');
    }
    if (node.environment !== undefined && !ENVIRONMENT_KINDS.includes(node.kind)) {
      custom('environment', `environment는 ${ENVIRONMENT_KINDS.join(', ')} 노드에만 쓸 수 있다`);
    }
    if (node.engine !== undefined && !ENGINE_KINDS.includes(node.kind)) {
      custom('engine', `engine은 ${ENGINE_KINDS.join(', ')} 노드에만 쓸 수 있다`);
    }
    if (node.provider !== undefined && !INFRA_LEVEL_KINDS.includes(node.kind)) {
      custom('provider', `provider는 ${INFRA_LEVEL_KINDS.join(', ')} 노드에만 쓸 수 있다`);
    }
    if (node.region !== undefined && !INFRA_LEVEL_KINDS.includes(node.kind)) {
      custom('region', `region은 ${INFRA_LEVEL_KINDS.join(', ')} 노드에만 쓸 수 있다`);
    }
    if (node.exposure !== undefined && node.kind !== 'subnet') {
      custom('exposure', 'exposure는 subnet 노드에만 쓸 수 있다');
    }
    if (node.placedIn !== undefined) {
      if (!PLACED_IN_SOURCE_KINDS.includes(node.kind)) {
        custom('placedIn', `placedIn은 ${PLACED_IN_SOURCE_KINDS.join(', ')} 노드에만 쓸 수 있다`);
      }
      if (node.placedIn === node.id) custom('placedIn', 'placedIn은 자기 자신을 가리킬 수 없다');
    }
    if (node.account !== undefined && node.kind === 'cloud_account') {
      custom('account', 'cloud_account 노드는 account를 가질 수 없다');
    }
    if (node.protocol !== undefined && node.kind !== 'endpoint') {
      custom('protocol', 'protocol은 endpoint 노드에만 쓸 수 있다');
    }
    if (node.protocol !== 'mcp') {
      if (node.mcpServer !== undefined)
        custom('mcpServer', 'mcpServer는 mcp endpoint에만 쓸 수 있다');
      if (node.actions !== undefined) custom('actions', 'actions는 mcp endpoint에만 쓸 수 있다');
    }
    if (node.actions !== undefined && new Set(node.actions).size !== node.actions.length) {
      custom('actions', 'actions에 같은 값이 두 번 들어 있다');
    }
    if (node.doc !== undefined && !KNOWLEDGE_DOC_KINDS.includes(node.kind)) {
      custom('doc', `doc는 ${KNOWLEDGE_DOC_KINDS.join(', ')} 노드에만 쓸 수 있다`);
    }
    if (node.capture !== undefined && node.kind !== 'screen') {
      custom('capture', 'capture는 screen 노드에만 쓸 수 있다');
    }
    if (node.columns !== undefined) {
      if (node.kind !== 'db_table') custom('columns', 'columns는 db_table 노드에만 쓸 수 있다');
      const names = node.columns.map((c) => c.name);
      if (new Set(names).size !== names.length)
        custom('columns', 'columns에 같은 이름의 컬럼이 두 번 들어 있다');
    }
    if (node.displayNameInferred !== undefined && node.displayName === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['displayNameInferred'],
        message: 'displayNameInferred는 displayName이 있을 때만 쓸 수 있다',
      });
    }
  });

const edgeSchema = z
  .object({
    id: z.string().min(1),
    from: z.string().min(1),
    to: z.string().min(1),
    kind: edgeKindSchema,
    evidence: z.array(evidenceSchema),
    lineStyle: lineStyleSchema,
    actions: z.array(z.string().min(1)).min(1).optional(),
    docLink: docLinkSchema.optional(),
  })
  .superRefine((edge, ctx) => {
    if (edge.docLink !== undefined && edge.kind !== 'describes') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['docLink'],
        message: 'docLink는 describes 엣지에만 쓸 수 있다',
      });
    }
  });

const unresolvedQuestionSchema = z.object({
  id: z.string().min(1),
  subject: z.object({
    nodeId: z.string().optional(),
    edgeId: z.string().optional(),
    stepId: z.string().optional(),
    transitionId: z.string().optional(),
    messageId: z.string().optional(),
  }),
  question: z.string().min(1),
  answer: z.string().optional(),
});

const contextSourceSchema = z.object({
  via: contextSourceViaSchema,
  identifier: z.string().min(1),
  readOnly: z.boolean(),
  probeHit: z.boolean(),
  visibility: visibilitySchema,
});

const repoSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  root: z.string().min(1).optional(),
  remote: z.string().optional(),
  /** render가 저장 IR에만 채우는 렌더 시점 커밋. status가 이걸 현재 HEAD와 비교한다 */
  head: z
    .string()
    .regex(/^[0-9a-f]{7,64}$/)
    .optional(),
});

const groupSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  members: z.array(z.string().min(1)).min(1),
});

const flowActorSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  kind: z.enum(FLOW_ACTOR_KINDS),
});

const flowStepSchema = z
  .object({
    id: z.string().min(1),
    actor: z.string().min(1),
    label: z.string().min(1),
    kind: z.enum(FLOW_STEP_KINDS).optional(),
    description: z.string().optional(),
    state: z.string().min(1).optional(),
    terminal: z.boolean().optional(),
    outcome: z.enum(FLOW_STEP_OUTCOMES).optional(),
    refs: z.array(z.string().min(1)).optional(),
    evidence: z.array(evidenceSchema),
  })
  .superRefine((step, ctx) => {
    if (step.kind === 'decision' && step.terminal === true) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['terminal'],
        message: 'decision 단계는 갈림길이라 terminal을 달 수 없다',
      });
    }
    if (step.outcome !== undefined && step.terminal !== true) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['outcome'],
        message: 'outcome은 끝 단계에만 단다. terminal: true를 함께 적는다',
      });
    }
  });

const flowTransitionSchema = z.object({
  id: z.string().min(1),
  from: z.string().min(1),
  to: z.string().min(1),
  path: z.enum(FLOW_PATHS),
  trigger: z.string().min(1).optional(),
  condition: z.string().min(1).optional(),
  label: z.string().min(1).optional(),
  actors: z.array(z.string().min(1)).min(1).optional(),
  evidence: z.array(evidenceSchema),
  lineStyle: lineStyleSchema,
});

const flowSchema = z.object({
  id: z.string().min(1),
  service: z.string().min(1).optional(),
  title: z.string().min(1),
  description: z.string().optional(),
  stateLabels: z.record(z.string().min(1), z.string().min(1)).optional(),
  actors: z.array(flowActorSchema).min(1),
  steps: z.array(flowStepSchema).min(1),
  transitions: z.array(flowTransitionSchema),
});

const stageSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  nodes: z.array(z.string().min(1)).optional(),
  kinds: z.array(nodeKindSchema).optional(),
  repos: z.array(z.string().min(1)).optional(),
});

const projectionMessageSchema = z.object({
  id: z.string().min(1),
  from: z.string().min(1),
  to: z.string().min(1),
  label: z.string().min(1),
  edge: z.string().min(1).optional(),
  evidence: z.array(evidenceSchema),
  lineStyle: lineStyleSchema,
  reply: z.boolean().optional(),
  block: z.string().min(1).optional(),
  branch: z.string().min(1).optional(),
});

const projectionSchema = z.object({
  id: z
    .string()
    .regex(/^[a-z0-9][a-z0-9-]*$/, '투영 id는 소문자, 숫자, 하이픈만 쓴다. 파일 이름이 된다'),
  shape: z.enum(PROJECTION_SHAPES),
  title: z.string().min(1),
  question: z.string().min(1),
  participants: z.array(z.string().min(1)).optional(),
  messages: z.array(projectionMessageSchema),
  blocks: z
    .array(
      z.object({
        id: z.string().min(1),
        kind: z.enum(SEQUENCE_BLOCK_KINDS),
        label: z.string().min(1),
      }),
    )
    .optional(),
  sides: z
    .array(
      z.object({
        id: z.string().min(1),
        label: z.string().min(1),
        nodes: z.array(z.string().min(1)),
      }),
    )
    .optional(),
  phases: z
    .array(
      z.object({
        id: z.string().min(1),
        label: z.string().min(1),
        from: z.string().min(1),
        to: z.string().min(1),
      }),
    )
    .min(1)
    .optional(),
  flow: z.string().min(1).optional(),
});

export const architectureIrSchema = z.object({
  schemaVersion: z.literal(ARCHITECTURE_IR_SCHEMA_VERSION),
  view: architectureViewSchema,
  packs: z.array(z.string().min(1)).optional(),
  repos: z.array(repoSchema),
  nodes: z.array(nodeSchema),
  edges: z.array(edgeSchema),
  unresolved: z.array(unresolvedQuestionSchema),
  sourcesUsed: z.array(contextSourceSchema),
  generatedAt: z.string(),
  summary: z.string().optional(),
  note: z.string().optional(),
  groups: z.array(groupSchema).optional(),
  flows: z.array(flowSchema).optional(),
  stages: z.array(stageSchema).optional(),
  projections: z.array(projectionSchema).optional(),
});

/** 스키마에 없는 키 하나. path는 `nodes[3].discription`처럼 입력 JSON에서 찾아갈 수 있는 꼴이다 */
export interface UnknownField {
  path: string;
  key: string;
  /** 그 자리에서 받는 키 중 가장 가까운 하나. 가까운 게 없으면 비운다 */
  suggestion?: string;
}

/**
 * zod는 모르는 키를 조용히 버려서 오타 칸(discription 같은)이 에러 없이 사라진다.
 * 입력을 스키마 모양대로 따라 내려가며 받지 않는 키를 모은다. 스키마 검증과 따로 돌아서
 * 모양이 틀린 자리(배열이어야 하는데 객체 등)는 건너뛰고 그건 parseArchitectureIr이 알린다.
 */
export function findUnknownFields(input: unknown): UnknownField[] {
  const found: UnknownField[] = [];
  walkUnknown(architectureIrSchema, input, '', found);
  return found;
}

function unwrapSchema(schema: z.ZodTypeAny): z.ZodTypeAny {
  let current = schema;
  for (;;) {
    if (
      current instanceof z.ZodOptional ||
      current instanceof z.ZodNullable ||
      current instanceof z.ZodDefault ||
      current instanceof z.ZodPrefault
    ) {
      current = current.unwrap() as z.ZodTypeAny;
    } else if (current instanceof z.ZodPipe) {
      // 변환 함수 말고 스키마가 든 쪽으로 내려간다. preprocess는 out, transform은 in이다
      current = (current.in instanceof z.ZodTransform ? current.out : current.in) as z.ZodTypeAny;
    } else {
      return current;
    }
  }
}

function walkUnknown(
  schema: z.ZodTypeAny,
  value: unknown,
  path: string,
  found: UnknownField[],
): void {
  const inner = unwrapSchema(schema);
  if (inner instanceof z.ZodArray) {
    if (!Array.isArray(value)) return;
    value.forEach((item, index) => {
      walkUnknown(inner.element as z.ZodTypeAny, item, `${path}[${index}]`, found);
    });
    return;
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return;
  if (inner instanceof z.ZodRecord) {
    for (const [key, item] of Object.entries(value)) {
      walkUnknown(inner.valueType as z.ZodTypeAny, item, joinPath(path, key), found);
    }
    return;
  }
  if (!(inner instanceof z.ZodObject)) return;
  const shape = inner.shape as Record<string, z.ZodTypeAny>;
  const known = Object.keys(shape);
  for (const [key, item] of Object.entries(value)) {
    const child = shape[key];
    if (child === undefined) {
      const suggestion = suggestOne(key, known);
      found.push({
        path: joinPath(path, key),
        key,
        ...(suggestion === undefined ? {} : { suggestion }),
      });
      continue;
    }
    walkUnknown(child, item, joinPath(path, key), found);
  }
}

function joinPath(parent: string, key: string): string {
  return parent === '' ? key : `${parent}.${key}`;
}

export function parseArchitectureIr(input: unknown): Result<ArchitectureIr, ValidationError> {
  const parsed = architectureIrSchema.safeParse(input);
  if (parsed.success) return ok(parsed.data);
  const issues = parsed.error.issues.map(
    (issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`,
  );
  return err(new ValidationError(`ArchitectureIR 형식 오류: ${issues.join('; ')}`, issues));
}
