import { z } from 'zod';

/**
 * zod 4 이슈를 zod 3의 기본 문구로 바꾼다.
 *
 * 설정 경고와 리포트 검증 오류, MCP 응답이 이 문구를 그대로 내보내고 스킬을 읽는 모델이 그걸 보고 고친다.
 * zod 4는 기본 문구와 이슈 코드가 모두 달라서 여기서 옛 문구로 맞춘다
 */
type RawIssue = z.core.$ZodRawIssue;

export interface TypeMismatch {
  expected: string;
  received: string;
}

/** zod 3이 부르던 타입 이름과 다른 것만 적는다 */
const EXPECTED_NAMES: Record<string, string> = { int: 'integer', record: 'object', tuple: 'array' };

function receivedType(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (Number.isNaN(value)) return 'nan';
  if (value instanceof Date) return 'date';
  if (value instanceof Map) return 'map';
  if (value instanceof Set) return 'set';
  return typeof value;
}

function quoted(values: readonly unknown[], separator = ' | '): string {
  return values.map((v) => (typeof v === 'string' ? `'${v}'` : String(v))).join(separator);
}

function enumMessage(allowed: readonly unknown[], received: string): string {
  return `Invalid enum value. Expected ${quoted(allowed)}, received '${received}'`;
}

/** `z.literal`과 `z.enum`은 이슈 코드가 같다. 이슈를 낸 스키마로 가른다 */
function isLiteral(issue: RawIssue): boolean {
  const def = (issue.inst as z.core.$ZodType | undefined)?._zod.def;
  return def?.type === 'literal';
}

/** `.required()`가 씌운 껍질은 기대한 타입을 `nonoptional`이라고만 알린다. 안쪽 스키마의 타입을 찾는다 */
function requiredType(issue: RawIssue): string {
  let schema = issue.inst as z.core.$ZodType | undefined;
  while (schema) {
    const def = schema._zod.def as z.core.$ZodTypeDef & { innerType?: z.core.$ZodType };
    if (!def.innerType) return def.type;
    schema = def.innerType;
  }
  return 'nonoptional';
}

/** 키가 enum인 레코드면 받는 키 목록을 돌려준다 */
function recordKeys(issue: RawIssue): readonly unknown[] | undefined {
  const def = (issue.inst as z.core.$ZodType | undefined)?._zod.def;
  if (def?.type !== 'record') return undefined;
  const { values } = (def as z.core.$ZodRecordDef).keyType._zod;
  return values && [...values];
}

/** 타입이 어긋난 이슈면 기대한 타입과 받은 타입을 돌려준다. 값이 없으면 received가 `undefined`다 */
export function typeMismatch(issue: RawIssue): TypeMismatch | undefined {
  if (issue.code === 'invalid_type') {
    // 정수 검사와 무한대 거절도 같은 코드로 온다
    if (typeof issue.input === 'number' && !Number.isNaN(issue.input)) {
      if (issue.expected === 'int') return { expected: 'integer', received: 'float' };
      if (issue.expected === 'number') return undefined;
    }
    const expected = issue.expected === 'nonoptional' ? requiredType(issue) : issue.expected;
    return {
      expected: EXPECTED_NAMES[expected] ?? expected,
      received: receivedType(issue.input),
    };
  }
  if (issue.code === 'invalid_value' && !isLiteral(issue) && typeof issue.input !== 'string') {
    return { expected: quoted(issue.values), received: receivedType(issue.input) };
  }
  return undefined;
}

/** 크기 이슈의 앞말. 순서는 [정확히, 경계 포함, 경계 제외]다 */
type SizeWords = readonly [exact: string, inclusive: string, exclusive: string];

const TOO_SMALL_WORDS: Record<string, SizeWords> = {
  array: ['exactly', 'at least', 'more than'],
  string: ['exactly', 'at least', 'over'],
  number: ['exactly equal to', 'greater than or equal to', 'greater than'],
};
const TOO_BIG_WORDS: Record<string, SizeWords> = {
  array: ['exactly', 'at most', 'less than'],
  string: ['exactly', 'at most', 'under'],
  number: ['exactly', 'less than or equal to', 'less than'],
};

function sizeWord([exact, inclusive, exclusive]: SizeWords, issue: RawIssue): string {
  if (issue['exact']) return exact;
  return issue['inclusive'] ? inclusive : exclusive;
}

function sizeMessage(
  origin: string,
  limit: unknown,
  table: Record<string, SizeWords>,
  issue: RawIssue,
): string {
  const kind = origin === 'int' ? 'number' : origin;
  const words = table[kind];
  if (!words) return 'Invalid input';
  const word = sizeWord(words, issue);
  if (kind === 'array') return `Array must contain ${word} ${limit} element(s)`;
  if (kind === 'string') return `String must contain ${word} ${limit} character(s)`;
  return `Number must be ${word} ${limit}`;
}

function formatMessage(issue: RawIssue & { code: 'invalid_format' }): string {
  if (issue.format === 'regex') return 'Invalid';
  if (issue.format === 'starts_with') {
    return `Invalid input: must start with "${issue['prefix']}"`;
  }
  if (issue.format === 'ends_with') return `Invalid input: must end with "${issue['suffix']}"`;
  if (issue.format === 'includes') return `Invalid input: must include "${issue['includes']}"`;
  return `Invalid ${issue.format === 'guid' ? 'uuid' : issue.format}`;
}

/** zod 3이 같은 입력에 냈을 기본 문구 */
export function legacyIssueMessage(issue: RawIssue): string {
  const mismatch = typeMismatch(issue);
  if (mismatch) {
    if (mismatch.received === 'undefined') return 'Required';
    return `Expected ${mismatch.expected}, received ${mismatch.received}`;
  }
  switch (issue.code) {
    case 'invalid_type':
      return 'Number must be finite';
    case 'invalid_value':
      return isLiteral(issue)
        ? `Invalid literal value, expected ${JSON.stringify(issue.values[0])}`
        : enumMessage(issue.values, String(issue.input));
    case 'unrecognized_keys': {
      const allowed = recordKeys(issue);
      if (allowed) return enumMessage(allowed, issue.keys.join(', '));
      return `Unrecognized key(s) in object: ${quoted(issue.keys, ', ')}`;
    }
    case 'invalid_union':
      return Array.isArray(issue['options'])
        ? `Invalid discriminator value. Expected ${quoted(issue['options'])}`
        : 'Invalid input';
    case 'invalid_format':
      return formatMessage(issue);
    case 'too_small':
      return sizeMessage(issue.origin, issue.minimum, TOO_SMALL_WORDS, issue);
    case 'too_big':
      return sizeMessage(issue.origin, issue.maximum, TOO_BIG_WORDS, issue);
    case 'not_multiple_of':
      return `Number must be a multiple of ${issue.divisor}`;
    // zod 3은 레코드 키가 틀리면 키 스키마의 문구를 그대로 올렸다
    case 'invalid_key':
    case 'invalid_element':
      return issue.issues[0]?.message ?? 'Invalid input';
    default:
      return 'Invalid input';
  }
}

/**
 * 이 프로세스의 zod 기본 문구를 옛 문구로 바꾼다. zod 설정은 프로세스 전체에 걸리므로
 * 라이브러리로 import한 쪽에 영향이 없게 CLI 진입점에서만 부른다
 */
export function installLegacyZodMessages(): void {
  z.config({ customError: legacyIssueMessage });
}
