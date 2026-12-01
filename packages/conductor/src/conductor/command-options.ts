import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { isRepoSkill, ISSUE_KEY_RE, KNOWN_SKILLS } from './intake.js';
import { normalizePrRef } from './pr-ref.js';

/** 쉼표로 이어 적은 값을 나눈다. 빈 칸은 버린다 */
export function list(v: string): string[] {
  return v
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

/** 레포 스킬(`repo:<이름>`)은 꼴과 존재를 접수가 대상 레포 경로에서 본다 */
export function skillList(v: string, flag: string): string[] {
  const skills = list(v);
  const unknown = skills.filter((s) => !KNOWN_SKILLS.has(s) && !isRepoSkill(s));
  if (unknown.length > 0)
    throw new Error(
      `${flag}에 모르는 스킬이 있어요: ${unknown.join(', ')}. ${[...KNOWN_SKILLS].join(', ')} 중에서 고르거나 대상 레포의 프로젝트 스킬이면 repo:<이름>으로 적어 주세요`,
    );
  return skills;
}

export function issueKey(v: string): string {
  if (!ISSUE_KEY_RE.test(v)) throw new Error(`--issue-key는 PROJ-123 꼴이어야 해요: ${v}`);
  return v;
}

export function prRef(v: string): string {
  const ref = normalizePrRef(v);
  if (!ref) throw new Error(`--pr은 owner/name#번호나 GitHub PR 주소여야 해요: ${v}`);
  return ref;
}

export function oneOf<T extends string>(v: string, allowed: readonly string[], flag: string): T {
  if (!allowed.includes(v)) throw new Error(`${flag}는 ${allowed.join(', ')} 중 하나예요: ${v}`);
  return v as T;
}

export function nonNegativeInt(v: string, flag: string): number {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0) throw new Error(`${flag}는 0 이상의 정수여야 해요: ${v}`);
  return n;
}

/** 신뢰 경로라 길이로 자르지 않으니 엉뚱한 파일을 통째로 싣지 않게 크기에서 막는다 */
const DESCRIPTION_FILE_MAX = 64 * 1024;

/** readFileSync에 경로 대신 넘기면 stdin을 읽는 파일 디스크립터 */
export const STDIN_FD = 0;

/** 명령이 받은 파일 인자를 실행 환경의 cwd 기준 절대 경로로 바꾼다. `-`를 stdin으로 읽지 않는 인자에 쓴다 */
export function resolveInput(file: string, cwd: string): string {
  return resolve(cwd, file);
}

/** 명령이 받은 파일 인자를 읽을 자리로 바꾼다. `-`면 stdin, 나머지는 resolveInput과 같다 */
export function inputPath(file: string, cwd: string): string | typeof STDIN_FD {
  return file === '-' ? STDIN_FD : resolveInput(file, cwd);
}

/** 주문 설명이나 인계 메모 파일을 읽는다. `-`면 stdin, 상대 경로는 cwd 기준 */
export function readDescriptionFile(file: string, cwd: string): string {
  const path = inputPath(file, cwd);
  if (path !== STDIN_FD) {
    const st = statSync(path, { throwIfNoEntry: false });
    if (!st) throw new Error(`설명 파일을 찾을 수 없어요: ${file}`);
    if (!st.isFile()) throw new Error(`설명 파일이 일반 파일이 아니에요: ${file}`);
    if (st.size > DESCRIPTION_FILE_MAX)
      throw new Error(`설명 파일이 ${DESCRIPTION_FILE_MAX / 1024}KB를 넘어요: ${file}`);
  }
  const raw = readFileSync(path, 'utf-8');
  if (Buffer.byteLength(raw) > DESCRIPTION_FILE_MAX)
    throw new Error(`설명이 ${DESCRIPTION_FILE_MAX / 1024}KB를 넘어요`);
  const text = raw.trim();
  if (!text) throw new Error(`설명 파일이 비어 있어요: ${file}`);
  return text;
}
