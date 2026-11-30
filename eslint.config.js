import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import prettier from 'eslint-config-prettier';
import { URL, fileURLToPath } from 'node:url';
import gestaltLocal from './eslint-rules/module-boundaries.js';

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
    // src와 packages/*/src 그룹 사이 import 방향. 예외 목록은 두지 않는다 (docs/module-boundaries.md)
    files: ['src/**/*.ts', 'packages/*/src/**/*.ts'],
    plugins: { 'gestalt-local': gestaltLocal },
    rules: {
      'gestalt-local/module-boundaries': [
        'error',
        {
          srcRoot: fileURLToPath(new URL('./src', import.meta.url)),
          packages: {
            '#core/': fileURLToPath(new URL('./packages/core/src', import.meta.url)),
            '#engine/': fileURLToPath(new URL('./packages/engine/src', import.meta.url)),
          },
        },
      ],
    },
  },
  {
    // 테스트에서는 partial mock 객체를 위한 타입 단언(any)을 허용한다 (소스 코드는 엄격 유지)
    files: ['tests/**/*.ts', 'packages/*/tests/**/*.ts'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
    },
  },
);
