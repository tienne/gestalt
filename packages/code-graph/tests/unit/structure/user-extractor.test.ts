import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { cacheHits } from '#code-graph/structure/report.js';
import {
  compareAt,
  extractAt,
  fileStructureCache,
  structureCacheDir,
} from '#code-graph/structure/runner.js';
import { workingTreeSource } from '#code-graph/structure/repo-source.js';
import {
  externalScriptHashes,
  trustFingerprint,
  userScriptHashes,
} from '#code-graph/structure/trust.js';
import {
  STRUCTURE_CONFIG_PATH,
  createUserExtractor,
  parseStructureConfig,
  parseUserOutput,
  readStructureConfig,
  type UserExtractorSpec,
} from '#code-graph/structure/user-extractor.js';
import {
  cleanupTempRepos,
  commitAll,
  initGitRepo,
  makeTempRepo,
  writeFiles,
} from '../../helpers/structure-repo.js';

afterEach(cleanupTempRepos);

/**
 * 요청의 options.mode에 따라 맞는 출력이나 틀린 출력을 낸다.
 * cwd가 그 시점의 레포 루트라 files를 상대 경로로 읽는다
 */
const SCRIPT = `
const fs = require('fs');
const req = JSON.parse(fs.readFileSync(0, 'utf-8'));
const mode = req.options.mode || 'ok';
if (mode === 'exit') { process.stderr.write('boom'); process.exit(3); }
if (mode === 'garbage') { process.stdout.write('not json'); process.exit(0); }
if (mode === 'no-items') { process.stdout.write('{"relations":[]}'); process.exit(0); }
if (mode === 'bad-item') { process.stdout.write('{"items":[{"id":"a","kind":"k"}]}'); process.exit(0); }
if (mode === 'dangling') {
  process.stdout.write(JSON.stringify({ items: [{ id: 'a', kind: 'k', name: 'a' }],
    relations: [{ id: 'r', kind: 'uses', from: 'a', to: 'missing' }] }));
  process.exit(0);
}
const items = [];
const relations = [];
for (const f of req.files) {
  const lines = fs.readFileSync(f, 'utf-8').split('\\n').filter(Boolean);
  lines.forEach((line, i) => {
    items.push({ id: 'entry:' + line, kind: 'entry', name: line, path: f, attributes: { order: i } });
    if (i > 0) relations.push({ id: 'next(entry:' + lines[i - 1] + ' -> entry:' + line + ')',
      kind: 'next', from: 'entry:' + lines[i - 1], to: 'entry:' + line });
  });
}
if (req.options.echo) items.push({ id: 'request', kind: 'request', name: req.extractor,
  attributes: { point: req.point, commit: req.commit, files: req.files } });
process.stdout.write(JSON.stringify({ schemaVersion: 1, extractor: req.extractor, items, relations }));
`;

function spec(id: string, options: Record<string, unknown> = {}): UserExtractorSpec {
  return {
    id,
    command: [process.execPath, 'tools/structure.cjs'],
    sources: ['lists/*.txt'],
    version: 1,
    family: 'generic',
    description: '목록 파일을 읽는다',
    options,
  };
}

function repo(): string {
  return makeTempRepo({ 'tools/structure.cjs': SCRIPT, 'lists/a.txt': 'one\ntwo\n' });
}

describe('등록 파일', () => {
  it('없으면 빈 설정이다', () => {
    expect(readStructureConfig(makeTempRepo())).toEqual({ overrides: {}, userExtractors: [] });
  });

  it('내장 덮어쓰기와 사용자 추출기를 읽고 빠진 칸은 기본값으로 채운다', () => {
    const root = makeTempRepo({
      [STRUCTURE_CONFIG_PATH]: JSON.stringify({
        extractors: { 'frontend-routes': { options: { pathKeys: ['path', 'link'] } } },
        userExtractors: [{ id: 'lists', command: ['node', 'x.cjs'], sources: ['*.txt'] }],
      }),
    });
    const config = readStructureConfig(root);
    expect(config.overrides).toEqual({
      'frontend-routes': { options: { pathKeys: ['path', 'link'] } },
    });
    expect(config.userExtractors[0]).toMatchObject({
      id: 'lists',
      command: ['node', 'x.cjs'],
      version: 1,
      family: 'generic',
      options: {},
    });
  });

  it('틀린 칸은 자리를 담아 던진다', () => {
    expect(() => parseStructureConfig('{"userExtractors":[{"id":"x","sources":[]}]}')).toThrow(
      'userExtractors[0].command',
    );
    expect(() => parseStructureConfig('{"extractors":{"a":{"sources":"*.ts"}}}')).toThrow(
      'extractors.a.sources',
    );
    expect(() => parseStructureConfig('[')).toThrow(STRUCTURE_CONFIG_PATH);
  });
});

describe('사용자 추출기 출력 검사', () => {
  it('items만 낸 출력도 받는다', () => {
    expect(parseUserOutput('x', '{"items":[{"id":"a","kind":"k","name":"a"}]}')).toEqual({
      items: [{ id: 'a', kind: 'k', name: 'a', attributes: {} }],
      relations: [],
    });
  });

  it('형식 버전이나 extractor가 다르면 던진다', () => {
    expect(() => parseUserOutput('x', '{"schemaVersion":2,"items":[]}')).toThrow('형식 버전');
    expect(() => parseUserOutput('x', '{"extractor":"y","items":[]}')).toThrow('등록한 ID는 x');
  });
});

describe('사용자 추출기 실행', () => {
  it('신뢰가 없으면 돌지 않고 건너뜀에 이름이 남는다', async () => {
    const result = await extractAt(repo(), { extractors: [createUserExtractor(spec('lists'))] });
    expect(result.documents).toEqual([]);
    expect(result.report.skipped).toEqual([
      { id: 'lists', reason: 'untrusted', detail: process.execPath },
    ]);
  });

  it('stdin 요청을 받아 낸 출력이 공통 형식 문서가 된다', async () => {
    const root = repo();
    const ex = createUserExtractor(spec('lists', { echo: true }));
    const result = await extractAt(root, { extractors: [ex], allowToolchain: true });
    expect(result.report.errors).toEqual([]);
    const doc = result.documents[0]!;
    expect(doc.extractor).toBe('lists');
    expect(doc.items.map((i) => i.id)).toEqual(['entry:one', 'entry:two', 'request']);
    expect(doc.relations.map((r) => r.id)).toEqual(['next(entry:one -> entry:two)']);
    expect(doc.items.find((i) => i.id === 'request')!.attributes).toEqual({
      point: 'worktree',
      commit: null,
      files: ['lists/a.txt'],
    });
  });

  it('형식이 틀린 출력은 그 추출기만 오류로 남고 나머지는 돈다', async () => {
    const root = repo();
    const modes = ['garbage', 'no-items', 'bad-item', 'dangling', 'exit'];
    const extractors = [
      ...modes.map((mode) => createUserExtractor(spec(`bad-${mode}`, { mode }))),
      createUserExtractor(spec('good')),
    ];
    const result = await extractAt(root, { extractors, allowToolchain: true });
    expect(result.documents.map((d) => d.extractor)).toEqual(['good']);
    const messages = Object.fromEntries(result.report.errors.map((e) => [e.id, e.message]));
    expect(Object.keys(messages).sort()).toEqual(modes.map((m) => `bad-${m}`).sort());
    expect(messages['bad-garbage']).toContain('JSON이 아닙니다');
    expect(messages['bad-no-items']).toContain('items 배열이 없습니다');
    expect(messages['bad-bad-item']).toContain('items[0].name');
    expect(messages['bad-dangling']).toContain('missing');
    expect(messages['bad-exit']).toContain('종료 코드 3');
  });

  it('커밋 시점은 그 커밋을 푼 자리에서 돌고 내장과 같은 비교기로 비교된다', async () => {
    const root = repo();
    const base = initGitRepo(root);
    writeFiles(root, { 'lists/a.txt': 'one\nthree\n' });
    const head = commitAll(root, 'change');
    writeFiles(root, { 'lists/a.txt': 'changed in worktree\n' });

    const ex = createUserExtractor(spec('lists'));
    const result = await compareAt(root, { base, head, extractors: [ex], allowToolchain: true });
    const diff = result.diffs[0]!;
    expect(diff.added.map((i) => i.id)).toEqual(['entry:three']);
    expect(diff.removed.map((i) => i.id)).toEqual(['entry:two']);
    expect(diff.relations.added.map((r) => r.id)).toEqual(['next(entry:one -> entry:three)']);
  });

  it('커밋이 같아도 명령, 등록 옵션, 레포 밖 스크립트가 바뀌면 캐시를 쓰지 않는다', async () => {
    const root = repo();
    const head = initGitRepo(root);
    const outside = makeTempRepo({ 'structure.cjs': SCRIPT });
    const script = join(outside, 'structure.cjs');
    const external = (options: Record<string, unknown> = {}) =>
      createUserExtractor({ ...spec('lists', options), command: [process.execPath, script] });
    const cache = fileStructureCache(structureCacheDir(root));
    const run = async (ex: ReturnType<typeof external>) =>
      cacheHits(
        (await extractAt(root, { ref: head, extractors: [ex], cache, allowToolchain: true }))
          .report,
      );

    expect(await run(external())).toEqual([]);
    expect(await run(external())).toEqual(['lists']);

    writeFileSync(script, `${SCRIPT}\n// changed\n`);
    expect(await run(external())).toEqual([]);
    expect(await run(external())).toEqual(['lists']);

    expect(await run(external({ echo: true }))).toEqual([]);
    expect(await run(createUserExtractor(spec('lists')))).toEqual([]);
  });

  it('레포 밖 절대 경로는 작은 파일만 해시하고 없는 경로는 뺀다', () => {
    const outside = makeTempRepo({ 'tool.sh': 'echo hi\n' });
    const tool = join(outside, 'tool.sh');
    const hashes = externalScriptHashes([tool, `--config=${tool}`, '/no/such/file', 'tools/x.cjs']);
    expect(Object.keys(hashes)).toEqual([tool]);
  });

  it('명령이 바뀌면 신뢰 지문이 바뀐다', () => {
    const a = createUserExtractor(spec('lists'));
    const b = createUserExtractor({ ...spec('lists'), command: [process.execPath, 'other.cjs'] });
    expect(trustFingerprint(a)).not.toBe(trustFingerprint(b));
  });

  it('명령줄에 적은 레포 안 스크립트 내용이 지문에 들어간다', () => {
    const root = repo();
    const ex = createUserExtractor(spec('lists'));
    const before = trustFingerprint(ex, {}, workingTreeSource(root));
    writeFiles(root, { 'tools/structure.cjs': '// changed\n' });
    expect(trustFingerprint(ex, {}, workingTreeSource(root))).not.toBe(before);
  });

  it('레포 밖이나 옵션처럼 생긴 조각은 해시하지 않고 --flag=경로는 값 쪽을 본다', () => {
    const root = repo();
    writeFiles(root, { 'tools/extra.json': '{}' });
    const hashes = userScriptHashes(
      ['/bin/sh', '../outside.sh', '-v', '--config=./tools/extra.json', 'tools/structure.cjs'],
      workingTreeSource(root),
    );
    expect(Object.keys(hashes)).toEqual(['tools/extra.json', 'tools/structure.cjs']);
    expect(userScriptHashes(['tools/structure.cjs'], undefined)).toEqual({});
  });
});
