import { afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import {
  readStackSignals,
  envNames,
  listRepoFiles,
  WALK_FILE_LIMIT,
  goDeps,
  importsOf,
  npmDeps,
  pipDeps,
} from '../../../src/mcp/tools/architecture-tour-signals.js';

describe('투어 스택 신호 파서', () => {
  it('npm 의존성을 필드별로 읽고 devDependencies에만 dev를 붙인다', () => {
    const text = JSON.stringify({
      dependencies: { react: '^18' },
      devDependencies: { vitest: '^3' },
    });
    expect(npmDeps('package.json', text)).toEqual([
      { name: 'react', source: 'package.json' },
      { name: 'vitest', source: 'package.json', dev: true },
    ]);
    expect(npmDeps('package.json', '{not json')).toEqual([]);
  });

  it('requirements.txt는 주석과 옵션 줄을 건너뛰고 dev 파일이면 dev를 붙인다', () => {
    const text = '# 주석\n-r base.txt\nDjango>=4\n\n  requests==2.0\n';
    expect(pipDeps('requirements.txt', text).map((d) => d.name)).toEqual(['Django', 'requests']);
    expect(pipDeps('requirements-dev.txt', 'pytest\n')).toEqual([
      { name: 'pytest', source: 'requirements-dev.txt', dev: true },
    ]);
  });

  it('pyproject는 project dependencies와 poetry 표를 읽고 python은 뺀다', () => {
    const text = [
      '[project]',
      'dependencies = ["fastapi>=0.1", "uvicorn"]',
      '',
      '[tool.poetry.dependencies]',
      'python = "^3.11"',
      'sqlalchemy = "^2"',
      '',
      '[tool.other]',
      'x = 1',
    ].join('\n');
    expect(pipDeps('pyproject.toml', text).map((d) => d.name)).toEqual([
      'fastapi',
      'uvicorn',
      'sqlalchemy',
    ]);
  });

  it('go.mod는 require 블록과 한 줄 require를 읽고 indirect는 뺀다', () => {
    const text = [
      'module x',
      'require (',
      '\tgithub.com/gin-gonic/gin v1.9.0',
      '\tgolang.org/x/sys v0.1.0 // indirect',
      ')',
      'require github.com/lib/pq v1.10.0',
    ].join('\n');
    expect(goDeps('go.mod', text).map((d) => d.name)).toEqual([
      'github.com/gin-gonic/gin',
      'github.com/lib/pq',
    ]);
  });

  it('.env 예시에서는 이름만 읽는다', () => {
    expect(envNames('DATABASE_URL=postgres://x\nexport API_KEY=abc\nlower=1\n# C=1\n')).toEqual([
      'DATABASE_URL',
      'API_KEY',
    ]);
  });

  it('import를 생태계별로 읽고 파이썬 상대 import는 뺀다', () => {
    expect(importsOf('a.ts', "import x from 'react';\nconst y = require('pg');\n")).toEqual([
      { file: 'a.ts', specifier: 'react' },
      { file: 'a.ts', specifier: 'pg' },
    ]);
    expect(
      importsOf('a.py', 'from flask import Flask\nimport os.path\nfrom .local import x\n'),
    ).toEqual([
      { file: 'a.py', specifier: 'flask', ecosystem: 'pip' },
      { file: 'a.py', specifier: 'os.path', ecosystem: 'pip' },
    ]);
    expect(
      importsOf('a.go', 'import (\n\t"fmt"\n\t"github.com/lib/pq"\n)\nimport "os"\n').map(
        (i) => i.specifier,
      ),
    ).toEqual(['fmt', 'github.com/lib/pq', 'os']);
  });

  it('CRLF 줄과 들여쓴 import도 읽는다', () => {
    expect(importsOf('a.ts', "  import x from 'react';\r\nimport('pg');\r\n")).toEqual([
      { file: 'a.ts', specifier: 'react' },
      { file: 'a.ts', specifier: 'pg' },
    ]);
    expect(
      importsOf(
        'a.py',
        'from flask import Flask\r\n    import os.path\r\n\tfrom .local import x\r\n',
      ),
    ).toEqual([
      { file: 'a.py', specifier: 'flask', ecosystem: 'pip' },
      { file: 'a.py', specifier: 'os.path', ecosystem: 'pip' },
    ]);
    expect(
      pipDeps('pyproject.toml', '[project]\r\n  dependencies = [\r\n  "requests",\r\n]\r\n').map(
        (d) => d.name,
      ),
    ).toEqual(['requests']);
  });

  // 남의 레포를 읽는 자리라 공백 덩어리 하나로 투어 호출이 멈추면 안 된다
  it('공백 64KB와 안 닫힌 블록 반복 입력을 빠르게 끝낸다', { timeout: 30_000 }, () => {
    const inputs: Array<[string, string]> = [
      ['a.ts', `import${' '.repeat(64 * 1024)}`],
      ['a.py', ' '.repeat(64 * 1024)],
      ['a.py', '\n'.repeat(64 * 1024)],
      ['pyproject.toml', ' '.repeat(64 * 1024)],
      ['pyproject.toml', '\n'.repeat(64 * 1024)],
      // 닫는 괄호가 없는 블록이 여럿이면 여는 자리마다 파일 끝까지 다시 훑으면 안 된다
      ['pyproject.toml', 'dependencies = [\n'.repeat(14 * 1024)],
      ['a.go', 'import (\n'.repeat(28 * 1024)],
      ['go.mod', 'require (\n'.repeat(25 * 1024)],
    ];
    for (const [path, text] of inputs) {
      let best = Infinity;
      for (let i = 0; i < 3; i++) {
        const t = performance.now();
        if (path === 'pyproject.toml') pipDeps(path, text);
        else if (path === 'go.mod') goDeps(path, text);
        else importsOf(path, text);
        best = Math.min(best, performance.now() - t);
      }
      expect(best, path).toBeLessThan(100);
    }
  });

  it('닫힌 블록 뒤에 안 닫힌 블록이 이어져도 닫힌 블록의 의존성은 남긴다', () => {
    const py = `[project]\ndependencies = [\n  "requests",\n]\n${'dependencies = [\n'.repeat(1024)}`;
    expect(pipDeps('pyproject.toml', py).map((d) => d.name)).toEqual(['requests']);
    const mod = `module x\n\nrequire (\n\tgithub.com/pkg/errors v0.9.1\n)\n${'require (\n'.repeat(1024)}`;
    expect(goDeps('go.mod', mod).map((d) => d.name)).toContain('github.com/pkg/errors');
    const go = `import (\n\t"github.com/lib/pq"\n)\n${'import (\n'.repeat(1024)}`;
    expect(importsOf('a.go', go).map((d) => d.specifier)).toContain('github.com/lib/pq');
  });
});

describe('투어 매니페스트 읽기', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  it('레포 밖을 가리키는 매니페스트 심링크는 읽지 않는다', () => {
    const base = resolve(tmpdir(), `tour-signals-${randomUUID()}`);
    dirs.push(base);
    const root = join(base, 'repo');
    mkdirSync(join(root, 'web'), { recursive: true });
    writeFileSync(join(base, 'outside.example'), 'OUTSIDE_NAME=1\n');
    symlinkSync(join(base, 'outside.example'), join(root, '.env.example'));
    writeFileSync(join(root, 'web/.env.sample'), 'INSIDE_NAME=1\n');

    const signals = readStackSignals(root, ['.env.example', 'web/.env.sample']);
    expect(signals.env).toEqual(['INSIDE_NAME']);
  });
});

describe('git 레포가 아닐 때 파일 목록 훑기', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  function scratch(): string {
    const root = resolve(tmpdir(), `tour-walk-${randomUUID()}`);
    mkdirSync(root, { recursive: true });
    dirs.push(root);
    return root;
  }

  it('상한과 같은 개수면 잘리지 않고 하나 넘치면 잘렸다고 알린다', { timeout: 60_000 }, () => {
    const root = scratch();
    for (let i = 0; i < WALK_FILE_LIMIT; i++) writeFileSync(join(root, `f${i}.txt`), '');

    const exact = listRepoFiles(root);
    expect(exact.files).toHaveLength(WALK_FILE_LIMIT);
    expect(exact.truncated).toBe(false);

    writeFileSync(join(root, 'extra.txt'), '');
    const over = listRepoFiles(root);
    expect(over.files).toHaveLength(WALK_FILE_LIMIT);
    expect(over.truncated).toBe(true);
  });

  it('루트 아래 네 단계 디렉토리까지만 내려가고 건너뛸 디렉토리는 어느 깊이든 뺀다', () => {
    const root = scratch();
    const files = [
      'a/b/c/d/in.ts',
      'a/b/c/d/e/out.ts',
      'node_modules/x.js',
      'web/dist/y.js',
      'pkg/build/z.js',
      'src/app.ts',
    ];
    for (const rel of files) {
      mkdirSync(join(root, rel, '..'), { recursive: true });
      writeFileSync(join(root, rel), '');
    }

    expect(listRepoFiles(root)).toEqual({
      files: ['a/b/c/d/in.ts', 'src/app.ts'],
      truncated: false,
    });
  });
});
