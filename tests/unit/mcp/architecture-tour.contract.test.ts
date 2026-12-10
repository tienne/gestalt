/**
 * ges_architecture tour 액션. code-graph 결과(링 값, hot spot)가 투어에 그대로 실리는지와
 * 설명 없이 그리기, 비밀값 가리기, 바뀜 표시, 기능 그룹 경계를 본다.
 */
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { codeGraphEngine, HUB_MIN_FAN_IN } from '#code-graph/code-graph/index.js';
import type { HotSpotReport } from '#code-graph/code-graph/index.js';
import type { TourData } from '#viewer/architecture/tour.js';
import { TOUR_SECTIONS } from '#viewer/architecture/tour.js';
import { handleArchitecturePassthrough } from '../../../src/mcp/tools/architecture-passthrough.js';
import { handleCodeGraphPassthrough } from '../../../src/mcp/tools/code-graph-passthrough.js';

// 비밀값처럼 생긴 테스트 값. 시크릿 스캐너에 안 걸리게 실행할 때 조각을 이어 만든다
const FAKE_TOKEN = ['gh', 'p_', 'Q7wX2kLm9PzR4tYb8NcV1aHs6DfJ3gUe5KoI'].join('');
const FAKE_PASSWORD = ['Tr', '0ub', '4dor', '-', 'x9Kq2LmZ'].join('');

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function git(root: string, args: string[]): void {
  execFileSync(
    'git',
    ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args],
    {
      stdio: 'ignore',
    },
  );
}

function write(root: string, rel: string, content: string): void {
  mkdirSync(dirname(join(root, rel)), { recursive: true });
  writeFileSync(join(root, rel), content);
}

/**
 * 서버(express)와 화면(react), DB(pg)를 쓰는 작은 앱. util.ts가 허브이고 db.ts에 비밀값이 있다.
 * git 커밋을 하나 만들어 기준 커밋이 잡힌다
 */
function appRepo(): string {
  const root = resolve(process.cwd(), '.gestalt-test', `architecture-tour-${randomUUID()}`);
  roots.push(root);
  write(
    root,
    'package.json',
    JSON.stringify({
      name: 'shop-fixture',
      main: 'dist/index.js',
      dependencies: { express: '^4', react: '^18', 'react-dom': '^18', pg: '^8' },
      devDependencies: { vitest: '^3' },
    }),
  );
  write(root, '.env.example', 'DATABASE_URL=\nPOSTGRES_HOST=\n');
  write(
    root,
    'src/index.ts',
    "import express from 'express';\nimport { routes } from './routes.js';\nexport const app = express();\nroutes(app);\n",
  );
  write(
    root,
    'src/routes.ts',
    "import { query } from './db.js';\nimport { log } from './util.js';\nexport function routes(app: unknown) {\n  log(app);\n  return query;\n}\n",
  );
  write(
    root,
    'src/db.ts',
    `import pg from 'pg';\nimport { log } from './util.js';\nconst token = "${FAKE_TOKEN}";\nconst url = "postgres://app:${FAKE_PASSWORD}@db.local/shop";\nexport const query = () => log(new pg.Pool({ connectionString: url }), token);\n`,
  );
  write(
    root,
    'src/web/app.tsx',
    "import React from 'react';\nimport { log } from '../util.js';\nexport const App = () => { log(React); return null; };\n",
  );
  for (let i = 0; i < HUB_MIN_FAN_IN; i++) {
    write(
      root,
      `src/jobs/job${i}.ts`,
      `import { log } from '../util.js';\nexport const job${i} = () => log(${i});\n`,
    );
  }
  write(
    root,
    'src/util.ts',
    'export function log(...args: unknown[]) {\n  return args.length;\n}\n',
  );
  write(root, 'tests/util.test.ts', "import { log } from '../src/util.js';\nlog();\n");
  git(root, ['init', '-q']);
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', 'init']);
  codeGraphEngine.build(root, { mode: 'full' });
  return root;
}

interface TourReply {
  ok: true;
  htmlPath: string;
  dataPath: string;
  summary: {
    stops: number;
    changedStops: number;
    entrySource: string;
    layers: string[];
    scan?: Record<string, unknown>;
  };
  describe?: { stops: Array<{ path: string }>; sketch: Array<{ id: string }> };
  warnings: Array<{ code: string; message: string }>;
}

async function tour(root: string, extra: Record<string, unknown> = {}): Promise<TourReply> {
  return (await handleArchitecturePassthrough({
    action: 'tour',
    repoRoot: root,
    ...extra,
  } as never)) as TourReply;
}

function readData(path: string): TourData {
  return JSON.parse(readFileSync(path, 'utf-8')) as TourData;
}

describe('ges_architecture tour', () => {
  it('설명 없이도 다섯 섹션 HTML과 투어 데이터를 쓴다', async () => {
    const root = appRepo();
    const r = await tour(root);

    expect(r.ok).toBe(true);
    expect(r.htmlPath).toBe(join(root, '.gestalt', 'architecture', 'tour.html'));
    const html = readFileSync(r.htmlPath, 'utf-8');
    const order = TOUR_SECTIONS.map((s) => html.indexOf(`data-section="${s.id}"`));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(html).not.toMatch(/\b(?:src|href)="https?:/);
    expect(html).toContain("connect-src 'none'");

    const data = readData(r.dataPath);
    expect(data.stops.length).toBeGreaterThanOrEqual(7);
    expect(data.stops.length).toBeLessThanOrEqual(10);
    expect(data.stops[0]).toMatchObject({ path: 'src/index.ts', role: 'entry' });
    // 진입점을 안 줬으니 package.json main에서 읽은 후보로 골랐다
    expect(r.summary.entrySource).toBe('manifest');
    expect(r.summary.scan).toEqual({
      scanned: data.counts.codeFiles,
      total: data.counts.codeFiles,
      truncated: false,
      repoFilesTruncated: false,
    });
    expect(html).not.toContain('class="scan-note');
    expect(data.stops.every((s) => s.description === undefined)).toBe(true);
    // 앱 모양 그림: 사용자 → 화면, 서버 → 외부 도구
    expect(r.summary.layers).toEqual(['ui', 'server']);
    expect(data.sketch.shape).toBe('app');
    expect(data.sketch.nodes.map((n) => n.id)).toEqual(
      expect.arrayContaining(['you', 'layer:ui', 'layer:server', 'tool:postgres']),
    );
    expect(html).toContain('id="walk-frame"');
    expect(r.describe?.stops.map((s) => s.path)).toEqual(data.stops.map((s) => s.path));
  });

  it('줄 수를 센 코드 파일과 그 레이어를 트리맵 데이터로 싣고 파일 섹션에 그린다', async () => {
    const root = appRepo();
    const r = await tour(root);
    const data = readData(r.dataPath);
    const byPath = new Map(data.treemap.map((f) => [f.path, f]));

    expect(data.treemap.map((f) => f.path)).toEqual([...byPath.keys()].sort());
    expect(byPath.get('src/routes.ts')).toEqual({ path: 'src/routes.ts', lines: 6 });
    expect(byPath.get('src/web/app.tsx')?.layer).toBe('ui');
    expect(byPath.get('src/index.ts')?.layer).toBe('server');
    for (const s of data.stops) expect(byPath.has(s.path)).toBe(true);

    const html = readFileSync(r.htmlPath, 'utf-8');
    const files = html.slice(html.indexOf('data-section="files"'));
    expect(files.indexOf('<svg class="treemap"')).toBeGreaterThan(0);
    expect(files.indexOf('<svg class="treemap"')).toBeLessThan(files.indexOf('</section>'));
  });

  it('투어 파일의 링 값이 blast_radius 응답의 ring과 같다', async () => {
    const root = appRepo();
    const data = readData((await tour(root)).dataPath);

    for (const stop of data.stops) {
      const br = (await handleCodeGraphPassthrough({
        action: 'blast_radius',
        repoRoot: root,
        changedFiles: [stop.path],
      })) as { ring: Record<string, unknown> };
      const { svg, ...counts } = stop.ring!;
      expect(svg.startsWith('<svg')).toBe(true);
      expect(counts).toEqual(br.ring);
    }
  });

  it('hot spot 문장과 판정이 hot_spots 액션과 같다', async () => {
    const root = appRepo();
    const data = readData((await tour(root)).dataPath);
    const hs = (await handleCodeGraphPassthrough({
      action: 'hot_spots',
      repoRoot: root,
    })) as HotSpotReport;

    expect(data.hotSpots.sentences).toEqual(hs.sentences);
    const all = [...hs.hubs, ...hs.largeFiles, ...hs.cycles, ...hs.untested];
    expect(data.hotSpots.items.map((i) => [i.kind, i.sentence])).toEqual(
      all.map((h) => [h.kind, h.sentence]),
    );
    const util = data.stops.find((s) => s.path === 'src/util.ts');
    expect(util?.role).toBe('hub');
    expect(util?.hotSpotKinds).toContain('hub');
  });

  it('코드와 설명의 비밀값을 HTML과 저장본에서 가리고 경고를 돌려준다', async () => {
    const root = appRepo();
    const first = await tour(root);
    const stops = readData(first.dataPath).stops;
    expect(stops.some((s) => s.path === 'src/db.ts')).toBe(true);
    expect(first.warnings.some((w) => w.code === 'SECRET_MASKED')).toBe(true);

    const second = await tour(root, {
      tourDescriptions: { overview: `토큰 ${FAKE_TOKEN}으로 접속한다` },
    });
    expect(second.warnings.some((w) => w.code === 'SECRET_MASKED')).toBe(true);
    for (const path of [first.htmlPath, first.dataPath]) {
      const text = readFileSync(path, 'utf-8');
      expect(text).not.toContain(FAKE_TOKEN);
      expect(text).not.toContain(FAKE_PASSWORD);
    }
  });

  it('기준 커밋 뒤 바뀐 투어 파일에만 바뀜 표시를 붙인다', async () => {
    const root = appRepo();
    await tour(root);
    writeFileSync(join(root, 'src/routes.ts'), 'export const routes = () => 1;\n');

    const r = await tour(root, { tourDescriptions: {} });
    expect(r.summary.changedStops).toBe(1);
    const html = readFileSync(r.htmlPath, 'utf-8');
    expect(html).toMatch(/기준 커밋 <code>[0-9a-f]{7}<\/code>/);
    expect(html.match(/<span class="badge changed">바뀜<\/span>/g)?.length).toBeGreaterThan(0);
    // 파일 섹션 맨 위 트리맵에도 같은 경로가 있어 목록부터 자른다
    const routesItem = html
      .slice(html.indexOf('<div class="tour-order"', html.indexOf('data-section="files"')))
      .split('<li')
      .find((li) => li.includes('src/routes.ts'));
    expect(routesItem).toContain('바뀜');
  });

  it('설명을 붙여 다시 그리고 모르는 경로는 경고로 돌려준다', async () => {
    const root = appRepo();
    const first = await tour(root);
    const before = readFileSync(first.dataPath, 'utf-8');

    const r = await tour(root, {
      reader: 'peer',
      tourDescriptions: {
        overview: '주문을 받아 DB에 쓰는 작은 서버다.',
        stops: { 'src/util.ts': '로그를 남긴다.', 'src/nope.ts': '없는 파일' },
        scenarios: [
          {
            title: '주문 한 건',
            steps: [{ from: 'you', to: 'layer:ui', label: '주문을 누른다' }],
          },
        ],
      },
    });

    expect(r.ok).toBe(true);
    expect(r.warnings.map((w) => w.code)).toContain('UNKNOWN_STOP');
    const html = readFileSync(r.htmlPath, 'utf-8');
    expect(html).toContain('주문을 받아 DB에 쓰는 작은 서버다.');
    expect(html).toContain('로그를 남긴다.');
    expect(html).toContain('data-reader="peer"');
    expect(html).toContain('주문 한 건');
    // 저장본은 설명 없는 데이터 그대로라 다시 불러도 설명이 겹치지 않는다
    expect(readFileSync(first.dataPath, 'utf-8')).toBe(before);
  });

  it('처음 호출의 reader를 저장해 reader 없이 설명을 붙여도 같은 쪽으로 연다', async () => {
    const root = appRepo();
    await tour(root, { reader: 'nontech' });
    const r = await tour(root, { tourDescriptions: { overview: '작은 가게 서버다.' } });

    expect(r.ok).toBe(true);
    const html = readFileSync(r.htmlPath, 'utf-8');
    expect(html).toContain('data-reader="nontech"');
    // 저장본을 거친 code-graph 링 SVG는 허용 목록을 통과해 그대로 그려진다
    expect(html).toContain('class="blast-ring"');
  });

  it('저장본 모양이 틀리면 STALE_TOUR로 다시 돌리게 한다', async () => {
    const root = appRepo();
    const first = await tour(root);
    const data = JSON.parse(readFileSync(first.dataPath, 'utf-8')) as {
      stops: Array<{ role: string }>;
    };
    data.stops[0]!.role = 'entry" onmouseover="x';
    writeFileSync(first.dataPath, JSON.stringify(data));

    const r = (await tour(root, { tourDescriptions: {} })) as unknown as {
      ok: boolean;
      errors: Array<{ code: string; message: string }>;
    };
    expect(r.ok).toBe(false);
    expect(r.errors[0]?.code).toBe('STALE_TOUR');
    expect(r.errors[0]?.message).toContain('stops.0.role');
  });

  it('저장본의 링 SVG가 허용 목록 밖이면 버리고 그린다', async () => {
    const root = appRepo();
    const first = await tour(root);
    const data = JSON.parse(readFileSync(first.dataPath, 'utf-8')) as {
      stops: Array<{ ring?: { svg: string } }>;
    };
    for (const s of data.stops) {
      if (s.ring)
        s.ring.svg = '<svg xmlns="http://www.w3.org/2000/svg"><circle/onclick=x></circle></svg>';
    }
    writeFileSync(first.dataPath, JSON.stringify(data));

    const r = await tour(root, { tourDescriptions: {} });
    expect(r.ok).toBe(true);
    const html = readFileSync(r.htmlPath, 'utf-8');
    expect(html).not.toContain('onclick');
    expect(html).not.toContain('class="blast-ring"');
  });

  it('레포 밖 진입점 입력은 빼고 경고로 알린다', async () => {
    const root = appRepo();
    const r = await tour(root, { entryFiles: ['../outside.ts', '/etc/hosts', 'src/index.ts'] });

    expect(r.ok).toBe(true);
    expect(r.warnings.filter((w) => w.code === 'ENTRY_OUTSIDE_REPO')).toHaveLength(2);
    expect(r.summary.entrySource).toBe('given');
  });

  it('그래프의 파일이 레포 밖을 가리키면 정류장 코드를 읽지 않는다', async () => {
    const root = appRepo();
    const outside = `${root}-outside.ts`;
    roots.push(outside);
    writeFileSync(outside, 'export const leaked = "outside-marker";\n');
    rmSync(join(root, 'src/util.ts'));
    symlinkSync(outside, join(root, 'src/util.ts'));

    // 최신화를 끄면 그래프는 빌드 때의 경로를 그대로 들고 있어 심어 둔 DB와 같은 자리가 된다
    process.env['GESTALT_NO_REFRESH'] = '1';
    let data: TourData;
    try {
      data = readData((await tour(root)).dataPath);
    } finally {
      delete process.env['GESTALT_NO_REFRESH'];
    }
    const stop = data.stops.find((s) => s.path === 'src/util.ts');
    expect(stop).toBeDefined();
    expect(stop!.code).toBe('');
    expect(stop!.codeTruncated).toBe(true);
    expect(JSON.stringify(data)).not.toContain('outside-marker');
  });

  it('크기 상한을 넘는 정류장 파일은 앞부분만 싣고 잘렸다고 표시한다', async () => {
    const root = appRepo();
    const head = 'export function log(...args: unknown[]) {\n  return args.length;\n}\n';
    writeFileSync(join(root, 'src/util.ts'), head + '// pad\n'.repeat(Math.ceil((300 * 1024) / 7)));

    const data = readData((await tour(root)).dataPath);
    const stop = data.stops.find((s) => s.path === 'src/util.ts');
    expect(stop).toBeDefined();
    expect(stop!.code.startsWith(head)).toBe(true);
    expect(stop!.codeTruncated).toBe(true);
  });

  it('설명 없이 먼저 돌리지 않았으면 MISSING_INPUT, 그래프가 없으면 MISSING_GRAPH', async () => {
    const root = resolve(process.cwd(), '.gestalt-test', `architecture-tour-${randomUUID()}`);
    roots.push(root);
    write(root, 'src/a.ts', 'export const a = 1;\n');

    const noData = (await tour(root, { tourDescriptions: {} })) as unknown as {
      errors: Array<{ code: string }>;
    };
    expect(noData.errors[0]?.code).toBe('MISSING_INPUT');
    const noGraph = (await tour(root)) as unknown as { errors: Array<{ code: string }> };
    expect(noGraph.errors[0]?.code).toBe('MISSING_GRAPH');
    expect(existsSync(join(root, '.gestalt', 'architecture', 'tour.html'))).toBe(false);
  });
});

describe('투어 경계', () => {
  const repo = resolve(__dirname, '../../..');

  // 원리와 설계 이유를 설명하는 화면이라 투어가 아니다
  const NOT_TOUR_SKILLS = new Set(['onboarding']);

  it('투어는 새 스킬 디렉토리 없이 architecture 스킬 안에 둔다', () => {
    const skills = readdirSync(join(repo, 'plugin', 'skills'));
    expect(skills.filter((s) => /tour|onboard/i.test(s) && !NOT_TOUR_SKILLS.has(s))).toEqual([]);
    expect(
      existsSync(join(repo, 'plugin', 'skills', 'architecture', 'references', 'tour.md')),
    ).toBe(true);
  });

  // "온보딩"이 다른 스킬의 트리거나 설명에 섞이면 온보딩 화면 요청이 코드 투어로 갈린다
  it('"온보딩"이라는 말은 onboarding 스킬의 frontmatter에만 둔다', () => {
    const skillsDir = join(repo, 'plugin', 'skills');
    const offenders = readdirSync(skillsDir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && d.name !== 'onboarding')
      .map((d) => join(skillsDir, d.name, 'SKILL.md'))
      .filter((p) => existsSync(p))
      .filter((p) => {
        const front = /^---\n([\s\S]*?)\n---/.exec(readFileSync(p, 'utf-8'))?.[1] ?? '';
        return front.includes('온보딩');
      });
    expect(offenders).toEqual([]);
  });

  it('viewer 코드는 code-graph를 import하지 않는다', () => {
    const src = join(repo, 'packages', 'viewer', 'src');
    const offenders = readdirSync(src, { recursive: true, withFileTypes: true })
      .filter((d) => d.isFile() && /\.ts$/.test(d.name))
      .map((d) => join(d.parentPath, d.name))
      .filter((p) =>
        /from\s+['"](?:#code-graph\/|@gestalt\/code-graph)/.test(readFileSync(p, 'utf-8')),
      );
    expect(offenders).toEqual([]);
  });
});
