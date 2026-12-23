import { randomUUID } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { renderToFiles } from '#viewer/digest/render.js';
import { DigestStore } from '#viewer/digest/store.js';
import { saveUiArtifact } from '#viewer/digest/ui-doc/artifact.js';
import { applyUiDoc, type FormulaSheet } from '#viewer/lens/ui.js';
import { LENS_SLUG, lensDigest, lensReport, lensSource, lensTranscript } from '../lens/fixture.js';

export const UI_REPORT = 'long-normal-ko';

/** 원문 표 두 값 사이를 슬라이더로 어림하는 짧은 예제 */
export const GOOD_DOC = `노드 수를 늘리면 **NMI**가 얼마나 오르는지 직접 끌어 보자.

{@body const [n, setN] = useState(100)}
{@body const low = src("table-4.r2.c1")}
{@body const high = src("table-4.r3.c1")}
{@body const from = assume(50, "표에서 가장 작은 설정이 50개다")}
{@body const span = assume(150, "50개에서 200개까지의 폭이다")}
{@body const guess = low + (high - low) * (n - from) / span}

<Box gap={2}>
  <Slider label="노드 수" min={50} max={200} value={n} onChange={setN} unit="개" />
  <Grid columns={3}>
    <Stat label="50개일 때" value={low} />
    <Stat label="그 사이 어림값" value={guess} digits={4} />
  </Grid>
</Box>
`;

/** 식마다 같은 판정을 적은 판정 파일. 기본은 모두 맞음이다 */
export const verdictOf = (sheet: FormulaSheet, change: object = {}) =>
  JSON.stringify({
    doc: sheet.doc,
    source: sheet.source,
    items: sheet.formulas.map(({ id }) => ({
      id,
      verdict: 'ok',
      cites: ['table-4.r2.c1'],
      reason: '원문과 같다',
      ...change,
    })),
  });

const citeOf = (section: string) => {
  const subs = lensReport().sections.flatMap((s) => s.subsections);
  const { from, to } = subs.find((s) => s.id === section)!.cite;
  return { from, to };
};

/** 렌즈 리포트 하나를 새 폴더에 만든다 */
export function lensRoot() {
  const root = resolve('.gestalt-test', `ui-doc-${randomUUID()}`);
  const store = new DigestStore(root);
  const dir = store.dir(LENS_SLUG);
  mkdirSync(dir, { recursive: true });
  store.saveTranscript(lensTranscript());
  store.saveDigest(lensDigest(lensReport()));
  writeFileSync(join(dir, 'source.json'), JSON.stringify(lensSource()));
  return {
    root,
    store,
    dir,
    /** 컴파일러를 거치지 않고 산출물에 코드를 바로 심는다. 첫 화면 글은 정적 화면 확인에 쓴다 */
    plant(section: string, code: string, still = '정적 첫 화면') {
      const first = JSON.stringify({
        tree: [{ k: 'a', c: 'Text', p: {}, o: {}, ch: [{ k: 't', t: still }] }],
        errors: [],
      });
      saveUiArtifact(
        store,
        LENS_SLUG,
        {
          report: UI_REPORT,
          section,
          cite: citeOf(section),
          code,
          first,
          assumptions: [],
          sources: [],
          diagrams: [],
          formulas: [],
          check: null,
        },
        '',
      );
    },
    apply: (section: string, doc: string) => applyUiDoc(root, LENS_SLUG, { section, doc }),
    render: () => renderToFiles(LENS_SLUG, { repoRoot: root }),
    clean: () => rmSync(root, { recursive: true, force: true }),
  };
}
