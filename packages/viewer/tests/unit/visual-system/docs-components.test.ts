import { describe, expect, it } from 'vitest';
import { DESIGN_TOKENS } from '#design-system/theme/tokens.js';
import { COMPONENTS, componentTokens } from '#design-system/visual/catalog.js';
import { PIPELINE_STATUS_ROLE } from '#design-system/theme/status.js';
import { buildDocsSite } from '#viewer/visual-system/docs-site.js';
import {
  DOCS_PANE_CSS,
  SUBTLE_SAMPLE_IDS,
  TOKEN_PAGE_NAMES,
  componentsPage,
  forcedStateCss,
  tokensPage,
} from '#viewer/visual-system/docs-components.js';
import {
  componentPageProblems,
  flowSampleProblems,
  pipelineStatusProblems,
  subtleSampleProblems,
  tokenPageProblems,
} from '#viewer/visual-system/verify.js';

const site = buildDocsSite();

describe('문서 토큰 페이지', () => {
  it('토큰 페이지와 컴포넌트 페이지가 목록과 본문에 있다', () => {
    expect(site.renderedIds).toEqual(expect.arrayContaining(['tokens', 'components']));
    expect(site.html).toContain('href="#tokens"');
    expect(site.html).toContain('href="#components"');
  });

  it('DESIGN_TOKENS를 빠짐없이 라이트와 다크에 그린다', () => {
    expect([...TOKEN_PAGE_NAMES].sort()).toEqual(Object.keys(DESIGN_TOKENS).sort());
    expect(tokenPageProblems(site.html)).toEqual([]);
  });

  it('한쪽 칸에만 있는 토큰을 잡는다', () => {
    const name = TOKEN_PAGE_NAMES[0]!;
    const html = site.html.split(`data-token="${name}"`).slice(0, 2).join('');
    expect(tokenPageProblems(html)).toContain(`토큰 ${name}: 라이트와 다크 양쪽에 안 그려짐`);
  });

  it('옅은 상태 바탕 다섯과 활성 견본을 라이트와 다크에 그린다', () => {
    expect(subtleSampleProblems(site.html)).toEqual([]);
    for (const role of ['info', 'success', 'warning', 'danger', 'accent'])
      expect(site.html).toContain(`background:var(--gestalt-color-${role}-subtle)`);
    expect(site.html).toContain('box-shadow:var(--gestalt-shadow-active)');
    const id = SUBTLE_SAMPLE_IDS[0];
    const html = site.html.split(`data-subtle="${id}"`).slice(0, 2).join('');
    expect(subtleSampleProblems(html)).toContain(`옅은 바탕 ${id}: 라이트와 다크 양쪽에 안 그려짐`);
  });

  it('실행 상태 배지를 표의 역할대로 라이트와 다크에 그린다', () => {
    expect(pipelineStatusProblems(site.html)).toEqual([]);
    for (const [k, role] of Object.entries(PIPELINE_STATUS_ROLE))
      expect(site.html).toContain(`class="vs-badge vs-badge-${role}" data-pipeline-status="${k}"`);
    const html = site.html.split('data-pipeline-status="hard_cap"').slice(0, 2).join('');
    expect(pipelineStatusProblems(html)).toContain(
      '실행 상태 hard_cap: 라이트와 다크 양쪽에 안 그려짐',
    );
  });

  it('진행 중 선과 시작 전 선을 라이트와 다크에 멈춘 모습으로 그린다', () => {
    expect(flowSampleProblems(site.html)).toEqual([]);
    expect(DOCS_PANE_CSS).toContain('.ds-flow .vs-edge-dot{animation:none}');
    const html = site.html.split('data-flow-sample').slice(0, 2).join('');
    expect(flowSampleProblems(html)).toEqual(['진행 중 선: 라이트와 다크 양쪽에 안 그려짐']);
  });

  it('두 칸은 사이트 테마와 상관없이 라이트와 다크 변수를 범위로 깐다', () => {
    expect(DOCS_PANE_CSS).toMatch(
      /\.ds-pane-light\{[^}]*--gestalt-color-background:[^}]*color-scheme:light/,
    );
    expect(DOCS_PANE_CSS).toMatch(
      /\.ds-pane-dark\{[^}]*--gestalt-color-background:[^}]*color-scheme:dark/,
    );
  });
});

describe('문서 컴포넌트 페이지', () => {
  it('COMPONENTS 전부를 라이트와 다크에 상태별로 그린다', () => {
    expect(componentPageProblems(site.html)).toEqual([]);
    for (const c of COMPONENTS) {
      expect(site.html).toContain(`id="component-${c.id}"`);
      expect(site.html).toContain(`data-component="${c.id}" data-pane="light"`);
      expect(site.html).toContain(`data-component="${c.id}" data-pane="dark"`);
    }
  });

  it('안 그려진 컴포넌트와 한쪽에만 그려진 컴포넌트를 잡는다', () => {
    const c = COMPONENTS[0]!;
    const missing = site.html.replaceAll(`data-component="${c.id}"`, 'data-component="x"');
    expect(componentPageProblems(missing)).toContain(`${c.id}: 컴포넌트 페이지에 안 그려짐`);
    const lightOnly = site.html.replace(
      `data-component="${c.id}" data-pane="dark"`,
      'data-component="x" data-pane="dark"',
    );
    expect(componentPageProblems(lightOnly)).toContain(`${c.id}: 라이트에만 그려짐`);
  });

  it('단계 띠와 작업 행, 상대 시간을 라이트와 다크에 그리고 읽는 토큰을 적는다', () => {
    for (const id of ['steps', 'task-row', 'ago']) {
      const c = COMPONENTS.find((x) => x.id === id)!;
      expect(site.html).toContain(`data-component="${id}" data-pane="light"`);
      expect(site.html).toContain(`data-component="${id}" data-pane="dark"`);
      expect(componentTokens(c).length, id).toBeGreaterThan(0);
    }
    const steps = componentTokens(COMPONENTS.find((x) => x.id === 'steps')!);
    for (const role of ['info', 'success', 'warning', 'danger'])
      expect(steps).toContain(`--gestalt-color-${role}-subtle`);
    const ago = componentTokens(COMPONENTS.find((x) => x.id === 'ago')!);
    expect(ago).toEqual(
      expect.arrayContaining([
        '--gestalt-font-mono',
        '--gestalt-font-size-11',
        '--gestalt-color-text-muted',
      ]),
    );
    expect(
      site.html.split(
        'class="ui-step is-active" data-scope="steps" data-part="item" data-state="current" aria-current="step"',
      ).length - 1,
    ).toBe(4);
    expect(site.html).toContain(
      'class="ui-task-row is-busy" data-scope="task-row" data-part="root" data-state="active"',
    );
    expect(site.html).not.toContain('aria-busy');
    expect(DOCS_PANE_CSS).toContain('[data-component] .vs-activity{animation:none');
  });

  it('칸마다 id를 따로 둬서 토큰과 컴포넌트 페이지 안에서 id가 겹치지 않는다', () => {
    const pages = tokensPage() + componentsPage();
    const ids = [...pages.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]!);
    const dup = ids.filter((id, i) => ids.indexOf(id) !== i);
    expect(dup).toEqual([]);
  });

  it('견본 상태는 hover와 포커스 규칙을 data 속성으로 옮겨 건다', () => {
    const css = forcedStateCss('.a:hover{color:red}.b{color:blue}.c:focus-visible{outline:0}');
    expect(css).toBe('.a[data-demo-hover]{color:red}.c[data-demo-focus]{outline:0}');
    expect(DOCS_PANE_CSS).toContain('.ui-button[data-demo-hover],');
    expect(DOCS_PANE_CSS).toContain(
      ':where([data-scope="button"])[data-part="root"][data-demo-hover]',
    );
    expect(site.html).toContain(
      'class="ui-button" data-scope="button" data-part="root" data-demo-focus',
    );
  });
});
