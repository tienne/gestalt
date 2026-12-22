import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { writeJsonAtomic, writeTextAtomic } from '#core/core/json-file.js';
import { diagramSchema } from '../diagram-schema.js';
import { readRaw, type DigestStore } from '../store.js';
import { formulaCheckSchema, hashText } from './check.js';
import type { UiDiagnostic } from './compile.js';
import type { ProbeTarget } from './probe.js';
import type { SourceValues } from './source-values.js';

/** 산출물 꼴이나 생성 코드의 호출 규약이 바뀌면 올린다. 다르면 다시 컴파일하라고 알린다 */
const ARTIFACT_VERSION = 1;

const artifactSchema = z.object({
  version: z.literal(ARTIFACT_VERSION),
  report: z.string(),
  section: z.string(),
  /** 붙일 때 소섹션이 다루던 원문 범위. 리포트를 다시 써서 범위가 달라지면 다른 내용의 화면이 된다 */
  cite: z.object({ from: z.number(), to: z.number() }),
  /** 컴파일한 함수 본문. 브라우저의 격리된 Worker에서만 돈다 */
  code: z.string(),
  /** 첫 화면 트리 JSON. 정적 화면을 여기서 그린다 */
  first: z.string(),
  assumptions: z.array(z.object({ value: z.number(), reason: z.string(), line: z.number() })),
  sources: z.array(
    z.object({
      address: z.string(),
      value: z.union([z.string(), z.number()]),
      label: z.string(),
      unit: z.number(),
    }),
  ),
  diagrams: z.array(diagramSchema),
  /** 붙인 문서 글의 sha256 */
  doc: z.string(),
  /** 화면에 나가는 계산과 조건. 대조가 끝나지 않은 식을 화면에서 이 이름표로 부른다 */
  formulas: z.array(z.object({ id: z.string(), label: z.string(), line: z.number() })),
  /** 식을 원문과 맞춰 본 결과. 안 맞춰 봤으면 null */
  check: formulaCheckSchema.nullable(),
});

export type UiArtifact = z.infer<typeof artifactSchema>;

/** 앞은 `reportKey()`, 뒤는 소섹션 id. 리포트 키에는 `pt-BR` 같은 언어 이름이 들어간다 */
const FILE = /^([A-Za-z0-9-]+)\.([A-Za-z0-9_-]+)\.json$/;

/** `<slug>/ui/`. 리포트 JSON 스키마를 안 건드리려고 옆 폴더에 둔다. 이 폴더가 있는 리포트에만 화면 문서가 실린다 */
const uiDir = (store: DigestStore, slug: string) => join(store.dir(slug), 'ui');

const fileBase = (report: string, section: string) => `${report}.${section}`;

export function saveUiArtifact(
  store: DigestStore,
  slug: string,
  artifact: Omit<UiArtifact, 'version' | 'doc'>,
  doc: string,
): string {
  const base = join(uiDir(store, slug), fileBase(artifact.report, artifact.section));
  const text = `${base}.mdx`;
  const earlier = existsSync(text) ? readFileSync(text, 'utf-8') : null;
  writeTextAtomic(text, doc);
  try {
    const saved = { version: ARTIFACT_VERSION, ...artifact, doc: hashText(doc) };
    writeJsonAtomic(`${base}.json`, saved, { trailingNewline: true });
  } catch (e) {
    // 화면은 json만 보고 그린다. 글만 새것으로 남으면 화면과 다른 글을 고치게 된다
    if (earlier === null) rmSync(text, { force: true });
    else writeTextAtomic(text, earlier);
    throw e;
  }
  return `${base}.json`;
}

/** 소섹션 하나의 화면 문서를 지운다. 지운 게 없으면 false */
export function removeUiArtifact(
  store: DigestStore,
  slug: string,
  report: string,
  section: string,
): boolean {
  const dir = uiDir(store, slug);
  const base = join(dir, fileBase(report, section));
  const had = existsSync(`${base}.json`);
  rmSync(`${base}.json`, { force: true });
  rmSync(`${base}.mdx`, { force: true });
  if (existsSync(dir) && readdirSync(dir).length === 0) rmSync(dir, { recursive: true });
  return had;
}

export const uiKey = (report: string, section: string): string => `${report}/${section}`;

export interface UiArtifacts {
  map: Map<string, UiArtifact>;
  warnings: string[];
}

/** 붙여 둔 화면 문서를 읽는다. 꼴이 다르거나 소섹션이나 원문 값이 바뀐 것은 빼고 경고로 알린다 */
export function readUiArtifacts(
  store: DigestStore,
  slug: string,
  cites: ReadonlyMap<string, { from: number; to: number }>,
  values: () => SourceValues,
): UiArtifacts {
  const out: UiArtifacts = { map: new Map(), warnings: [] };
  const dir = uiDir(store, slug);
  if (!existsSync(dir)) return out;
  let source: SourceValues | undefined;
  for (const name of readdirSync(dir).sort()) {
    if (!FILE.test(name)) continue;
    const skip = (why: string) =>
      out.warnings.push(
        `화면 문서 ui/${name}을 건너뛰었다: ${why}. gestalt lens ui로 다시 붙이거나 --remove로 지운다`,
      );
    const raw = readRaw(join(dir, name));
    const parsed = artifactSchema.safeParse(raw.kind === 'ok' ? raw.value : undefined);
    if (!parsed.success) {
      skip('형식이 다르다');
      continue;
    }
    const key = uiKey(parsed.data.report, parsed.data.section);
    const cite = cites.get(key);
    if (!cite) {
      skip(`${key} 소섹션이 없다`);
      continue;
    }
    if (cite.from !== parsed.data.cite.from || cite.to !== parsed.data.cite.to) {
      skip(`${key} 소섹션이 다른 내용으로 바뀌었다`);
      continue;
    }
    source ??= values();
    const now = source;
    const moved = parsed.data.sources.find((s) => {
      const got = now.lookup(s.address, typeof s.value === 'number' ? s.value : undefined);
      return !got.ok || got.value !== s.value;
    });
    if (moved) {
      skip(`원문 ${moved.address} 값이 바뀌었다`);
      continue;
    }
    const { check } = parsed.data;
    if (check && check.source !== now.hash()) {
      out.warnings.push(
        `화면 문서 ui/${name}의 계산식을 확인한 뒤에 원문이 바뀌었다. 다시 확인한다`,
      );
      out.map.set(key, { ...parsed.data, check: null });
      continue;
    }
    out.map.set(key, parsed.data);
  }
  return out;
}

export interface UiBuildResult {
  artifact: Pick<
    UiArtifact,
    'code' | 'first' | 'assumptions' | 'sources' | 'diagrams' | 'formulas'
  > | null;
  target: ProbeTarget;
  diagnostics: UiDiagnostic[];
}

/** 컴파일 오류가 있으면 덩달아 나오는 실행 진단 */
const FOLLOW_UP_CODES = ['bad_value', 'bad_prop', 'dead_control'];

/**
 * 문서를 컴파일하고 한 번 돌려 본다. 오류가 하나라도 있으면 artifact가 null이다.
 * 컴파일 오류가 있어도 돌려 봐서 고칠 자리를 한 번에 모아 준다
 */
export async function buildUiDoc(doc: string, values: SourceValues): Promise<UiBuildResult> {
  const { compileUiDoc } = await import('./compile.js');
  const { runUiDoc } = await import('./run.js');
  const compiled = compileUiDoc(doc, values);
  const isError = (d: UiDiagnostic) => d.severity === 'error';
  // 값을 못 찾은 자리는 NaN으로 채워 두어서 같은 원인의 실행 오류가 또 나온다
  const compileFailed = compiled.diagnostics.some(isError);
  const ran = compiled.code ? await runUiDoc(compiled.code) : { first: null, diagnostics: [] };
  const later = compileFailed
    ? ran.diagnostics.filter((d) => !FOLLOW_UP_CODES.includes(d.code))
    : ran.diagnostics;
  const diagnostics = [...compiled.diagnostics, ...later].sort(
    (a, b) => a.line - b.line || a.column - b.column,
  );
  const target = { probe: compiled.probe, formulas: compiled.formulas, states: compiled.states };
  if (diagnostics.some(isError) || !ran.first) return { artifact: null, target, diagnostics };
  const { code, assumptions, sources, diagrams } = compiled;
  const formulas = compiled.formulas.map(({ id, name, label, line }) => ({
    id,
    // 이름표를 못 찾은 식은 변수 이름이 남는다. 읽는 사람에게는 뜻이 없다
    label: label === name ? '화면의 계산' : label,
    line,
  }));
  const artifact = { code, first: ran.first, assumptions, sources, diagrams, formulas };
  return { artifact, target, diagnostics };
}
