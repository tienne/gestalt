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

/** 모델이 쓴 문서를 컴파일하고 돌려 본 뒤 오류가 없을 때만 소섹션에 붙인다 */
export async function applyUiDoc(
  repoRoot: string,
  slug: string,
  input: { section: string; doc: string; report?: string },
): Promise<UiDocResult> {
  const { section, doc } = input;
  const { store, transcript, report, key } = openReport(repoRoot, slug, input.report);
  const subs = report.sections.flatMap((s) => s.subsections);
  const sub = subs.find((x) => x.id === section);
  if (!sub) {
    throw new Error(`소섹션 ${section}이 없어요. 있는 소섹션: ${subs.map((x) => x.id).join(', ')}`);
  }
  const values = new SourceValues(transcript, readLensSource(store, slug));
  const { artifact, diagnostics } = await buildUiDoc(doc, values);
  if (!artifact) return { saved: false, report: key, section, diagnostics };
  const cite = { from: sub.cite.from, to: sub.cite.to };
  const path = saveUiArtifact(store, slug, { report: key, section, cite, ...artifact }, doc);
  return { saved: true, report: key, section, path, diagnostics };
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
