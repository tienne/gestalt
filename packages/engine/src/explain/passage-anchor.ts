import { z } from 'zod';

/**
 * 설명본의 산문 구절 하나를 코드 줄 범위에 잇는 짝. explain 나란히 보기 뷰어가 이 짝으로
 * 구절을 누르면 코드 줄을 강조하고 메모를 여백 칩으로 그린다.
 * 짝은 설명을 쓴 세션 모델이 함께 써서 넘긴다(Passthrough). 여기서는 모양과 범위만 검사한다.
 * 구절이 설명본 어디에 놓이는지는 그리는 쪽(viewer)과 같은 규칙으로 봐야 해서 여기서 보지 않는다
 */
export interface PassageAnchor {
  /** 구절 이름. 짝 묶음 안에서 겹치지 않는다 */
  id: string;
  /** 설명본에 그대로 있는 산문 구절 */
  passage: string;
  /** 코드 파일 경로. 레포 루트 기준 상대 경로다 */
  file: string;
  /** 1부터 세는 줄 범위. 끝 줄을 포함한다 */
  lines: { start: number; end: number };
  /** 여백 칩에 보일 메모 */
  note?: string;
}

export interface PassageAnchorContext {
  /** 파일 경로별 줄 수. 주면 범위가 파일 끝을 넘는지 본다. 목록에 없는 파일은 없는 파일로 친다 */
  lineCounts?: Readonly<Record<string, number>>;
}

export type PassageAnchorResult =
  | { ok: true; anchors: PassageAnchor[] }
  | { ok: false; errors: string[] };

const ID = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

type ZodIssueInput = Parameters<z.core.$ZodErrorMap>[0];

/** 값이 없을 때와 타입이 틀렸을 때 문구를 가른다 */
const missingOr = (wrongType: string) => (issue: ZodIssueInput) =>
  issue.input === undefined ? '빠졌어요' : wrongType;

/** 모르는 키가 있을 때만 이 문구를 쓴다 */
const unknownKeyOr =
  (unknownKey: string, rest?: (issue: ZodIssueInput) => string) => (issue: ZodIssueInput) =>
    issue.code === 'unrecognized_keys' ? unknownKey : rest?.(issue);

const lineNo = z
  .number({ error: missingOr('숫자여야 해요') })
  .int('정수여야 해요')
  .min(1, '1 이상이어야 해요');

const text = z.string({ error: missingOr('문자열이어야 해요') });

const anchorSchema = z.strictObject(
  {
    id: text.regex(ID, '영문, 숫자, -, _만 쓸 수 있어요'),
    passage: text.trim().min(1, '비어 있어요'),
    file: text.trim().min(1, '비어 있어요'),
    lines: z.strictObject(
      { start: lineNo, end: lineNo },
      {
        error: unknownKeyOr(
          'start와 end 말고 다른 키는 받지 않아요',
          missingOr('{ start, end } 꼴이어야 해요'),
        ),
      },
    ),
    note: text.trim().min(1, '비어 있어요').optional(),
  },
  { error: unknownKeyOr('id, passage, file, lines, note 말고 다른 키는 받지 않아요') },
);

const setSchema = z.union([
  z.array(z.unknown()),
  z.object({ anchors: z.array(z.unknown()) }).passthrough(),
]);

/**
 * 절대 경로와 ..으로 레포 밖을 가리키는 경로를 막는다. 경로 문자열만 본다.
 * 심링크로 밖을 가리키는 파일은 CLI의 readInside가 막는다
 */
function pathProblem(file: string): string | null {
  if (file.startsWith('/') || file.startsWith('\\') || /^[A-Za-z]:/.test(file)) {
    return '절대 경로는 받지 않아요';
  }
  if (file.split(/[\\/]/).includes('..')) return '..로 레포 밖을 가리킬 수 없어요';
  return null;
}

/**
 * 짝 묶음이 가리키는 파일 이름. 앞뒤 공백을 걷어낸 이름을 겹치지 않게 돌려준다.
 * 모양이 틀린 항목과 절대 경로, ..이 든 경로는 뺀다. 파일을 읽을 쪽이 이 목록만 읽게 하려는 것이다
 */
export function anchorFiles(input: unknown): string[] {
  const set = setSchema.safeParse(input);
  if (!set.success) return [];
  const raw = Array.isArray(set.data) ? set.data : set.data.anchors;
  const names = new Set<string>();
  for (const item of raw) {
    const file = item && typeof item === 'object' ? (item as { file?: unknown }).file : undefined;
    if (typeof file !== 'string') continue;
    const name = file.trim();
    if (name !== '' && pathProblem(name) === null) names.add(name);
  }
  return [...names];
}

/**
 * 짝 묶음을 검사한다. 배열이나 `{ anchors: [...] }` 꼴을 받는다.
 * 문제가 하나라도 있으면 전부 모아 돌려준다. 고치는 쪽이 한 번에 다 보게 하려는 것이다
 */
export function validatePassageAnchors(
  input: unknown,
  ctx: PassageAnchorContext = {},
): PassageAnchorResult {
  const set = setSchema.safeParse(input);
  if (!set.success) {
    return { ok: false, errors: ['짝 데이터는 배열이나 { anchors: [...] } 꼴이어야 해요'] };
  }
  const raw = Array.isArray(set.data) ? set.data : set.data.anchors;
  if (raw.length === 0) return { ok: false, errors: ['짝이 하나도 없어요'] };

  const errors: string[] = [];
  const anchors: PassageAnchor[] = [];
  const seen = new Set<string>();

  raw.forEach((item, i) => {
    const parsed = anchorSchema.safeParse(item);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const at = issue.path.length > 0 ? issue.path.join('.') : '항목';
        errors.push(`${i + 1}번째 짝의 ${at}: ${issue.message}`);
      }
      return;
    }
    const a = parsed.data;
    const label = `${i + 1}번째 짝(${a.id})`;
    const before = errors.length;

    if (seen.has(a.id)) errors.push(`${label}: id가 앞 짝과 겹쳐요`);
    seen.add(a.id);

    const bad = pathProblem(a.file);
    if (bad) errors.push(`${label}의 file: ${bad}`);

    if (a.lines.start > a.lines.end) {
      errors.push(`${label}의 lines: 시작 줄 ${a.lines.start}이 끝 줄 ${a.lines.end}보다 뒤예요`);
    }
    if (ctx.lineCounts && !bad) {
      const count = Object.hasOwn(ctx.lineCounts, a.file) ? ctx.lineCounts[a.file] : undefined;
      if (count === undefined) errors.push(`${label}의 file: ${a.file} 파일을 찾지 못했어요`);
      else if (a.lines.end > count) {
        errors.push(`${label}의 lines: 끝 줄 ${a.lines.end}이 파일 줄 수 ${count}를 넘어요`);
      }
    }

    if (errors.length === before) anchors.push(a);
  });

  return errors.length > 0 ? { ok: false, errors } : { ok: true, anchors };
}
