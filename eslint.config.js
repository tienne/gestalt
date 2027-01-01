import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import prettier from 'eslint-config-prettier';
import { readFileSync } from 'node:fs';
import { URL, fileURLToPath } from 'node:url';
import moduleBoundaries from './eslint-rules/module-boundaries.js';
import { numericConstantsRule } from './eslint-rules/numeric-constants.js';
import { stateMachineRule } from './eslint-rules/state-machine.js';

const gestaltLocal = {
  meta: moduleBoundaries.meta,
  rules: {
    ...moduleBoundaries.rules,
    'numeric-constants': numericConstantsRule,
    'state-machine': stateMachineRule,
  },
};

// 위생 규칙. 기존 위반이 많아 warn으로 걸고 lint는 --quiet로 돌아 warn 규칙을 건너뛴다.
// 막는 건 scripts/verify-lint-hygiene.ts가 한다. 이 규칙만 따로 돌려 파일별 개수를
// scripts/lint-hygiene-allowlist.json과 맞추고 늘어도 줄어도 실패한다(build의 postbuild)
export const HYGIENE_RULES = [
  'no-nested-ternary',
  'gestalt-local/numeric-constants',
  'gestalt-local/state-machine',
];

// 떼어낸 워크스페이스 패키지는 루트 package.json imports에서 읽는다. '#core/*' → './packages/core/src/*'를
// '#core/' → packages/core/src 절대 경로로 바꾼다. 패키지를 새로 떼면 imports만 넣어도 경계 검사가 그 패키지를 본다
const rootImports =
  JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).imports ?? {};
const workspacePackages = Object.fromEntries(
  Object.entries(rootImports).map(([key, target]) => [
    key.replace(/\*$/, ''),
    fileURLToPath(new URL(target.replace(/\/\*$/, ''), import.meta.url)),
  ]),
);

export default tseslint.config(
  {
    ignores: [
      'dist/',
      'node_modules/',
      '.claude/',
      '_workspace/',
      'benchmarks/results/',
      '.gestalt/',
      '.gestalt-test/',
      '.gestalt-bench/',
      'coverage/',
      // Nx 캐시에 dist 사본이 쌓인다
      '.nx/',
      // 오르카 플러그인은 자체 tsconfig와 orca plugin test로 검사한다
      'orca-plugin/',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  prettier,
  {
    rules: {
      // tsconfig의 noUnusedLocals/noUnusedParameters와 동일하게 `_` prefix는 의도적 미사용으로 허용
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
        },
      ],
    },
  },
  {
    // src와 packages/*/src 그룹 사이 import 방향. 예외 목록은 두지 않는다 (docs/module-boundaries.md).
    // 위생 규칙도 같은 범위(제품 코드)에 건다
    files: ['src/**/*.ts', 'packages/*/src/**/*.ts'],
    plugins: { 'gestalt-local': gestaltLocal },
    rules: {
      'gestalt-local/module-boundaries': [
        'error',
        {
          srcRoot: fileURLToPath(new URL('./src', import.meta.url)),
          packages: workspacePackages,
        },
      ],
      ...Object.fromEntries(HYGIENE_RULES.map((rule) => [rule, 'warn'])),
    },
  },
  {
    // 테스트에서는 partial mock 객체를 위한 타입 단언(any)을 허용한다 (소스 코드는 엄격 유지)
    files: ['tests/**/*.ts', 'packages/*/tests/**/*.ts'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
    },
  },
  {
    // 긴 입력에서 만든 배열을 펼치면 인자 수 한도에 걸려 RangeError가 난다
    files: ['packages/core/src/utils/**/*.ts', 'packages/engine/src/execute/command-trust/**/*.ts'],
    // 펼치는 배열이 짧다. trustedCommands는 스키마가 128개까지만 받고 배포 환경은 dev, stage, prod뿐이다
    ignores: ['packages/engine/src/execute/command-trust/sources/gestalt-json.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: 'CallExpression[callee.property.name="push"] > SpreadElement',
          message: '긴 배열을 push(...)로 펼치면 RangeError가 난다. for...of로 하나씩 넣는다',
        },
      ],
    },
  },
);
