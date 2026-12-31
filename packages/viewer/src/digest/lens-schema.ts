import { z } from 'zod';
import { integerNumber, maxUnits, minUnits, urlString } from '#core/utils/zod-formats.js';
import { citeSchema, idSchema, textSchema } from './schema-base.js';

/**
 * 읽기 렌즈(논문, 웹 글, 팟캐스트)가 리포트에 더하는 칸.
 * 영상 리포트와 같은 reports[]에 들어가서 전부 선택 칸이고 자료 종류별로 반드시 있어야 하는 칸은 lint가 본다
 */

/** 원문 표의 한 칸. row와 col은 머리줄까지 센 0부터의 자리다 */
export const cellRefSchema = z.object({
  table: idSchema,
  row: integerNumber().nonnegative(),
  col: integerNumber().nonnegative(),
});

/** 의심 표시와 한계 단락의 근거. 원문 표 칸이나 원문 문단 범위다 */
export const evidenceSchema = z.union([cellRefSchema, z.object({ cite: citeSchema })]);

/**
 * 본문이 "올린다", "낮춘다"고 말하는데 표의 두 칸이 반대로 움직인 자리. 모델은 두 칸 자리와 주장만 적고
 * 부호는 lint가 칸 값으로 계산한다. claim은 본문이 말하는 성능 방향이고 better는 그 지표가 좋아지는 쪽이다.
 * 둘을 곱한 쪽으로 from 칸에서 to 칸 값이 움직여야 주장대로라서, 그렇지 않을 때만 의심으로 받는다
 */
export const doubtDirectionSchema = z.object({
  from: cellRefSchema,
  to: cellRefSchema,
  claim: z.enum(['increase', 'decrease']),
  better: z.enum(['higher', 'lower']),
});

/**
 * 본문 문장의 주장과 같은 원문의 표나 다른 문단이 어긋나는 자리. 바깥 자료로 하는 반론은 여기 두지 않는다.
 * 숫자끼리 어긋난 자리와 방향 주장이 표 부호와 어긋난 자리(direction)만 받는다.
 * note의 숫자가 근거 칸이나 문단에 있는지 lint가 본다
 */
export const doubtSchema = z.object({
  note: textSchema,
  evidence: z.array(evidenceSchema).min(1),
  direction: doubtDirectionSchema.optional(),
});

export const GLANCE_KINDS = [
  'problem',
  'method',
  'result',
  'limit',
  'claim',
  'evidence',
  'topic',
] as const;

/** 한눈에 보기 한 칸. 자료 종류마다 들어가야 할 kind는 lint가 정한다 */
export const glanceSchema = z.object({
  kind: z.enum(GLANCE_KINDS),
  text: textSchema,
  cite: citeSchema,
});

/** 원문 표나 그림을 소섹션에 싣는다. 칸 내용은 source.json에서 렌더러가 옮겨서 모델이 숫자를 다시 적지 않는다 */
export const sourceRefSchema = z.object({
  ref: idSchema,
  note: textSchema.optional(),
});

/** 검증 안 된 부분 한 줄. 근거가 원문이면 evidence, 바깥 맥락 카드에서 나왔으면 card에 그 id를 적는다 */
export const limitSchema = z.object({
  text: textSchema,
  evidence: z.array(evidenceSchema).default([]),
  card: idSchema.optional(),
});

export type CellRef = z.infer<typeof cellRefSchema>;
export type Evidence = z.infer<typeof evidenceSchema>;
export type Doubt = z.infer<typeof doubtSchema>;
export type DoubtDirection = z.infer<typeof doubtDirectionSchema>;
export type Glance = z.infer<typeof glanceSchema>;
export type GlanceKind = (typeof GLANCE_KINDS)[number];
export type SourceRef = z.infer<typeof sourceRefSchema>;
export type Limit = z.infer<typeof limitSchema>;

export const isCellRef = (e: Evidence): e is CellRef => 'table' in e;

/** 바깥 자료 주소. 뷰어가 새 탭 링크로 싣는다. javascript: 같은 주소가 끼지 않게 http(s)만 받는다 */
const webUrl = urlString().refine((u) => /^https?:\/\//i.test(u), 'http(s) 주소만 받는다');

export const cardSourceSchema = z.object({
  id: idSchema,
  url: webUrl,
  title: textSchema,
  publisher: z.string().optional(),
  year: z.string().optional(),
});

export const LINEAGE_ROLES = ['foundation', 'component', 'baseline'] as const;

/** 연구 계보 한 칸. 이 논문이 무엇을 가져오고 무엇을 바꿨는지 적는다 */
export const lineageSchema = z.object({
  year: z.string().min(1),
  title: textSchema,
  role: z.enum(LINEAGE_ROLES),
  took: z.string().optional(),
  changed: z.string().optional(),
  source: idSchema,
});

export const CARD_KINDS = [
  'lineage',
  'interpretation',
  'counter',
  'unverified',
  'background',
] as const;

/**
 * 카드 한 줄이 원문 주장을 바깥 자료로 확인한 결과. 영상 발언의 사실 확인에 쓴다.
 * correct는 맞음, depends는 기준이나 해석에 따라 달라짐, incorrect는 바깥 자료와 다름, unverifiable은 확인 못함이다
 */
export const CARD_VERDICTS = ['correct', 'depends', 'incorrect', 'unverifiable'] as const;

/**
 * 바깥 맥락 카드. 선행 연구와 반론, 결과 해석, 알면 좋은 배경처럼 원문 밖 자료로만 말할 수 있는 것을 담는다.
 * 원문 안의 어긋남은 의심 표시 몫이라 여기 두지 않는다. 줄마다 바깥 출처 id를 단다
 */
export const contextCardSchema = z.object({
  id: idSchema,
  kind: z.enum(CARD_KINDS),
  /** 붙일 대섹션 id */
  section: idSchema,
  /** 카드가 이야기하는 원문 자리 */
  anchor: citeSchema,
  title: textSchema,
  lineage: z.array(lineageSchema).max(8).optional(),
  points: z
    .array(
      z.object({
        text: textSchema,
        sources: z.array(idSchema).min(1),
        verdict: z.enum(CARD_VERDICTS).optional(),
      }),
    )
    .min(1)
    .max(6),
  sources: z.array(cardSourceSchema).min(1).max(10),
});

/** 맥락 카드 상한. 읽기 렌즈는 깊게 읽기에서 네 장, 영상은 숫자와 사실 주장이 많아 여덟 장까지다 */
export const CARDS_MAX_LENS = 4;
export const CARDS_MAX_VIDEO = 8;

/**
 * 내 지식 연결 카드. 사용자 노트나 레포 문서의 한 자리와 원문을 잇는다.
 * quote는 그 파일에 글자 그대로 있어야 하고 path는 지식 소스 폴더 안이어야 한다
 */
export const knowledgeLinkSchema = z.object({
  id: idSchema,
  section: idSchema,
  anchor: citeSchema,
  title: textSchema,
  note: textSchema,
  path: z.string().min(1),
  line: z.number().int().positive().optional(),
  quote: z.string().check(minUnits(4), ...maxUnits(400)),
  /** 노션처럼 원래 자리가 웹에 있는 노트면 그 주소. 스냅샷 파일 첫 줄의 source 주소를 옮긴다 */
  url: webUrl.optional(),
});

export type ContextCard = z.infer<typeof contextCardSchema>;
export type CardVerdict = (typeof CARD_VERDICTS)[number];
export type KnowledgeLink = z.infer<typeof knowledgeLinkSchema>;
