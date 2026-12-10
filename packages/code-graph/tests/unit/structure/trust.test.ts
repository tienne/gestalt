import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import type { Extractor } from '#code-graph/structure/extractor.js';
import { defineFamily, runTool, StructureBuilder } from '#code-graph/structure/families/define.js';
import { extractAt } from '#code-graph/structure/runner.js';
import type { ToolchainEnv } from '#code-graph/structure/toolchain.js';
import {
  fileTrustStore,
  memoryTrustStore,
  rememberTrust,
  storedTrust,
  trustFingerprint,
  trustNone,
} from '#code-graph/structure/trust.js';
import {
  cleanupTempRepos,
  commitAll,
  initGitRepo,
  makeTempRepo,
  writeFiles,
} from '../../helpers/structure-repo.js';

afterEach(cleanupTempRepos);

/** 파일 내용을 항목 이름으로 내는 묶음. 툴체인이 돌았는지 보려고 쓴다 */
const lineKind = defineFamily<string[]>('generic', (lines) => {
  const b = new StructureBuilder();
  for (const line of lines) b.item('line', [line], line, {});
  return b.build();
});

const readOnly = lineKind({
  id: 'read-lines',
  description: '파일을 읽는다',
  sources: ['data.txt'],
  version: 1,
  read: (ctx) => (ctx.source.readFile('data.txt') ?? '').split('\n').filter(Boolean),
});

function toolchainExtractor(command: string, seen?: { workdir?: string }): Extractor {
  return lineKind({
    id: 'tool-lines',
    description: '명령 출력을 읽는다',
    sources: ['data.txt'],
    version: 1,
    riskTier: 'toolchain',
    toolchain: command,
    outputOption: 'outputPath',
    read(ctx) {
      const pre = ctx.options['outputPath'];
      if (typeof pre === 'string')
        return (ctx.source.readFile(pre) ?? '').split('\n').filter(Boolean);
      if (seen) seen.workdir = ctx.toolchain?.workdir();
      return runTool(ctx, command, ['data.txt']).split('\n').filter(Boolean);
    },
  });
}

const fakeEnv = (available: boolean): ToolchainEnv => ({
  available: () => available,
  run: () => ({ status: 0, stdout: 'from-tool\n', stderr: '' }),
});

describe('신뢰', () => {
  it('파일만 읽는 추출기는 신뢰 없이 돈다', async () => {
    const root = makeTempRepo({ 'data.txt': 'a\nb\n' });
    const { report } = await extractAt(root, { extractors: [readOnly], trust: trustNone });
    expect(report.ran.map((r) => r.id)).toEqual(['read-lines']);
    expect(report.skipped).toEqual([]);
  });

  it('신뢰 안 된 툴체인 추출기는 건너뛰고 이름과 명령을 리포트에 남긴다', async () => {
    const root = makeTempRepo({ 'data.txt': 'a\n' });
    const { documents, report } = await extractAt(root, {
      extractors: [readOnly, toolchainExtractor('faketool')],
      toolchainEnv: fakeEnv(true),
    });
    expect(documents.map((d) => d.extractor)).toEqual(['read-lines']);
    expect(report.skipped).toEqual([{ id: 'tool-lines', reason: 'untrusted', detail: 'faketool' }]);
    expect(report.errors).toEqual([]);
  });

  it('기억한 신뢰가 있으면 돌고 지문이 바뀌면 다시 안 믿는다', async () => {
    const root = makeTempRepo({ 'data.txt': 'a\n' });
    const store = memoryTrustStore();
    rememberTrust(root, toolchainExtractor('faketool'), {}, store, new Date(0));

    const trusted = await extractAt(root, {
      extractors: [toolchainExtractor('faketool')],
      trust: storedTrust(root, store),
      toolchainEnv: fakeEnv(true),
    });
    expect(trusted.report.ran.map((r) => r.id)).toEqual(['tool-lines']);
    expect(trusted.documents[0]?.items.map((i) => i.name)).toEqual(['from-tool']);

    const changed = await extractAt(root, {
      extractors: [toolchainExtractor('othertool')],
      trust: storedTrust(root, store),
      toolchainEnv: fakeEnv(true),
    });
    expect(changed.report.skipped.map((s) => s.reason)).toEqual(['untrusted']);

    const otherOptions = await extractAt(root, {
      extractors: [toolchainExtractor('faketool')],
      overrides: { 'tool-lines': { options: { command: ['faketool', '--other'] } } },
      trust: storedTrust(root, store),
      toolchainEnv: fakeEnv(true),
    });
    expect(otherOptions.report.skipped.map((s) => s.reason)).toEqual(['untrusted']);
  });

  it('미리 뽑은 출력 옵션이 있으면 툴체인을 안 돌려서 신뢰가 필요 없다', async () => {
    const root = makeTempRepo({ 'data.txt': 'a\n', 'out.txt': 'pre\n' });
    const { documents, report } = await extractAt(root, {
      extractors: [toolchainExtractor('faketool')],
      overrides: { 'tool-lines': { options: { outputPath: 'out.txt' } } },
      trust: trustNone,
      toolchainEnv: fakeEnv(false),
    });
    expect(report.skipped).toEqual([]);
    expect(documents[0]?.items.map((i) => i.name)).toEqual(['pre']);
  });
});

describe('툴체인 없음', () => {
  it('경고 한 줄을 남기고 그 추출기만 넘어간다', async () => {
    const root = makeTempRepo({ 'data.txt': 'a\n' });
    const { documents, report } = await extractAt(root, {
      extractors: [readOnly, toolchainExtractor('faketool')],
      allowToolchain: true,
      toolchainEnv: fakeEnv(false),
    });
    expect(documents.map((d) => d.extractor)).toEqual(['read-lines']);
    expect(report.skipped).toEqual([
      { id: 'tool-lines', reason: 'toolchain-missing', detail: 'faketool' },
    ]);
    expect(report.warnings).toHaveLength(1);
    expect(report.warnings[0]?.id).toBe('tool-lines');
    expect(report.errors).toEqual([]);
  });

  it('실제 PATH에 없는 명령도 같은 경로로 넘어간다', async () => {
    const root = makeTempRepo({ 'data.txt': 'a\n' });
    const { report } = await extractAt(root, {
      extractors: [toolchainExtractor(`gestalt-missing-${randomUUID().slice(0, 8)}`)],
      allowToolchain: true,
    });
    expect(report.skipped.map((s) => s.reason)).toEqual(['toolchain-missing']);
    expect(report.errors).toEqual([]);
  });
});

describe('커밋 시점 툴체인 실행', () => {
  it('커밋 내용을 임시 디렉토리에 풀어 돌리고 끝나면 지운다', async () => {
    const root = makeTempRepo({ 'data.txt': 'committed\n' });
    initGitRepo(root);
    const commit = commitAll(root, 'init');
    writeFiles(root, { 'data.txt': 'working\n' });
    const seen: { workdir?: string } = {};
    const { documents } = await extractAt(root, {
      ref: commit,
      extractors: [toolchainExtractor('cat', seen)],
      allowToolchain: true,
    });
    expect(documents[0]?.items.map((i) => i.name)).toEqual(['committed']);
    expect(seen.workdir).toBeDefined();
    expect(resolve(seen.workdir!)).not.toBe(resolve(root));
    expect(existsSync(seen.workdir!)).toBe(false);
  });
});

describe('신뢰 파일', () => {
  const dir = resolve('.gestalt-test', `trust-${randomUUID()}`);
  const path = join(dir, 'structure-trust.json');
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('레포별로 지문을 기억하고 파일 권한을 좁힌다', () => {
    const store = fileTrustStore(path);
    const root = makeTempRepo({});
    const ex = toolchainExtractor('faketool');
    rememberTrust(root, ex, {}, store, new Date(0));
    expect(store.get(root, 'tool-lines')).toEqual({
      extractor: 'tool-lines',
      fingerprint: trustFingerprint(ex),
      trustedAt: '1970-01-01T00:00:00.000Z',
    });
    if (process.platform !== 'win32') {
      expect(statSync(path).mode & 0o777).toBe(0o600);
    }
    expect(store.remove(root, 'tool-lines')).toBe(true);
    expect(store.list(root)).toEqual([]);
  });

  it('깨진 파일은 신뢰가 없는 것으로 본다', () => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(path, '{ not json');
    const store = fileTrustStore(path);
    expect(store.get('/nowhere', 'tool-lines')).toBeUndefined();
    store.set('/nowhere', { extractor: 'x', fingerprint: 'f', trustedAt: 't' });
    expect(JSON.parse(readFileSync(path, 'utf-8'))).toMatchObject({ version: 1 });
  });
});
