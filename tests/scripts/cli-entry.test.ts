import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { finishGenerated, isDirectRun, readIfExists } from '../../scripts/lib/cli-entry.js';

describe('isDirectRun', () => {
  const file = join(process.cwd(), 'scripts', 'x.ts');
  const url = pathToFileURL(file).href;

  it('실행한 파일과 모듈 경로가 같으면 true다', () => {
    expect(isDirectRun(url, file)).toBe(true);
    expect(isDirectRun(url, 'scripts/x.ts')).toBe(true);
  });

  it('다른 파일이거나 argv[1]이 없으면 false다', () => {
    expect(isDirectRun(url, join(process.cwd(), 'scripts', 'y.ts'))).toBe(false);
    expect(isDirectRun(url, undefined)).toBe(false);
    expect(isDirectRun(url, '')).toBe(false);
  });
});

describe('readIfExists', () => {
  const dir = join('.gestalt-test', `cli-entry-${randomUUID()}`);
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('파일이 있으면 내용을, 없으면 undefined를 돌려준다', () => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'a.md'), 'hello');
    expect(readIfExists(join(dir, 'a.md'))).toBe('hello');
    expect(readIfExists(join(dir, 'b.md'))).toBeUndefined();
  });
});

describe('finishGenerated', () => {
  afterEach(() => vi.restoreAllMocks());

  const base = { staleMessage: 'stale', freshMessage: 'fresh' };

  it('--check가 아니면 쓰고 write가 돌려준 문구를 알린다', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const write = vi.fn(() => 'written');
    finishGenerated({ ...base, check: false, outdated: true, write });
    expect(write).toHaveBeenCalledOnce();
    expect(log).toHaveBeenCalledWith('written');
  });

  it('--check에서 최신이면 쓰지 않고 알리기만 한다', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const write = vi.fn(() => 'written');
    finishGenerated({ ...base, check: true, outdated: false, write });
    expect(write).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith('fresh');
  });

  it('--check에서 어긋나면 쓰지 않고 1로 끝낸다', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const exit = vi.spyOn(process, 'exit').mockImplementation((() => {
      throw new Error('exit');
    }) as never);
    const write = vi.fn(() => 'written');
    expect(() => finishGenerated({ ...base, check: true, outdated: true, write })).toThrow('exit');
    expect(write).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledWith('stale');
    expect(exit).toHaveBeenCalledWith(1);
  });
});
