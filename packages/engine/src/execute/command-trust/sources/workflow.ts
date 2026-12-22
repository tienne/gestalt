import { parse as parseYaml } from 'yaml';
import { isPlainObject } from '#core/core/json-file.js';
import { commandLines, entriesFromLine, type TrustedEntry } from './entry.js';

/** 앵커가 자기 자신을 가리키는 YAML도 있어 이미 본 노드는 다시 안 들어간다 */
function collectRunValues(node: unknown, out: string[], seen: Set<object>): void {
  if (typeof node !== 'object' || node === null || seen.has(node)) return;
  seen.add(node);
  if (Array.isArray(node)) {
    for (const item of node) collectRunValues(item, out, seen);
    return;
  }
  if (!isPlainObject(node)) return;
  for (const [key, value] of Object.entries(node)) {
    if (key === 'run' && typeof value === 'string') out.push(value);
    else collectRunValues(value, out, seen);
  }
}

/** GitHub Actions 워크플로우와 composite action의 `run` 값 */
export function entriesFromWorkflow(
  text: string,
  file: string,
  errors: string[] = [],
): TrustedEntry[] {
  let doc: unknown;
  try {
    doc = parseYaml(text);
  } catch {
    errors.push(`${file}: YAML이 깨져서 이 파일의 명령을 믿지 않아요`);
    return [];
  }
  const runs: string[] = [];
  collectRunValues(doc, runs, new Set());
  const out: TrustedEntry[] = [];
  for (const run of runs) {
    for (const line of commandLines(run)) {
      entriesFromLine(line, { source: 'ci-workflow', file }, out);
    }
  }
  return out;
}
