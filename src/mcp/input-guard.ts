/**
 * MCP 도구 입력 검증을 부르는 쪽이 고칠 수 있는 형태로 돌려주는 자리.
 *
 * MCP SDK는 도구를 부르기 전에 등록된 zod 스키마로 인자를 검증한다. 실패하면
 * 첫 이슈의 message 한 줄만 뽑아 `Invalid arguments for tool ...`로 던진다. 우리
 * 핸들러는 그 전에 못 끼어든다. 그래서 고칠 수 있는 자리는 스키마 자체다.
 *
 * 심는 방어는 이렇다.
 * - 객체나 배열을 기대하는 파라미터에 문자열이 오면 `JSON.parse`를 먼저 시도한다.
 *   호스트가 JSON 문자열을 못 풀고 원본을 그대로 넘기는 일이 있는데, 그때 나오는
 *   `Expected object, received string`은 진짜 원인(문자열이 깨졌다)을 덮어버린다.
 * - 파싱이 실패하면 파서의 원본 에러와 깨진 지점 주변을 함께 싣는다. 수만 자짜리
 *   페이로드에서 위치 숫자만으론 어디가 깨졌는지 못 찾는다.
 * - 타입이 어긋나면 실제로 받은 값의 샘플과 경로를 메시지에 붙인다. SDK가 첫 이슈
 *   message만 꺼내가므로 경로까지 message 안에 넣어야 살아남는다.
 *
 * **JSON 문자열 관용은 도구 파라미터(최상위 키)에만 걸린다.** `guardShape`가 shape의
 * 키만 돌기 때문이다. `reviewConsensus`는 문자열로 보내도 풀리지만 그 안의
 * `mergedIssues`를 문자열로 보내면 여전히 타입 에러로 떨어진다 — 대신 경로와 받은
 * 값이 붙어 원인은 읽힌다. 중첩까지 넓히려면 배열 요소 스키마를 재구성해야 하는데,
 * 실제로 문자열이 오는 자리는 최상위 파라미터라 거기까지 가지 않았다.
 *
 * **이 파일은 zod 4 내부 구조(`_zod.def`)에 기댄다.** 라이브러리를 만드는 쪽에 열어 둔
 * 구조지만 여기서는 읽기만 하지 않고 `error` 칸에 값을 심는다. 업그레이드하면 깨질 수
 * 있는데 그때 예외 없이 조용히 안 걸린다 — 에러 메시지만 예전으로 돌아가고 아무도 모른다.
 * 그래서 `tests/unit/mcp/input-guard.test.ts`가 컨테이너 종류마다 잎을 심어 순회가 그 잎에
 * 닿는지 본다. zod 버전을 올리면 그 테스트를 반드시 다시 돌린다.
 */
import { z } from 'zod';
import { redactSecrets } from '#core/utils/redact-secrets.js';
import { errorMessage } from '#core/core/errors.js';
import { legacyIssueMessage, typeMismatch } from '#core/utils/zod-messages.js';

type Kind = z.core.$ZodTypeDef['type'];

/** 깨진 지점 앞뒤로 보여줄 글자 수. */
const SNIPPET_RADIUS = 40;
/** 에러 메시지에 실을 값 샘플의 최대 길이. */
const SAMPLE_LIMIT = 120;
// 한 줄 메시지에 실을 샘플이라 깊이 2와 앞 몇 개면 어느 필드가 틀렸는지는 읽힌다.
// 더 들어가도 어차피 SAMPLE_LIMIT 에서 잘린다.
const SAMPLE_DEPTH = 2;
const SAMPLE_ARRAY_ITEMS = 5;
const SAMPLE_OBJECT_KEYS = 10;

/**
 * 이보다 긴 문자열은 파싱을 안 해보고 거절한다.
 *
 * Node는 싱글 스레드라 거대한 문자열 하나의 `JSON.parse`가 이벤트 루프를 붙잡으면
 * 같은 서버의 다른 세션 요청까지 멈춘다. 파싱에 실패하는 자리가 아니라 파싱 자체를
 * 안 하는 자리다.
 */
const MAX_JSON_STRING_LENGTH = 1_000_000;

/** 문자열 대신 구조를 기대하는 스키마 — 여기에만 JSON 문자열을 허용한다. */
const STRUCTURED_KINDS = new Set<Kind>(['object', 'array', 'record', 'tuple']);

/** 한 줄 메시지에 실으므로 줄바꿈은 눈에 보이게 바꾼다. */
function escapeNewlines(text: string): string {
  return text.replace(/\r/g, '\\r').replace(/\n/g, '\\n');
}

function kindOf(schema: z.ZodType): Kind {
  return schema._zod.def.type;
}

/** 종류마다 칸이 다른 정의를 이름으로 읽는다 */
function rawDef(schema: z.ZodType): Record<string, unknown> {
  return schema._zod.def as unknown as Record<string, unknown>;
}

export function formatPath(path: ReadonlyArray<PropertyKey>): string {
  return path.reduce<string>((acc, segment) => {
    if (typeof segment === 'number') return `${acc}[${segment}]`;
    return acc === '' ? String(segment) : `${acc}.${String(segment)}`;
  }, '');
}

/**
 * 직렬화 전에 값을 얕게 잘라낸다.
 *
 * 메시지에 실리는 건 120자뿐인데 거대한 배열을 통째로 문자열로 만들면 그 비용을 다
 * 문다. 깊이와 개수를 미리 줄여 직렬화한다.
 *
 * **문자열 길이는 여기서 안 줄인다.** 자르기가 가리기보다 먼저 오면 경계에 걸친 토큰이
 * 패턴에 안 걸린다. 최종 길이는 `formatReceived` 가 가린 뒤에 맞춘다.
 */
function shallowSample(value: unknown, depth = 0): unknown {
  if (depth > SAMPLE_DEPTH) return '…';
  if (Array.isArray(value)) {
    const head = value.slice(0, SAMPLE_ARRAY_ITEMS).map((item) => shallowSample(item, depth + 1));
    return value.length > SAMPLE_ARRAY_ITEMS ? [...head, '…'] : head;
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    const source = value as Record<string, unknown>;
    for (const key of Object.keys(source).slice(0, SAMPLE_OBJECT_KEYS)) {
      out[key] = shallowSample(source[key], depth + 1);
    }
    return out;
  }
  // 문자열은 자르지 않는다. 이유는 위 주석에 있다. 비용은 입력 크기에 선형이다 —
  // `MAX_JSON_STRING_LENGTH` 는 `tolerateJsonString` 경로만 막으므로 여기까지는 안 온다.
  return value;
}

/** 실제로 받은 값을 에러 메시지에 실을 수 있게 줄여 찍는다. */
export function formatReceived(value: unknown): string {
  if (typeof value === 'function') return 'function';
  let rendered: string;
  try {
    rendered = JSON.stringify(shallowSample(value)) ?? String(value);
  } catch {
    rendered = String(value);
  }
  // 가리기를 먼저 하고 자른다. 순서를 뒤집으면 자르는 경계에 걸친 토큰의 뒤 조각이 패턴의
  // 최소 길이를 못 채워 접두어와 앞 몇 글자가 그대로 남는다. 스니펫에서 겪은 것과 같은
  // 구조다.
  const masked = escapeNewlines(redactSecrets(rendered));
  return masked.length > SAMPLE_LIMIT ? `${masked.slice(0, SAMPLE_LIMIT)}…` : masked;
}

/** JSON 파서 에러 문구에서 위치를 뽑는다. 런타임마다 문구가 달라 없을 수도 있다. */
function extractPosition(reason: string): number | null {
  const match = /at position (\d+)/.exec(reason);
  if (!match) return null;
  const position = Number(match[1]!);
  return Number.isFinite(position) ? position : null;
}

/**
 * 깨진 지점 주변만 잘라 보여준다.
 *
 * 가리기를 먼저 하고 자른다. 순서를 뒤집으면 윈도우가 접두어를 잘라낸 조각에서 패턴이
 * 안 걸린다 — 따옴표를 안 닫은 JSON 이 그 자리다. V8 이 보고하는 위치가 문자열 끝이라
 * 접두어가 윈도우 앞으로 밀려난다.
 *
 * 깨진 지점이 자격증명 안이면 그 자리가 별표로 덮여 원인이 안 보인다. 드문 경우이고
 * 파서 사유와 line, column 은 그대로 남는다 — 노출을 막는 쪽을 택했다.
 */
export function snippetAround(text: string, position: number, radius = SNIPPET_RADIUS): string {
  // 마스킹이 길이를 보존하므로 위치가 그대로 쓰인다. 줄여 쓰면 자리가 밀려 보정이 필요해지고
  // 그 보정은 근사라서 깨진 지점을 못 짚는다.
  const masked = redactSecrets(text, { preserveLength: true });
  const start = Math.max(0, position - radius);
  const end = Math.min(masked.length, position + radius);
  const body = escapeNewlines(masked.slice(start, end));
  return `${start > 0 ? '…' : ''}${body}${end < masked.length ? '…' : ''}`;
}

/** JSON 파싱 실패를 부르는 쪽이 바로 고칠 수 있는 한 줄로 만든다. */
export function describeJsonParseFailure(label: string, raw: string, error: unknown): string {
  const reason = errorMessage(error);
  // 파서 문구도 부르는 쪽 바이트에서 나온다. 최신 V8 은 깨진 지점 원문을 그 안에
  // 인용하므로 가려야 한다.
  //
  // **인용이 하한보다 짧으면 안 가려진다.** V8 은 여섯 자쯤만 인용하므로 접두어와 그
  // 몇 글자가 남는다. 하한을 내려 그걸 잡으려 했더니 `npm_package_name` 같은 멀쩡한
  // 식별자가 원인 설명에서 지워졌다 — 원인을 알려주자는 목적과 반대로 간다. 조각 여섯
  // 자로는 키를 복원할 수 없다. 원문 전체를 보는 두 경로(값 샘플과 스니펫)는 정확히
  // 가려진다. 그쪽을 택했다.
  const masked = escapeNewlines(redactSecrets(reason));
  const head = `${label}: 문자열로 왔는데 JSON으로 안 풀립니다 — ${masked}`;
  const position = extractPosition(reason);
  if (position === null) return `${head} (길이 ${raw.length}자)`;
  return `${head}. 깨진 지점 주변: ${snippetAround(raw, position)}`;
}

/**
 * 타입이 어긋났을 때 무엇이 왔는지까지 말해주는 errorMap.
 *
 * SDK가 첫 이슈의 message만 꺼내 쓰므로 경로(`a.b[0].c`)도 여기 넣는다. 안 넣으면
 * 어느 필드가 틀렸는지가 통째로 사라진다.
 */
export const verboseErrorMap = (issue: z.core.$ZodRawIssue): string => {
  const path = formatPath(issue.path ?? []);
  const at = path === '' ? '' : ` at ${path}`;

  const mismatch = typeMismatch(issue);
  if (mismatch) {
    // 값을 아예 안 보낸 경우다. 샘플 대신 무슨 타입이 필요한지를 알려준다.
    if (mismatch.received === 'undefined') return `Required${at} (expected: ${mismatch.expected})`;
    return `Expected ${mismatch.expected}, received ${mismatch.received}${at} (received: ${formatReceived(issue.input)})`;
  }

  const base = legacyIssueMessage(issue);
  // 어느 키가 남았는지는 이슈가 이미 들고 있다. 객체 전체를 찍으면 문제와 무관한
  // 옆 필드 값까지 메시지와 로그에 함께 실린다.
  if (issue.code === 'unrecognized_keys') {
    return `${base}${at} (unrecognized: ${issue.keys.join(', ')})`;
  }

  // 코드를 가려 뽑지 않는다. 허용 목록으로 두면 나중에 union 이나 date 필드가 붙었을
  // 때 그 자리만 조용히 샘플을 잃는다. 메시지가 이미 정해진 이슈(`.refine()` 의 커스텀
  // 문구, 이 파일이 던지는 파싱 실패 문구)는 zod 가 errorMap 을 아예 안 태우므로 여기서
  // 걸러낼 필요도 없다.
  return `${base}${at} (received: ${formatReceived(issue.input)})`;
};

/**
 * 스키마 트리 전체에 errorMap을 심는다.
 *
 * 제자리에서 고친다. 중첩 배열 요소까지 닿아야 `mergedIssues[0].reportedBy` 같은
 * 자리의 에러에도 경로와 샘플이 붙는다.
 *
 * 가드가 둘이고 하는 일이 다르다.
 * - `seen`에 있는 스키마 인스턴스는 **노드 전체를 건너뛴다** (자식 순회까지 중단).
 *   순환 참조와 공유 참조 대비다.
 * - errorMap이 이미 있는 스키마는 **값 재할당만 건너뛰고** 자식 순회는 계속한다.
 *   같은 shape에 두 번 걸려도 안쪽이 빠짐없이 덮인다.
 */
export function attachErrorMap<S extends z.ZodType>(
  schema: S,
  seen: WeakSet<object> = new WeakSet(),
): S {
  // 순회가 집는 필드 이름이 어긋나면 undefined 가 온다. 여기서는 조용히 물러난다 —
  // 스키마 하나 때문에 기동을 세우지 않는다. 그 어긋남은
  // `tests/unit/mcp/input-guard.test.ts` 가 컨테이너 종류마다 잎을 심어 잡는다.
  if (schema === undefined || schema === null) return schema;
  if (seen.has(schema)) return schema;
  seen.add(schema);

  const def = schema._zod.def;
  if (def.error === undefined) def.error = verboseErrorMap;

  for (const child of childrenOf(schema)) attachErrorMap(child, seen);
  return schema;
}

/** 자식 스키마가 든 칸. 배열이나 shape처럼 여러 개를 담는 칸은 `childrenOf`가 따로 푼다 */
const CHILD_FIELDS: Partial<Record<Kind, readonly string[]>> = {
  array: ['element'],
  set: ['valueType'],
  promise: ['innerType'],
  optional: ['innerType'],
  nullable: ['innerType'],
  default: ['innerType'],
  prefault: ['innerType'],
  nonoptional: ['innerType'],
  catch: ['innerType'],
  readonly: ['innerType'],
  intersection: ['left', 'right'],
  record: ['keyType', 'valueType'],
  map: ['keyType', 'valueType'],
  // `.transform()`, `.pipe()`, `z.preprocess()`가 모두 이 종류다
  pipe: ['in', 'out'],
};

function childrenOf(schema: z.ZodType): z.ZodType[] {
  const def = rawDef(schema);
  switch (kindOf(schema)) {
    case 'object':
      return Object.values(def['shape'] as Record<string, z.ZodType>);
    case 'union':
      return def['options'] as z.ZodType[];
    case 'tuple': {
      const rest = def['rest'] as z.ZodType | null;
      return [...(def['items'] as z.ZodType[]), ...(rest ? [rest] : [])];
    }
    // lazy 같은 재귀 스키마는 getter가 부를 때마다 새 인스턴스를 낼 수 있어
    // `seen`으로 못 막는다. 여기서 안 따라가므로 그 서브트리는 방어 없이 남는다.
    default:
      return (CHILD_FIELDS[kindOf(schema)] ?? []).map((field) => def[field] as z.ZodType);
  }
}

type Wrapper =
  | { kind: 'optional' }
  | { kind: 'nullable' }
  | { kind: 'default' | 'prefault'; factory: () => unknown };

/**
 * optional, nullable, default 껍질을 벗겨 안쪽 스키마와 껍질 순서를 돌려준다.
 *
 * `.transform()`이 만든 pipe는 안 벗긴다. 그 변환은 JSON을 푼 뒤에 그대로 돌아야 하므로
 * preprocess가 그 바깥을 감싼다. `.refine()`은 스키마에 붙은 검사라 껍질이 아니다.
 */
function peel(schema: z.ZodType): { inner: z.ZodType; wrappers: Wrapper[] } {
  const wrappers: Wrapper[] = [];
  let current = schema;
  for (;;) {
    const kind = kindOf(current);
    const def = rawDef(current);
    if (kind === 'optional' || kind === 'nullable') {
      wrappers.push({ kind });
    } else if (kind === 'default' || kind === 'prefault') {
      // `defaultValue`는 읽을 때마다 값을 새로 내는 getter다. 여기서 읽어 두면 요청끼리 같은 값을 나눠 쓴다
      wrappers.push({ kind, factory: () => def['defaultValue'] });
    } else {
      return { inner: current, wrappers };
    }
    current = def['innerType'] as z.ZodType;
  }
}

/**
 * 이 스키마가 결국 구조를 기대하는지 본다.
 *
 * `.transform()`이나 `z.preprocess()`가 얹히면 최상위가 pipe가 된다. 그것만 보고 판정하면
 * 그 필드는 JSON 문자열 관용을 조용히 잃는다 — 에러도 안 나서 알아채기 어렵다.
 */
function expectsStructured(schema: z.ZodType, depth = 0): boolean {
  if (depth > 10) return false;
  if (kindOf(schema) !== 'pipe') return STRUCTURED_KINDS.has(kindOf(schema));
  const { in: input, out } = rawDef(schema) as { in: z.ZodType; out: z.ZodType };
  // 변환 함수가 든 쪽 말고 실제 스키마가 든 쪽을 본다. preprocess는 out, transform은 in이다
  return expectsStructured(kindOf(input) === 'transform' ? out : input, depth + 1);
}

/**
 * 객체나 배열 파라미터에 JSON 문자열을 허용한다.
 *
 * 껍질(optional/default)은 벗겼다가 그대로 다시 씌운다. `preprocess`를 바깥에 두면
 * SDK가 필수 파라미터로 잘못 노출하고 `describe()`도 날아간다.
 */
export function tolerateJsonString(schema: z.ZodType, label: string): z.ZodType {
  const { inner, wrappers } = peel(schema);
  if (!expectsStructured(inner)) return schema;

  let rebuilt: z.ZodType = z.preprocess((value, ctx) => {
    if (typeof value !== 'string') return value;

    if (value.length > MAX_JSON_STRING_LENGTH) {
      ctx.addIssue({
        code: 'custom',
        fatal: true,
        message: `${label}: 문자열이 너무 깁니다 (${value.length}자, 상한 ${MAX_JSON_STRING_LENGTH}자). 파싱을 시도하지 않았습니다.`,
      });
      return z.NEVER;
    }

    try {
      return JSON.parse(value) as unknown;
    } catch (error) {
      // fatal이 없으면 zod가 뒤 검증을 계속 돌려 `Required at ...` 잡음을 덧붙인다.
      // 부르는 쪽이 고쳐야 할 건 파싱 하나뿐이다.
      ctx.addIssue({
        code: 'custom',
        fatal: true,
        message: describeJsonParseFailure(label, value, error),
      });
      return z.NEVER;
    }
  }, inner);

  for (const wrapper of [...wrappers].reverse()) {
    if (wrapper.kind === 'optional') rebuilt = rebuilt.optional();
    else if (wrapper.kind === 'nullable') rebuilt = rebuilt.nullable();
    // 팩토리를 그대로 넘긴다. 여기서 호출해 결과를 박으면 모든 요청이 같은 객체
    // 인스턴스를 나눠 쓰게 된다.
    else rebuilt = rebuilt[wrapper.kind](wrapper.factory as never);
  }

  const { description } = schema;
  return description === undefined ? rebuilt : rebuilt.describe(description);
}

/**
 * 도구 등록에 넘길 raw shape에 방어를 입힌다.
 *
 * 두 번 지나도 결과가 같다. 다만 구조가 그대로 남는다는 뜻은 아니다. `attachErrorMap`은
 * 값이 비었을 때만 대입하므로 손대는 게 없지만 `tolerateJsonString`은 두 번째 통과에서
 * `preprocess`를 한 겹 더 씌운다. 바깥 겹이 문자열을 풀면 안쪽 겹에는 문자열이 아닌 값이
 * 와서 그대로 지나간다. 상한 검사와 파싱 실패 문구도 한 번만 실린다.
 *
 * `schemas.ts`에서 `guardObject`를 지난 스키마가 `server.ts`의 `guardedTool`에서 한 번
 * 더 지나는 게 그 경로다. 등록 채널을 하나로 남기는 것이 이 설계의 전제라, 레이어를
 * 갈라 그 채널을 다시 여는 쪽으로는 안 간다.
 */
export function guardShape<S extends z.ZodRawShape>(shape: S): S {
  const guarded: Record<string, z.ZodType> = {};
  for (const key of Object.keys(shape)) {
    guarded[key] = tolerateJsonString(attachErrorMap(shape[key] as z.ZodType), key);
  }
  return guarded as unknown as S;
}

/** 핸들러가 직접 `.parse()`하는 스키마에도 같은 방어를 입힌다. */
export function guardObject<S extends z.ZodObject>(schema: S): S {
  return attachErrorMap(schema.extend(guardShape(schema.shape)) as unknown as S);
}
