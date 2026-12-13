import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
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

describe('generateFromCodeGraph', () => {
  let repoRoot: string;

  beforeEach(() => {
    repoRoot = resolve(process.cwd(), '.gestalt-test', `kb-${randomUUID()}`);
    mkdirSync(repoRoot, { recursive: true });
    writeFileSync(join(repoRoot, 'token.ts'), SOURCE);
    writeFileSync(join(repoRoot, 'token-types.ts'), TYPES_ONLY);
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
});
