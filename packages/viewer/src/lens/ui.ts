import { readLensSource } from '../digest/lens-source.js';
import { loadForRender } from '../digest/render.js';
import { findReport, initialReportIndex, reportKey } from '../digest/reports.js';
import { isLensKind } from '../digest/schema.js';
import { DigestStore } from '../digest/store.js';
import { buildUiDoc, removeUiArtifact, saveUiArtifact } from '../digest/ui-doc/artifact.js';
import type { UiDiagnostic } from '../digest/ui-doc/compile.js';
import { SourceValues } from '../digest/ui-doc/source-values.js';

export interface UiDocResult {
  saved: boolean;
  report: string;
  section: string;
  path?: string;
  diagnostics: UiDiagnostic[];
}

function openReport(repoRoot: string, slug: string, section: string, key?: string) {
  const store = new DigestStore(repoRoot);
  const { transcript, digest } = loadForRender(store, slug);
  if (!isLensKind(transcript.meta.source)) {
    throw new Error('실험 화면은 읽기 렌즈 리포트에만 붙일 수 있어요');
  }
  // 뷰어가 처음 보여 주는 리포트에 붙여야 바로 보인다
  const report = key
    ? findReport(digest, key)
    : digest.reports[initialReportIndex(digest.reports, 'easy')];
  if (!report) throw new Error(`리포트 ${key}가 없어요`);
  const ids = report.sections.flatMap((s) => s.subsections.map((x) => x.id));
  if (!ids.includes(section)) {
    throw new Error(`소섹션 ${section}이 없어요. 있는 소섹션: ${ids.join(', ')}`);
  }
  return { store, transcript, report: reportKey(report.options) };
}

/** 모델이 쓴 문서를 컴파일하고 돌려 본 뒤 오류가 없을 때만 소섹션에 붙인다 */
export async function applyUiDoc(
  repoRoot: string,
  slug: string,
  input: { section: string; doc: string; report?: string },
): Promise<UiDocResult> {
  const { section, doc } = input;
  const { store, transcript, report } = openReport(repoRoot, slug, section, input.report);
  const values = new SourceValues(transcript, readLensSource(store, slug));
  const { artifact, diagnostics } = await buildUiDoc(doc, values);
  if (!artifact) return { saved: false, report, section, diagnostics };
  const path = saveUiArtifact(store, slug, { report, section, ...artifact }, doc);
  return { saved: true, report, section, path, diagnostics };
}

export function removeUiDoc(
  repoRoot: string,
  slug: string,
  input: { section: string; report?: string },
): boolean {
  const { store, report } = openReport(repoRoot, slug, input.section, input.report);
  return removeUiArtifact(store, slug, report, input.section);
}
