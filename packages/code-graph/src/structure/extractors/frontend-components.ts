import ts from 'typescript';
import type { ExtractorContext } from '../extractor.js';
import { GraphBuilder, genericKind, type GraphModel } from '../families/graph-model.js';
import { DEFAULT_EXCLUDE } from './shared.js';
import { type ComponentRef, jsxTagExpr, ModuleGraph } from './frontend-support.js';
import { TsWorkspace } from './ts-support.js';

/**
 * React 계열 컴포넌트와 렌더링 관계. 대문자로 시작하고 JSX를 돌려주는 최상위 함수, 클래스,
 * `memo`나 `forwardRef`로 감싼 함수를 컴포넌트로 보고, 그 안의 JSX 태그를 import와 re-export,
 * `lazy(() => import(...))`를 따라 다른 컴포넌트로 잇는다. 레포 밖 패키지의 컴포넌트는
 * externals 옵션을 켤 때만 항목으로 낸다
 */

export const FRONTEND_EXCLUDE: readonly string[] = [
  ...DEFAULT_EXCLUDE,
  '**/*.{test,spec,stories}.{tsx,jsx}',
  '**/{storybook,.storybook}/**',
];

const componentNode = (ref: ComponentRef) => ({ kind: 'component', keys: [ref.file, ref.name] });

function renderedTags(body: ts.Node): ts.JsxTagNameExpression[] {
  const tags: ts.JsxTagNameExpression[] = [];
  const visit = (n: ts.Node): void => {
    if (ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) tags.push(n.tagName);
    ts.forEachChild(n, visit);
  };
  visit(body);
  return tags;
}

/** 레포 밖 패키지에서 들여온 태그면 패키지 이름과 들여온 이름 */
function externalTag(
  graph: ModuleGraph,
  file: string,
  tag: ts.Expression,
): { spec: string; name: string } | undefined {
  const root = ts.isPropertyAccessExpression(tag) ? tag.expression : tag;
  if (!ts.isIdentifier(root)) return undefined;
  const spec = graph.importSpec(file, root.text) ?? graph.namespaceSpec(file, root.text);
  if (spec === undefined || spec.startsWith('.') || graph.resolve(file, spec)) {
    return undefined;
  }
  return { spec, name: tag.getText() };
}

function readComponents(ctx: ExtractorContext): GraphModel {
  const graph = new ModuleGraph(new TsWorkspace(ctx.source));
  const externals = ctx.options['externals'] === true;
  const g = new GraphBuilder();
  for (const file of ctx.files) {
    const exported = graph.exportedNames(file);
    for (const decl of graph.declarations(file)) {
      const own = graph.ownComponent(decl);
      if (!own) continue;
      const from = g.node(
        'component',
        [file, decl.name],
        decl.name,
        { declaration: own.declaration, exported: exported.has(decl.name) },
        file,
      );
      for (const tagName of renderedTags(own.body)) {
        const tag = jsxTagExpr(tagName);
        if (!tag) continue;
        const target = graph.componentOfExpr(file, tag);
        if (target) {
          g.edge('renders', from, componentNode(target));
          continue;
        }
        const ext = externals ? externalTag(graph, file, tag) : undefined;
        if (ext) {
          const to = g.node('external-component', [ext.spec, ext.name], ext.name, {
            package: ext.spec,
          });
          g.edge('renders', from, to);
        }
      }
    }
  }
  return g.toModel();
}

export const frontendComponentsExtractor = genericKind({
  id: 'frontend-components',
  description: 'React 계열 컴포넌트와 컴포넌트가 JSX로 렌더링하는 다른 컴포넌트',
  sources: ['**/*.{tsx,jsx}'],
  exclude: FRONTEND_EXCLUDE,
  version: 1,
  read: readComponents,
});
