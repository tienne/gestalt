/**
 * 설명 글 없이 코드 판정만으로 그리는 투어 구조 그림.
 * 화면이나 서버 레이어가 있는 앱은 사용자 → 레이어 → 외부 도구 모양으로, 그 밖(라이브러리, CLI)은 큰 폴더 위주로,
 * 폴더가 하나뿐이면 주요 파일 위주로 그린다. 규칙은 Bento(MIT)의 src/atlas/flow.js fallbackFlow를 옮겼다.
 */
import type { LayerJudgement } from './layer-evidence.js';
import type { EvidencedLayer, StackCategory } from './stack-catalog.js';
import type { StackMatch } from './stack-match.js';

/** 구조 그림을 그리는 데 쓰는 파일 하나의 사실. 경로는 레포 기준 상대 경로다 */
export interface TourFileFact {
  path: string;
  /** 줄 수. 못 읽었으면 없다 */
  lines?: number;
  /** 이 파일을 import하는 테스트 아닌 파일 수 */
  fanIn: number;
  entry?: boolean;
}

export type TourSketchShape = 'app' | 'folders' | 'files';
export type TourSketchNodeKind = 'person' | 'layer' | 'part' | 'tool';

export interface TourSketchNode {
  id: string;
  kind: TourSketchNodeKind;
  /** 기술 용어 */
  label: string;
  /** 쉬운 이름 */
  displayName: string;
  /** 코드 판정으로 적은 한 줄. 세션 모델 설명은 description에 따로 붙는다 */
  does: string;
  /** 이 상자를 대표하는 파일. 많이 쓰이고 긴 순으로 넷까지 */
  files: string[];
  /** kind가 tool이면 카탈로그 항목 id */
  tool?: string;
  layer?: EvidencedLayer;
  /** 세션 모델이 쓴 설명. 없어도 그림은 그려진다 */
  description?: string;
}

export interface TourSketchEdge {
  from: string;
  to: string;
}

export interface TourSketch {
  shape: TourSketchShape;
  nodes: TourSketchNode[];
  edges: TourSketchEdge[];
}

export interface StructureSketchInput {
  /** 자기 코드 파일만. 테스트와 vendored, 생성 코드는 넣지 않는다 */
  files: readonly TourFileFact[];
  layers: LayerJudgement;
  /** matchStack 결과. 외부 도구 상자를 고르는 데 쓴다 */
  stack?: readonly StackMatch[];
}

/** 앱 그림 끝에 붙일 외부 도구 종류. 앱 밖에서 따로 도는 것만 고른다 */
const OUTSIDE_CATEGORIES: ReadonlySet<StackCategory> = new Set<StackCategory>([
  'db',
  'auth',
  'pay',
  'ai',
  'mail',
  'bot',
  'files',
  'host',
  'api',
]);
const OUTSIDE_LIMIT = 3;
const PART_LIMIT = 4;
const MAIN_FILE_LIMIT = 4;
/** 이보다 짧은 파일은 무게를 줄 수만큼만 친다 */
const SHORT_FILE_LINES = 25;

/** 넘겨주기만 하는 파일이나 도우미 모음. 실제 일을 하는 파일보다 덜 말해 줘서 무게를 낮춘다 */
const HELPER =
  /^(?:index|main|mod|lib|utils?|helpers?|common|constants?|types?|typings?|errors?|exceptions?|globals?|compat|_compat|version|__init__)$/;
/** 그 아래 폴더 하나하나가 따로 노는 부분인 폴더. src는 묶음 폴더라 한 단계 더 들어간다 */
const MONO_AREA =
  /^(?:apps|packages|libs|lib|services|crates|modules|plugins|extensions|projects|sdks|src)$/;
/** 부분으로 치지 않는 폴더 */
const SKIP_AREA = /^(?:\.github|docs?|scripts|infra|evals?|third-party.*)$/;

const LAYER_BOX: Record<EvidencedLayer, { displayName: string; label: string; does: string }> = {
  ui: { displayName: '보이는 화면', label: 'front end', does: '화면과 단추를 보여 준다' },
  server: { displayName: '들어오는 문', label: 'server', does: '요청을 받아들인다' },
};
const LOGIC_BOX = {
  displayName: '실제 일을 하는 코드',
  label: 'business logic',
  does: '화면과 문 뒤에서 일을 처리한다',
};

function weight(f: TourFileFact): number {
  const lines = f.lines ?? 0;
  if (lines < SHORT_FILE_LINES) return lines;
  const base = (f.path.split('/').pop() ?? '').replace(/\.[^.]+$/, '').toLowerCase();
  const w = f.fanIn * 1000 + lines + (f.entry === true ? 2000 : 0);
  return HELPER.test(base) ? w / 12 : w;
}

const byPath = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function mainFiles(files: readonly TourFileFact[], n = MAIN_FILE_LIMIT): string[] {
  return [...files]
    .sort((a, b) => weight(b) - weight(a) || byPath(a.path, b.path))
    .slice(0, n)
    .map((f) => f.path);
}

/** 레포 기준 경로가 속한 부분. 묶음 폴더 아래면 두 단계, 아니면 첫 폴더, 루트 파일이면 '.'이다 */
export function areaOf(path: string): string {
  const s = path.split('/');
  if (s.length > 2 && MONO_AREA.test(s[0]!)) return `${s[0]!}/${s[1]!}`;
  return s.length > 1 ? s[0]! : '.';
}

function plainName(s: string): string {
  const w = s.replace(/[-_.]+/g, ' ').trim();
  return w.charAt(0).toUpperCase() + w.slice(1);
}

/** 패키지 자기 파일(index.ts, __init__.py, mod.rs)은 폴더 이름으로 부른다 */
function boxName(path: string): string {
  const parts = path.split('/');
  const file = parts.pop() ?? '';
  const base = file.replace(/\.[^.]+$/, '');
  if (/^(?:__init__|__main__|index|mod)$/i.test(base) && parts.length > 0)
    return plainName(parts.pop()!);
  return plainName(base) || file;
}

const lineText = (n: number): string => `${n.toLocaleString('en-US')}줄`;

interface Area {
  area: string;
  files: TourFileFact[];
  lines: number;
}

function projectParts(files: readonly TourFileFact[]): Area[] {
  const by = new Map<string, Area>();
  for (const f of files) {
    const area = areaOf(f.path);
    if (area === '.' || SKIP_AREA.test(area)) continue;
    const a = by.get(area) ?? { area, files: [], lines: 0 };
    a.files.push(f);
    a.lines += f.lines ?? 0;
    by.set(area, a);
  }
  return [...by.values()].sort((a, b) => b.lines - a.lines || byPath(a.area, b.area));
}

function folderNodes(files: readonly TourFileFact[]): TourSketchNode[] | undefined {
  const areas = projectParts(files).filter((a) => a.files.length > 1);
  if (areas.length < 2) return undefined;
  return areas.slice(0, PART_LIMIT).map((a) => ({
    id: `area:${a.area}`,
    kind: 'part',
    label: `${a.area}/`,
    displayName: plainName(a.area.split('/').pop()!),
    does: `파일 ${a.files.length}개, ${lineText(a.lines)}`,
    files: mainFiles(a.files),
  }));
}

function fileNodes(files: readonly TourFileFact[]): TourSketchNode[] {
  const top = mainFiles(files);
  if (top.length === 0) {
    return [
      {
        id: 'project',
        kind: 'part',
        label: 'project',
        displayName: '이 프로젝트',
        does: '코드 파일이 없다',
        files: [],
      },
    ];
  }
  const names = top.map(boxName);
  return top.map((p, i) => {
    const f = files.find((x) => x.path === p)!;
    // 이름이 같은 파일 둘(app.py와 sansio/app.py)은 뒤쪽에 폴더 이름을 붙인다
    const twin = names.indexOf(names[i]!) !== i;
    const dir = p.split('/').slice(-2, -1)[0];
    return {
      id: `file:${p}`,
      kind: 'part',
      label: p.split('/').pop()!,
      displayName: twin && dir ? `${plainName(dir)} ${names[i]!.toLowerCase()}` : names[i]!,
      does: f.lines !== undefined ? lineText(f.lines) : '줄 수를 못 읽었다',
      files: [p],
    };
  });
}

/**
 * 설명 없이 그리는 구조 그림. 같은 입력이면 같은 그림이다.
 * 레이어는 layer-evidence.ts의 판정(ui, server)만 쓰고 증거 없는 레이어는 붙이지 않는다
 */
export function buildStructureSketch(input: StructureSketchInput): TourSketch {
  const files = [...input.files].sort((a, b) => byPath(a.path, b.path));
  const layers = input.layers.layers;
  const app = layers.length > 0;

  const person: TourSketchNode = app
    ? {
        id: 'you',
        kind: 'person',
        label: 'user',
        displayName: '사용자',
        does: '앱을 쓴다',
        files: [],
      }
    : {
        id: 'you',
        kind: 'person',
        label: 'developer',
        displayName: '개발자',
        does: '이 코드를 가져다 쓴다',
        files: [],
      };
  const nodes: TourSketchNode[] = [person];
  const edges: TourSketchEdge[] = [];
  let shape: TourSketchShape;

  if (app) {
    shape = 'app';
    const inLayer = new Set<string>();
    for (const layer of layers) {
      // 레이어 상자에 실을 파일은 그 레이어를 import로 보여 준 파일이다. 매니페스트 증거만 있으면 비어 있다
      const evidenceFiles = new Set(
        input.layers.evidence[layer]
          .filter((e) => e.evidenceType === 'import')
          .map((e) => e.evidenceSource),
      );
      const own = files.filter((f) => evidenceFiles.has(f.path));
      for (const f of own) inLayer.add(f.path);
      nodes.push({
        id: `layer:${layer}`,
        kind: 'layer',
        layer,
        ...LAYER_BOX[layer],
        files: mainFiles(own),
      });
    }
    const rest = files.filter((f) => !inLayer.has(f.path));
    if (rest.length > 0)
      nodes.push({ id: 'layer:logic', kind: 'layer', ...LOGIC_BOX, files: mainFiles(rest) });
    for (let i = 1; i < nodes.length; i++) edges.push({ from: nodes[i - 1]!.id, to: nodes[i]!.id });
  } else {
    const parts = folderNodes(files);
    shape = parts ? 'folders' : 'files';
    const boxes = parts ?? fileNodes(files);
    nodes.push(...boxes);
    for (const b of boxes) edges.push({ from: person.id, to: b.id });
  }

  // 외부 도구는 서버 상자에, 없으면 마지막 상자에 잇는다
  const anchor = nodes.find((n) => n.id === 'layer:server')?.id ?? nodes[nodes.length - 1]!.id;
  const outside = (input.stack ?? [])
    .filter(
      (m) => OUTSIDE_CATEGORIES.has(m.entry.category) && m.evidence.some((e) => e.dev !== true),
    )
    .slice(0, OUTSIDE_LIMIT);
  for (const m of outside) {
    const id = `tool:${m.entry.id}`;
    nodes.push({
      id,
      kind: 'tool',
      label: m.entry.name,
      displayName: m.entry.name,
      does: m.entry.role.split(/[.,:]/)[0]!.slice(0, 44),
      files: [],
      tool: m.entry.id,
    });
    edges.push({ from: anchor, to: id });
  }
  return { shape, nodes, edges };
}
