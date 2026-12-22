import { join, resolve } from 'node:path';
import { readLensSource, type LensSource } from '../digest/lens-source.js';
import { loadForRender } from '../digest/render.js';
import { findReport, initialReportIndex, reportKey } from '../digest/reports.js';
import { isLensKind } from '../digest/schema.js';
import type { Transcript } from '../digest/schema.js';
import { DigestStore } from '../digest/store.js';
import { buildUiDoc, removeUiArtifact, saveUiArtifact } from '../digest/ui-doc/artifact.js';
import { checkFormulas, hashText, type FormulaCheck } from '../digest/ui-doc/check.js';
import type { UiDiagnostic } from '../digest/ui-doc/compile.js';
import type { Formula, FormulaState } from '../digest/ui-doc/formulas.js';
import { SourceValues } from '../digest/ui-doc/source-values.js';

export interface UiDocResult {
  saved: boolean;
  report: string;
  section: string;
  path?: string;
  /** 원문과 맞춰 볼 식의 수 */
  formulas: number;
  /** 판정 없이 붙였거나 컴파일에 실패했으면 null */
  check: FormulaCheck | null;
  diagnostics: UiDiagnostic[];
}

function openReport(repoRoot: string, slug: string, key?: string) {
  const store = new DigestStore(repoRoot);
  const { transcript, digest } = loadForRender(store, slug);
  // 뷰어가 처음 보여 주는 리포트에 붙여야 바로 보인다
  const first = isLensKind(transcript.meta.source) ? 'easy' : 'normal';
  const report = key
    ? findReport(digest, key)
    : digest.reports[initialReportIndex(digest.reports, first)];
  if (!report) throw new Error(`리포트 ${key}가 없어요`);
  return { store, transcript, report, key: reportKey(report.options) };
}

interface UiDocInput {
  section: string;
  doc: string;
  report?: string;
}

function openSection(repoRoot: string, slug: string, input: UiDocInput) {
  const { section } = input;
  const { store, transcript, report, key } = openReport(repoRoot, slug, input.report);
  const subs = report.sections.flatMap((s) => s.subsections);
  const sub = subs.find((x) => x.id === section);
  if (!sub) {
    throw new Error(`소섹션 ${section}이 없어요. 있는 소섹션: ${subs.map((x) => x.id).join(', ')}`);
  }
  const source = readLensSource(store, slug);
  const cite = { from: sub.cite.from, to: sub.cite.to };
  return { store, transcript, source, values: new SourceValues(transcript, source), key, cite };
}

/**
 * 모델이 쓴 문서를 컴파일하고 돌려 본 뒤 오류가 없을 때만 소섹션에 붙인다.
 * check는 다른 에이전트가 낸 판정 파일의 글이다. 없으면 붙이되 화면에 확인하지 않았다고 나온다
 */
export async function applyUiDoc(
  repoRoot: string,
  slug: string,
  input: UiDocInput & { check?: string },
): Promise<UiDocResult> {
  const { section, doc } = input;
  const { store, values, key, cite } = openSection(repoRoot, slug, input);
  const { artifact, target, diagnostics } = await buildUiDoc(doc, values);
  const formulas = target.formulas.length;
  const failed = { saved: false, report: key, section, formulas, check: null };
  if (!artifact) return { ...failed, diagnostics };
  const judged =
    input.check === undefined
      ? null
      : await checkFormulas(input.check, hashText(doc), target, values);
  if (judged?.diagnostics.length) {
    const { check } = judged;
    return { ...failed, check, diagnostics: [...diagnostics, ...judged.diagnostics] };
  }
  const check = judged?.check ?? null;
  const saved = { report: key, section, cite, ...artifact, check };
  const path = saveUiArtifact(store, slug, saved, doc);
  return { ...failed, saved: true, check, path, diagnostics };
}

interface SheetTable {
  id: string;
  number: string;
  caption: string;
  /** 줄마다 칸 주소와 글. 주소를 붙여야 칸 번호를 1부터 세어 엉뚱한 칸을 대지 않는다 */
  rows?: Record<string, string>[];
}

/** 판정하는 에이전트에게 줄 묶음. 쓴 쪽의 설명과 가정 이유는 싣지 않는다 */
export interface FormulaSheet {
  doc: string;
  source: string;
  section: string;
  states: FormulaState[];
  formulas: Formula[];
  paragraphs: { at: string; text: string }[];
  tables: SheetTable[];
  /** 위에 실은 문단으로 모자랄 때 볼 원문 전체 */
  files: { paragraphs: string; tables?: string };
}

export interface FormulaSheetResult {
  /** 문서에 오류가 있으면 null */
  sheet: FormulaSheet | null;
  diagnostics: UiDiagnostic[];
}

function sheetParagraphs(
  transcript: Transcript,
  cite: { from: number; to: number },
  addresses: string[],
): FormulaSheet['paragraphs'] {
  const wanted = new Set(addresses.flatMap((a) => /^p(\d+)$/.exec(a)?.[1] ?? []).map(Number));
  for (let i = cite.from; i <= cite.to; i++) wanted.add(i);
  return [...wanted]
    .sort((a, b) => a - b)
    .flatMap((i) => {
      const segment = transcript.segments[i];
      return segment ? [{ at: `p${i}`, text: segment.text }] : [];
    });
}

/** 식이 쓴 표와 이 소섹션 자리에 있는 표만 줄까지 싣고 나머지는 제목만 알려 준다 */
function sheetTables(
  source: LensSource | null,
  used: string,
  cite: { from: number; to: number },
): SheetTable[] {
  return (source?.tables ?? []).map(({ id, number, caption, rows, unit }) => {
    const inUse =
      new RegExp(`\\b${id}(?![\\w-])`).test(used) || (unit >= cite.from && unit <= cite.to);
    if (!inUse) return { id, number, caption };
    const cells = rows.map((row, r) =>
      Object.fromEntries(row.map((text, c) => [`${id}.r${r}.c${c}`, text])),
    );
    return { id, number, caption, rows: cells };
  });
}

/** 화면에 나가는 계산과 조건, 그리고 대조할 원문을 한 묶음으로 낸다 */
export async function uiFormulaSheet(
  repoRoot: string,
  slug: string,
  input: UiDocInput,
): Promise<FormulaSheetResult> {
  const { store, transcript, source, values, cite } = openSection(repoRoot, slug, input);
  const { artifact, target, diagnostics } = await buildUiDoc(input.doc, values);
  if (!artifact) return { sheet: null, diagnostics };
  const { formulas, states } = target;
  const used = JSON.stringify(formulas) + artifact.sources.map((s) => s.address).join(' ');
  const dir = resolve(store.dir(slug));
  const sheet: FormulaSheet = {
    doc: hashText(input.doc),
    source: values.hash(),
    section: input.section,
    states,
    formulas,
    paragraphs: sheetParagraphs(
      transcript,
      cite,
      artifact.sources.map((s) => s.address),
    ),
    tables: sheetTables(source, used, cite),
    files: {
      paragraphs: join(dir, 'transcript.json'),
      ...(source ? { tables: join(dir, 'source.json') } : {}),
    },
  };
  return { sheet, diagnostics };
}

/** 리포트를 다시 써서 소섹션이 없어졌어도 남은 문서를 지울 수 있게 소섹션이 있는지는 안 본다 */
export function removeUiDoc(
  repoRoot: string,
  slug: string,
  input: { section: string; report?: string },
): boolean {
  const { store, key } = openReport(repoRoot, slug, input.report);
  return removeUiArtifact(store, slug, key, input.section);
}
