import { readFileSync, existsSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { config as dotenvConfig } from 'dotenv';
import { z } from 'zod';
import { gestaltPath } from './home.js';
import { packagePath } from './package-root.js';
import { HOOKS_ENV, WEBFETCH_CACHE_ENV, parseHooksEnv } from './hooks-env.js';
import {
  DEFAULT_MODEL,
  DEFAULT_REASONING_MODEL,
  DEFAULT_TIER_MODELS,
  REASONING_MODEL_FALLBACK,
  RESOLUTION_THRESHOLD,
  MAX_INTERVIEW_ROUNDS,
  DRIFT_THRESHOLD,
  TASK_BREAKER_THRESHOLD,
  EVOLVE_SUCCESS_THRESHOLD,
  EVOLVE_GOAL_ALIGNMENT_THRESHOLD,
  ORDER_SCOPES,
  AGENT_ID_RE,
  HANDOFF_EFFORTS,
  HANDOFF_MODEL_RE,
} from './constants.js';
import { maxUnits } from '../utils/zod-formats.js';

/** `conductor wait` 상한(초)의 최댓값. 설정과 `--max-wait-sec`가 같이 쓴다 */
export const WAIT_MAX_SEC_LIMIT = 1500;

// ─── Zod Schemas ────────────────────────────────────────────────

const llmTierConfigSchema = z.object({
  provider: z.enum(['anthropic', 'openai']),
  apiKey: z.string().optional(),
  baseURL: z.string().optional(),
  model: z.string(),
});

export type LLMTierConfig = z.infer<typeof llmTierConfigSchema>;

const llmConfigSchema = z.object({
  apiKey: z.string().default(''),
  model: z.string().default(DEFAULT_MODEL),
  frugal: llmTierConfigSchema.optional(),
  standard: llmTierConfigSchema.optional(),
  frontier: llmTierConfigSchema.optional(),
});

const interviewConfigSchema = z.object({
  resolutionThreshold: z.number().min(0).max(1).default(RESOLUTION_THRESHOLD),
  maxRounds: z.number().int().positive().default(MAX_INTERVIEW_ROUNDS),
  // 기준값을 넘은 채점을 한 번 더 받을지와 그 결과를 판정에 쓸지.
  // record는 처음 넘을 때 한 번, gate는 다시 채점을 받을 때까지 넘을 때마다 요청한다
  rescore: z.enum(['off', 'record', 'gate']).default('record'),
});

/**
 * 바뀐 파일을 견줄 때 뺄 경로. 레포 루트 기준이고 `/`로 끝나면 그 폴더 아래 전부다.
 * 서버는 이 값을 설정에서 안 받고 실행을 시작한 커밋의 gestalt.json에서 읽는다
 */
export const changeCheckIgnoreSchema = z.array(z.string().trim().min(1));

const executeConfigSchema = z.object({
  driftThreshold: z.number().min(0).max(1).default(DRIFT_THRESHOLD),
  successThreshold: z.number().min(0).max(1).default(EVOLVE_SUCCESS_THRESHOLD),
  goalAlignmentThreshold: z.number().min(0).max(1).default(EVOLVE_GOAL_ALIGNMENT_THRESHOLD),
  // 0이면 연속 실패 차단을 끈다
  taskBreakerThreshold: z.number().int().min(0).default(TASK_BREAKER_THRESHOLD),
  // 완료 보고를 견줄 기준점. session이면 실행 시작 시점 하나만 쓴다
  taskBaseline: z.enum(['per_task', 'session']).default('per_task'),
  changeCheckIgnore: changeCheckIgnoreSchema.default([]),
});

/** 호스트가 해석하는 모델 ID. inherit는 호스트의 현재 세션 모델을 사용한다. */
const agentModelAliasSchema = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9._:/@+-]*$/);
const reasoningModelSchema = agentModelAliasSchema;

/** .env, .env.local, prod.env. env.md 처럼 env 를 설명하는 문서는 안 걸린다 */
const ENV_FILE_REF = /(^|\/)(\.env(\.[^/]*)?|[^/]*\.env)$/i;

/**
 * 레포 안이어도 기준 문서일 리 없는 자리.
 *
 * 레포 밖을 막는 검사만으로는 부족하다. 남의 레포를 검사하러 들어갔을 때 그쪽
 * gestalt.json 이 자기 `.env` 를 "조직 컨벤션"으로 선언하면, 스킬이 그걸 읽어
 * "적용한 기준"으로 보고에 옮겨 적는다.
 *
 * 한 줄짜리 정규식으로 두면 항목을 더할 때마다 읽기 어려워져서 배열로 나눠 둔다.
 */
const SECRET_FILE_REFS = [
  ENV_FILE_REF, // 위에 따로 선언돼 있다 — 예외를 이 패턴 하나에만 걸어야 해서다
  /(^|\/)\.(git|ssh|aws|kube|docker|gnupg)\//i,
  /(^|\/)(\.npmrc|\.netrc|\.pgpass|\.envrc|\.htpasswd)$/i,
  // 뒤에 .pub 까지만 붙는다. id_rsa-rotation.md 같은 설명 문서는 안 걸린다
  /(^|\/)id_(rsa|dsa|ecdsa|ed25519)(\.pub)?$/i,
  /\.(pem|key|p8|p12|pfx|der|cer|ppk|jks|keystore|kdbx)$/i,
  /(^|\/)(credentials|secrets?)(\.(json|ya?ml|toml))?$/i,
];

/**
 * `.env` 패턴에만 걸리는 예외.
 *
 * `.env.example` 은 값이 아니라 **키 목록**이라 레포에 커밋된다. 무엇을 채워야 하는지
 * 적힌 파일이라 규칙 소스로 선언할 이유가 오히려 크다.
 */
const SECRET_FILE_ALLOW = /(^|\/)[^/]*\.env\.(example|sample|template|dist)$/i;

/** 거부 목록과 그 예외를 함께 판정한다 */
function isSecretRef(ref: string): boolean {
  const matched = SECRET_FILE_REFS.filter((pattern) => pattern.test(ref));
  if (matched.length === 0) return false;

  // 예외는 .env 패턴 하나에만 건다. 목록 전체를 건너뛰게 두면 `.ssh/id_rsa.env.example`
  // 이 예외를 타고 빠져나간다 — 이름 끝을 맞추는 것만으로 검사를 끌 수 있으면 안 된다
  const onlyEnv = matched.length === 1 && matched[0] === ENV_FILE_REF;
  return !(onlyEnv && SECRET_FILE_ALLOW.test(ref));
}

/**
 * 위 목록에 걸기 전에 경로를 맞춘다.
 *
 * 조각 끝의 점을 떼는 건 윈도우가 그걸 떼고 파일을 열기 때문이다 — `".env."` 를
 * 그대로 두면 목록에는 안 걸리는데 실제로는 `.env` 가 열린다.
 *
 * 구분자 통일은 FILE_REF 가 이미 `\` 를 거부해서 이 함수로는 안 온다. file 밖에서
 * 불릴 때를 대비해 둔다.
 */
function normalizeRefForMatch(ref: string): string {
  return ref
    .replace(/\\/g, '/')
    .split('/')
    .map((segment) => segment.replace(/\.+$/, ''))
    .join('/');
}

/**
 * 보고 화면에 그대로 찍히는 값에서 막을 문자.
 *
 * 이름 꼴을 영숫자로 좁히면 한글 id 를 쓰는 레포가 깨진다. 막아야 하는 건 글자
 * 종류가 아니라 **줄이나 칸을 새로 만드는 문자**다 — 그게 섞이면 대상 레포가 쓴
 * 값이 게슈탈트가 쓴 줄처럼 보인다. 제어문자는 줄을, 백틱은 코드 블록을,
 * 세로줄은 표의 칸을 연다. 기울임 같은 나머지 서식은 그렇게 못 하므로 안 막는다.
 */
const UNSAFE_IN_REPORT = /[\p{C}\p{Zl}\p{Zp}`|]/u;

/**
 * file 소스의 ref 로 받을 문자.
 *
 * **막을 것을 세지 않고 받을 것을 적는다.** 검사하는 값과 실제로 여는 값을 갈라놓는
 * 문자는 한 부류가 아니다 — 공백, 안 보이는 글자, 정규화하면 바뀌는 글자, 구분자처럼
 * 보이는 글자가 차례로 나왔고 셀 때마다 다음 것이 남았다. 경로에 들어갈 글자를 적으면
 * 나머지는 세지 않아도 전부 빠진다.
 *
 * 글자와 숫자는 스크립트를 안 가린다. 한글 경로가 그대로 통과해야 해서다. 정규화하면
 * 다른 글자가 되는 꼴(전각 `ｅ`)은 글자이므로 여기를 지나가고 아래 drift 검사가 받는다.
 *
 * 문장부호는 ASCII 만 받는다. 여기만 열거인 건 **개수가 정해져 있어서**다 — 구분자를 닮은
 * 유니코드 글자는 새로 나오는데 ASCII 문장부호는 안 는다. `docs/API (v2).md` 나
 * `it's.md` 같은 실제 파일명이 거부되면 그것도 멀쩡한 선언을 막는 것이다.
 *
 * 결합 문자를 받는 건 데바나가리나 태국어처럼 그게 글자의 일부인 경로가 있어서다.
 * 구분자를 만들지도, 검사한 값과 여는 값을 갈라놓지도 않는다.
 */
const FILE_REF = /^[\p{L}\p{N}\p{M}_.+@~#,'!&=()[\]%\- /]+$/u;

/**
 * 화면에 안 나오기로 유니코드가 정해둔 글자.
 *
 * 허용 목록이 `\p{L}` 을 받는데 그 안에 안 보이는 글자가 있다 — 한글 채움 문자
 * U+1160 은 카테고리가 Lo 이고 호환 분해도 없어서 정규화 검사도 지나간다.
 * `.env\u1160` 이 시크릿 목록을 그냥 통과한다. 읽는 쪽은 안 보이는 글자를 지우고
 * `.env` 를 연다.
 *
 * **여기서도 글자를 세지 않는다.** 유니코드가 관리하는 속성 하나를 빼면 새 글자가
 * 늘어도 이 자리를 다시 고칠 일이 없다.
 */
const IGNORABLE_IN_REF = /\p{Default_Ignorable_Code_Point}/u;

/**
 * 조각 끝에 공백이 붙었는지 본다.
 *
 * 조각 안의 공백은 괜찮다 — `a b.md` 는 그대로 열린다. 끝에 붙은 것만 위험하다.
 * `" /etc/passwd"` 는 앞 공백 때문에 절대 경로로 안 보인다. `".. /x"` 는 조각이
 * `".. "` 라 `..` 검사를 지나간다. 읽는 쪽은 둘 다 다듬어서 연다.
 */
function hasEdgeSpace(ref: string): boolean {
  return ref.split('/').some((segment) => segment !== segment.trim());
}

/**
 * 정규화하면 다른 문자가 되는지 본다.
 *
 * 안 보이는 문자를 막아도 **다른 문자로 바뀌는** 문자가 남는다. 전각 슬래시(`／`)는
 * 눈에 보이고 경로 구분자도 아니라 `..` 검사를 그냥 지나가는데, 정규화하면 `../` 다.
 * 전각 `ｅ` 는 `.ｅnv` 를 `.env` 로 만든다. 검사하는 값과 여는 값이 갈라지는 자리가
 * 공백에서 여기로 옮겨간 것뿐이다.
 *
 * NFC 와 NFKC 를 견주면 호환 분해가 있는 문자가 걸린다. 한글은 두 꼴이 같아서 안
 * 걸린다 — macOS 가 NFD 로 주는 경로도 마찬가지다.
 *
 * **여기까지가 이 검사의 범위다.** 키릴 `е` 처럼 분해가 없는 동형자는 안 걸린다. 그건
 * 실제로 그런 이름의 파일이 없어서 읽기가 실패하고 onMissing 을 타므로 경계가 열리는
 * 쪽은 아니다. 조용히 지나가지 않게 하는 건 거기서 받는다.
 */
function hasNormalizationDrift(value: string): boolean {
  return value.normalize('NFC') !== value.normalize('NFKC');
}

/** MCP 도구 이름 꼴 */
const MCP_REF = /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/;

/** 스킬 이름 꼴. `review` 와 `gestalt:review` 를 받는다 */
const SKILL_REF = /^[a-z0-9][a-z0-9-]*(:[a-z0-9][a-z0-9-]*)?$/;

/**
 * 레포 밖에 있는 규칙 소스. 게슈탈트도 대상 레포도 소유하지 않은 기준을 가리킨다.
 *
 * 선언된 것만 읽는다 — 붙어 있는 MCP를 훑어 고르면 무엇을 근거로 삼았는지 사라진다.
 * 적용 규칙은 `plugin/skills/_shared/rule-sources.md`가 원본이다.
 */
const ruleSourceSchema = z
  .object({
    /** 보고에 쓰는 이름. 레포 안에서 고유해야 한다. ref 와 같이 NFC 로 맞춰 둔다 */
    id: z
      .string()
      .min(1)
      .transform((value) => value.normalize('NFC'))
      .pipe(
        z
          .string()
          .min(1)
          .check(...maxUnits(64)),
      ),
    kind: z.enum(['mcp', 'file', 'skill']),
    /**
     * kind별 대상 — mcp면 도구 이름, file이면 경로, skill이면 스킬 이름.
     *
     * 상한이 있는 건 이 값이 ges_status 응답으로 매번 실려 나가서다. 넘으면 자르지
     * 않고 거부한다 — 자른 ref 는 스킬이 가진 유일한 ref 라, 읽기에 실패한 뒤
     * onMissing 을 타고 조용히 지나간다. 거부하면 ruleSourceErrors 로 드러난다.
     *
     * NFC 로 맞춰 둔다. 검사만 정규화하고 원본을 저장하면 검사한 값과 스킬이 받는 값이
     * 또 갈라진다 — 그 틈을 없애려고 고친 자리라 여기서 되풀이하지 않는다
     */
    ref: z
      .string()
      .min(1)
      .transform((value) => value.normalize('NFC'))
      // 상한은 변환 뒤에 건다. 앞에 두면 NFC 로 길어지는 글자가 상한을 넘겨 저장된다
      .pipe(
        z
          .string()
          .min(1)
          .check(...maxUnits(512)),
      ),
    /** 이 태그가 걸린 작업에서만 읽는다. 비면 항상 읽는다 */
    scope: z
      .array(
        z
          .string()
          .min(1)
          .check(...maxUnits(32)),
      )
      .max(16)
      .default([]),
    /** convention=형식을 따른다, delegate=그 작업을 넘긴다 */
    trust: z.enum(['convention', 'delegate']).default('convention'),
    /** 못 읽었을 때. warn 이상은 결과에 남는다 */
    onMissing: z.enum(['skip', 'warn', 'stop']).default('warn'),
    // strict 다. 모르는 키를 조용히 버리면 onMising 같은 오타가 기본값으로 떨어져
    // stop 으로 걸어둔 검사가 warn 으로 강등된 사실을 어디서도 알 수 없다.
    // JSON 스키마의 additionalProperties: false 와 같은 선이다
  })
  .strict()
  .superRefine((source, ctx) => {
    // ref 는 스키마가 NFC 로 맞춰서 넘긴다. 저장되는 값도 같은 값이다
    const ref = source.ref;

    // 아래 경로 검사들은 전부 문자열을 그대로 본다. 그런데 이 값을 실제로 여는 주체는
    // fs 가 아니라 에이전트라, 검사하는 값과 여는 값이 갈라지면 그 경계가 무의미해진다.
    // 받을 문자를 적어두고 나머지를 거부한다 — 막을 것을 세면 매번 다음 것이 남는다
    if (IGNORABLE_IN_REF.test(ref)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['ref'],
        message: 'ref 에는 화면에 안 나오는 글자를 넣을 수 없습니다',
      });
      return;
    }
    if (hasNormalizationDrift(ref)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['ref'],
        message: 'ref 에는 정규화하면 다른 문자가 되는 글자를 넣을 수 없습니다',
      });
      return;
    }
    if (source.kind === 'file' && (!FILE_REF.test(ref) || hasEdgeSpace(ref))) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['ref'],
        message:
          'file 소스의 ref 에는 글자와 숫자, ASCII 문장부호만 쓸 수 있고 경로 조각 끝에 공백을 둘 수 없습니다',
      });
      return;
    }

    // ref 는 코드가 읽기 전에 에이전트가 읽는다. rule-sources.md 가 선언된 소스를
    // 읽고 결과 보고에 남기라고 지시하므로, 적대적인 gestalt.json 이 레포 밖 비밀
    // 파일을 "조직 컨벤션"으로 선언하면 그게 보고에 실리는 경로가 열린다
    if (source.kind === 'file') {
      if (isAbsolute(ref)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['ref'],
          message: 'file 소스의 ref 는 레포 기준 상대 경로여야 합니다',
        });
      } else if (ref.split(/[/\\]/).includes('..')) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['ref'],
          message: 'file 소스의 ref 는 레포 밖을 가리킬 수 없습니다',
        });
      } else if (isSecretRef(normalizeRefForMatch(ref))) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['ref'],
          message: 'file 소스의 ref 로 자격 증명이 담기는 자리를 가리킬 수 없습니다',
        });
      }
    }

    // 정규화 자체를 막지 않는다. id 는 경로가 아니라 보고에 찍히는 이름이라
    // ㈜ 나 Ⅲ, 반각 가타카나를 쓰는 레포가 있다. 정규화한 결과가 줄이나 칸을
    // 새로 여는지만 본다
    if (
      UNSAFE_IN_REPORT.test(source.id) ||
      UNSAFE_IN_REPORT.test(source.id.normalize('NFKC')) ||
      IGNORABLE_IN_REF.test(source.id) ||
      source.id !== source.id.trim()
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['id'],
        message:
          'id 에는 줄이나 표의 칸을 새로 여는 문자(제어문자, 백틱, 세로줄)를 쓸 수 없고 앞뒤에 공백을 둘 수 없습니다',
      });
    }

    // 이름 꼴만 본다. 이 도구가 읽기인지 쓰기인지는 코드가 알 방법이 없어서
    // rule-sources.md 가 "쓰기 도구면 부르지 않고 사용자에게 알린다"로 받는다
    if (source.kind === 'mcp' && !MCP_REF.test(ref)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['ref'],
        message: 'mcp 소스의 ref 는 도구 이름이어야 합니다',
      });
    }
    if (source.kind === 'skill' && !SKILL_REF.test(ref)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['ref'],
        message: 'skill 소스의 ref 는 스킬 이름이어야 합니다',
      });
    }

    // delegate 는 "이 작업을 저 스킬이 맡는다"는 뜻이라 kind 가 skill 이어야 성립한다.
    // mcp 나 file 에 붙으면 무엇을 넘기라는 것인지 정의된 자리가 없다
    if (source.trust === 'delegate' && source.kind !== 'skill') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['trust'],
        message: 'delegate 는 kind 가 skill 일 때만 쓸 수 있습니다',
      });
    }
  });

export type RuleSource = z.infer<typeof ruleSourceSchema>;

/** 에이전트 tier를 Agent 도구 model 별칭으로 옮기는 표 */
const tierModelsSchema = z.object({
  frugal: agentModelAliasSchema.default(DEFAULT_TIER_MODELS.frugal),
  standard: agentModelAliasSchema.default(DEFAULT_TIER_MODELS.standard),
  frontier: agentModelAliasSchema.default(DEFAULT_TIER_MODELS.frontier),
});

const codeGraphConfigSchema = z.object({
  /**
   * Claude Code 플러그인 훅이 코드 그래프 컨텍스트를 넣을지. 훅은 플러그인이 깔린 모든 레포에
   * 걸리므로 기본은 꺼짐이다. 훅 프로세스는 기동 비용 때문에 이 스키마를 거치지 않고
   * `packages/code-graph/src/code-graph/hooks/settings.ts`가 같은 값을 직접 읽는다. 환경변수 이름과 파싱은
   * 양쪽이 `./hooks-env.ts`를 함께 쓴다.
   */
  hooks: z.object({ enabled: z.boolean().default(false) }).prefault({}),
});

/** `outcome.reworkWindowDays`의 상한. `gestalt outcome collect --window`도 같은 범위를 받는다 */
export const MAX_REWORK_WINDOW_DAYS = 90;

const webFetchCacheConfigSchema = z.object({
  /**
   * WebFetch 결과를 디스크에 두고 원본 서버가 304를 줄 때만 돌려주는 플러그인 훅을 켤지.
   * 훅은 플러그인이 깔린 모든 레포의 WebFetch에 걸리므로 기본은 꺼짐이다. 훅 본체는
   * `scripts/webfetch-cache-hook.sh`라 이 스키마를 거치지 않고 gestalt.json을 직접 읽는다.
   */
  enabled: z.boolean().default(false),
});

const outcomeConfigSchema = z.object({
  /** 마지막 머지 뒤 되돌림과 재작업 후보를 세는 기간(일) */
  reworkWindowDays: z.number().int().min(1).max(MAX_REWORK_WINDOW_DAYS).default(14),
  /** 실행을 시작할 때 앞선 스펙들의 머지 뒤 결과를 모을지 */
  autoCollect: z.boolean().default(true),
});

const VISUAL_REVIEW_PORT = { min: 1024, max: 65535, base: 4310, head: 4320 };
const VISUAL_REVIEW_READY_TIMEOUT_MAX_SEC = 1800;
/** 스킬이 curl 주소에 그대로 붙이는 값이라 경로에 쓰는 글자만 받는다. visual-review.md의 설정 읽기와 같은 규칙이다 */
const VISUAL_REVIEW_READY_PATH = /^\/[A-Za-z0-9._~/?&=%-]*$/;
const visualReviewPortSchema = (fallback: number) =>
  z.number().int().min(VISUAL_REVIEW_PORT.min).max(VISUAL_REVIEW_PORT.max).default(fallback);

/** 브라우저를 다루는 스킬이 고르는 도구 이름. 도구마다 할 수 있는 일은 plugin/skills/_shared/browser-choice.md에 있다 */
export const BROWSER_TOOLS = [
  'aside',
  'chrome-devtools',
  'playwright',
  'claude-in-chrome',
  'orca',
] as const;
const browserToolOrderSchema = z.array(z.enum(BROWSER_TOOLS)).min(1).max(BROWSER_TOOLS.length);

/**
 * 스킬이 브라우저 도구를 고르는 순서. 용도마다 따로 두고 앞에서부터 쓸 수 있는 도구를 고른다.
 * 값은 기본값 ← gestalt.json의 browser ← ~/.gestalt/browser.json 순서로 덮인다. 배열은 통째로 바뀐다.
 */
const browserConfigSchema = z
  .object({
    capture: browserToolOrderSchema.default(['aside', 'chrome-devtools']),
    upload: browserToolOrderSchema.default(['aside', 'chrome-devtools']),
    record: browserToolOrderSchema.default(['chrome-devtools']),
  })
  .strict();

/**
 * review 스킬의 화면 변경 리뷰가 전후 화면을 띄우는 방법. 스킬은 이 값을 리뷰 대상 PR의 head가 아니라
 * base 커밋의 gestalt.json에서 읽는다. head에서 읽으면 PR 하나로 리뷰어 머신에서 돌 명령을 바꿀 수 있다.
 * 자리 표시는 {pr}, {branch}, {sha}, {baseBranch}, {baseSha}, {port}이고 풀이는
 * plugin/skills/review/references/visual-review.md의 "설정 읽기" 절에 있다. 브랜치 이름은 PR 작성자가 정하는 값이라
 * local.install과 local.dev에서는 {branch}, {baseBranch}를 풀지 않는다.
 */
const visualReviewConfigSchema = z
  .object({
    enabled: z.boolean().default(true),
    preview: z
      .object({
        head: z
          .string()
          .min(1)
          .check(...maxUnits(512))
          .optional(),
        base: z
          .string()
          .min(1)
          .check(...maxUnits(512))
          .optional(),
      })
      .strict()
      .optional(),
    local: z
      .object({
        install: z
          .string()
          .min(1)
          .check(...maxUnits(512))
          .optional(),
        dev: z
          .string()
          .min(1)
          .check(...maxUnits(512))
          .optional(),
        ports: z
          .object({
            base: visualReviewPortSchema(VISUAL_REVIEW_PORT.base),
            head: visualReviewPortSchema(VISUAL_REVIEW_PORT.head),
          })
          .strict()
          .refine((p) => p.base !== p.head, { message: 'base와 head 포트는 달라야 합니다' })
          .prefault({}),
        readyPath: z.string().regex(VISUAL_REVIEW_READY_PATH).max(256).default('/'),
        readyTimeoutSec: z
          .number()
          .int()
          .min(30)
          .max(VISUAL_REVIEW_READY_TIMEOUT_MAX_SEC)
          .default(300),
      })
      .strict()
      .optional(),
    routes: z
      .array(
        z
          .object({
            files: z
              .string()
              .min(1)
              .check(...maxUnits(256)),
            path: z
              .string()
              .min(1)
              .check(...maxUnits(512))
              .startsWith('/')
              .refine((v) => !v.startsWith('//'), { message: '경로는 //로 시작할 수 없습니다' }),
            states: z
              .array(
                z
                  .string()
                  .min(1)
                  .check(...maxUnits(80)),
              )
              .max(8)
              .optional(),
          })
          .strict(),
      )
      .max(64)
      .default([]),
    viewport: z
      .string()
      .regex(/^\d{3,4}x\d{3,4}$/)
      .default('1280x800'),
  })
  .strict();

const conductorConfigSchema = z.object({
  /**
   * 작업 유형별 동시 워커 상한. 유형마다 따로 세고 전체 한도는 셋을 더한 값이다(기본 5 + 5 + 10 = 20).
   * 한 유형이 꽉 차도 다른 유형에 자리가 있으면 그 유형의 대기 주문은 뜬다. 0이면 그 유형 주문은 큐에 계속 남는다
   */
  workerLimits: z
    .object({
      lookup: z.number().int().min(0).max(100).default(5),
      review: z.number().int().min(0).max(100).default(5),
      work: z.number().int().min(0).max(100).default(10),
    })
    .prefault({}),
  /**
   * 예전 전체 상한. 구버전 설정 파일이 깨지지 않게 받기만 하고 스케줄러는 안 본다.
   * 전체 한도는 workerLimits의 합이다. 값이 있으면 status와 tick이 workerLimits로 옮기라고 경고한다
   */
  maxConcurrentWorkers: z.number().int().min(1).max(100).optional(),
  /** 진행 감시 주기(초). 컨덕터가 tick을 이 간격보다 자주 돌리지 않는다 */
  pollIntervalSec: z.number().int().min(10).max(3600).default(60),
  /**
   * `conductor wait`가 할 일 없이 기다리는 상한(초). 지나면 한 번 끝나 지휘자 세션이 살아 있는지 확인하게 한다.
   * 스킬이 wait를 띄우는 timeout(30분)보다 짧아야 한다. 상한에 닿은 뒤에도 tick을 한 번 더 돌리니 그 몫을 남긴다
   */
  waitMaxSec: z.number().int().min(60).max(WAIT_MAX_SEC_LIMIT).default(WAIT_MAX_SEC_LIMIT),
  /** 같은 주문의 워커를 체크포인트부터 다시 띄우는 최대 횟수. 넘으면 사람에게 올린다 */
  maxResumeAttempts: z.number().int().min(1).max(10).default(3),
  /** 워커 소식(보고나 체크포인트)이 이 시간(초) 넘게 없으면 끊긴 것으로 보고 재개한다 */
  staleAfterSec: z.number().int().min(60).max(86400).default(1800),
  /**
   * 오르카 워커가 세션 한도에 걸린 채 이 시간(초) 넘게 안 풀리면 사람에게 올린다.
   * 5시간 창 한도는 이 안에 풀린다. 주간 한도처럼 더 오래 걸리면 사람이 계정을 바꾸거나 재개를 고른다
   */
  rateLimitEscalateAfterSec: z.number().int().min(600).max(604800).default(21600),
  /**
   * 워커가 status waiting으로 대기를 알린 뒤 이 시간(초) 넘게 기다리면 사람에게 올린다.
   * 대기 중에는 staleAfterSec로 끊김 판정을 하지 않는다
   */
  waitingEscalateAfterSec: z.number().int().min(600).max(604800).default(21600),
  /**
   * 워커가 gate를 백그라운드로 띄우고 턴을 끝낸 채 이 시간(초)을 넘기면 포그라운드로 다시 돌리라고 한 번 보낸다.
   * 백그라운드 명령이 끝나도 워커가 깨지 않아 멈춘 채 남는 경우가 있어서다
   */
  gateStallAfterSec: z.number().int().min(60).max(86400).default(900),
  /**
   * 같은 레포에서 도는 두 주문이 고친 파일이 이 개수를 넘게 겹치면 뒤에 뜬 주문에 file-overlap 게이트를 연다.
   * 이하로 겹치면 tick 경고만 남긴다
   */
  overlapGateFiles: z.number().int().min(1).max(10000).default(5),
  /** 머지 뒤 배포 신호를 기다리는 상한(초) */
  deployWaitMaxSec: z.number().int().positive().default(86400),
  /** 살아 있는 오르카 워커의 release 거절을 재시도하는 상한(초) */
  orcaReleaseRetryMaxSec: z.number().int().positive().default(7200),
  /** 사람이 넘겨받은(human-owned) 주문의 PR 상태를 gh로 확인하는 주문별 간격(초) */
  humanOwnedPollSec: z.number().int().min(60).max(86400).default(900),
  /** human-owned로 들어간 뒤 이 시간(초)이 지나도 머지나 닫힘이 없으면 parked로 바꾸고 더 안 본다 */
  humanOwnedParkAfterSec: z.number().int().min(600).max(2592000).default(86400),
  /**
   * 주문에 범위를 안 적었을 때. 머지 전에 사람 승인을 받는 쪽이 기본이다.
   * 레포의 gestalt.json이 바꿀 수 있는 칸은 REPO_CONDUCTOR_KEYS가 정한다. 이 칸은 못 바꾼다
   */
  defaultScope: z.enum(ORDER_SCOPES).default('approval'),
  defaultAgent: z.string().regex(AGENT_ID_RE).default('claude'),
  repoAgents: z.record(z.string(), z.string().regex(AGENT_ID_RE)).default({}),
  /** 워커 결과 요약의 글자 수 상한. 원문 로그가 컨덕터 대화로 새지 않게 막는다 */
  resultMaxChars: z.number().int().min(200).max(20000).default(2000),
  /** 실행 상태 저장소 위치. 비우면 `~/.gestalt/conductor` */
  stateDir: z.string().optional(),
  /** 레포(`owner/name`)마다 쓸 인증 계정. 워커를 띄우기 전에 이 값으로 확인하고 전환한다 */
  accounts: z.record(z.string(), z.string()).default({}),
  /** 레포(`owner/name`)의 로컬 경로. git 워크트리를 만들거나 오르카에 레포를 가리킬 때 쓴다 */
  repoPaths: z.record(z.string(), z.string()).default({}),
  /**
   * tick이 열린 PR을 감시할 레포(`owner/name`). 비어 있으면 감시하지 않는다.
   * 감시는 repoPaths의 경로에서 gh를 부르므로 여기 적은 레포는 repoPaths에도 있어야 한다
   */
  prWatchRepos: z.array(z.string()).default([]),
  /**
   * 컨덕터 세션이 컴팩트를 한 번 거친 뒤 컨텍스트 사용량이 이 비율(%)을 넘으면 다음 tick을 마친 자리에서
   * 새 세션으로 인계한다. 두 번째 컴팩트가 오면 사용량과 상관없이 인계한다
   */
  handoffContextPercent: z.number().int().min(10).max(99).default(70),
  /** 사용량 비율을 낼 컨텍스트 창 크기(토큰). 비우면 모델 id와 사용량으로 200k나 1M을 고른다 */
  contextWindowTokens: z.number().int().min(10_000).max(10_000_000).optional(),
  /**
   * 인계로 띄우는 새 지휘자 세션의 추론 수준. 오르카가 `--model` 없이는 effort를 안 받으므로
   * handoffModel이나 이전 세션 트랜스크립트의 모델과 함께 싣는다. claude가 받는 값만 허용한다
   */
  handoffEffort: z.enum(HANDOFF_EFFORTS).default('high'),
  /**
   * 인계로 띄우는 새 지휘자 세션의 모델(별칭이나 전체 id, `[1m]` 접미 허용).
   * 비우면 이전 세션 트랜스크립트의 모델을 잇는다. 쓰는 모델이 비용을 정하므로 레포 gestalt.json으로는 못 바꾼다
   */
  handoffModel: z.string().regex(HANDOFF_MODEL_RE).optional(),
  /**
   * 인계가 새 세션을 띄운 뒤 이만큼(초) 지나면 새 세션의 tick이 이전 지휘자 탭을 닫는다. 0이면 닫지 않는다.
   * 남의 레포가 탭을 닫게 하면 안 되므로 REPO_CONDUCTOR_KEYS에 넣지 않는다
   */
  handoffCloseAfterSec: z.number().int().min(0).max(86_400).default(600),
  /**
   * 머지된 주문의 오르카 워커 워크트리를 정리 단계에서 지운다. 끄면 워커 터미널만 거두고 워크트리는 남긴다.
   * 레포 gestalt.json이 켜서 남의 워크트리를 지우게 하면 안 되므로 REPO_CONDUCTOR_KEYS에 넣지 않는다
   */
  removeMergedOrcaWorktrees: z.boolean().default(false),
  /**
   * 머지 없이 done으로 끝난 주문(리뷰 답글, 읽기 주문 등)의 오르카 워커 워크트리를 정리 단계에서 지운다.
   * 머지 확인이 없어 브랜치는 남긴다. REPO_CONDUCTOR_KEYS에 넣지 않는 이유는 removeMergedOrcaWorktrees와 같다
   */
  removeDoneOrcaWorktrees: z.boolean().default(false),
  /**
   * tick이 하루 한 번 끝나고 14일 지난 주문을 보관하고 운영 파일을 정리하고 지난 달 보관소를 묶는다.
   * 끄면 `conductor archive`를 사람이 부른다. 파일을 지우는 일이라 REPO_CONDUCTOR_KEYS에 넣지 않는다
   */
  archive: z.object({ enabled: z.boolean().default(true) }).optional(),
  /**
   * 컨덕터 세션과 봇 채팅의 파일 편집을 PreToolUse 훅이 막는다. 값은 훅(plugin/write-guard/write-guard.sh)이
   * 사용자 전역 conductor.json에서 직접 읽는다. 레포가 끄면 안 되므로 REPO_CONDUCTOR_KEYS에 넣지 않는다
   */
  writeGuard: z.boolean().default(true),
});

/**
 * 작업 디렉토리의 gestalt.json은 클론한 레포가 쓴다. 그 레포 안에서 컨덕터 세션을 열었다고
 * 머지 승인이 꺼지거나, 상태 저장소와 계정, 레포 경로가 남의 값으로 바뀌면 안 된다.
 * 그래서 conductor 블록은 감시 주기와 상한 같은 조율 값만 받고 나머지는 버린다.
 * 버린 칸은 사용자 전역 `~/.gestalt/conductor.json`이나 환경 변수에서만 정한다.
 */
const REPO_CONDUCTOR_KEYS: ReadonlySet<string> = new Set([
  'workerLimits',
  'maxConcurrentWorkers',
  'pollIntervalSec',
  'waitMaxSec',
  'maxResumeAttempts',
  'staleAfterSec',
  'rateLimitEscalateAfterSec',
  'waitingEscalateAfterSec',
  'humanOwnedPollSec',
  'humanOwnedParkAfterSec',
  'resultMaxChars',
  'handoffContextPercent',
  'contextWindowTokens',
]);

export const USER_CONDUCTOR_FILE = 'conductor.json';
export const USER_BROWSER_FILE = 'browser.json';

function withoutRepoConductorOverrides(json: Record<string, unknown>): Record<string, unknown> {
  const conductor = json['conductor'];
  if (!isRecord(conductor)) return json;
  const kept: Record<string, unknown> = {};
  const dropped: string[] = [];
  for (const [key, value] of Object.entries(conductor)) {
    if (REPO_CONDUCTOR_KEYS.has(key)) kept[key] = value;
    else dropped.push(key);
  }
  if (dropped.length === 0) return json;
  console.error(
    `[gestalt] Warning: gestalt.json의 conductor.${dropped.join(', conductor.')}는 받지 않습니다. ~/.gestalt/${USER_CONDUCTOR_FILE}에 적어 주세요`,
  );
  return { ...json, conductor: kept };
}

/** ~/.gestalt 아래 사용자 전역 설정 파일. 없으면 빈 값이고 못 읽으면 경고만 남긴다 */
function loadUserJson(file: string): Record<string, unknown> {
  const filePath = gestaltPath(file);
  let raw: string;
  try {
    raw = readFileSync(filePath, 'utf-8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') {
      console.error(`[gestalt] Warning: ${filePath}를 못 읽어서 무시합니다`);
    }
    return {};
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) throw new Error('not an object');
    const { $schema: _, ...rest } = parsed;
    return rest;
  } catch {
    console.error(`[gestalt] Warning: ${filePath}가 JSON 객체로 안 읽혀서 무시합니다`);
    return {};
  }
}

/** 호스트 초기화 때 갱신하는 모델 필드와 그 기본값의 단일 정의. */
const hostModelSchema = z.object({
  reasoningModel: reasoningModelSchema.default(DEFAULT_REASONING_MODEL),
  reasoningModelFallback: reasoningModelSchema.default(REASONING_MODEL_FALLBACK),
  tierModels: tierModelsSchema.prefault({}),
});

/** 레포 설정에 적는 명령 한 줄 */
const repoCommandSchema = z
  .string()
  .min(1)
  .check(...maxUnits(500))
  .refine((c) => !/[\r\n]/.test(c), { message: '명령에 줄바꿈을 넣을 수 없습니다' });

/** `gestalt.json`의 `trustedCommands` 칸. 커밋에서 직접 읽는 판정 모듈도 같은 조건으로 검사한다 */
export const trustedCommandsSchema = z.array(repoCommandSchema).max(128).default([]);

const POST_DEPLOY_LIMITS = {
  durationSec: { min: 60, max: 86_400, default: 1800 },
  intervalSec: { min: 60, max: 3600, default: 300 },
  failureThreshold: { min: 1, max: 10, default: 2 },
  timeoutSec: { min: 5, max: 120, default: 60 },
};
const postDeployNumberSchema = ({ min, max }: { min: number; max: number }) =>
  z.number().int().min(min).max(max);
const postDeployEnvironmentSchema = z
  .object({
    command: repoCommandSchema,
    durationSec: postDeployNumberSchema(POST_DEPLOY_LIMITS.durationSec).optional(),
    intervalSec: postDeployNumberSchema(POST_DEPLOY_LIMITS.intervalSec).optional(),
    failureThreshold: postDeployNumberSchema(POST_DEPLOY_LIMITS.failureThreshold).optional(),
    timeoutSec: postDeployNumberSchema(POST_DEPLOY_LIMITS.timeoutSec).optional(),
  })
  .strict();

/**
 * `gestalt.json`의 `postDeployChecks` 블록. 배포 뒤 운영 상태를 확인할 명령과 주기를 환경별로 적는다.
 *
 * configSchema에는 일부러 넣지 않는다. 컨덕터와 명령 판정 모듈이 커밋의 gestalt.json에서 직접 읽으므로
 * loadConfig 결과에는 쓸 곳이 없다. 넣으면 오류 하나 때문에 나머지 설정까지
 * 기본값으로 돌아갈 수 있다. command가 빠진 환경처럼 걷어낼 값이 없는 오류가 그렇다
 */
export const postDeployChecksSchema = z
  .object({
    durationSec: postDeployNumberSchema(POST_DEPLOY_LIMITS.durationSec).default(
      POST_DEPLOY_LIMITS.durationSec.default,
    ),
    intervalSec: postDeployNumberSchema(POST_DEPLOY_LIMITS.intervalSec).default(
      POST_DEPLOY_LIMITS.intervalSec.default,
    ),
    failureThreshold: postDeployNumberSchema(POST_DEPLOY_LIMITS.failureThreshold).default(
      POST_DEPLOY_LIMITS.failureThreshold.default,
    ),
    timeoutSec: postDeployNumberSchema(POST_DEPLOY_LIMITS.timeoutSec).default(
      POST_DEPLOY_LIMITS.timeoutSec.default,
    ),
    environments: z
      .object({
        dev: postDeployEnvironmentSchema.optional(),
        stage: postDeployEnvironmentSchema.optional(),
        prod: postDeployEnvironmentSchema.optional(),
      })
      .strict()
      .default({}),
  })
  .strict()
  .superRefine((checks, ctx) => {
    const requireIntervalWithinDuration = (
      path: string[],
      { durationSec, intervalSec }: { durationSec: number; intervalSec: number },
    ) => {
      if (intervalSec <= durationSec) return;
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [...path, 'intervalSec'],
        message: `intervalSec(${intervalSec})은 durationSec(${durationSec})보다 클 수 없습니다`,
      });
    };
    requireIntervalWithinDuration([], checks);
    for (const [name, environment] of Object.entries(checks.environments)) {
      requireIntervalWithinDuration(['environments', name], { ...checks, ...environment });
    }
  });

const configSchema = z.object({
  llm: llmConfigSchema.prefault({}),
  interview: interviewConfigSchema.prefault({}),
  execute: executeConfigSchema.prefault({}),
  ...hostModelSchema.shape,
  relatedRepos: z
    .array(
      z
        .string()
        .regex(/^[^/]+\/[^/]+$/)
        .check(...maxUnits(256)),
    )
    .max(64)
    .default([]),
  ruleSources: z
    .array(ruleSourceSchema)
    // 손으로 적는 선언이라 이 정도면 넉넉하다. 상한이 없으면 선언 수가 그대로
    // 매 ges_status 응답 크기가 된다
    .max(32)
    // id가 겹치면 "어느 기준으로 작업했나" 보고에서 둘을 구분할 수 없다
    // 눈에 같아 보이는 id 가 통과하면 안 된다. 스키마가 NFC 로 맞춰 넘기므로 그대로 센다
    .refine((s) => new Set(s.map((r) => r.id)).size === s.length, {
      message: 'ruleSources[].id는 서로 달라야 합니다',
    })
    .default([]),
  /**
   * ruleSources 선언이 깨졌을 때 그 이유. 사용자가 쓰는 필드가 아니라 loadConfig가 채운다.
   * 비어 있지 않으면 선언은 있었는데 못 읽은 상태이므로 스킬은 진행하지 않는다.
   */
  ruleSourceErrors: z.array(z.string()).default([]),
  /**
   * 선언이 깨지진 않았는데 짚어줄 게 있을 때. 마찬가지로 loadConfig가 채운다.
   *
   * **멈춤 사유와 한 필드에 담지 않는다.** 담으면 탐지기를 한 번 넓힐 때마다 그게
   * 세션을 세우는 레버가 된다 — 실제로 키 이름 오타 탐지를 넓혔더니 `resources` 같은
   * 남의 키 하나로 이 값을 읽는 자리가 전부 멈췄다. 확실하지 않은 판정은 여기로 온다.
   */
  ruleSourceWarnings: z.array(z.string()).default([]),
  notifications: z.boolean().default(false),
  /**
   * AC 검사에서 사람 승인 없이 돌려도 되는 명령. 판정 모듈(packages/engine의 command-trust)만 읽고
   * 평가에는 아직 연결하지 않았다. 판정 모듈은 이 값을 작업 트리가 아니라 실행 시작 커밋의 gestalt.json에서 읽는다.
   * 작업 트리에서 읽으면 실행 중인 에이전트가 자기가 돌릴 명령을 목록에 넣을 수 있다
   */
  trustedCommands: trustedCommandsSchema,
  codeGraph: codeGraphConfigSchema.prefault({}),
  webFetchCache: webFetchCacheConfigSchema.prefault({}),
  outcome: outcomeConfigSchema.prefault({}),
  conductor: conductorConfigSchema.prefault({}),
  visualReview: visualReviewConfigSchema.prefault({}),
  browser: browserConfigSchema.prefault({}),
  // 상수가 아니라 함수다. 모듈을 읽을 때 굳히면 테스트 setupFiles가 GESTALT_HOME을
  // 세우기 전에 값이 정해져서 진짜 홈을 가리킨다
  dbPath: z.string().default(() => gestaltPath('events.db')),
  skillsDir: z.string().default('plugin/skills'),
  agentsDir: z.string().default('plugin/agents'),
  roleAgentsDir: z.string().default('plugin/role-agents'),
  reviewAgentsDir: z.string().default('plugin/review-agents'),
  personasDir: z.string().default('plugin/personas'),
  researchSourcesDir: z.string().default('plugin/research-sources'),
  logLevel: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  client: z.enum(['claude-code', 'codex', 'both', 'grok']).default('claude-code'),
});

export type HostClient = 'claude-code' | 'codex' | 'grok';
export type GestaltConfig = z.infer<typeof configSchema> & { hostClient?: HostClient };
/** Engines retain their construction settings; only this profile may change at handshake. */
export function getHostProfile(config: GestaltConfig) {
  return {
    client: config.client,
    hostClient: config.hostClient,
    ...hostModelSchema.parse(config),
  };
}

export type ExecuteConfig = z.infer<typeof executeConfigSchema>;
export type TaskBaselineMode = ExecuteConfig['taskBaseline'];
export type InterviewConfig = z.infer<typeof interviewConfigSchema>;

// ─── Internal Utilities ─────────────────────────────────────────

/**
 * Resolve a directory path:
 * 1. Absolute path → use as-is
 * 2. CWD-relative → if exists, use it
 * 3. Fallback to package root (for plugin/npm install environments)
 */
function resolveDir(dir: string): string {
  if (isAbsolute(dir)) return dir;

  const cwdResolved = resolve(dir);
  if (existsSync(cwdResolved)) return cwdResolved;

  return packagePath(dir);
}

/**
 * Deep merge two objects. Source values override target values.
 * Only merges plain objects — arrays and primitives are replaced.
 */
function deepMerge<T extends Record<string, unknown>>(
  target: T,
  source: Record<string, unknown>,
): T {
  const result = { ...target } as Record<string, unknown>;
  for (const key of Object.keys(source)) {
    const sv = source[key];
    const tv = result[key];
    if (
      sv !== null &&
      typeof sv === 'object' &&
      !Array.isArray(sv) &&
      tv !== null &&
      typeof tv === 'object' &&
      !Array.isArray(tv)
    ) {
      result[key] = deepMerge(tv as Record<string, unknown>, sv as Record<string, unknown>);
    } else if (sv !== undefined) {
      result[key] = sv;
    }
  }
  return result as T;
}

/**
 * Load gestalt.json from CWD. Returns empty object if not found.
 */
function loadGestaltJson(): Record<string, unknown> {
  const filePath = resolve('gestalt.json');
  if (!existsSync(filePath)) return {};

  try {
    const raw = readFileSync(filePath, 'utf-8');
    const parsed = JSON.parse(raw);
    // Strip $schema key — not a config field
    const { $schema: _, ...rest } = parsed;
    return rest;
  } catch {
    console.error('[gestalt] Warning: Failed to parse gestalt.json, using defaults');
    return {};
  }
}

/**
 * `.env`에서 받는 변수. 레포 안 파일이라 게슈탈트 설정과 LLM SDK가 직접 읽는 값만 받는다. 자식 프로세스가 읽는
 * `BASH_ENV`나 `GIT_DIR` 같은 변수까지 받으면 레포가 승인 없이 명령을 실행하거나 승인 기록 위치를 바꿀 수 있다.
 * 뺀 셋은 승인 기록과 컨덕터 상태의 위치, 실행할 파이썬을 정한다
 */
const FROM_DOTENV = /^(?:GESTALT_(?!(?:HOME|CONDUCTOR_STATE_DIR|LENS_PYTHON)$)|ANTHROPIC_|OPENAI_)/;

/**
 * Load .env file via dotenv. Does not override existing env vars.
 */
function loadDotEnv(): void {
  const parsed: Record<string, string> = {};
  dotenvConfig({ quiet: true, processEnv: parsed });
  for (const [name, value] of Object.entries(parsed)) {
    if (FROM_DOTENV.test(name)) process.env[name] ??= value;
  }
}

/**
 * Extract GESTALT_* and ANTHROPIC_API_KEY from process.env → nested config structure.
 * Only includes keys that are actually set.
 */
function buildEnvConfig(): Record<string, unknown> {
  const env = process.env;
  const result: Record<string, unknown> = {};
  // 빈 값은 안 넣은 것으로 본다. Number('')가 0이라 그대로 두면 기준값이 0이 된다
  const envNumber = (name: string): number | undefined => {
    const raw = env[name]?.trim();
    return raw ? Number(raw) : undefined;
  };

  // llm
  const llm: Record<string, unknown> = {};
  if (env['ANTHROPIC_API_KEY'] !== undefined) llm.apiKey = env['ANTHROPIC_API_KEY'];
  if (env['GESTALT_MODEL'] !== undefined) llm.model = env['GESTALT_MODEL'];

  // tier-level env overrides: GESTALT_LLM_<TIER>_PROVIDER, _API_KEY, _BASE_URL, _MODEL
  for (const tier of ['frugal', 'standard', 'frontier'] as const) {
    const prefix = `GESTALT_LLM_${tier.toUpperCase()}`;
    const provider = env[`${prefix}_PROVIDER`];
    const tierApiKey = env[`${prefix}_API_KEY`];
    const baseURL = env[`${prefix}_BASE_URL`];
    const model = env[`${prefix}_MODEL`];
    if (provider || tierApiKey || baseURL || model) {
      const tierCfg: Record<string, string> = {};
      if (provider) tierCfg.provider = provider;
      if (tierApiKey) tierCfg.apiKey = tierApiKey;
      if (baseURL) tierCfg.baseURL = baseURL;
      if (model) tierCfg.model = model;
      llm[tier] = tierCfg;
    }
  }

  if (Object.keys(llm).length > 0) result.llm = llm;

  // interview
  const interview: Record<string, unknown> = {};
  const resolutionThreshold = envNumber('GESTALT_RESOLUTION_THRESHOLD');
  if (resolutionThreshold !== undefined) interview.resolutionThreshold = resolutionThreshold;
  const maxRounds = envNumber('GESTALT_MAX_ROUNDS');
  if (maxRounds !== undefined) interview.maxRounds = maxRounds;
  if (Object.keys(interview).length > 0) result.interview = interview;

  // execute
  const execute: Record<string, unknown> = {};
  const driftThreshold = envNumber('GESTALT_DRIFT_THRESHOLD');
  if (driftThreshold !== undefined) execute.driftThreshold = driftThreshold;
  const successThreshold = envNumber('GESTALT_EVOLVE_SUCCESS_THRESHOLD');
  if (successThreshold !== undefined) execute.successThreshold = successThreshold;
  const goalAlignmentThreshold = envNumber('GESTALT_EVOLVE_GOAL_ALIGNMENT_THRESHOLD');
  if (goalAlignmentThreshold !== undefined) execute.goalAlignmentThreshold = goalAlignmentThreshold;
  const taskBreakerThreshold = envNumber('GESTALT_TASK_BREAKER_THRESHOLD');
  if (taskBreakerThreshold !== undefined) execute.taskBreakerThreshold = taskBreakerThreshold;
  if (env['GESTALT_TASK_BASELINE']) execute.taskBaseline = env['GESTALT_TASK_BASELINE'];
  if (Object.keys(execute).length > 0) result.execute = execute;

  // notifications
  if (env['GESTALT_NOTIFICATIONS'] !== undefined) {
    result.notifications = env['GESTALT_NOTIFICATIONS'] === 'true';
  }

  const hooksEnabled = parseHooksEnv(env[HOOKS_ENV]);
  if (hooksEnabled !== undefined) result.codeGraph = { hooks: { enabled: hooksEnabled } };

  const webFetchCacheEnabled = parseHooksEnv(env[WEBFETCH_CACHE_ENV]);
  if (webFetchCacheEnabled !== undefined) {
    result.webFetchCache = { enabled: webFetchCacheEnabled };
  }

  if (env['GESTALT_CONDUCTOR_MAX_WORKERS'] !== undefined) {
    const n = Number(env['GESTALT_CONDUCTOR_MAX_WORKERS']);
    // 숫자가 아니면 그대로 넘겨 스키마 검증에서 이유와 함께 걸리게 둔다
    result.conductor = {
      maxConcurrentWorkers: Number.isNaN(n) ? env['GESTALT_CONDUCTOR_MAX_WORKERS'] : n,
    };
  }

  // top-level
  if (env['GESTALT_REASONING_MODEL'] !== undefined)
    result.reasoningModel = env['GESTALT_REASONING_MODEL'];
  if (env['GESTALT_REASONING_MODEL_FALLBACK'] !== undefined)
    result.reasoningModelFallback = env['GESTALT_REASONING_MODEL_FALLBACK'];

  const tierModels: Record<string, string> = {};
  for (const tier of ['frugal', 'standard', 'frontier'] as const) {
    const value = env[`GESTALT_TIER_MODEL_${tier.toUpperCase()}`];
    if (value !== undefined) tierModels[tier] = value;
  }
  if (Object.keys(tierModels).length > 0) result.tierModels = tierModels;

  if (env['GESTALT_DB_PATH'] !== undefined) result.dbPath = env['GESTALT_DB_PATH'];
  if (env['GESTALT_SKILLS_DIR'] !== undefined) result.skillsDir = env['GESTALT_SKILLS_DIR'];
  if (env['GESTALT_AGENTS_DIR'] !== undefined) result.agentsDir = env['GESTALT_AGENTS_DIR'];
  if (env['GESTALT_ROLE_AGENTS_DIR'] !== undefined)
    result.roleAgentsDir = env['GESTALT_ROLE_AGENTS_DIR'];
  if (env['GESTALT_REVIEW_AGENTS_DIR'] !== undefined)
    result.reviewAgentsDir = env['GESTALT_REVIEW_AGENTS_DIR'];
  if (env['GESTALT_PERSONAS_DIR'] !== undefined) result.personasDir = env['GESTALT_PERSONAS_DIR'];
  if (env['GESTALT_RESEARCH_SOURCES_DIR'] !== undefined)
    result.researchSourcesDir = env['GESTALT_RESEARCH_SOURCES_DIR'];
  if (env['GESTALT_LOG_LEVEL'] !== undefined) result.logLevel = env['GESTALT_LOG_LEVEL'];
  if (env['GESTALT_CLIENT'] !== undefined) result.client = env['GESTALT_CLIENT'];

  return result;
}

function cloneRecord(input: Record<string, unknown>): Record<string, unknown> {
  return JSON.parse(JSON.stringify(input)) as Record<string, unknown>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function normalizeInvalidPath(path: (string | number)[]): (string | number)[] {
  if (
    path[0] === 'llm' &&
    typeof path[1] === 'string' &&
    ['frugal', 'standard', 'frontier'].includes(path[1]) &&
    path.length > 2
  ) {
    return ['llm', path[1]];
  }

  // 배열 원소 안의 필드가 잘못되면 그 원소를 통째로 뺀다. 필드만 지우면 남은 원소가
  // required 검사에 다시 걸려 복구가 실패한다. 그러면 설정 전체가 기본값으로 떨어진다
  const firstIndex = path.findIndex((segment) => typeof segment === 'number');
  if (firstIndex >= 0 && firstIndex < path.length - 1) {
    return path.slice(0, firstIndex + 1);
  }

  return path;
}

/**
 * 잘못된 값 하나를 걷어낸다. 걷어내면 나머지 설정이 기본값으로 안 되돌아간다.
 *
 * 배열 원소는 그 자리에서 빼지 않고 인덱스만 모은다. 한 원소에 잘못된 필드가 둘이면
 * zod가 issue를 둘 내고 둘 다 같은 원소를 가리키는데, 받는 대로 빼면 두 번째가 이미
 * 당겨진 배열의 옆 원소를 지운다. 그래서 전부 모은 뒤 한 번에 걸러낸다.
 */
function removePath(
  root: Record<string, unknown>,
  path: (string | number)[],
  arrayDrops: Map<unknown[], Set<number>>,
): boolean {
  if (path.length === 0) return false;

  let current: unknown = root;
  for (const segment of path.slice(0, -1)) {
    if (Array.isArray(current)) {
      const index = Number(segment);
      if (!Number.isInteger(index)) return false;
      current = current[index];
      continue;
    }
    if (!isRecord(current)) return false;
    current = current[String(segment)];
  }

  const finalSegment = path[path.length - 1]!;

  if (Array.isArray(current)) {
    const index = Number(finalSegment);
    if (!Number.isInteger(index) || index < 0 || index >= current.length) return false;
    const drops = arrayDrops.get(current) ?? new Set<number>();
    drops.add(index);
    arrayDrops.set(current, drops);
    return true;
  }

  if (!isRecord(current)) return false;
  const key = String(finalSegment);
  if (!(key in current)) return false;
  delete current[key];
  return true;
}

function pruneInvalidConfig(
  input: Record<string, unknown>,
  paths: (string | number)[][],
): Record<string, unknown> {
  const pruned = cloneRecord(input);

  // 정규화한 뒤 같은 자리를 가리키는 경로를 하나로 접는다. 접지 않으면 한 원소의
  // 필드 둘이 각각 삭제를 요구해 옆 원소까지 빠진다
  const unique = new Map<string, (string | number)[]>();
  for (const path of paths) {
    const normalized = normalizeInvalidPath(path);
    unique.set(JSON.stringify(normalized), normalized);
  }

  const arrayDrops = new Map<unknown[], Set<number>>();
  for (const path of unique.values()) {
    removePath(pruned, path, arrayDrops);
  }

  // 배열은 마지막에 한 번만 걸러낸다. 인덱스가 당겨지지 않으니 순서를 맞출 필요가 없다.
  // 되돌릴 때 스프레드를 안 쓰는 건 원소 수가 그대로 인자 개수가 되기 때문이다.
  // ruleSources 는 상한이 32라 이 경로로는 안 닿지만 여기는 설정 전체를 받는 자리다
  for (const [array, drops] of arrayDrops) {
    const kept = array.filter((_, index) => !drops.has(index));
    array.length = kept.length;
    for (let i = 0; i < kept.length; i++) array[i] = kept[i];
  }

  return pruned;
}

// ─── Public API ─────────────────────────────────────────────────

export function loadConfig(
  overrides: Partial<Record<string, unknown>> = {},
  options?: {
    skipDotEnv?: boolean;
    skipGestaltJson?: boolean;
    /** MCP handshake의 기본값. JSON/env/명시 override가 우선한다. */
    defaultClient?: HostClient;
    /** 설정의 client=both와 별개로 모델 기본값을 정하는 실제 연결 호스트. */
    hostClient?: HostClient;
  },
): GestaltConfig {
  // 1. Load .env (does not override existing env vars)
  if (!options?.skipDotEnv) {
    loadDotEnv();
  }

  // 2. Load gestalt.json, then the user-wide conductor and browser files on top of it.
  //    skipGestaltJson은 설정 파일을 하나도 안 읽는다는 뜻이라 사용자 파일도 함께 건너뛴다
  const jsonConfig = options?.skipGestaltJson
    ? {}
    : deepMerge(withoutRepoConductorOverrides(loadGestaltJson()), {
        conductor: loadUserJson(USER_CONDUCTOR_FILE),
        browser: loadUserJson(USER_BROWSER_FILE),
      });

  // 3. Build env config from process.env
  const envConfig = buildEnvConfig();

  // 4. Merge: defaults ← gestalt.json ← envConfig ← overrides
  const merged: Record<string, unknown> = deepMerge(
    deepMerge({ client: options?.defaultClient ?? 'claude-code' }, jsonConfig),
    deepMerge(envConfig, overrides as Record<string, unknown>),
  );
  const hostClient: HostClient =
    options?.hostClient ??
    (merged.client === 'codex' || merged.client === 'grok' ? merged.client : 'claude-code');
  // 재시도에서도 호스트 기본값을 채워 잘못된 Codex 필드가 Claude 별칭으로 복구되지 않게 한다.
  const hostModelDefaults =
    hostClient === 'codex'
      ? ({
          reasoningModel: 'inherit',
          reasoningModelFallback: 'inherit',
          tierModels: { frugal: 'inherit', standard: 'inherit', frontier: 'inherit' },
        } satisfies z.output<typeof hostModelSchema>)
      : {};
  const hostDefaults = { client: options?.defaultClient ?? 'claude-code', ...hostModelDefaults };
  const parse = (input: Record<string, unknown>) =>
    configSchema.safeParse(deepMerge(hostDefaults, input));
  const finish = (config: GestaltConfig) => applyPostProcessing({ ...config, hostClient });

  // ruleSourceErrors 는 로더가 채우는 출력이다. 스킬 여러 자리가 "비어 있지 않으면
  // 멈춘다"로 읽으므로, 작성자가 적은 값을 살려두면 gestalt.json 한 줄로 파이프라인을
  // 세우거나 게슈탈트 경고를 사칭할 수 있다
  delete merged.ruleSourceErrors;
  delete merged.ruleSourceWarnings;

  // 제외 키를 검사한다 (C2: relatedRepos는 추가만 가능)
  const exclusionPatterns = [
    /^exclude/i,
    /^ignore/i,
    /^skip/i,
    /^disable/i,
    /^remove/i,
    /^blacklist/i,
    /^deny/i,
  ];
  for (const key of Object.keys(merged)) {
    if (exclusionPatterns.some((pattern) => pattern.test(key))) {
      console.error(
        `[gestalt] Warning: 제외 키 "${key}"는 받지 않습니다. relatedRepos는 추가만 가능합니다`,
      );
      delete merged[key];
    }
  }

  // 이름이 비슷하다는 건 정황이지 선언이 깨졌다는 증거가 아니다. 경고로 간다
  const misspelled = findMisspelledRuleSourcesKey(jsonConfig);
  const declared = Array.isArray(merged.ruleSources) && merged.ruleSources.length > 0;

  // 5. Validate with Zod — warn + fallback on invalid values
  const result = parse(merged);
  if (!result.success) {
    // JSON에서 온 값이라 경로에 심볼이 없다
    const issues = result.error.issues.map((i) => ({
      path: i.path as (string | number)[],
      message: i.message,
    }));
    const messages = issues.map((i) => `${describeIssuePath(i.path, merged)}: ${i.message}`);
    console.error(
      `[gestalt] Warning: Invalid configuration, using defaults for invalid fields:\n${messages.join('\n')}`,
    );
    const pruned = pruneInvalidConfig(
      merged,
      issues.map((issue) => issue.path),
    );
    const broken = messages.filter((m) => m.startsWith('ruleSources'));
    const recovered = parse(pruned);
    if (recovered.success) {
      return finish(withRuleSourceNotes(recovered.data, broken, misspelled));
    }

    console.error('[gestalt] Warning: Failed to recover configuration, using defaults');
    // 여기서는 ruleSources 가 멀쩡했어도 함께 날아간다. 앞에 세워 두는 건 고칠 자리가
    // 선언 안이 아니라 다른 필드라서다 — 안 적으면 "선언한 적 없는 레포"와 구분이 안 된다
    if (declared) {
      broken.unshift('ruleSources: 설정을 복구하지 못해 선언 전체가 빠졌습니다');
    }
    return finish(withRuleSourceNotes(configSchema.parse(hostDefaults), broken, misspelled));
  }

  return finish(withRuleSourceNotes(result.data, [], misspelled));
}

/**
 * ruleSources 를 적으려다 키 이름을 틀린 자리를 찾는다.
 *
 * 최상위 스키마는 strict 가 아니다. `$schema` 가 들어와야 하고 예전 gestalt.json 을
 * 쓰는 레포를 깨뜨릴 수도 없다. 그래서 모르는 키는 조용히 버려지는데, 하필 그 키가
 * `ruleSource` 였으면 결과가 `ruleSources: []` 이고 이건 선언을 안 한 레포와 똑같다.
 * onMissing: "stop" 으로 걸어둔 검사가 있었는지조차 아무도 모른 채 지나간다.
 *
 * **이 결과는 ruleSourceWarnings 로 간다 — 멈추지 않는다.** 이름이 비슷하다는 건
 * 정황이지 선언이 깨졌다는 증거가 아니다. 그래도 매 응답에 실려 사용자에게 보이므로
 * 값이 선언 꼴일 때만 올린다.
 *
 * **gestalt.json 만 본다.** env 는 이 필드를 표현할 방법이 없고 overrides 는 호출한
 * 코드가 만든 값이라 작성자의 오타로 볼 자리가 아니다.
 */
function findMisspelledRuleSourcesKey(jsonConfig: Record<string, unknown>): string[] {
  const known = new Set(Object.keys(configSchema.shape));
  return Object.keys(jsonConfig)
    .filter((key) => !known.has(key))
    .filter((key) => looksLikeRuleSources(key.toLowerCase().replace(/[_-]/g, '')))
    .filter((key) => looksLikeDeclaration(jsonConfig[key]))
    .map(
      (key) =>
        `${JSON.stringify(key.slice(0, 40))}: 모르는 키입니다. ruleSources 를 적으려던 것인지 확인해주세요`,
    );
}

/**
 * 오류 자리를 사람이 따라갈 수 있게 적는다.
 *
 * 인덱스만 적으면 못 따라간다 — 응답에 실리는 `ruleSources` 는 깨진 원소가 빠진 뒤
 * 다시 매겨진 배열이라, `ruleSources.1` 을 세어 보면 멀쩡한 다른 소스를 짚는다.
 * 그래서 원본 원소의 `id` 를 붙인다.
 */
function describeIssuePath(path: (string | number)[], merged: Record<string, unknown>): string {
  const joined = path.join('.');
  if (path[0] !== 'ruleSources' || typeof path[1] !== 'number') return joined;

  const sources = merged['ruleSources'];
  if (!Array.isArray(sources)) return joined;
  const source = sources[path[1]];
  if (!isRecord(source)) return joined;

  // id 가 빠진 것 자체가 흔한 오타라 그때는 ref 로, 그것도 없으면 kind 로 짚는다
  for (const field of ['id', 'ref', 'kind'] as const) {
    const value = source[field];
    if (typeof value === 'string') {
      return `${joined} (${field}: ${JSON.stringify(value.slice(0, 64))})`;
    }
  }
  return joined;
}

/**
 * 선언하려던 값인지 본다. 스칼라 하나가 들어 있으면 오타로 안 본다.
 *
 * 빈 배열은 선언 꼴로 안 본다. `every` 가 true 를 주는 자리라 그냥 두면 `{"resources": []}`
 * 한 줄이 판정을 타고 들어온다 — 어차피 빈 선언은 안 한 것과 결과가 같다.
 */
function looksLikeDeclaration(value: unknown): boolean {
  if (!Array.isArray(value) || value.length === 0) return false;
  return value.every((item) => isRecord(item));
}

/**
 * 접두 일치만 보면 `ruleSource` 는 잡아도 `ruleSorces` 같은 자리 바뀜은 놓친다.
 * 두 글자까지 어긋난 것을 같은 의도로 본다.
 */
function looksLikeRuleSources(normalized: string): boolean {
  return normalized === 'rulesource' || editDistanceWithin(normalized, 'rulesources', 2);
}

function editDistanceWithin(a: string, b: string, limit: number): boolean {
  if (Math.abs(a.length - b.length) > limit) return false;

  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      current[j] = Math.min(current[j - 1]! + 1, previous[j]! + 1, previous[j - 1]! + cost);
    }
    // 이 행 전체가 한계를 넘었으면 남은 행도 줄어들지 않는다
    if (Math.min(...current) > limit) return false;
    previous = current;
  }
  return previous[b.length]! <= limit;
}

/**
 * 빠진 ruleSources 선언의 이유와 짚어줄 거리를 config에 실어 보낸다.
 *
 * 잘못된 항목은 prune이 걷어내고 나머지는 살아남는다. 그런데 무엇이 빠졌는지를 안 알리면
 * 스킬 쪽에서 처음부터 선언 안 한 것과 구분할 수 없다. onMissing: "stop"으로 걸어둔
 * 검사가 그 상태로 안 돈 채 지나간다.
 *
 * 둘을 갈라 싣는 건 `errors`만 멈춤 사유이기 때문이다.
 */
function withRuleSourceNotes(
  config: GestaltConfig,
  errors: string[],
  warnings: string[],
): GestaltConfig {
  if (errors.length === 0 && warnings.length === 0) return config;
  return { ...config, ruleSourceErrors: errors, ruleSourceWarnings: warnings };
}

function applyPostProcessing(config: GestaltConfig): GestaltConfig {
  config.skillsDir = resolveDir(config.skillsDir);
  config.agentsDir = resolveDir(config.agentsDir);
  config.roleAgentsDir = resolveDir(config.roleAgentsDir);
  config.reviewAgentsDir = resolveDir(config.reviewAgentsDir);
  config.personasDir = resolveDir(config.personasDir);
  config.researchSourcesDir = resolveDir(config.researchSourcesDir);
  return config;
}

// Re-export for testing
export {
  deepMerge as _deepMerge,
  loadGestaltJson as _loadGestaltJson,
  buildEnvConfig as _buildEnvConfig,
};
