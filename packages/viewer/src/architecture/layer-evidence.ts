/**
 * ui와 server 레이어는 증거가 있을 때만 붙인다.
 *
 * Bento(MIT)의 electron/atlas-core.cjs가 쓰는 규칙을 옮겼다. html 파일 하나나 cmd/ 폴더만으로
 * 명령줄 도구가 웹사이트나 서버가 되지 않게 매니페스트에 적힌 도구나 실제 import만 증거로 친다.
 * 무엇을 증거로 치는지는 카탈로그 항목의 layers가 정한다.
 * 파일 모양만으로 안 붙는다는 약속은 layer-evidence.test.ts의 "html 파일이나 cmd/ 폴더" 케이스가 지킨다.
 */
import {
  EVIDENCED_LAYERS,
  STACK_CATALOG,
  type EvidencedLayer,
  type MatcherKind,
  type StackCatalogEntry,
} from './stack-catalog.js';
import { goModuleMatches, normalizePip, parseMatcher, type StackMatch } from './stack-match.js';

/**
 * 파일 하나가 부르는 외부 모듈. code-graph가 센 import를 apps 층이 넘긴다.
 * ecosystem을 안 주면 파일 확장자로 정한다
 */
export interface ImportEvidence {
  file: string;
  specifier: string;
  ecosystem?: Extract<MatcherKind, 'npm' | 'pip' | 'go'>;
}

export type LayerEvidenceType = 'manifest' | 'import';

export interface LayerEvidence {
  layer: EvidencedLayer;
  evidenceType: LayerEvidenceType;
  /** manifest면 매니페스트 경로, import면 그 import를 적은 파일 경로 */
  evidenceSource: string;
  /** 카탈로그 항목 id */
  tool: string;
  matcher: string;
}

export interface LayerJudgement {
  /** 증거가 하나라도 있는 레이어만 든다. EVIDENCED_LAYERS 순서다 */
  layers: EvidencedLayer[];
  evidence: Record<EvidencedLayer, LayerEvidence[]>;
}

export interface JudgeLayersInput {
  /** matchStack 결과 */
  stack: readonly StackMatch[];
  imports?: readonly ImportEvidence[];
  catalog?: readonly StackCatalogEntry[];
}

// 테스트와 문서, 예제의 import는 그 프로젝트가 쓰는 도구가 아니라 보여 주는 코드라 뺀다
const SIDE_FILE =
  /(^|\/)(tests?|__tests__|specs?|docs?|examples?|demos?|fixtures?)\/|\.(test|spec)\.[cm]?[jt]sx?$|(^|\/)test_[^/]*\.py$|_test\.(py|go)$/i;

function ecosystemOf(imp: ImportEvidence): ImportEvidence['ecosystem'] {
  if (imp.ecosystem !== undefined) return imp.ecosystem;
  if (/\.py$/i.test(imp.file)) return 'pip';
  if (/\.go$/i.test(imp.file)) return 'go';
  if (/\.(?:[cm]?[jt]sx?|vue|svelte|astro)$/i.test(imp.file)) return 'npm';
  return undefined;
}

/** 상대 경로와 별칭, node: 내장 모듈은 패키지가 아니다 */
function npmPackageOf(specifier: string): string | undefined {
  if (/^[./#~]|^node:/.test(specifier)) return undefined;
  const parts = specifier.split('/');
  if (specifier.startsWith('@')) return parts.length >= 2 ? `${parts[0]!}/${parts[1]!}` : undefined;
  return parts[0];
}

/** 배포 이름과 import 이름이 다른 Python 패키지. 카탈로그 layers에 든 것만 적는다 */
const PIP_IMPORT_NAMES: Readonly<Record<string, string>> = {
  'python-telegram-bot': 'telegram',
  'discord-py': 'discord',
  'py-cord': 'discord',
  'python-socketio': 'socketio',
};

function pipImportNames(pkg: string): string[] {
  const n = normalizePip(pkg);
  const alias = PIP_IMPORT_NAMES[n];
  return alias === undefined ? [n] : [n, alias];
}

function importHits(imp: ImportEvidence, matcher: string): boolean {
  const parsed = parseMatcher(matcher);
  if (parsed === undefined) return false;
  const eco = ecosystemOf(imp);
  if (eco !== parsed.kind) return false;
  if (parsed.kind === 'npm') return npmPackageOf(imp.specifier) === parsed.value;
  if (parsed.kind === 'go') return goModuleMatches(imp.specifier, parsed.value);
  if (parsed.kind === 'pip') {
    const root = imp.specifier.split('.')[0];
    if (root === undefined || root === '') return false;
    return pipImportNames(parsed.value).includes(normalizePip(root));
  }
  return false;
}

function emptyEvidence(): Record<EvidencedLayer, LayerEvidence[]> {
  return { ui: [], server: [] };
}

/**
 * 레포에 ui, server 레이어를 붙일지 정한다. 증거가 없으면 그 레이어는 결과에 없다.
 *
 * 개발 의존성은 증거로 치지 않는다. 라이브러리가 테스트용으로 react를 devDependencies에 두는 일이 흔해서다
 */
export function judgeLayers(input: JudgeLayersInput): LayerJudgement {
  const catalog = input.catalog ?? STACK_CATALOG;
  const evidence = emptyEvidence();
  const seen = new Set<string>();
  const add = (ev: LayerEvidence) => {
    const key = `${ev.layer}\u0000${ev.evidenceType}\u0000${ev.tool}\u0000${ev.evidenceSource}`;
    if (seen.has(key)) return;
    seen.add(key);
    evidence[ev.layer].push(ev);
  };

  for (const { entry, evidence: found } of input.stack) {
    for (const layer of EVIDENCED_LAYERS) {
      const counted = entry.layers?.[layer];
      if (counted === undefined) continue;
      for (const ev of found) {
        if (ev.dev === true || !counted.includes(ev.matcher)) continue;
        add({
          layer,
          evidenceType: 'manifest',
          evidenceSource: ev.source,
          tool: entry.id,
          matcher: ev.matcher,
        });
      }
    }
  }

  const imports = (input.imports ?? []).filter((imp) => !SIDE_FILE.test(imp.file));
  for (const entry of catalog) {
    for (const layer of EVIDENCED_LAYERS) {
      for (const matcher of entry.layers?.[layer] ?? []) {
        for (const imp of imports) {
          if (!importHits(imp, matcher)) continue;
          add({ layer, evidenceType: 'import', evidenceSource: imp.file, tool: entry.id, matcher });
        }
      }
    }
  }

  return { layers: EVIDENCED_LAYERS.filter((l) => evidence[l].length > 0), evidence };
}
