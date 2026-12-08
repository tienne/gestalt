/**
 * 회귀 테스트 — Code Graph 증분 빌드 시 역방향 엣지 유실 버그
 *
 * 시나리오: A가 F를 import하는 상태에서 F의 내용만 변경한 뒤 incremental 빌드를 하면,
 * 기존 로직은 F 재파싱 직전 deleteByFile(F)로 "A→F" 엣지까지 지우면서
 * A는 변경되지 않아 재파싱 대상에서 빠져 그 엣지가 복원되지 않았다.
 *
 * 수정 후에는 engine.build()가 변경 파일(F)을 참조하는 파일(A)도
 * store.getReferencingFiles(F)로 조회해 함께 재파싱 대상에 포함시킨다.
 */
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import Database from 'better-sqlite3';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { CodeGraphEngine } from '#code-graph/code-graph/engine.js';
import { CodeGraphStore } from '#code-graph/code-graph/storage.js';
import { EdgeKind } from '#code-graph/code-graph/types.js';

/**
 * 실제 파일시스템에 A(importer)/F(imported) 2개 TS 파일을 갖는 격리된 repoRoot를 만든다.
 * repoRoot는 반드시 절대 경로여야 한다 — engine.query()가 상대 target을
 * resolve(repoRoot, target)으로 절대화하는데, repoRoot 자체가 상대 경로면
 * getFilesRecursively가 만든 노드의 file_path(상대 경로)와 어긋난다.
 */
function setupRepo(): { repoRoot: string; aPath: string; fPath: string; cleanup: () => void } {
  const repoRoot = resolve(process.cwd(), '.gestalt-test', `incremental-build-${randomUUID()}`);
  mkdirSync(repoRoot, { recursive: true });

  const fPath = join(repoRoot, 'f.ts');
  const aPath = join(repoRoot, 'a.ts');

  writeFileSync(fPath, 'export function helper() {\n  return 1;\n}\n');
  writeFileSync(
    aPath,
    "import { helper } from './f.js';\n\nexport function useHelper() {\n  return helper();\n}\n",
  );

  return {
    repoRoot,
    aPath,
    fPath,
    cleanup: () => {
      if (existsSync(repoRoot)) rmSync(repoRoot, { recursive: true, force: true });
    },
  };
}

describe('Code Graph 증분 빌드 — 역방향 엣지 유실 회귀 테스트', () => {
  let engine: CodeGraphEngine;
  let repo: ReturnType<typeof setupRepo>;

  beforeEach(() => {
    engine = new CodeGraphEngine();
    repo = setupRepo();
  });

  afterEach(() => {
    engine.close();
    repo.cleanup();
  });

  it('full 빌드 직후 A→F IMPORTS_FROM 엣지가 존재한다', () => {
    const result = engine.build(repo.repoRoot, { mode: 'full' });
    expect(result.nodesBuilt).toBeGreaterThan(0);
    expect(result.edgesBuilt).toBeGreaterThan(0);

    const imports = engine.query(repo.repoRoot, 'imports_of', repo.fPath);
    const importerIds = imports.nodes.map((n) => n.filePath);
    expect(importerIds).toContain(repo.aPath);
  });

  it('F만 변경 후 incremental 빌드를 해도 A→F 엣지가 살아남는다 (회귀 재현)', () => {
    engine.build(repo.repoRoot, { mode: 'full' });

    // F의 내용만 변경 (A는 건드리지 않는다)
    writeFileSync(repo.fPath, 'export function helper() {\n  return 2;\n}\n');

    engine.build(repo.repoRoot, { mode: 'incremental' });

    // 수정 전이었다면 deleteByFile(F)가 A→F 엣지까지 지우고 A는 재파싱되지 않아
    // 여기서 importerIds가 비어있었을 것이다.
    const imports = engine.query(repo.repoRoot, 'imports_of', repo.fPath);
    const importerIds = imports.nodes.map((n) => n.filePath);
    expect(importerIds).toContain(repo.aPath);
    expect(
      imports.edges.some(
        (e) => e.kind === EdgeKind.IMPORTS_FROM && e.targetId === `file:${repo.fPath}`,
      ),
    ).toBe(true);
  });

  it('여러 번의 incremental 빌드를 거듭해도 A→F 엣지가 누적 유실되지 않는다', () => {
    engine.build(repo.repoRoot, { mode: 'full' });

    for (let i = 0; i < 3; i++) {
      writeFileSync(repo.fPath, `export function helper() {\n  return ${i + 2};\n}\n`);
      engine.build(repo.repoRoot, { mode: 'incremental' });

      const imports = engine.query(repo.repoRoot, 'imports_of', repo.fPath);
      const importerIds = imports.nodes.map((n) => n.filePath);
      expect(importerIds, `iteration ${i}에서 A→F 엣지가 사라짐`).toContain(repo.aPath);
    }
  });

  it('getReferencingFiles가 F를 참조하는 A를 실제로 반환한다', () => {
    engine.build(repo.repoRoot, { mode: 'full' });

    const dbPath = join(repo.repoRoot, '.gestalt', 'code-graph.db');
    engine.close(); // 동일 파일에 대한 별도 연결로 조회하기 전에 엔진 커넥션을 정리

    const store = new CodeGraphStore(dbPath);
    try {
      const referencing = store.getReferencingFiles(repo.fPath);
      expect(referencing).toContain(repo.aPath);
      expect(referencing).not.toContain(repo.fPath); // 자기 자신 제외
    } finally {
      store.close();
    }
  });

  it('그래프가 비어있으면 getReferencingFiles는 빈 배열을 반환한다', () => {
    const dbPath = join(repo.repoRoot, '.gestalt', 'code-graph.db');
    mkdirSync(join(repo.repoRoot, '.gestalt'), { recursive: true });

    const store = new CodeGraphStore(dbPath);
    try {
      expect(store.getReferencingFiles(repo.fPath)).toEqual([]);
    } finally {
      store.close();
    }
  });
});

/**
 * 별칭 해석과 타입 전용 표시가 들어가기 전에 만든 인덱스. 파일이 안 바뀌었으니 드리프트 검사만으로는
 * 다시 파싱하지 않는다. 파서 버전이 다르면 증분 빌드도 전량 파싱해 엣지를 채워야 한다.
 */
describe('옛 인덱스 다시 빌드', () => {
  let engine: CodeGraphEngine;
  let repoRoot: string;
  let logPath: string;
  let userPath: string;
  let typeUserPath: string;
  let dbPath: string;

  beforeEach(() => {
    engine = new CodeGraphEngine();
    repoRoot = resolve(process.cwd(), '.gestalt-test', `incremental-alias-${randomUUID()}`);
    mkdirSync(join(repoRoot, 'src', 'core'), { recursive: true });
    mkdirSync(join(repoRoot, 'src', 'feature'), { recursive: true });
    writeFileSync(
      join(repoRoot, 'package.json'),
      JSON.stringify({ name: 'fixture', imports: { '#src/*': './src/*' } }),
    );
    logPath = join(repoRoot, 'src', 'core', 'log.ts');
    userPath = join(repoRoot, 'src', 'feature', 'user.ts');
    writeFileSync(logPath, 'export type Level = 1;\nexport function log() {}\n');
    writeFileSync(
      userPath,
      "import { log } from '#src/core/log.js';\nimport type { Level } from '../core/log.js';\nexport const l: Level = 1;\nlog();\n",
    );
    typeUserPath = join(repoRoot, 'src', 'feature', 'type-user.ts');
    writeFileSync(
      typeUserPath,
      "import type { Level } from '#src/core/log.js';\nexport const t: Level = 1;\n",
    );
    dbPath = join(repoRoot, '.gestalt', 'code-graph.db');
  });

  afterEach(() => {
    engine.close();
    rmSync(repoRoot, { recursive: true, force: true });
  });

  /** 지금 빌드한 인덱스를 옛 파서가 만든 모양으로 되돌린다 */
  function regress(opts: { keepParserVersion: boolean }): void {
    engine.build(repoRoot, { mode: 'full' });
    engine.close();
    const db = new Database(dbPath);
    db.prepare(`DELETE FROM cg_edges WHERE kind = 'IMPORTS_FROM'`).run();
    if (!opts.keepParserVersion)
      db.prepare(`DELETE FROM cg_meta WHERE key = 'parser_version'`).run();
    db.close();
    engine = new CodeGraphEngine();
  }

  function importEdges() {
    const store = new CodeGraphStore(dbPath);
    try {
      return store.getAllEdges().filter((e) => e.kind === EdgeKind.IMPORTS_FROM);
    } finally {
      store.close();
    }
  }

  it('파서 버전이 없는 인덱스를 증분 빌드하면 별칭 엣지와 타입 전용 표시가 생긴다', () => {
    regress({ keepParserVersion: false });

    engine.build(repoRoot, { mode: 'incremental' });
    engine.close();

    const edges = importEdges()
      .map((e) => ({ source: e.sourceId, target: e.targetId, typeOnly: e.typeOnly === true }))
      .sort((a, b) => a.source.localeCompare(b.source));
    expect(edges).toEqual([
      { source: `file:${typeUserPath}`, target: `file:${logPath}`, typeOnly: true },
      { source: `file:${userPath}`, target: `file:${logPath}`, typeOnly: false },
    ]);
  });

  it('별칭 설정을 바꾸고 전량 빌드하면 엣지가 새 대상으로 옮겨간다', () => {
    engine.build(repoRoot);
    const movedLog = join(repoRoot, 'src2', 'core', 'log.ts');
    mkdirSync(dirname(movedLog), { recursive: true });
    writeFileSync(movedLog, 'export type Level = 1;\n');
    writeFileSync(
      join(repoRoot, 'package.json'),
      JSON.stringify({ name: 'fixture', imports: { '#src/*': './src2/*' } }),
    );

    engine.build(repoRoot);
    engine.close();

    const fromTypeUser = importEdges().filter((e) => e.sourceId === `file:${typeUserPath}`);
    expect(fromTypeUser.map((e) => e.targetId)).toEqual([`file:${movedLog}`]);
  });

  it('파서 버전이 같으면 바뀐 파일이 없을 때 다시 파싱하지 않는다', () => {
    regress({ keepParserVersion: true });

    engine.build(repoRoot, { mode: 'incremental' });
    engine.close();

    expect(importEdges()).toEqual([]);
  });

  it('질의 직전 최신화도 파서 버전이 다르면 전량 파싱한다', async () => {
    regress({ keepParserVersion: false });

    const report = await engine.refresh(repoRoot);
    engine.close();

    expect(report.status).toBe('refreshed');
    expect(importEdges()).toHaveLength(2);
  });

  it('type_only 칸이 없는 옛 DB를 열면 칸을 붙이고 표시가 오간다', () => {
    mkdirSync(dirname(dbPath), { recursive: true });
    const old = new Database(dbPath);
    old.exec(`
      CREATE TABLE cg_edges (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        kind TEXT NOT NULL,
        source_id TEXT NOT NULL,
        target_id TEXT NOT NULL,
        line INTEGER DEFAULT 0,
        updated_at REAL NOT NULL
      );
      INSERT INTO cg_edges (kind, source_id, target_id, line, updated_at)
        VALUES ('IMPORTS_FROM', 'file:/a.ts', 'file:/b.ts', 1, 0);
    `);
    old.close();

    const store = new CodeGraphStore(dbPath);
    try {
      store.upsertEdge({
        kind: EdgeKind.IMPORTS_FROM,
        sourceId: 'file:/a.ts',
        targetId: 'file:/c.ts',
        updatedAt: 0,
        typeOnly: true,
      });
      const byTarget = new Map(store.getAllEdges().map((e) => [e.targetId, e.typeOnly]));
      expect(byTarget.get('file:/b.ts')).toBeUndefined();
      expect(byTarget.get('file:/c.ts')).toBe(true);
    } finally {
      store.close();
    }
  });
});
