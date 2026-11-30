// src와 packages/*/src 최상위 디렉토리를 패키지 단위(그룹)로 묶고 그룹 사이 import 방향을 강제한다.
// 규칙 설명은 docs/module-boundaries.md에 있다. 그룹 표를 고치면 그 문서도 같이 고친다.
import { dirname, relative, resolve, sep } from 'node:path';

/** 그룹 → src 최상위 디렉토리 */
export const MODULE_GROUPS = {
  core: ['core', 'utils', 'events', 'resilience', 'llm', 'memory', 'registry', 'gestalt'],
  engine: [
    'interview',
    'spec',
    'execute',
    'agent',
    'skills',
    'review',
    'review-loop',
    'ship',
    'humanize',
    'explain',
    'harness-review',
    'agent-sync',
  ],
  'code-graph': ['code-graph', 'knowledge-base', 'graph-viz'],
  conductor: ['conductor', 'conductor-web'],
  peer: ['peer'],
  'local-pr': ['local-pr', 'local-pr-web'],
  viewer: ['digest', 'lens', 'visual-system', 'architecture', 'research'],
  apps: ['cli', 'mcp'],
};

/** 층. 낮은 층만 import할 수 있고 같은 층의 다른 그룹은 import할 수 없다 */
const LAYER = {
  core: 0,
  engine: 1,
  'code-graph': 2,
  conductor: 2,
  peer: 2,
  'local-pr': 2,
  viewer: 2,
  apps: 3,
};

/** src 바로 아래 파일이 속하는 그룹. src/index.ts는 npm 패키지 진입점이라 apps다 */
const ROOT_FILE_GROUP = 'apps';

const DIR_TO_GROUP = new Map(
  Object.entries(MODULE_GROUPS).flatMap(([group, dirs]) => dirs.map((d) => [d, group])),
);

/**
 * 파일이 어느 루트의 어느 디렉토리에 있는지 찾는다. 어느 루트에도 없으면 null
 * @param {{ root: string, pkg: string | null }[]} roots
 * @returns {{ dir: string, group: string | undefined, pkg: string | null } | null}
 */
function locate(roots, abs) {
  for (const { root, pkg } of roots) {
    const rel = relative(root, abs);
    if (rel === '' || rel.startsWith('..') || resolve(root, rel) !== abs) continue;
    const parts = rel.split(sep);
    if (parts.length === 1) return { dir: parts[0], group: pkg ? undefined : ROOT_FILE_GROUP, pkg };
    return { dir: parts[0], group: DIR_TO_GROUP.get(parts[0]), pkg };
  }
  return null;
}

/** @type {import('eslint').Rule.RuleModule} */
export const moduleBoundariesRule = {
  meta: {
    type: 'problem',
    docs: { description: 'src 그룹 사이 import 방향 강제 (docs/module-boundaries.md)' },
    schema: [
      {
        type: 'object',
        properties: {
          srcRoot: { type: 'string' },
          // 떼어낸 패키지. 키는 import 접두어('#core/'), 값은 그 패키지의 src 절대 경로
          packages: { type: 'object', additionalProperties: { type: 'string' } },
        },
        required: ['srcRoot'],
        additionalProperties: false,
      },
    ],
    messages: {
      unclassified:
        'src/{{dir}}가 어느 그룹에도 없다. eslint-rules/module-boundaries.js의 MODULE_GROUPS와 docs/module-boundaries.md에 그룹을 정해 넣는다.',
      sameLayer:
        '{{from}} 그룹(src/{{fromDir}})이 {{to}} 그룹(src/{{toDir}})을 import한다. 기능 그룹끼리는 서로 import하지 않는다. 공용 코드는 core나 engine으로 내리거나 앱에서 주입한다.',
      crossPackage:
        'src/{{fromDir}}가 다른 패키지 파일을 상대 경로로 import한다. 패키지 밖에서는 {{prefix}} 접두어로 import한다.',
      upward:
        '{{from}} 그룹(src/{{fromDir}})이 위층인 {{to}} 그룹(src/{{toDir}})을 import한다. 방향은 core ← engine ← 기능 그룹 ← apps다. 의존을 뒤집거나 파일을 맞는 그룹으로 옮긴다.',
    },
  },
  create(context) {
    const srcRoot = resolve(context.options[0].srcRoot);
    const packages = Object.entries(context.options[0].packages ?? {}).map(([prefix, root]) => ({
      prefix,
      root: resolve(root),
    }));
    const roots = [
      ...packages.map(({ prefix, root }) => ({ root, pkg: prefix })),
      { root: srcRoot, pkg: null },
    ];
    const filename = context.filename;
    const self = locate(roots, filename);
    if (!self) return {};

    function check(node, spec) {
      if (typeof spec !== 'string') return;
      let abs;
      const viaPrefix = packages.find(({ prefix }) => spec.startsWith(prefix));
      if (viaPrefix) abs = resolve(viaPrefix.root, spec.slice(viaPrefix.prefix.length));
      else if (spec.startsWith('.')) abs = resolve(dirname(filename), spec);
      else if (spec.startsWith('@/')) abs = resolve(srcRoot, spec.slice(2));
      else return;
      const target = locate(roots, abs);
      if (!target) return;
      if (!viaPrefix && target.pkg && target.pkg !== self.pkg) {
        context.report({
          node,
          messageId: 'crossPackage',
          data: { fromDir: self.dir, prefix: target.pkg },
        });
        return;
      }
      if (target.pkg === self.pkg && target.dir === self.dir) return;
      if (!target.group) {
        context.report({ node, messageId: 'unclassified', data: { dir: target.dir } });
        return;
      }
      if (!self.group || target.group === self.group) return;
      const from = LAYER[self.group];
      const to = LAYER[target.group];
      if (to < from) return;
      context.report({
        node,
        messageId: to === from ? 'sameLayer' : 'upward',
        data: { from: self.group, fromDir: self.dir, to: target.group, toDir: target.dir },
      });
    }

    const fromSource = (node) => {
      if (node.source) check(node.source, node.source.value);
    };

    return {
      Program(node) {
        if (!self.group)
          context.report({ node, messageId: 'unclassified', data: { dir: self.dir } });
      },
      ImportDeclaration: fromSource,
      ExportNamedDeclaration: fromSource,
      ExportAllDeclaration: fromSource,
      ImportExpression(node) {
        if (node.source.type === 'Literal') check(node.source, node.source.value);
      },
      // type X = import('../a.js').X
      TSImportType(node) {
        const lit = node.source ?? node.argument?.literal;
        if (lit?.type === 'Literal') check(lit, lit.value);
      },
      CallExpression(node) {
        const [arg] = node.arguments;
        if (
          node.callee.type === 'Identifier' &&
          node.callee.name === 'require' &&
          arg?.type === 'Literal'
        )
          check(arg, arg.value);
      },
    };
  },
};

export default {
  meta: { name: 'gestalt-local' },
  rules: { 'module-boundaries': moduleBoundariesRule },
};
