import { randomUUID } from 'node:crypto';
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { log } from './log.js';
import { errorMessage } from './errors.js';

/** 배열이 아닌 객체인가. 저장 파일의 최상위 모양 검사에 쓴다 */
export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export interface WriteAtomicOptions {
  /** 새 파일의 권한. rename으로 갈아 끼우므로 기존 파일 권한은 이어지지 않는다 */
  mode?: number;
  /** 부모 디렉토리를 새로 만들 때의 권한. 이미 있는 디렉토리는 건드리지 않는다 */
  dirMode?: number;
  /** 임시 파일 이름 앞에 점을 붙여 glob(`*`)에 안 걸리게 한다 */
  hiddenTmp?: boolean;
}

export interface WriteJsonOptions extends WriteAtomicOptions {
  /** 들여쓰기 칸 수. 기본값은 2이고 0이면 한 줄로 쓴다 */
  indent?: number;
  /** 끝에 줄바꿈을 붙일지. 기본값은 false다 */
  trailingNewline?: boolean;
}

/**
 * 파일을 통째로 바꿔 쓴다.
 *
 * 같은 디렉토리에 다 쓴 뒤 `rename`으로 갈아 끼운다. `writeFileSync`는 자르고 나서 쓰기
 * 때문에 그 사이에 읽는 쪽이 반쯤 쓰인 파일을 본다. `rename`은 같은 파일시스템 안에서
 * 원자적이라 읽는 쪽은 항상 이전 내용이나 새 내용 중 하나를 온전히 본다.
 *
 * 임시 파일 이름에 pid와 uuid를 붙이는 건 프로세스 여럿이 같은 파일을 동시에 쓸 때
 * 서로의 임시 파일을 덮지 않게 하려는 것이다.
 */
export function writeTextAtomic(
  path: string,
  content: string | Uint8Array,
  options: WriteAtomicOptions = {},
): void {
  mkdirSync(dirname(path), { recursive: true, mode: options.dirMode });
  const tmp = join(
    dirname(path),
    `${options.hiddenTmp ? '.' : ''}${basename(path)}.${process.pid}.${randomUUID()}.tmp`,
  );
  // 임시 파일 이름을 미리 만들어 둔 파일이나 링크가 있으면 따라가지 않고 실패한다.
  // wx로 못 열었으면 이 호출이 만든 파일이 아니라 지우지 않는다
  const fd = openSync(tmp, 'wx', options.mode);
  try {
    try {
      writeFileSync(fd, content, 'utf-8');
    } finally {
      closeSync(fd);
    }
    renameSync(tmp, path);
  } catch (e) {
    try {
      unlinkSync(tmp);
    } catch {
      // 이미 없으면 됐다
    }
    throw e;
  }
}

/** JSON 파일을 통째로 바꿔 쓴다. 쓰는 방식은 `writeTextAtomic`과 같다 */
export function writeJsonAtomic(path: string, data: unknown, options: WriteJsonOptions = {}): void {
  const text = JSON.stringify(data, null, options.indent ?? 2);
  writeTextAtomic(path, options.trailingNewline ? `${text}\n` : text, options);
}

export interface ReadJsonOptions {
  /**
   * 깨진 파일을 백업으로 옮길지. 기본값은 true다.
   *
   * 잠금 없이 읽는 자리에서는 끈다. 깨졌다고 본 뒤 옮기기 전에 다른 프로세스가 잠금
   * 안에서 먼저 백업하고 새 파일을 써 둘 수 있다. 그때 옮기면 방금 쓴 정상 파일이
   * 백업으로 밀려난다.
   */
  quarantine?: boolean;
}

/**
 * JSON 파일을 읽는다. 없으면 `undefined`다.
 *
 * 파싱이 안 되거나 `isValid`를 통과 못 하면 그 파일을 `<path>.corrupt-<시각>-<난수>`로
 * 옮기고 경고를 남긴 뒤 `undefined`를 돌려준다. 예전에는 빈 값을 돌려주고 끝냈는데,
 * 다음 쓰기가 그 빈 값으로 파일을 덮어서 쌓인 기록이 흔적 없이 사라졌다. 옮겨두면
 * 사람이 고쳐서 되살릴 수 있다. `quarantine: false`면 옮기지 않고 `undefined`만 돌려준다.
 *
 * 파싱 말고 읽기 자체가 실패한 경우(권한 등)는 그대로 던진다. 그건 파일이 깨진 게
 * 아니라서 옮기면 안 된다.
 */
export function readJsonOrQuarantine(
  path: string,
  isValid: (value: unknown) => boolean = () => true,
  options: ReadJsonOptions = {},
): unknown {
  if (!existsSync(path)) return undefined;
  const raw = readFileSync(path, 'utf-8');

  let parsed: unknown;
  let reason: string | null = null;
  try {
    parsed = JSON.parse(raw);
    if (!isValid(parsed)) reason = '모양이 예상과 달라요';
  } catch (e) {
    reason = errorMessage(e);
  }
  if (reason === null) return parsed;

  if (options.quarantine === false) {
    log(`${path}를 읽지 못해서 빈 값으로 넘어가요 (${reason})`);
    return undefined;
  }

  // 같은 밀리초에 두 번 옮기면 rename이 먼저 만든 백업을 덮는다
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backup = `${path}.corrupt-${stamp}-${randomUUID().slice(0, 8)}`;
  try {
    renameSync(path, backup);
  } catch (e) {
    // 다른 프로세스가 같은 파일을 방금 옮겼다. 내용은 그쪽 백업에 남아 있다
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw new Error(`깨진 ${path}를 백업하지 못해서 손대지 않았어요`, { cause: e });
  }
  log(`${path}를 읽지 못해서 ${backup}로 옮겨뒀어요 (${reason}). 새 파일로 다시 시작해요`);
  return undefined;
}
