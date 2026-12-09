import { afterEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { MAX_ANCHOR_FILE_BYTES, buildExplainView } from '../../../src/cli/commands/explain-view.js';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function repo() {
  const base = resolve(tmpdir(), `explain-view-${randomUUID()}`);
  const root = join(base, 'repo');
  mkdirSync(join(root, 'src'), { recursive: true });
  dirs.push(base);
  writeFileSync(join(root, 'src/a.ts'), 'const a = 1;\nconst b = 2;\nexport { a, b };\n');
  writeFileSync(join(base, 'outside.ts'), 'secret\n');
  const explain = join(base, 'explain.md');
  writeFileSync(explain, '# 상수 설명\n\na와 b를 만든다. 둘을 내보낸다.\n');
  const anchors = (list: unknown) => {
    const p = join(base, `anchors-${randomUUID()}.json`);
    writeFileSync(p, JSON.stringify(list));
    return p;
  };
  return { base, root, explain, anchors };
}

describe('buildExplainView', () => {
  it('짝을 검사하고 설명본 옆에 HTML을 쓴다', () => {
    const r = repo();
    const out = buildExplainView({
      explain: r.explain,
      root: r.root,
      anchors: r.anchors([
        { id: 'make', passage: 'a와 b를 만든다', file: 'src/a.ts', lines: { start: 1, end: 2 } },
        {
          id: 'ship',
          passage: '둘을 내보낸다',
          file: 'src/a.ts',
          lines: { start: 3, end: 3 },
          note: '이름 내보내기',
        },
      ]),
    });
    expect(out.out).toBe(join(r.base, 'explain.view.html'));
    expect(out).toMatchObject({ anchors: 2, files: ['src/a.ts'] });
    const html = readFileSync(out.out, 'utf8');
    expect(html).toContain('<title>상수 설명</title>');
    expect(html).toContain('data-anchor="ship"');
  });

  it('파일 끝을 넘는 범위는 HTML을 안 쓰고 이유를 모아 던진다', () => {
    const r = repo();
    expect(() =>
      buildExplainView({
        explain: r.explain,
        root: r.root,
        anchors: r.anchors([
          { id: 'x', passage: '둘을 내보낸다', file: 'src/a.ts', lines: { start: 1, end: 9 } },
          { id: 'y', passage: '둘을 내보낸다', file: 'src/a.ts', lines: { start: 7, end: 8 } },
        ]),
      }),
    ).toThrow(/1번째 짝[\s\S]*파일 줄 수 3[\s\S]*2번째 짝/);
    expect(existsSync(join(r.base, 'explain.view.html'))).toBe(false);
  });

  it('설명본에 없는 구절과 문단 하나 안에 없는 구절, 코드 블록 안 구절을 막는다', () => {
    const r = repo();
    writeFileSync(
      r.explain,
      '# 상수 설명\n\na와 b를 만든다.\n\n둘을 내보낸다.\n\n```\nconst a = 1;\n```\n',
    );
    const run = (passage: string) => () =>
      buildExplainView({
        explain: r.explain,
        root: r.root,
        anchors: r.anchors([{ id: 'x', passage, file: 'src/a.ts', lines: { start: 1, end: 1 } }]),
      });
    expect(run('없는 말')).toThrow(/1번째 짝\(x\)의 passage: 설명본에 없는 구절이에요/);
    expect(run('만든다. 둘을')).toThrow(/문단, 목록 항목, 제목 하나 안에/);
    expect(run('const a = 1;')).toThrow(/코드 블록 안은 안 돼요/);
  });

  it('백틱으로 적은 구절도 설명본의 코드 표기와 맞춘다', () => {
    const r = repo();
    writeFileSync(r.explain, '# 상수 설명\n\n`a`와 `b`를 만든다.\n\n다시 `b`를 만든다.\n');
    const out = buildExplainView({
      explain: r.explain,
      root: r.root,
      anchors: r.anchors([
        { id: 'x', passage: '`a`와 `b`를 만든다', file: 'src/a.ts', lines: { start: 1, end: 2 } },
        { id: 'y', passage: 'b를 만든다', file: 'src/a.ts', lines: { start: 2, end: 2 } },
      ]),
    });
    expect(readFileSync(out.out, 'utf8')).toContain('<code>a</code>');
  });

  it('레포 밖을 가리키는 심링크는 읽지 않는다', () => {
    const r = repo();
    symlinkSync(join(r.base, 'outside.ts'), join(r.root, 'src/link.ts'));
    expect(() =>
      buildExplainView({
        explain: r.explain,
        root: r.root,
        anchors: r.anchors([
          { id: 'x', passage: '둘을 내보낸다', file: 'src/link.ts', lines: { start: 1, end: 1 } },
        ]),
      }),
    ).toThrow(/읽지 않은 파일\n- src\/link\.ts: 레포 밖을 가리키는 심링크라 읽지 않았어요/);
    // 읽지 않은 이유가 한 번만 나오게 engine의 '찾지 못했어요'는 빠진다
    expect(() =>
      buildExplainView({
        explain: r.explain,
        root: r.root,
        anchors: r.anchors([
          { id: 'x', passage: '둘을 내보낸다', file: 'src/link.ts', lines: { start: 1, end: 1 } },
        ]),
      }),
    ).not.toThrow(/찾지 못했어요/);
  });

  it('비밀이 들었을 수 있는 파일은 대소문자와 상관없이 읽지 않는다', () => {
    const r = repo();
    for (const name of [
      '.env',
      '.ENV.local',
      'certs/server.PEM',
      '.git/config',
      '.ssh/config',
      '.aws/config',
      'keys/id_ed25519',
      '.npmrc',
      'deploy/credentials',
      'store.JKS',
      'auth.p8',
      '.kube/config',
      '.git-credentials',
      'infra/terraform.tfstate',
      'terraform.tfstate.backup',
      'prod.tfvars',
      '.envrc',
    ]) {
      mkdirSync(dirname(join(r.root, name)), { recursive: true });
      writeFileSync(join(r.root, name), 'TOKEN=1\n');
      expect(() =>
        buildExplainView({
          explain: r.explain,
          root: r.root,
          anchors: r.anchors([
            { id: 'x', passage: '둘을 내보낸다', file: name, lines: { start: 1, end: 1 } },
          ]),
        }),
      ).toThrow(/비밀이 들었을 수 있는 파일이라 읽지 않았어요/);
      expect(() =>
        buildExplainView({
          explain: r.explain,
          root: r.root,
          anchors: r.anchors([
            { id: 'x', passage: '둘을 내보낸다', file: name, lines: { start: 1, end: 1 } },
          ]),
        }),
      ).not.toThrow(/찾지 못했어요/);
    }
  });

  it('이름이 비슷하기만 한 코드 파일과 공개 키는 읽는다', () => {
    const r = repo();
    for (const name of ['src/credentials.ts', 'keys/id_ed25519.pub']) {
      mkdirSync(dirname(join(r.root, name)), { recursive: true });
      writeFileSync(join(r.root, name), 'export const x = 1;\n');
      expect(() =>
        buildExplainView({
          explain: r.explain,
          root: r.root,
          anchors: r.anchors([
            { id: 'x', passage: '둘을 내보낸다', file: name, lines: { start: 1, end: 1 } },
          ]),
        }),
      ).not.toThrow();
    }
  });

  it('짝 파일 이름이 Object 기본 속성 이름이어도 없는 파일로 알린다', () => {
    const r = repo();
    for (const name of ['__proto__', 'constructor']) {
      expect(() =>
        buildExplainView({
          explain: r.explain,
          root: r.root,
          anchors: r.anchors([
            { id: 'x', passage: '둘을 내보낸다', file: name, lines: { start: 1, end: 1 } },
          ]),
        }),
      ).toThrow(new RegExp(`읽지 않은 파일\\n- ${name}: 파일이 없어요`));
    }
  });

  it('앞 구절과 겹치는 구절을 막고 engine 검사가 실패해도 구절 위치를 함께 알린다', () => {
    const r = repo();
    expect(() =>
      buildExplainView({
        explain: r.explain,
        root: r.root,
        anchors: r.anchors([
          { id: 'outer', passage: 'a와 b를 만든다', file: 'src/a.ts', lines: { start: 1, end: 2 } },
          { id: 'inner', passage: 'b를 만든다', file: 'src/a.ts', lines: { start: 2, end: 2 } },
        ]),
      }),
    ).toThrow(/2번째 짝\(inner\)의 passage: 앞 구절과 겹쳐요/);

    let message = '';
    try {
      buildExplainView({
        explain: r.explain,
        root: r.root,
        anchors: r.anchors([
          { id: 'x', passage: '없는 말', file: 'src/a.ts', lines: { start: 1, end: 9 } },
        ]),
      });
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).toMatch(/파일 끝|줄/);
    expect(message).toMatch(/1번째 짝\(x\)의 passage: 설명본에 없는 구절이에요/);
  });

  it('1MB를 넘는 파일은 읽지 않는다', () => {
    const r = repo();
    writeFileSync(join(r.root, 'src/big.ts'), 'x'.repeat(MAX_ANCHOR_FILE_BYTES + 1));
    expect(() =>
      buildExplainView({
        explain: r.explain,
        root: r.root,
        anchors: r.anchors([
          { id: 'x', passage: '둘을 내보낸다', file: 'src/big.ts', lines: { start: 1, end: 1 } },
        ]),
      }),
    ).toThrow(/src\/big\.ts: 크기가 1MB를 넘어 읽지 않았어요/);
    expect(() =>
      buildExplainView({
        explain: r.explain,
        root: r.root,
        anchors: r.anchors([
          { id: 'x', passage: '둘을 내보낸다', file: 'src/big.ts', lines: { start: 1, end: 1 } },
        ]),
      }),
    ).not.toThrow(/찾지 못했어요/);
  });

  it('engine 검사가 실패해도 구절 번호는 원래 짝 순서를 따른다', () => {
    const r = repo();
    expect(() =>
      buildExplainView({
        explain: r.explain,
        root: r.root,
        anchors: r.anchors([
          { passage: 'x' },
          { id: 'b', passage: '없는 말', file: 'src/a.ts', lines: { start: 1, end: 1 } },
        ]),
      }),
    ).toThrow(/2번째 짝\(b\)의 passage: 설명본에 없는 구절이에요/);
  });

  it('설명본 첫 줄이 제목이 아니면 페이지 제목은 파일 이름이다', () => {
    const r = repo();
    const explain = join(r.base, 'plain.md');
    writeFileSync(explain, 'a와 b를 만든다.\n\n## 동작\n\n둘을 내보낸다.\n');
    const out = buildExplainView({
      explain,
      root: r.root,
      anchors: r.anchors([
        { id: 'x', passage: '둘을 내보낸다', file: 'src/a.ts', lines: { start: 3, end: 3 } },
      ]),
    });
    const html = readFileSync(out.out, 'utf8');
    expect(html).toContain('<title>plain</title>');
    expect(html).not.toContain('<title>동작</title>');
  });

  it('--out은 .html이어야 하고 이 명령이 쓴 HTML만 덮어쓴다', () => {
    const r = repo();
    const anchors = r.anchors([
      { id: 'x', passage: '둘을 내보낸다', file: 'src/a.ts', lines: { start: 3, end: 3 } },
    ]);
    const build = (out: string) =>
      buildExplainView({ explain: r.explain, root: r.root, anchors, out });

    expect(() => build(join(r.base, 'view.md'))).toThrow(/\.html 파일이어야 해요/);

    const mine = join(r.base, 'mine.HTML');
    build(mine);
    expect(() => build(mine)).not.toThrow();

    const other = join(r.base, 'other.html');
    writeFileSync(other, '<p>남의 파일</p>');
    expect(() => build(other)).toThrow(/이미 있는 다른 파일이라 덮어쓰지 않았어요/);
    expect(readFileSync(other, 'utf8')).toBe('<p>남의 파일</p>');

    // 본문에 같은 표식이 있어도 이 명령이 쓴 머리로 시작하지 않으면 남의 파일이다
    const lookalike = join(r.base, 'lookalike.html');
    writeFileSync(lookalike, '<!doctype html><p data-xv-root>남의 파일</p>');
    expect(() => build(lookalike)).toThrow(/이미 있는 다른 파일이라 덮어쓰지 않았어요/);

    const link = join(r.base, 'link.html');
    symlinkSync(mine, link);
    expect(() => build(link)).toThrow(/심링크라 덮어쓰지 않았어요/);
  });

  it('모르는 보기 이름과 JSON이 아닌 짝 파일을 막는다', () => {
    const r = repo();
    const bad = join(r.base, 'bad.json');
    writeFileSync(bad, '{');
    expect(() => buildExplainView({ explain: r.explain, root: r.root, anchors: bad })).toThrow(
      /JSON/,
    );
    expect(() =>
      buildExplainView({ explain: r.explain, root: r.root, anchors: bad, view: 'wide' }),
    ).toThrow(/--view/);
  });

  it('코드와 설명본, 구절, 메모의 비밀값을 가리고 코드 줄 수는 지킨다', () => {
    const r = repo();
    // 시크릿 스캐너에 안 걸리게 실행할 때 조각을 이어 만든다
    const pw = ['Sup3r', 'S3cret', '92'].join('');
    const keyBegin = ['-----BEGIN ', 'RSA PRIVATE', ' KEY-----'].join('');
    const keyEnd = ['-----END ', 'RSA PRIVATE', ' KEY-----'].join('');
    writeFileSync(
      join(r.root, 'src/config.ts'),
      [
        `const dbPassword = "${pw}";`,
        keyBegin,
        ['MIIEow', 'IBAAKCAQEA'].join(''),
        keyEnd,
        'export const port = 8080;',
      ].join('\n') + '\n',
    );
    writeFileSync(r.explain, `# 설정\n\nPGPASSWORD=${pw} 로 접속한다.\n\n포트를 정한다.\n`);
    const out = buildExplainView({
      explain: r.explain,
      root: r.root,
      anchors: r.anchors([
        {
          id: 'pw',
          passage: `PGPASSWORD=${pw} 로 접속한다`,
          file: 'src/config.ts',
          lines: { start: 1, end: 1 },
          note: `password=${pw}`,
        },
        // 5번째 줄은 원문에서도 5번째 줄이다. 개인 키 블록이 한 줄로 줄면 범위가 어긋난다
        {
          id: 'port',
          passage: '포트를 정한다',
          file: 'src/config.ts',
          lines: { start: 5, end: 5 },
        },
      ]),
    });
    const html = readFileSync(out.out, 'utf8');
    expect(html).not.toContain(pw);
    expect(html).not.toContain('MIIEow');
    expect(html).toContain('[비밀값]');
    expect(html).toContain('export const port = 8080;');
    expect(out.masked).toBeGreaterThanOrEqual(4);
  });
});
