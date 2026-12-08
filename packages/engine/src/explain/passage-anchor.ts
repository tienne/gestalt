import { z } from 'zod';

/**
 * 설명본의 산문 구절 하나를 코드 줄 범위에 잇는 짝. explain 나란히 보기 뷰어가 이 짝으로
 * 구절을 누르면 코드 줄을 강조하고 메모를 여백 칩으로 그린다.
 * 짝은 설명을 쓴 세션 모델이 함께 써서 넘긴다(Passthrough). 여기서는 모양과 범위만 검사한다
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
  /** 설명본 본문. 주면 구절이 본문에 있는지 본다 */
  explanation?: string;
  /** 파일 경로별 줄 수. 주면 범위가 파일 끝을 넘는지 본다. 목록에 없는 파일은 없는 파일로 친다 */
  lineCounts?: Readonly<Record<string, number>>;
}

export type PassageAnchorResult =
  | { ok: true; anchors: PassageAnchor[] }
  | { ok: false; errors: string[] };

const ID = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

const lineNo = z.number().int().min(1);

const anchorSchema = z
  .object({
    id: z.string().regex(ID, '영문, 숫자, -, _만 쓴다'),
    passage: z.string().trim().min(1, '비어 있다'),
    file: z.string().trim().min(1, '비어 있다'),
    lines: z.object({ start: lineNo, end: lineNo }).strict(),
    note: z.string().trim().min(1, '비어 있다').optional(),
  })
  .strict();

const setSchema = z.union([
  z.array(z.unknown()),
  z.object({ anchors: z.array(z.unknown()) }).passthrough(),
]);

/**
 * 절대 경로나 레포 밖으로 나가는 경로를 막는다. 뷰어를 만드는 CLI가 이 경로로 파일을 읽어서
 * 짝 파일 하나로 레포 밖 파일 내용이 HTML에 실리면 안 된다
 */
function pathProblem(file: string): string | null {
  if (file.startsWith('/') || file.startsWith('\\') || /^[A-Za-z]:/.test(file)) {
    return '절대 경로는 받지 않는다';
  }
  if (file.split(/[\\/]/).includes('..')) return '..로 레포 밖을 가리킬 수 없다';
  return null;
}

/** 구절 비교용. 줄바꿈과 겹친 공백 차이로 같은 구절을 못 찾는 일을 막는다 */
export function normalizePassage(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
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
    return { ok: false, errors: ['짝 데이터는 배열이나 { anchors: [...] } 꼴이어야 한다'] };
  }
  const raw = Array.isArray(set.data) ? set.data : set.data.anchors;
  if (raw.length === 0) return { ok: false, errors: ['짝이 하나도 없다'] };

  const errors: string[] = [];
  const anchors: PassageAnchor[] = [];
  const seen = new Set<string>();
  const prose = ctx.explanation === undefined ? undefined : normalizePassage(ctx.explanation);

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

    if (seen.has(a.id)) errors.push(`${label}: id가 앞 짝과 겹친다`);
    seen.add(a.id);

    const bad = pathProblem(a.file);
    if (bad) errors.push(`${label}의 file: ${bad}`);

    if (a.lines.start > a.lines.end) {
      errors.push(`${label}의 lines: 시작 줄 ${a.lines.start}이 끝 줄 ${a.lines.end}보다 뒤다`);
    }
    if (ctx.lineCounts && !bad) {
      const count = ctx.lineCounts[a.file];
      if (count === undefined) errors.push(`${label}의 file: ${a.file} 파일을 찾지 못했다`);
      else if (a.lines.end > count) {
        errors.push(`${label}의 lines: 끝 줄 ${a.lines.end}이 파일 줄 수 ${count}를 넘는다`);
      }
    }
    if (prose !== undefined && !prose.includes(normalizePassage(a.passage))) {
      errors.push(`${label}의 passage: 설명본에 없는 구절이다`);
    }

    if (errors.length === before) anchors.push(a);
  });

  return errors.length > 0 ? { ok: false, errors } : { ok: true, anchors };
}
