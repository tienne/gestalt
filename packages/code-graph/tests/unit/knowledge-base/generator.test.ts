import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import Database from 'better-sqlite3';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { CodeGraphEngine } from '#code-graph/code-graph/engine.js';
import { generateFromCodeGraph } from '#code-graph/knowledge-base/generator.js';

const SOURCE = [
  'export function parseToken(raw: string): string {',
  '  return raw.trim();',
  '}',
  '',
  'export class TokenStore {',
  '  get(key: string): string | undefined {',
  '    return undefined;',
  '  }',
  '}',
  '',
].join('\n');

const TYPES_ONLY = [
  'export interface TokenOptions {',
  '  ttl: number;',
  '}',
  '',
  'export type TokenKind = "access" | "refresh";',
  '',
].join('\n');

const MIXED = [
  'export function loadToken(): string {',
  "  return '';",
  '}',
  '',
  'export interface LoadOptions {',
  '  force: boolean;',
  '}',
  '',
].join('\n');

const JAVA_SOURCE = [
  'package demo;',
  '',
  'public class TokenService {',
  '    public String issueToken(String user) {',
  '        return user;',
  '    }',
  '',
  '    private void revokeToken(String token) {',
  '    }',
  '}',
  '',
].join('\n');

const OBJC_SOURCE = [
  '#import <Foundation/Foundation.h>',
  '',
  '@implementation TokenCache',
  '- (void)clearCache {',
  '}',
  '+ (instancetype)sharedCache {',
  '  return nil;',
  '}',
  '@end',
  '',
].join('\n');

describe('generateFromCodeGraph', () => {
  let repoRoot: string;

  beforeEach(() => {
    repoRoot = resolve(process.cwd(), '.gestalt-test', `kb-${randomUUID()}`);
    mkdirSync(repoRoot, { recursive: true });
    writeFileSync(join(repoRoot, 'token.ts'), SOURCE);
    writeFileSync(join(repoRoot, 'token-types.ts'), TYPES_ONLY);
    writeFileSync(join(repoRoot, 'mixed.ts'), MIXED);
    writeFileSync(join(repoRoot, 'TokenService.java'), JAVA_SOURCE);
    writeFileSync(join(repoRoot, 'TokenCache.m'), OBJC_SOURCE);
    const engine = new CodeGraphEngine();
    engine.build(repoRoot, { mode: 'full' });
    engine.close();
  });

  afterEach(() => {
    if (existsSync(repoRoot)) rmSync(repoRoot, { recursive: true, force: true });
  });

  it('파일에 든 함수와 클래스를 절로 나눠 적고 앞 20줄 폴백을 쓰지 않는다', async () => {
    const entries = await generateFromCodeGraph(repoRoot);
    const entry = entries.find((e) => e.title === 'token.ts');

    expect(entry).toBeDefined();
    expect(entry!.content).toContain('### Functions\n- parseToken');
    expect(entry!.content).toContain('### Classes\n- TokenStore');
    expect(entry!.content).not.toContain('```');
  });

  it('클래스 메서드도 Functions 절에 적는다', async () => {
    const entries = await generateFromCodeGraph(repoRoot);
    const entry = entries.find((e) => e.title === 'token.ts');

    expect(entry!.content).toMatch(/### Functions\n(- .+\n)*- get\b/);
  });

  it('인터페이스와 타입 별칭만 든 TS 파일도 Types 절로 적는다', async () => {
    const entries = await generateFromCodeGraph(repoRoot);
    const entry = entries.find((e) => e.title === 'token-types.ts');

    expect(entry).toBeDefined();
    expect(entry!.content).toContain('### Types\n- ');
    expect(entry!.content).toContain('TokenOptions');
    expect(entry!.content).toContain('TokenKind');
    expect(entry!.content).not.toContain('```');
  });

  it('fileDeclarations는 상대 경로로 불러도 같은 선언을 돌려준다', () => {
    const engine = new CodeGraphEngine();
    try {
      const byRel = engine.fileDeclarations(repoRoot, 'token.ts').map((n) => n.name);
      const byAbs = engine
        .fileDeclarations(repoRoot, join(repoRoot, 'token.ts'))
        .map((n) => n.name);

      expect(byRel).toEqual(expect.arrayContaining(['TokenStore', 'parseToken']));
      expect(byAbs.sort()).toEqual(byRel.sort());
    } finally {
      engine.close();
    }
  });

  it('옛 파서 버전으로 만든 그래프면 다시 파싱해서 타입 선언을 빠뜨리지 않는다', async () => {
    // 파서 버전 1은 TS 인터페이스와 타입 별칭에 파일 CONTAINS 엣지를 안 만들었다
    const db = new Database(join(repoRoot, '.gestalt', 'code-graph.db'));
    db.prepare(`DELETE FROM cg_edges WHERE kind = 'CONTAINS' AND target_id LIKE 'type:%'`).run();
    db.prepare(`UPDATE cg_meta SET value = '1' WHERE key = 'parser_version'`).run();
    db.close();

    const entries = await generateFromCodeGraph(repoRoot);
    const entry = entries.find((e) => e.title === 'mixed.ts');

    expect(entry).toBeDefined();
    expect(entry!.content).toContain('### Functions\n- loadToken');
    expect(entry!.content).toContain('### Types\n- LoadOptions');
  });

  it('Java 클래스 안의 메서드도 Functions 절에 적는다', async () => {
    const entries = await generateFromCodeGraph(repoRoot);
    const entry = entries.find((e) => e.title === 'TokenService.java');

    expect(entry).toBeDefined();
    expect(entry!.content).toContain('### Classes\n- TokenService');
    expect(entry!.content).toMatch(/### Functions\n(- .+\n)*- issueToken\n/);
    expect(entry!.content).toMatch(/### Functions\n(- .+\n)*- revokeToken\n/);
  });

  it('Objective-C @implementation 안의 메서드도 Functions 절에 적는다', async () => {
    const entries = await generateFromCodeGraph(repoRoot);
    const entry = entries.find((e) => e.title === 'TokenCache.m');

    expect(entry).toBeDefined();
    expect(entry!.content).toContain('### Classes\n- TokenCache');
    expect(entry!.content).toMatch(/### Functions\n(- .+\n)*- clearCache\n/);
    expect(entry!.content).toMatch(/### Functions\n(- .+\n)*- sharedCache\n/);
  });
});
