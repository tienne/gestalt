import { oneLine } from '#core/core/risk-assessment.js';
import { gitErrorLine, runGit, tryGit } from '#core/utils/git.js';

/** 레포 루트의 이 이름 하나만 본다. 하위 디렉토리의 같은 이름은 안 읽는다 */
export const REVIEW_MD_PATH = 'REVIEW.md';

/** 리뷰어 프롬프트마다 통째로 실리는 양이라 상한을 둔다 */
export const REVIEW_MD_CHAR_LIMIT = 8_000;

export interface ReviewMdContent {
  ok: true;
  /** merge-base에 REVIEW.md가 있는지. 커밋을 못 읽은 것은 false가 아니라 `ok: false`다 */
  found: boolean;
  /** 본문을 읽은 merge-base 커밋 */
  baseSha: string;
  headSha: string;
  /** 상한까지 자른 본문. 프롬프트 블록의 태그와 같은 글자는 `&lt;`로 바꿔 둔다. 없으면 null이다 */
  body: string | null;
  truncated: boolean;
  /** 자르기 전 글자 수. 없으면 0이다 */
  originalChars: number;
  /** 이번 변경이 REVIEW.md를 고쳤거나 지웠거나 새로 추가했는지 */
  changedInPr: boolean;
  /** 이번 변경이 REVIEW.md를 새로 추가했는지. 이때 found는 false다 */
  addedInPr: boolean;
  /** 리포트에 그대로 옮기는 한 줄. 알릴 게 없으면 null이다 */
  reportLine: string | null;
}

export type ReviewMdResult = ReviewMdContent | { ok: false; cause: string; reportLine: string };

export function unreadableReviewMd(cause: string): ReviewMdResult {
  const line = oneLine(cause);
  return {
    ok: false,
    cause: line,
    reportLine: `**REVIEW.md**: 못 읽어서 REVIEW.md 없이 리뷰했다. 원인: ${line}`,
  };
}

/**
 * base와 head의 merge-base에 있는 REVIEW.md를 읽는다. 리뷰받는 쪽이 자기 리뷰 기준을 바꿀 수
 * 없게 head의 내용은 싣지 않고 바뀌었는지만 알린다.
 *
 * 던지지 않는다. 못 읽어도 리뷰는 이어가야 한다
 */
export function readReviewMd(
  repoRoot: string,
  range: { base: string; head: string },
): ReviewMdResult {
  const base = resolveCommit(repoRoot, range.base);
  if (!base) return unreadableReviewMd(`base 커밋을 못 읽었다: ${range.base}`);
  const headSha = resolveCommit(repoRoot, range.head);
  if (!headSha) return unreadableReviewMd(`head 커밋을 못 읽었다: ${range.head}`);
  const baseSha = tryGit(repoRoot, ['merge-base', base, headSha])?.trim();
  if (!baseSha) return unreadableReviewMd('base와 head의 공통 조상을 못 찾았다');

  try {
    const baseBlob = reviewMdBlob(repoRoot, baseSha);
    const headBlob = reviewMdBlob(repoRoot, headSha);
    if (baseBlob && !baseBlob.regular) {
      return unreadableReviewMd('REVIEW.md가 일반 파일이 아니다(심볼릭 링크나 디렉토리)');
    }
    const text = baseBlob ? runGit(repoRoot, ['cat-file', 'blob', baseBlob.sha]) : null;
    // 코드 유닛으로 자르면 이모지 한가운데가 끊길 수 있다
    const chars = Array.from(text ?? '');
    const truncated = chars.length > REVIEW_MD_CHAR_LIMIT;
    const change = changeOf(baseBlob?.sha, headBlob?.sha);
    return {
      ok: true,
      found: text !== null,
      baseSha,
      headSha,
      body: text === null ? null : escapeBlockTag(chars.slice(0, REVIEW_MD_CHAR_LIMIT).join('')),
      truncated,
      originalChars: chars.length,
      changedInPr: change !== 'same',
      addedInPr: change === 'added',
      reportLine: reportLine(change, truncated ? chars.length : undefined),
    };
  } catch (e) {
    return unreadableReviewMd(`REVIEW.md를 읽다가 git이 실패했다: ${gitErrorLine(e)}`);
  }
}

function resolveCommit(repoRoot: string, ref: string): string | undefined {
  // git이 옵션으로 읽는 값은 커밋이 아니다
  if (ref.startsWith('-')) return undefined;
  const sha = tryGit(repoRoot, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
  return sha?.trim() || undefined;
}

/** 없으면 undefined, git이 실패하면 던진다. 둘을 섞으면 못 읽은 것이 없는 것으로 보인다 */
function reviewMdBlob(
  repoRoot: string,
  commit: string,
): { sha: string; regular: boolean } | undefined {
  const out = runGit(repoRoot, ['ls-tree', '--full-tree', commit, '--', REVIEW_MD_PATH]);
  const m = /^(\d+) \w+ ([0-9a-f]+)\t/.exec(out);
  return m ? { sha: m[2]!, regular: m[1]!.startsWith('100') } : undefined;
}

type ReviewMdChange = 'same' | 'edited' | 'removed' | 'added';

function changeOf(baseSha: string | undefined, headSha: string | undefined): ReviewMdChange {
  if (baseSha === headSha) return 'same';
  if (!baseSha) return 'added';
  return headSha ? 'edited' : 'removed';
}

/**
 * 본문이 `</review-md>`를 흉내 내 자료 블록 밖으로 나온 척하지 못하게 한다. 공백이나 안 보이는
 * 글자를 끼운 꼴도 리뷰어에게는 닫는 태그로 읽힐 수 있어 넓게 잡는다
 */
function escapeBlockTag(text: string): string {
  return text.replace(/<(?=[^<>]{0,10}review[^<>]{0,5}md)/gi, '&lt;');
}

const CHANGE_NOTE: Record<Exclude<ReviewMdChange, 'same'>, string> = {
  edited: '이 변경이 REVIEW.md를 고쳐서 고치기 전 내용으로 리뷰했다.',
  removed: '이 변경이 REVIEW.md를 지워서 지우기 전 내용으로 리뷰했다.',
  added: '이 변경이 REVIEW.md를 새로 추가했다. 이번 리뷰에는 쓰지 않았다.',
};

function reportLine(change: ReviewMdChange, truncatedFrom: number | undefined): string | null {
  const notes: string[] = [];
  if (truncatedFrom !== undefined) {
    const [limit, total] = [REVIEW_MD_CHAR_LIMIT, truncatedFrom].map((n) =>
      n.toLocaleString('en-US'),
    );
    notes.push(`길어서 앞 ${limit}자만 썼다(전체 ${total}자).`);
  }
  if (change !== 'same') notes.push(CHANGE_NOTE[change]);
  return notes.length > 0 ? `**REVIEW.md**: ${notes.join(' ')}` : null;
}
