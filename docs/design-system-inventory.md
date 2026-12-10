# 디자인 토큰 사용처 목록

이 문서는 하드코딩 래칫 기록 `scripts/design-hardcode-ratchet.json`을 PR 묶음별로 나눈 사용처 목록이다. 토큰 없이 직접 적은 값과 옛 토큰 이름을 어느 파일이 몇 개 갖고 있는지 보여 주고 PR2부터 PR5까지 어느 PR이 어느 파일을 옮기는지 정한다. 기준 시점은 PR1이다. 옮기는 규칙은 [`design-system.md`의 옛 토큰에서 새 토큰으로](./design-system.md#옛-토큰에서-새-토큰으로), 래칫이 세는 방식은 [하드코딩 증가 차단](./design-system.md#하드코딩-증가-차단)에 있다.

이 문서는 PR1 시점에 고정한 목록이라 PR2부터는 숫자를 고치지 않는다. 지금 숫자는 아래 명령으로 본다.

```bash
pnpm tsx scripts/verify-design-hardcode.ts --print
```

열 이름의 뜻은 아래와 같다.

| 열             | 세는 것                                                      |
| -------------- | ------------------------------------------------------------ |
| `legacy-token` | PR6에서 지울 옛 토큰 이름 참조                               |
| `font-size`    | px로 적은 글자 크기(`font-size`, `font` 줄임 속성, SVG 속성) |
| `font-weight`  | 숫자로 적은 굵기                                             |
| `radius`       | px로 적은 모서리                                             |
| `shadow`       | 토큰 없이 적은 `box-shadow`                                  |
| `motion`       | 시간을 적은 `transition`, `animation`                        |
| `total`        | 그 파일의 여섯 종류 합                                       |

## 합계

PR1 시점에 기록된 파일은 33개다.

| 종류           | 개수 |
| -------------- | ---- |
| `font-size`    | 398  |
| `font-weight`  | 204  |
| `radius`       | 179  |
| `shadow`       | 33   |
| `motion`       | 42   |
| `legacy-token` | 229  |

## PR2 design-system ui

`packages/design-system/src/ui` 아래 파일과 `theme/css.ts`, `theme/graph-theme.ts`를 옮긴다. `theme/css.ts`는 공용 조각 CSS를 내므로 ui와 함께 옮긴다. `visual/runtime.ts`는 계획표에 PR2로 올라 있지만 숫자를 세는 스크립트만 들어 있어 지금 0건이고 표에 없다.

blick 화면의 CSS가 `design-system/src/ui/blick/`에 들어 있으니 blick 숫자는 이 묶음에 잡힌다.

| 파일                                              | legacy-token | font-size | font-weight | radius | shadow | motion | total |
| ------------------------------------------------- | ------------ | --------- | ----------- | ------ | ------ | ------ | ----- |
| `packages/design-system/src/theme/css.ts`         | 59           | 34        | 0           | 0      | 2      | 0      | 95    |
| `packages/design-system/src/ui/blick/css.ts`      | 47           | 0         | 0           | 0      | 0      | 0      | 47    |
| `packages/design-system/src/ui/css.ts`            | 10           | 0         | 0           | 0      | 0      | 0      | 10    |
| `packages/design-system/src/theme/graph-theme.ts` | 2            | 0         | 0           | 0      | 0      | 0      | 2     |
| `packages/design-system/src/ui/blick/tabs.ts`     | 0            | 0         | 1           | 1      | 0      | 0      | 2     |
| 합계                                              | 118          | 34        | 1           | 1      | 2      | 0      | 156   |

## PR3 digest, lens, research

viewer의 digest, lens, research를 옮긴다. `packages/viewer/src/lens/`는 0건이다. 그 디렉토리에는 수집(PDF, 웹, 팟캐스트)만 있고 렌즈 화면의 CSS와 렌더는 `digest/`의 `render-lens.ts`, `render-widgets*.ts`에 있다. 그래서 렌즈 숫자는 `digest/` 파일에 잡힌다.

| 파일                                                 | legacy-token | font-size | font-weight | radius | shadow | motion | total |
| ---------------------------------------------------- | ------------ | --------- | ----------- | ------ | ------ | ------ | ----- |
| `packages/viewer/src/digest/prd-css.ts`              | 1            | 55        | 21          | 45     | 2      | 0      | 124   |
| `packages/viewer/src/digest/render-html.ts`          | 7            | 2         | 15          | 17     | 0      | 1      | 42    |
| `packages/viewer/src/digest/diagram-css.ts`          | 1            | 8         | 12          | 0      | 0      | 19     | 40    |
| `packages/viewer/src/digest/theme-diary.ts`          | 8            | 0         | 17          | 5      | 0      | 0      | 30    |
| `packages/viewer/src/digest/render-lens.ts`          | 9            | 1         | 5           | 11     | 0      | 2      | 28    |
| `packages/viewer/src/research/render-html.ts`        | 1            | 13        | 2           | 9      | 0      | 0      | 25    |
| `packages/viewer/src/digest/render-widgets-flow.ts`  | 1            | 3         | 4           | 3      | 1      | 0      | 12    |
| `packages/viewer/src/digest/render-widgets.ts`       | 4            | 2         | 1           | 3      | 0      | 0      | 10    |
| `packages/viewer/src/research/canvas-view.ts`        | 0            | 2         | 0           | 3      | 1      | 0      | 6     |
| `packages/viewer/src/digest/library.ts`              | 0            | 0         | 2           | 1      | 0      | 1      | 4     |
| `packages/viewer/src/digest/render-widgets-graph.ts` | 0            | 3         | 1           | 0      | 0      | 0      | 4     |
| 합계                                                 | 32           | 89        | 80          | 97     | 4      | 23     | 325   |

## PR4 architecture, visual-system, blick, explain-view

viewer의 architecture, visual-system(문서 사이트), blick, explain-view를 옮긴다. `packages/viewer/src/blick/`은 0건이다. 그 디렉토리는 목록과 상세 모델, 페이지 껍데기만 만들고 CSS는 PR2 묶음에 있다. PR4에서 blick은 페이지 껍데기인 `src/cli/commands/viewer-page.ts`만 옮긴다. 이 파일은 어느 그룹 디렉토리에도 없지만 Blick 세션 탭 페이지 껍데기라서 이 묶음에 넣었다.

| 파일                                                   | legacy-token | font-size | font-weight | radius | shadow | motion | total |
| ------------------------------------------------------ | ------------ | --------- | ----------- | ------ | ------ | ------ | ----- |
| `packages/viewer/src/architecture/html-theme.ts`       | 22           | 130       | 77          | 51     | 23     | 12     | 315   |
| `packages/viewer/src/architecture/tour-renderer.ts`    | 14           | 40        | 16          | 0      | 0      | 0      | 70    |
| `packages/viewer/src/visual-system/docs-site.ts`       | 3            | 20        | 5           | 10     | 0      | 2      | 40    |
| `packages/viewer/src/architecture/delta-renderer.ts`   | 0            | 19        | 9           | 2      | 0      | 0      | 30    |
| `packages/viewer/src/explain-view/render.ts`           | 20           | 0         | 0           | 0      | 2      | 0      | 22    |
| `packages/viewer/src/architecture/live-client.ts`      | 3            | 2         | 2           | 1      | 0      | 0      | 8     |
| `packages/viewer/src/architecture/tool-card.ts`        | 1            | 6         | 0           | 1      | 0      | 0      | 8     |
| `packages/viewer/src/visual-system/docs-components.ts` | 8            | 0         | 0           | 0      | 0      | 0      | 8     |
| `packages/viewer/src/architecture/treemap-renderer.ts` | 1            | 4         | 1           | 0      | 0      | 0      | 6     |
| `packages/viewer/src/architecture/html-renderer.ts`    | 1            | 2         | 0           | 0      | 0      | 0      | 3     |
| `src/cli/commands/viewer-page.ts`                      | 1            | 0         | 0           | 0      | 0      | 0      | 1     |
| 합계                                                   | 74           | 223       | 110         | 65     | 25     | 14     | 511   |

## PR5 graph-viz, peer, local-pr-web, conductor-web

code-graph의 graph-viz와 peer, local-pr-web, conductor-web을 옮긴다.

| 파일                                                            | legacy-token | font-size | font-weight | radius | shadow | motion | total |
| --------------------------------------------------------------- | ------------ | --------- | ----------- | ------ | ------ | ------ | ----- |
| `packages/code-graph/src/graph-viz/html-generator.ts`           | 0            | 13        | 6           | 7      | 0      | 4      | 30    |
| `packages/code-graph/src/graph-viz/evolution-html-generator.ts` | 0            | 11        | 6           | 4      | 1      | 0      | 22    |
| `packages/peer/src/peer/viewer-html.ts`                         | 0            | 11        | 0           | 4      | 1      | 1      | 17    |
| `packages/conductor/src/conductor-web/html.ts`                  | 2            | 10        | 1           | 1      | 0      | 0      | 14    |
| `packages/local-pr/src/local-pr-web/html-generator.ts`          | 3            | 6         | 0           | 0      | 0      | 0      | 9     |
| `packages/code-graph/src/graph-viz/blast-ring.ts`               | 0            | 1         | 0           | 0      | 0      | 0      | 1     |
| 합계                                                            | 5            | 52        | 13          | 16     | 2      | 5      | 93    |
