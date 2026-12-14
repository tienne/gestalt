import { readFileSync, statSync, type Stats } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { isInsideRoot } from '#core/utils/inside-root.js';

// 도구마다 에러 code와 문구가 스킬과의 계약이라 여기서는 실패 이유만 돌려주고 문구는 부르는 쪽이 만든다.

// not-found는 없는 경로만이 아니라 stat 실패와 폴더처럼 일반 파일이 아닌 경로도 함께 뜻한다
export type IrReadReason = 'not-found' | 'outside' | 'too-large' | 'unreadable' | 'not-json';

export type IrReadResult =
  | { ok: true; raw: unknown; absPath: string }
  | {
      ok: false;
      reason: IrReadReason;
      absPath: string;
      /** 사람이 읽는 원인. JSON 파서 메시지에는 파일 내용 일부가 섞일 수 있다 */
      detail: string;
      /** 읽기나 파싱에서 던진 값. 크기와 경로 검사에서 걸렸으면 없다 */
      cause?: unknown;
    };

export interface ReadIrOptions {
  /** 상대 경로를 푸는 기준이자 requireInsideRoot의 경계 */
  repoRoot: string;
  /** 넘으면 읽지 않는다. 없으면 상한이 없다 */
  maxBytes?: number;
  /** 켜면 repoRoot 밖 경로를 글자로 한 번, 심링크를 푼 실제 위치로 한 번 막는다 */
  requireInsideRoot?: boolean;
}

// core에서 가져다 쓰는 모듈을 inside-root 하나로 두려고 packages/core/src/core/errors.ts의
// errorMessage와 같은 동작을 여기 따로 둔다. 동작을 바꾸면 둘을 함께 고친다
function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** 경로를 글자로만 보고 repoRoot 밖이면 true. 파일을 건드리기 전에 거른다 */
function outsideByName(repoRoot: string, path: string): boolean {
  const rel = relative(repoRoot, path);
  return rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel);
}

/**
 * IR JSON 파일을 읽는다. 검사 순서는 글자 검사, stat과 isFile, 실제 위치 검사, 크기, 읽기, JSON.parse다.
 */
export function readIrJson(path: string, opts: ReadIrOptions): IrReadResult {
  const absPath = resolve(opts.repoRoot, path);
  const failed = (reason: IrReadReason, detail: string, cause?: unknown): IrReadResult => ({
    ok: false,
    reason,
    absPath,
    detail,
    ...(cause === undefined ? {} : { cause }),
  });

  if (opts.requireInsideRoot && outsideByName(opts.repoRoot, absPath))
    return failed('outside', 'repoRoot 밖 경로다');
  let st: Stats;
  try {
    st = statSync(absPath);
  } catch (err) {
    return failed('not-found', errorMessage(err), err);
  }
  if (!st.isFile()) return failed('not-found', '파일이 아니다');
  // 글자로는 안이어도 심볼릭 링크를 따라가면 밖일 수 있다
  // stat, realpath, read가 경로로 따로 열어서 그 사이 같은 사용자가 파일을 바꿔치면 위치와 크기 검사를
  // 비켜 간다. 로컬에서 같은 사용자 권한으로 도는 도구라 그 경우만 위협으로 보고 남겨 둔다
  if (opts.requireInsideRoot && !isInsideRoot(opts.repoRoot, absPath))
    return failed('outside', '심볼릭 링크를 따라가면 repoRoot 밖이다');
  if (opts.maxBytes !== undefined && st.size > opts.maxBytes)
    return failed('too-large', `${st.size}바이트로 상한 ${opts.maxBytes}바이트를 넘는다`);
  let text: string;
  try {
    text = readFileSync(absPath, 'utf-8');
  } catch (err) {
    return failed('unreadable', errorMessage(err), err);
  }
  try {
    return { ok: true, raw: JSON.parse(text) as unknown, absPath };
  } catch (err) {
    return failed('not-json', errorMessage(err), err);
  }
}
