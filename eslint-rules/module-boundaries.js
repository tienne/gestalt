// src와 packages/*/src 최상위 디렉토리를 패키지 단위(그룹)로 묶고 그룹 사이 import 방향을 강제한다.
// 규칙 설명은 docs/module-boundaries.md에 있다. 그룹 표를 고치면 그 문서도 같이 고친다.
import { dirname, relative, resolve, sep } from 'node:path';

/** 그룹 → src 최상위 디렉토리 */
export const MODULE_GROUPS = {
  core: ['core', 'utils', 'events', 'resilience', 'llm', 'memory', 'registry', 'gestalt'],
  'design-system': ['theme', 'visual', 'ui'],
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
  'code-graph': ['code-graph', 'knowledge-base', 'graph-viz', 'structure'],
  conductor: ['conductor', 'conductor-web'],
  peer: ['peer'],
  'local-pr': ['local-pr', 'local-pr-web'],
  viewer: [
    'digest',
    'lens',
    'visual-system',
    'architecture',
    'research',
    'blick',
    'explain-view',
    'onboarding',
    'shared',
  ],
  device: ['device'],
  apps: ['cli', 'mcp'],
};

/** 층. 낮은 층만 import할 수 있고 같은 층의 다른 그룹은 import할 수 없다 */
const LAYER = {
  core: 0,
  'design-system': 1,
  engine: 2,
  'code-graph': 3,
  conductor: 3,
  peer: 3,
  'local-pr': 3,
  viewer: 3,
  device: 3,
  apps: 4,
};

/** src 바로 아래 파일이 속하는 그룹. src/index.ts는 npm 패키지 진입점이라 apps다 */
const ROOT_FILE_GROUP = 'apps';

const DIR_TO_GROUP = new Map(
  Object.entries(MODULE_GROUPS).flatMap(([group, dirs]) => dirs.map((d) => [d, group])),
);

/**
 * 파일이 어느 루트의 어느 디렉토리에 있는지 찾는다. 어느 루트에도 없으면 null.
 * 패키지로 떼어낸 그룹의 디렉토리는 그 패키지 루트 아래에서만 그룹으로 본다. 루트 src에 core/가 새로 생겨도
 * core 그룹으로 치면 패키지 경계를 우회하는 길이 생겨서다
 * @param {{ root: string, pkg: string | null, owns: string | null, label: string }[]} roots
 * @param {Set<string>} packageGroups
 * @returns {{ dir: string, group: string | undefined, pkg: string | null, path: string } | null}
 */
function locate(roots, packageGroups, abs) {
  for (const { root, pkg, owns, label } of roots) {
    const rel = relative(root, abs);
    if (rel === '' || rel.startsWith('..') || resolve(root, rel) !== abs) continue;
    const parts = rel.split(sep);
    const dir = parts[0];
    const path = `${label}/${dir}`;
    if (parts.length === 1) return { dir, group: pkg ? undefined : ROOT_FILE_GROUP, pkg, path };
    const group = DIR_TO_GROUP.get(dir);
    const owned = pkg ? group === owns : !packageGroups.has(group);
    return { dir, group: owned ? group : undefined, pkg, path };
  }
  return null;
}

/** '#core/' → 'core'. 접두어 이름이 그 패키지가 가진 그룹 이름이다 */
const groupOfPrefix = (prefix) => prefix.replace(/^#/, '').replace(/\/$/, '');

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
        '{{path}}가 어느 그룹에도 없다. eslint-rules/module-boundaries.js의 MODULE_GROUPS와 docs/module-boundaries.md에 그룹을 정해 넣는다. 패키지로 떼어낸 그룹의 디렉토리는 그 패키지 src 아래에만 둔다.',
      sameLayer:
        '{{from}} 그룹({{fromPath}})이 {{to}} 그룹({{toPath}})을 import한다. 기능 그룹끼리는 서로 import하지 않는다. 공용 코드는 core나 design-system, engine으로 내리거나 앱에서 주입한다.',
      crossPackage:
        '{{fromPath}}가 다른 패키지 파일({{toPath}})을 상대 경로로 import한다. 패키지 밖에서는 {{prefix}} 접두어로 import한다.',
      packageToRoot:
        '{{fromPath}}가 루트 src 파일({{toPath}})을 import한다. 패키지는 루트 src보다 아래 층이라 부를 수 없다. 의존을 뒤집거나 파일을 패키지로 내린다.',
      upward:
        '{{from}} 그룹({{fromPath}})이 위층인 {{to}} 그룹({{toPath}})을 import한다. 방향은 core ← design-system ← engine ← 기능 그룹 ← apps다. 의존을 뒤집거나 파일을 맞는 그룹으로 옮긴다.',
      workspaceBare:
        '워크스페이스 패키지를 이름({{spec}})으로 import한다. 루트 package.json imports가 잇는 {{prefix}} 접두어로 부른다.',
    },
  },
  create(context) {
    const srcRoot = resolve(context.options[0].srcRoot);
    const packages = Object.entries(context.options[0].packages ?? {}).map(([prefix, root]) => ({
      prefix,
      root: resolve(root),
    }));
    // 메시지에 보일 경로의 기준. srcRoot가 레포 루트 바로 아래 src라고 본다
    const repoRoot = dirname(srcRoot);
    const labelOf = (root) => relative(repoRoot, root).split(sep).join('/');
    const roots = [
      ...packages.map(({ prefix, root }) => ({
        root,
        pkg: prefix,
        owns: groupOfPrefix(prefix),
        label: labelOf(root),
      })),
      { root: srcRoot, pkg: null, owns: null, label: labelOf(srcRoot) },
    ];
    const packageGroups = new Set(packages.map(({ prefix }) => groupOfPrefix(prefix)));
    const filename = context.filename;
    const self = locate(roots, packageGroups, filename);
    if (!self) return {};

    function check(node, spec) {
      if (typeof spec !== 'string') return;
      if (spec.startsWith('@gestalt/')) {
        const name = spec.split('/')[1] ?? '';
        context.report({
          node,
          messageId: 'workspaceBare',
          data: { spec, prefix: `#${name}/` },
        });
        return;
      }
      let abs;
      const viaPrefix = packages.find(({ prefix }) => spec.startsWith(prefix));
      if (viaPrefix) abs = resolve(viaPrefix.root, spec.slice(viaPrefix.prefix.length));
      else if (spec.startsWith('.')) abs = resolve(dirname(filename), spec);
      else if (spec.startsWith('@/')) abs = resolve(srcRoot, spec.slice(2));
      else return;
      const target = locate(roots, packageGroups, abs);
      if (!target) return;
      const paths = { fromPath: self.path, toPath: target.path };
      if (!viaPrefix && target.pkg !== self.pkg) {
        context.report(
          target.pkg
            ? { node, messageId: 'crossPackage', data: { ...paths, prefix: target.pkg } }
            : { node, messageId: 'packageToRoot', data: paths },
        );
        return;
      }
      if (target.pkg === self.pkg && target.dir === self.dir) return;
      if (!target.group) {
        context.report({ node, messageId: 'unclassified', data: { path: target.path } });
        return;
      }
      if (!self.group || target.group === self.group) return;
      const from = LAYER[self.group];
      const to = LAYER[target.group];
      if (to < from) return;
      context.report({
        node,
        messageId: to === from ? 'sameLayer' : 'upward',
        data: { from: self.group, to: target.group, ...paths },
      });
    }

    const fromSource = (node) => {
      if (node.source) check(node.source, node.source.value);
    };

    return {
      Program(node) {
        if (!self.group)
          context.report({ node, messageId: 'unclassified', data: { path: self.path } });
      },
      ImportDeclaration: fromSource,
      ExportNamedDeclaration: fromSource,
      ExportAllDeclaration: fromSource,
      ImportExpression(node) {
        if (node.source.type === 'Literal') check(node.source, node.source.value);
      },
      // import x = require('../a.js'). import x = A.B 같은 내부 별칭은 모듈 경로가 아니라 건너뛴다
      TSImportEqualsDeclaration(node) {
        const ref = node.moduleReference;
        if (ref.type === 'TSExternalModuleReference' && ref.expression.type === 'Literal')
          check(ref.expression, ref.expression.value);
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
