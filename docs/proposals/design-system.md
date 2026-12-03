# 게슈탈트 디자인 시스템

> 문서 안 줄 번호는 2026-12-02 main(2c7ee573) 기준이다.

## 배경

`packages/design-system`(`@gestalt/design-system`, private)이 main에 생겼다. `theme/`에는 색(`color.ts`, `color-resolver-js.ts`, `theme-color.ts`), 모션(`motion.ts`), 상태 역할(`status.ts`), 공통 CSS(`css.ts`), 테마 선택기(`graph-theme.ts`)가 있고 `visual/`에는 시각화 카탈로그(`catalog.ts`)와 렌더러(`render.ts`, `render-combo.ts`), 대비 검사(`contrast.ts`), 브라우저 런타임(`runtime.ts`)이 있다. core와 viewer에 흩어져 있던 것을 옮겨 왔다.

밖에서 `#design-system/`으로 가져다 쓰는 자리는 아래와 같다(`grep -rlE "#design-system/" packages/<그룹>/src`로 셌다).

| 그룹       | 파일 | import 문 |
| ---------- | ---- | --------- |
| viewer     | 16   | 31        |
| code-graph | 2    | 2         |
| conductor  | 1    | 3         |
| local-pr   | 1    | 2         |
| peer       | 1    | 2         |

웹 화면은 viewer의 영상 요약과 읽기 렌즈 뷰어(`packages/viewer/src/digest/render-html.ts`, `render-lens.ts`), 로컬 PR 웹(`packages/local-pr/src/local-pr-web/html-generator.ts`), 컨덕터 결과 웹(`packages/conductor/src/conductor-web/html.ts`)이다. 셋 다 TS 문자열로 CSS와 HTML을 만들고 색은 `--gestalt-color-*` 변수에서 읽는다.

지금 있는 것은 색과 모션뿐이다. 색은 배경 6벌과 강조색 34벌을 조합한 204벌 테마 전부가 대비 기준을 통과한다(`checkAllThemes()` 결과: 검사 9,792건, 실패 0건, 보정한 역할 169개). 간격, 글자 크기, 모서리, 그림자는 토큰이 없어서 화면마다 숫자를 직접 적는다. 세 화면과 공통 CSS, 구조도 테마까지 아홉 파일(아래 [부록 B](#부록-b-값-분포를-센-파일))에서 센 값은 아래와 같다.

| 속성                    | 쓴 횟수 | 서로 다른 값                                                |
| ----------------------- | ------- | ----------------------------------------------------------- |
| `border-radius` (px, %) | 234     | 14개 (2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14px, 50%, 999px) |
| `font-size` (px)        | 216     | 19개 (10px부터 28px까지)                                    |
| `font-size` (em, rem)   |         | 45개                                                        |
| `gap` (px)              |         | 12개 (2, 3, 4, 5, 6, 8, 10, 12, 14, 16, 18, 32px)           |
| `padding`               |         | 143개                                                       |

색은 design-system 밖에 하드코딩 hex(6자리)가 115개 있고 전부 viewer에 있다. core, engine, local-pr, peer, code-graph, conductor, 루트 `src`는 0개다. 3자리 hex(`#fff`, `#000`, `#555`)가 viewer 6개 파일에 15개, `rgba()`가 viewer 7개 파일에 30개 더 있다.

## 목표와 비목표

목표

- 게슈탈트 지각 원리(근접, 유사, 전경과 배경, 연속, 폐합)를 토큰과 설계 규칙으로 옮겨서 화면을 새로 만들 때 숫자 대신 규칙을 고르게 한다.
- 토큰을 primitive, semantic, component 세 층으로 나누고 빠진 토큰(간격, 글자, 모서리, 그림자, 선)을 채운다.
- design-system 밖 hex를 검사로 막는다. 지금 있는 값은 허용 목록에서 시작해 PR마다 줄인다.
- 세 웹 화면이 같이 쓰는 컴포넌트를 design-system으로 옮긴다.
- 토큰과 컴포넌트를 라이트와 다크로 나란히 보여 주는 문서를 만든다.

비목표

- 외부 배포. `@gestalt/design-system`은 지금처럼 private이고 `@tienne/gestalt` 빌드에 같이 실린다.
- DTCG 토큰 JSON, Style Dictionary 같은 토큰 변환 도구.
- React 같은 프레임워크 바인딩. TS 상수에서 CSS 변수를 만들고 HTML 문자열을 렌더하는 지금 구조를 그대로 둔다.
- 화면 디자인을 새로 하는 일. 이미 있는 값을 토큰으로 모으고 어긋난 자리만 맞춘다.

## 설계

### 1. 지각 원리와 토큰

원리마다 규칙 하나와 그 규칙이 쓰는 토큰을 정한다. 이미 코드에 있는 것과 빠진 것을 같이 적는다.

#### 근접 → 간격 단계

규칙: 묶음 안 간격은 묶음 사이 간격보다 한 단계 이상 작다. 같은 카드 안 제목과 본문은 `gap-inline`(8px), 카드끼리는 `gap-stack`(12px), 섹션끼리는 `gap-section`(24px)처럼 단계로 고른다.

있는 것

- 간격 토큰은 없다. `MOTION_TOKENS`(`packages/design-system/src/theme/motion.ts:35`)처럼 CSS 변수로 깔리는 토큰이 모션에만 있다.
- 값은 대체로 4px 배수에 몰려 있다. `gap`은 8px(49번), 6px(36번), 4px(24번), 10px(23번), 2px(12번), 12px(12번) 순이다.

빠진 것

- 간격 단계가 없다. 6px과 10px처럼 4px 배수가 아닌 값이 59번 나와서 단계로 모은다. 6px은 8px(`space-2`)로, 10px은 12px(`space-3`)로 붙인다([정한 것](#정한-것) 2번).
- 묶음 안과 밖을 가르는 기준이 없다. 컨덕터 `.card .body`(`packages/conductor/src/conductor-web/html.ts:125`)는 안쪽 여백이 `4px 16px 12px`이고 카드 사이(`html.ts:121`)는 `8px`이다. 카드 사이가 카드 안보다 좁아서 근접 규칙과 반대로 읽힌다.

제안 토큰(primitive): `--gestalt-space-1`(4px), `-2`(8px), `-3`(12px), `-4`(16px), `-6`(24px), `-8`(32px). 2px은 `--gestalt-space-half`로 둔다. 배지와 칩 안쪽 세로 여백(`1px`, `2px`)에 쓰여서다. 여백은 semantic 이름 없이 이 단계를 바로 읽는다([2절](#2-토큰-층)의 간격 예외).

#### 유사 → 같은 역할은 같은 색과 모양

규칙: 같은 상태는 어느 화면에서든 같은 색과 같은 모양(배지 모양, 기호)으로 그린다. 색만으로 구분하지 않고 라벨이나 기호를 같이 둔다.

있는 것

- 상태 색 네 벌과 단서. `STATUS_PALETTES`와 `STATUS_CUES`(`packages/design-system/src/theme/color.ts:143`, `:153`)가 경고와 성공, 오류, 정보마다 색과 라벨, 기호를 정한다.
- 차트 계열은 색 말고 선 모양과 표식으로도 구분한다(`SERIES_CUES`, `color.ts:167`). 변경 비교도 상태 색에 기호를 얹는다(`DIFF_KINDS`, `color.ts:177`).
- 컨덕터 주문 상태는 `ORDER_STATUS_ROLE`(`packages/design-system/src/theme/status.ts:8`) 표 하나에서 배지 색을 뽑는다(`badgeRoleCss`, `packages/conductor/src/conductor-web/html.ts:63`). 표가 바뀌면 Orca 패널과 결과 웹이 같이 바뀐다.

빠진 것

- 배지 모양이 화면마다 다르다. 로컬 PR 배지는 둥근 알약(`border-radius:999px`, 11px, 대문자, `html-generator.ts:76`)이고 컨덕터 배지는 모서리 4px, 12px(`html.ts:104`), 읽기 렌즈 배지는 999px에 `.78em`(`packages/viewer/src/digest/render-lens.ts:393`)이다. 같은 "상태 배지"가 세 모양이다.
- 로컬 PR은 상태와 역할 매핑을 CSS에 손으로 적었다(`html-generator.ts:87`~`93`). 컨덕터처럼 표에서 뽑지 않아서 상태가 늘면 CSS를 따로 고쳐야 한다.
- 구조도의 노드 종류 색(`packages/viewer/src/architecture/packs/*.ts`)은 같은 종류가 다른 팩에서 같은 색을 쓰도록 맞춰 두었지만 값은 팩마다 다시 적었다. 33곳에 적힌 라이트, 다크 쌍 중 서로 다른 쌍은 24개뿐이다([부록 A](#부록-a-viewer-hex-분류)).

#### 전경과 배경 → 표면 단계와 대비 기준

규칙: 바탕은 `background`, 그 위 묶음은 `surface`, 그 위에 한 번 더 떠야 하는 것(팝오버, 떠 있는 플레이어)만 `surface-raised`와 그림자를 쓴다. 글자는 자기가 놓인 표면 위에서 4.5:1, 도형은 3:1을 넘는다.

있는 것

- 표면은 `background`와 `surface` 두 단계다(`packages/design-system/src/theme/color-resolver-js.ts:23`).
- 대비 기준은 역할마다 어느 표면 위에서 몇을 넘어야 하는지로 적혀 있다(`CONTRAST_RULES`, `packages/design-system/src/visual/contrast.ts:22`). 글자 4.5:1, 도형과 계열 3:1이다. 기준을 못 넘는 역할은 해석기가 넘을 때까지 섞어서 보정한다(`color-resolver-js.ts:11`의 `fit`).
- 강조 구간 바탕(`highlight`)은 본문 글자와 4.5:1을 지키도록 섞는 비율을 줄여 가며 만든다(`color-resolver-js.ts:27`).

빠진 것

- 셋째 표면이 없다. 구조도는 `--surface-2`를 `surface`와 `border` 사이 색으로 직접 섞어 만들고(`packages/viewer/src/architecture/html-theme.ts:213`) 다이어리 테마는 `--chip`을 `text` 6%로 섞어 만든다(`packages/viewer/src/digest/theme-diary.ts:15`). 둘 다 대비 검사 밖이다.
- 카드와 칩이 같은 색이다. `DIGEST_VAR_BRIDGE`가 `--card`와 `--chip`을 둘 다 `surface`에 잇는다(`packages/design-system/src/theme/css.ts:28`, `:33`). 칩이 카드 위에 놓이면 구분이 안 된다.
- 그림자(높이) 토큰이 없다. 테마 선택기 팝업(`packages/design-system/src/theme/graph-theme.ts:9`)과 떠 있는 플레이어(`packages/viewer/src/digest/render-html.ts:629`)가 같은 `0 8px 24px`에 투명도만 `.2`와 `.35`로 다르게 적었다.
- `border`는 대비 기준이 없다. 장식 구분선이라 일부러 뺐다(`contrast.ts:11` 주석). 경계선이 유일한 구분 수단인 자리(표 칸, 입력칸)에는 3:1 기준을 거는 `border-strong` 역할이 필요하다. 구조도는 이미 `--border-strong`을 섞어 쓴다(`html-theme.ts:214`).

#### 연속 → 모션과 흐름 그림의 선

규칙: 같은 흐름에 속한 것은 끊기지 않는 선과 같은 방향의 움직임으로 잇는다. 선 모양(실선, 점선)은 뜻 하나에만 쓴다.

있는 것

- 모션 시간과 이징 토큰(`MOTION_TOKENS`, `motion.ts:35`)과 모션 여섯 종류의 상태 정의(`MOTIONS`, `motion.ts:44`). 모션마다 무엇을 남기고 무엇을 움직이는지(`keep`, `moving`)를 적어서 바뀌는 동안에도 축과 배치가 이어져 보이게 한다.
- 흐름 그림의 연결선은 `text-muted` 색, 1.5 굵기로 그린다(`.vs-edge line`, `css.ts:116`).
- 계열 구분용 점선 패턴(`SERIES_CUES`의 `dash`, `color.ts:167`).

빠진 것

- 선 굵기 토큰이 없다. 공통 CSS 안에서만 1.5(`css.ts:116`), 2(`:119`), 2.5(`:75`), 3(`:120`)이 섞여 있다.
- 연결선 색을 두 곳에서 따로 정한다. 공통 CSS는 `text-muted` 그대로이고 구조도는 `text-muted`를 배경 쪽으로 25% 섞은 `--edge`(`html-theme.ts:222`)를 쓴다.
- 점선의 뜻이 겹친다. 사람이 손대는 단계(`.vs-node.is-human`, `css.ts:121`), 빈 자리(`.vs-slots li`, `css.ts:175`), 이미지 자리(`.sl-img`, `css.ts:196`)가 모두 점선이다.
- 모션 토큰을 안 쓰는 전환이 있다. 구조도 아이콘 타일은 `transition: border-color 0.15s`(`html-theme.ts:961`)로 시간을 직접 적었다.

제안 토큰: `--gestalt-stroke-thin`(1px), `-base`(1.5px), `-strong`(2.5px). 점선은 `--gestalt-dash-pending`(빈 자리, 아직 정해지지 않음) 하나로 뜻을 정하고 사람 단계는 점선 대신 기호와 라벨로 옮긴다.

#### 폐합 → 카드와 경계선을 쓰는 기준

규칙: 경계선으로 닫는 건 묶음이 "따로 열고 닫히는 단위"일 때만이다. 목록 항목은 구분선 한 줄로, 이미 표면 색으로 떨어져 보이는 묶음은 경계선 없이 둔다. 경계를 닫지 않아도 사람 눈은 정렬과 간격만으로 묶음을 닫아 읽는다.

있는 것

- 공통 카드(`.vs-card`, `css.ts:96`)는 경계선, 모서리 10px, `surface` 바탕이다. 강조 카드는 왼쪽 안쪽 선을 더한다(`css.ts:97`).
- 세 화면 모두 카드가 있다([4. 공통 컴포넌트 후보](#4-공통-컴포넌트-후보)).

빠진 것

- 카드를 쓰는 기준이 없어서 같은 카드가 화면마다 다르다. 모서리는 영상 요약 10px(`render-html.ts:721`), 로컬 PR 8px(`html-generator.ts:98`), 컨덕터 8px(`html.ts:121`)이고 바탕은 영상 요약과 로컬 PR만 `--card`를 칠한다.
- 경계가 이중이다. 컨덕터 카드 본문은 카드 테두리 안에 `border-top`을 한 번 더 긋는다(`html.ts:125`). 로컬 PR 스레드는 왼쪽 선(`html-generator.ts:107`)과 댓글 사이 점선(`:108`)을 같이 쓴다.

제안 토큰(primitive): `--gestalt-radius-sm`(4px), `-md`(8px), `-lg`(12px), `-full`(999px). 화면이 읽는 semantic은 역할 이름으로 `--gestalt-radius-control`(sm), `-card`(md), `-panel`(lg), `-overlay`(lg), `-pill`(full) 다섯을 둔다. 공통 컴포넌트는 값과 상관없이 컴포넌트가 정한 역할 이름을 읽는다. `ui/`의 버튼과 입력칸, 선택(`.ui-button`, `.ui-input`, `.ui-select`)은 `-control`을, 대화상자와 팝오버(`.ui-dialog`, `.ui-popover-panel`)는 `-overlay`를, 공통 카드 `.vs-card`는 `-card`를 읽는다([5절](#5-일반-ui-컴포넌트)의 토큰과 잇기). 아래 순서는 공통 컴포넌트로 옮기지 않은 화면 안 요소에만 쓴다. 그런 요소의 semantic은 값을 먼저, 역할을 그다음에 고른다. [정한 것](#정한-것) 2번 규칙으로 primitive 단계를 고른 뒤 그 단계를 가리키는 semantic 중에서 역할로 고른다. sm은 control, md는 card, full은 pill이다. lg는 대화상자와 팝오버처럼 한 번 더 뜬 것이면 overlay, 아니면 panel이다. 한 번 더 뜬 것은 사용자가 열고 닫는 것(대화상자, 팝오버, 구조도의 떠 있는 질문 폼 `.live-ask`)이다. 구조도의 개요 상자(`.overview`)나 안내 상자, 상단 도구 막대처럼 캔버스에 늘 붙어 있는 것은 지금 그림자를 적었어도 panel이다. panel과 overlay는 값이 같고 쓰는 자리만 다르다. 예를 들어 아직 화면에 남은 6px 버튼(`.zoom-btn` 같은 것)은 md 단계라 `-card`를 읽는다. 지금 쓰는 14개 값 중 8px(49번), 6px(39번), 10px(34번), 4px(25번), 999px(23번)이 대부분이라 6px은 `md`(8px)로, 10px은 `lg`(12px)로 붙인다([정한 것](#정한-것) 2번).

### 2. 토큰 층

```
primitive   원색, 숫자 단계. 화면 코드는 직접 안 읽는다
semantic    역할. 화면 코드가 읽는 이름 (--gestalt-color-text, --gestalt-gap-stack)
component   컴포넌트 하나가 여러 화면에서 같은 결정을 반복할 때만 둔다 (--gestalt-control-height)
```

간격은 예외다. 8px, 12px, 24px gap은 `--gestalt-gap-inline`, `-stack`, `-section`을 읽는다. margin과 padding도 gap 이름을 읽는 자리가 있다. 형제 요소 사이나 제목과 본문 사이를 띄우는 것은 gap과 뜻이 같아서다(`theme/css.ts`의 `.vs-card+.vs-card` 카드 사이 여백, 로컬 PR 댓글 사이 구분선 위아래 여백 같은 자리). 요소 안쪽 여백인 padding과 margin, semantic 이름이 없는 gap(2px, 4px, 16px), 크기(width, height), `outline-offset`과 inset 그림자 같은 오프셋은 `--gestalt-space-*` 단계를 바로 읽는다.

#### 지금 코드가 있는 층

| 파일                                       | 층        | 근거                                                                                                                        |
| ------------------------------------------ | --------- | --------------------------------------------------------------------------------------------------------------------------- |
| `theme/color.ts` 40~164줄                  | primitive | `ACCENT_PRESETS`, `BACKGROUND_PRESETS`, `STATUS_PALETTES`, `SERIES_SEEDS`는 hex 원색이고 화면이 직접 안 읽는다              |
| `theme/color-resolver-js.ts`               | semantic  | 원색을 배경에 맞춰 보정해 `background`, `text`, `accent-text`, `success-fill` 같은 역할로 바꾸고 `--gestalt-color-*`로 낸다 |
| `theme/motion.ts` `MOTION_TOKENS`          | semantic  | `--gestalt-motion-fast/base/slow`, `--gestalt-ease-enter/move`. 원시 단계 없이 바로 역할이다                                |
| `theme/css.ts` `DIGEST_VAR_BRIDGE`         | 별칭      | 영상 요약과 렌즈의 옛 이름(`--bg`, `--card`)을 역할에 잇는다. component 층이 아니다                                         |
| `architecture/html-theme.ts` `ROLE_TOKENS` | 별칭      | 구조도의 옛 이름을 역할에 잇고 `--surface-2` 같은 섞은 색을 새로 만든다(`html-theme.ts:211`)                                |
| `digest/theme-diary.ts` `.is-diary`        | 별칭      | 다이어리 테마가 같은 옛 이름을 다시 잇는다(`theme-diary.ts:15`)                                                             |

color.ts 하나가 primitive이고 semantic 층은 해석기 문자열 안에 있다. component 층은 아직 없다. 옛 이름을 잇는 별칭이 세 군데(공통 CSS, 구조도, 다이어리)에 따로 있어서 `--card`가 어느 파일에서는 `surface`이고 다이어리에서는 `background`다(`theme-diary.ts:15`).

#### 빠진 토큰

| 토큰         | primitive                     | semantic 예                                                            | 지금 상태                                                                                                                                  |
| ------------ | ----------------------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| 간격         | `space-half`, `1`~`8`         | `--gestalt-gap-inline`, `--gestalt-gap-stack`, `--gestalt-gap-section` | 없음. `gap` 12개 값                                                                                                                        |
| 글자 크기    | 11, 12, 13, 14, 16, 20, 24px  | `--gestalt-text-caption`, `-body`, `-title`                            | 없음. px 19개, em과 rem 45개                                                                                                               |
| 글꼴         | sans, mono 두 벌              | `--gestalt-font-sans`, `--gestalt-font-mono`                           | sans 스택이 화면마다 다르다. 영상 요약은 Pretendard를 넣고(`render-html.ts:611`) 로컬 PR은 빼고 `system-ui`를 쓴다(`html-generator.ts:60`) |
| 모서리       | `sm`, `md`, `lg`, `full`      | `--gestalt-radius-control`, `-card`, `-panel`, `-overlay`, `-pill`     | 없음. 14개 값                                                                                                                              |
| 높이(그림자) | 두 단계                       | `--gestalt-shadow-raised`, `-overlay`                                  | 없음. `rgba()` 직접 적음                                                                                                                   |
| 셋째 표면    | 해석기가 섞어서 만듦          | `--gestalt-color-surface-raised`, `-border-strong`                     | 구조도와 다이어리가 각자 `color-mix`로 만듦                                                                                                |
| 포커스 색    | 해석기가 강조색에서 만듦      | `--gestalt-color-focus`                                                | 없음. 영상 요약과 로컬 PR이 `--accent`를 바로 쓴다                                                                                         |
| 범주색       | 노드 종류와 제품 브릭 색 원색 | `--gestalt-color-category-<n>-text`, `-fill`                           | 구조도 팩마다 hex. 대비 검사 밖                                                                                                            |
| 선           | 1, 1.5, 2.5px                 | `--gestalt-stroke-*`                                                   | 없음                                                                                                                                       |

이름은 층마다 규칙을 하나로 맞춘다. primitive는 크기(`sm`, `md`, `lg`, `full`)나 숫자 단계로, semantic은 역할(`control`, `card`, `panel`, `overlay`, `pill`)로 짓는다. 같은 이름이 두 층에 나오지 않게 한다.

셋째 표면과 `border-strong`, `focus`는 색 역할이라 해석기에 더하고 `CONTRAST_RULES`에 기준을 건다. `border-strong`과 `focus`는 3:1, `surface-raised` 위 글자는 4.5:1이다.

새 토큰도 색처럼 TS 상수로 두고 `defaultThemeCss()`(`css.ts:15`)와 `digestThemeCss()`(`theme-color.ts:36`)가 `:root`에 같이 깐다. 색과 달리 테마에 따라 바뀌지 않으니 해석기를 거치지 않는다.

### 3. viewer hex 분류

`grep -rhoE "#[0-9a-fA-F]{6}\b" packages/viewer/src --include='*.ts'`로 다시 세면 115개, 서로 다른 값 85개다. 파일별로는 아래와 같다.

| 파일                                   | 개수 |
| -------------------------------------- | ---- |
| `architecture/html-theme.ts`           | 38   |
| `architecture/packs/web-product.ts`    | 36   |
| `architecture/packs/render-classes.ts` | 22   |
| `architecture/packs/harness.ts`        | 8    |
| `research/pii-dom.ts`                  | 4    |
| `visual-system/presentation.ts`        | 4    |
| `digest/theme-diary.ts`                | 2    |
| `digest/render-lens.ts`                | 1    |

쓰임새별 개수와 대응은 아래 표에 있다. 값 하나하나는 [부록 A](#부록-a-viewer-hex-분류)에 있다.

| 쓰임새                        | 개수 | 대응                                                                                                                                                     |
| ----------------------------- | ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 구조도 범주색                 | 74   | 새 토큰 `category-*`. 노드 종류 색 66개(33쌍)와 제품 브릭 색 8개                                                                                         |
| 외부 브랜드 색                | 28   | 허용 목록에 남긴다. DB와 플랫폼 로고 색 20개, AWS, GCP, Azure 묶음 테두리 8개                                                                            |
| 테마와 무관한 흰 바탕 위 글자 | 5    | 새 토큰 `paper-*`. 폴라로이드 인화지, PDF 페이지 번호, 구조도 아이콘 타일                                                                                |
| 해석기 함수 중복              | 4    | 기존 함수 재사용. `presentation.ts:306`이 검정과 흰색 중 대비 큰 쪽을 고르는 계산을 다시 짰다. 해석기의 `onFill`(`color-resolver-js.ts:12`)을 API로 낸다 |
| 남의 페이지 DOM에 넣는 그림   | 4    | 허용 목록에 남긴다. 리서치 화면이 개인정보 자리에 끼우는 아바타와 바코드 SVG(`pii-dom.ts:37`, `:47`)라 테마 변수가 닿지 않는다                           |

범주색이 3분의 2를 차지한다. 노드 종류 색은 상태 색이 아니라 "이 노드가 어떤 종류인지"를 알리는 색이라 상태 팔레트에 붙이면 유사 원리를 깬다(성공 색 노드를 성공으로 읽는다). 범주색을 상태색과 다른 semantic 묶음으로 따로 두고 라이트와 다크 두 벌 고정값에 대비 검사를 건다([정한 것](#정한-것) 1번). 지금 값은 Tailwind 기본 팔레트와 같은 값이고 라이트는 600, 다크는 400 단계가 대부분이다. 대비 검사(`contrast.ts`)의 대상이 아니어서 204벌 테마 중 어디서 기준을 못 넘는지는 아직 모른다.

브랜드 색과 남의 페이지에 넣는 그림 32개는 줄일 대상이 아니다. 허용 목록에 이유를 달아 남긴다. 나머지 83개는 PR 단위로 옮긴다([8. 실행 순서](#8-실행-순서)).

6자리 밖의 값도 검사가 잡는다. 3자리 hex 15개, 4자리 hex 1개, `rgba()` 30개다. 1번 PR에서 6자리와 같이 허용 목록에 올리고 아래처럼 줄인다.

| 쓰임새                      | 개수 | 값과 자리                                                                                                                                                                                           | 줄이는 PR                         |
| --------------------------- | ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| 그림자                      | 26   | 대부분 `rgba(0,0,0,.04~.55)`이고 색이 섞인 `rgba(60,40,10,.12)`, `rgba(27,31,36,.05)`도 있다. 구조도 `--shadow-*`(`html-theme.ts:247`~`257`), 다이어리(`theme-diary.ts`), 렌즈, PRD, 리서치, `.pop` | 6번 그림자 토큰 적용              |
| 흰 바탕 고정                | 10   | `#fff` 8개(`render-lens.ts`, `render-widgets.ts:268`, `html-theme.ts:435`, `:960`, `:993`, `:995`), `#555`(`theme-diary.ts:15`), `rgba(255,255,255,.8)`(`render-lens.ts:371`)                       | 5번 `paper-*`                     |
| 영상 위 고정색              | 6    | 플레이어 바탕 `#000` 2개, 그 위 글자 `#fff` 2개, 반투명 검정 `rgba(0,0,0,.6)` 2개(`render-html.ts:616`~`630`)                                                                                       | 5번 `media-*`                     |
| 대화상자 뒷배경             | 2    | `rgba(0,0,0,.5)`(`render-html.ts:755`), `#0009`(`render-slides.ts:59`)                                                                                                                              | 10번 대화상자                     |
| 채운 브릭 위 글자           | 1    | `#fff`(`html-theme.ts:397`)                                                                                                                                                                         | 4번 범주색 (`category-*-on-fill`) |
| 남의 페이지 DOM에 넣는 그림 | 1    | `#fff`(`pii-dom.ts:51`)                                                                                                                                                                             | 남긴다 (`external-dom`)           |

영상 위 색은 테마와 상관없이 영상 바탕이 검정이라 `paper-*`처럼 고정 토큰 `media-bg`, `media-text`, `media-scrim`으로 둔다. 이렇게 나누면 마지막에 허용 목록에는 `brand` 28개와 `external-dom` 5개(6자리 4개와 3자리 1개)만 남는다.

### 4. 공통 컴포넌트 후보

세 화면(영상 요약과 렌즈, 로컬 PR, 컨덕터)의 CSS를 비교해 두 화면 이상이 같은 일을 하는 것만 골랐다.

| 후보                | 영상 요약, 렌즈                                                                                   | 로컬 PR                                                | 컨덕터                                           | 판단                                                                                       |
| ------------------- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------ | ------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| 상태 배지           | `.aside-badge`, `.doubt-badge`(`render-lens.ts:393`, `:395`), `.w-badge`(`render-widgets.ts:255`) | `.badge`, `.badge-<상태>`(`html-generator.ts:76`~`93`) | `.badge`, `badgeRoleCss()`(`html.ts:63`, `:104`) | 1순위. 세 화면 다 있고 모양이 셋 다 다르다. 공통 CSS `.vs-badge`(`css.ts:130`)가 이미 있다 |
| 카드                | `.cards`, `.card`(`render-html.ts:720`~`727`)                                                     | `.card`, `.card-header`(`html-generator.ts:98`~`105`)  | `.card`, `.card .body`(`html.ts:121`~`125`)      | 2순위. 세 화면 다 있다. 영상 요약과 컨덕터는 `<details>` 접기 카드다                       |
| 표                  | `.src-grid table`(`render-lens.ts:405`)                                                           | `table`, `th, td`(`html-generator.ts:72`~`75`)         | `.body th, .body td`(`html.ts:130`)              | 3순위. 세 화면 다 있다. 공통 CSS `.vs-table`(`css.ts:133`)이 있다                          |
| 탭                  | `.tabs [role="tab"]`(`render-html.ts:679`~`683`)                                                  | 없음                                                   | `.tabs a`, `.tabs a.sel`(`html.ts:138`~`140`)    | 4순위. 두 화면. 선택 표시(아래 2px 강조선)가 같다                                          |
| 왼쪽 선 목록        | 없음                                                                                              | `.thread`(`html-generator.ts:107`)                     | `.timeline`(`html.ts:110`)                       | 보류. 두 화면이지만 하나는 스레드, 하나는 시간축이라 뜻이 다르다                           |
| 테마 선택기         | `themeSwitchHtml()`(`theme-color.ts:114`)                                                         | `graphThemePicker()`                                   | `graphThemePicker()`                             | 이미 공통이다(`graph-theme.ts:19`). 옮길 것 없음                                           |
| 화면 읽기 전용 숨김 | `.sr-only`(`render-html.ts:671`)                                                                  | `.sr-only`(`html-generator.ts:95`)                     | 없음                                             | 유틸리티로 둔다. 같은 선언을 두 번 적었다                                                  |

뺀 것

- 칩과 토글 버튼(`.busy-chip`, `.tr-toggle`, `render-html.ts:690`, `:648`)은 영상 요약에만 있다. PRD 뷰어(`prd-css.ts:68`, `:182`)에도 `.chip`이 있지만 같은 viewer 그룹이고 세 화면 밖이라 세지 않았다.
- 빈 상태 문구(`.empty`)는 로컬 PR(`html-generator.ts:97`)에만 있다.

배지부터 옮긴다. 유사 원리가 가장 크게 깨진 자리이고 상태와 역할 매핑 표(`ORDER_STATUS_ROLE`)가 이미 있어서 로컬 PR 상태 표만 더하면 된다. 배지 CSS는 `.vs-badge`를 기준으로 모양을 하나로 정하고(알약, 12px, 테두리는 `currentColor`) 화면은 상태 이름에서 역할을 찾아 클래스만 붙인다.

### 5. 일반 UI 컴포넌트

4절의 배지, 카드, 표, 탭만 옮기면 버튼과 입력칸, 접기, 팝오버는 화면마다 계속 따로 짜인다. 세 화면과 공통 CSS에서 같은 일을 하는 조각을 더 찾아보면 아래와 같다.

| 컴포넌트                     | 지금 있는 자리                                                                                                                                                                                      | 어긋난 것                                                                                                                                                                                                       |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 버튼                         | 영상 요약 `.tools button`(`render-html.ts:659`), 시각화 조작 `.vs-ctl button`(`css.ts:47`), 테마 팝업 버튼(`graph-theme.ts:11`), 컨덕터 `.work-retry`(`html.ts:550`)                                | 모서리가 6px, 8px로 다르다. 컨덕터 다시 읽기 버튼은 CSS가 없어 브라우저 기본 모양이다                                                                                                                           |
| 토글 버튼 묶음               | 리포트 고르기 `.report-bar`(`render-html.ts:668`), 원문 보기 `.doc-bar`(`render-lens.ts:365`), 위젯 `.w-toggle`(`render-widgets.ts:271`), 테마 자동 버튼(`render-html.ts:663`, `graph-theme.ts:12`) | 같은 `aria-pressed` 묶음을 다섯 번 적었다. 넷은 강조색으로 채우고 테마 팝업만 테두리와 글자색으로 눌린 상태를 보인다                                                                                            |
| 입력칸과 선택                | 영상 요약 `select`(`render-html.ts:662`, `:670`), 컨덕터 필터 `select, input`(`html.ts:90`), 테마 팝업 `select`(`graph-theme.ts:11`)                                                                | 모서리 6px과 4px, 바탕 `--card`와 `--bg`가 섞여 있다                                                                                                                                                            |
| 접기                         | 렌즈 원문 보기와 맥락 카드(`render-lens.ts:409`, `:418`), 컨덕터 카드(`html.ts:122`), 테마 팝업(`graph-theme.ts:6`)                                                                                 | 모두 `<details>`를 쓰지만 `summary` 모양과 열림 표시가 제각각이다                                                                                                                                               |
| 팝오버                       | 테마 팝업(`graph-theme.ts:9`, z-index 30), 영상 요약 근거 팝오버 `.pop`(`render-html.ts:805`, z-index 20), 더 만들기 메뉴(`render-html.ts:693`)                                                     | 그림자와 z-index를 각자 적었다. 닫기 동작(Escape, 바깥 클릭)은 `THEME_SWITCH_JS`(`theme-color.ts:110`~`111`)에만 있다                                                                                           |
| 대화상자                     | 영상 요약 그림 확대 `#zoom-dialog`(`render-html.ts:754`~`758`, 여는 코드 `viewer-js.ts:1387`), 슬라이드 원문 `.slide-dialog`(`render-slides.ts:51`, `:58`~`59`)                                     | 같은 화면 안에서 두 벌이 모서리 12px과 `.6rem`, 바탕 `--card`와 `--bg`, 뒷배경 `rgba(0,0,0,.5)`와 `#0009`로 갈린다. 닫은 뒤 여던 버튼으로 초점을 돌려주는 처리는 그림 확대에만 있다(`viewer-js.ts:1404`~`1406`) |
| 포커스 링                    | 로컬 PR 링크(`html-generator.ts:68`), 시각화(`css.ts:39`), 영상 요약 도식(`render-html.ts:746`)                                                                                                     | 컨덕터에는 키보드 포커스 표시가 없다. `.card.focus`(`html.ts:123`)는 주소로 고른 카드를 표시하는 앱 상태라 키보드 초점과 다르다                                                                                 |
| 링크                         | 로컬 PR(`html-generator.ts:65`~`68`), 컨덕터 주문 목록(`html.ts:94`), 시각화 출처(`css.ts:43`)                                                                                                      | 밑줄과 hover 규칙이 화면마다 다르다                                                                                                                                                                             |
| 코드                         | 컨덕터 `.body pre`, `.body code`(`html.ts:126`~`128`), 영상 요약 명령 안내(`render-html.ts:674`, `:698`), 로컬 PR 구문 강조(`html-generator.ts:191`~`196`)                                          | 바탕이 `--code`, `--chip`으로 갈린다. 구문 강조 색은 로컬 PR만 역할 색에서 뽑는다                                                                                                                               |
| 비어 있음, 불러오는 중, 오류 | 로컬 PR `.empty`(`html-generator.ts:97`), 영상 요약 `.busy-chip`(`render-html.ts:690`), 컨덕터 다시 읽기(`html.ts:550`)                                                                             | 세 상태를 보여 주는 규칙이 없어서 화면마다 하나씩만 있다                                                                                                                                                        |

한 화면에만 있는 것은 넣지 않는다. 대화상자만 예외로 지금 올린다. 영상 요약 안에서 이미 두 벌로 갈렸고 초점 가두기와 닫은 뒤 초점 돌려주기, 제목 연결(`aria-labelledby`)처럼 화면마다 다시 짜면 빠뜨리기 쉬운 처리가 몰려 있어서다. 단계 슬라이더(`render-widgets.ts:284`), 브레드크럼(`html-generator.ts:429`), 목차와 미니맵(`render-html.ts:332`, `:344`)이 그렇다. 두 번째 화면이 쓰게 되면 그때 올린다. `textarea`와 `kbd`는 세 화면 어디에도 없다.

#### 만드는 방식

- 네이티브 요소를 먼저 쓴다. 버튼은 `<button type="button">`, 접기는 `<details>`, 선택은 `<select>`, 대화상자는 `<dialog>`다. 브라우저가 키보드와 스크린 리더 동작을 이미 해 줘서 JS를 따로 싣지 않아도 된다.
- 상태는 클래스가 아니라 ARIA 속성으로 표시한다. 눌림은 `aria-pressed`, 선택은 `aria-selected`, 쓸 수 없음은 `aria-disabled`다. 지금 `.vs-ctl button[aria-disabled="true"]`(`css.ts:48`)와 토글 묶음 넷이 이미 이렇게 한다. CSS 선택자가 속성을 보니 마크업과 모양이 어긋날 수 없다.
- 결과물은 CSS 문자열 `UI_CSS` 하나와 마크업이 길거나 ARIA가 얽힌 것만 고르는 HTML 함수다(`toggleGroupHtml()`, `disclosureHtml()`). `themeSwitchHtml()`(`theme-color.ts:114`)과 같은 꼴이다. 자리는 `packages/design-system/src/ui/`로 둔다.
- 대화상자는 `showModal()`로만 연다. 제목은 `aria-labelledby`로 잇고 닫기 버튼을 처음 초점 자리로 둔다. 닫히면 연 버튼으로 초점을 돌려주고 뒷배경 클릭으로 닫는다. 그림 확대 쪽 처리(`viewer-js.ts:1384`~`1406`)를 `DIALOG_JS`로 떼어 슬라이드 원문도 같이 쓴다.
- 팝오버 닫기 동작은 `THEME_SWITCH_JS`에서 떼어 `POPOVER_JS`로 둔다. CSP 해시가 필요한 화면은 `THEME_BOOT_JS_SHA256`(`theme-color.ts:99`)처럼 해시 상수를 같이 낸다.
- 클래스 접두어는 `.vs-`(시각화)와 나눈다. 구조도가 이미 `.g-label`(`html-theme.ts:993`)을 써서 `.g-`는 겹친다. `.ui-`로 정했고 지금 레포에 쓰는 곳이 없다([정한 것](#정한-것) 7번).

#### 토큰과 잇기

컴포넌트는 2절의 semantic 토큰을 읽고 숫자를 직접 적지 않는다. 2절에서 space 단계를 바로 읽게 둔 자리(안쪽 여백인 padding과 margin, semantic 이름이 없는 gap, 크기, 오프셋)는 예외다. 화면 여럿이 같은 결정을 되풀이하는 자리만 component 토큰으로 둔다. 모서리는 semantic에 이미 역할 이름(`--gestalt-radius-control`, `-card`, `-panel`, `-overlay`, `-pill`)이 있어서 component 토큰을 따로 두지 않는다. 버튼과 입력칸, 선택은 `--gestalt-radius-control`을, 대화상자와 팝오버는 `--gestalt-radius-overlay`를 바로 읽는다. 공통 컴포넌트가 아닌 자리는 [1절](#1-지각-원리와-토큰)의 순서대로 고른다. 먼저 [정한 것](#정한-것) 2번 규칙으로 primitive 단계를 고르고 그 단계를 가리키는 semantic 중에서 역할로 고른다. 그래서 6px과 8px 묶음 상자는 md 단계라 `-card`를 읽는다. 10px과 12px 묶음 상자는 lg 단계이고 한 번 더 뜬 것이 아니어서 `-panel`을 읽는다.

| component 토큰                 | 값                                          | 쓰는 곳                                                         |
| ------------------------------ | ------------------------------------------- | --------------------------------------------------------------- |
| `--gestalt-control-height`     | 28px (`render-html.ts:662`의 `min-height`)  | 버튼, 입력칸, 선택, 토글 묶음                                   |
| `--gestalt-control-pressed-bg` | `--gestalt-color-accent-fill`               | 토글 묶음, 탭                                                   |
| `--gestalt-focus-ring`         | `2px solid --gestalt-color-focus`, 2px 띄움 | 포커스 링 (모든 조작 요소)                                      |
| `--gestalt-popover-shadow`     | `--gestalt-shadow-overlay`                  | 팝오버, 테마 팝업                                               |
| `--gestalt-layer-popover`      | 30                                          | 팝오버. z-index 1, 15, 20, 30이 흩어진 것을 단계로 모은다       |
| `--gestalt-layer-dialog`       | 40                                          | 대화상자. 팝오버보다 위                                         |
| `--gestalt-dialog-backdrop`    | 검정 50% (`rgba(0,0,0,.5)`)                 | 대화상자 뒷배경. 두 벌의 `.5`와 `#0009`(약 .56)를 하나로 모은다 |

포커스 링은 컴포넌트가 아니라 기반 규칙으로 `UI_CSS` 맨 앞에 `:focus-visible` 하나로 깐다. 그러면 컨덕터처럼 빠뜨린 화면도 `UI_CSS`만 넣으면 키보드 초점이 보인다.

### 6. 강제 장치

#### 검사

`scripts/verify-design-tokens.ts`를 새로 둔다. 검사는 아래 순서로 한다.

1. `packages/*/src/**/*.ts`와 `src/**/*.ts`에서 `packages/design-system/src/`를 빼고 읽는다. 파일 목록은 `readdirSync({ recursive: true })`로 모은다(레포 컨벤션).
2. 3, 4, 6, 8자리 hex(4자리는 `render-slides.ts:59`의 `#0009`처럼 투명도를 담은 꼴), `rgb()`, `rgba()`, `hsl()`, `hsla()`를 찾는다. 3자리는 `href="#abc"` 같은 앵커와 헷갈리지 않게 CSS 값 자리(`:`, 공백, 따옴표, `(`, `,` 뒤)에 있을 때만 잡는다. 함수 이름은 CSS처럼 대소문자를 안 가리고 hex는 소문자로 바꿔 허용 목록과 맞춘다. `oklch()`, `lab()`, `color()`는 레포에 쓰는 자리가 없어서 범위에 넣지 않는다.
3. 찾은 값을 `scripts/design-tokens-allowlist.json`과 대조한다. 항목은 `{ file, value, count, reason }`이고 `reason`은 `brand`, `external-dom`, `pending` 셋 중 하나다. `brand`와 `external-dom`은 스크립트의 `BRAND_VALUES`, `EXTERNAL_DOM_VALUES`에 적힌 파일과 값으로만 받고 `count`는 거기 적힌 최대 개수를 넘지 못한다.
4. 허용 목록에 없는 값이 나오거나 파일의 개수가 `count`보다 많으면 종료 코드 1로 끝난다.
5. 허용 목록 항목이 코드에서 사라졌거나 개수가 줄었는데 목록을 안 고쳤으면 그것도 실패다. 그래야 목록이 코드보다 커진 채로 남지 않고 PR마다 줄어든 숫자가 목록에 남는다.
6. `pending` 합계를 `origin/main`의 허용 목록과 견준다. 같은 PR 안의 숫자와 견주면 그 숫자도 같이 올릴 수 있어서다. `origin/main`에 목록 파일이 없으면 기준은 0이고 ref를 못 읽으면 0으로 넘기지 않고 실패한다.

우회로는 아래처럼 막는다.

- 코드 안 주석으로 끄는 방법(`// design-tokens-ignore`)을 두지 않는다. 끄는 수단이 코드 곳곳에 퍼지면 검사 범위를 그 주석이 정하게 된다. 예외는 허용 목록 한 파일에서만 받는다.
- 허용 목록에 와일드카드(파일 패턴, 값 패턴)를 받지 않는다. 파일과 값이 정확히 맞아야 한다.
- `pending` 항목은 늘어나면 안 된다. 검사가 `pending` 합계를 `origin/main` 허용 목록의 합계와 견주고 늘었으면 실패한다(위 6번). 테스트(`tests/unit/scripts/verify-design-tokens.test.ts`)는 그 비교 함수를 임시 레포로 확인한다. `main`에 push한 빌드에서는 `origin/main`이 자기 자신이라 이 비교는 PR 단계에서만 막는다.
- `brand`와 `external-dom`은 `origin/main`과 견주지 않는다. 외부 브랜드 색은 새 연동이 생기면 정당하게 늘어나는 값이어서다. 대신 두 `reason`은 `scripts/verify-design-tokens.ts`의 `BRAND_VALUES`, `EXTERNAL_DOM_VALUES` 상수에 파일과 값, 최대 개수를 묶어 두고 그 안에서만 받는다. 다른 파일에 붙이거나 상수에 없는 값을 `brand`로 달거나 `count`를 최대 개수보다 크게 적으면 실패한다. 브랜드가 아닌 색을 `brand`로 달아 `pending` 비교를 피해 가지 못하게 하려는 것이다. 새 브랜드 색을 더하려면 이 상수를 고쳐야 해서 diff에 드러난다. 테스트는 상수의 최대 개수 합계가 지금 목록 합계(28, 5)와 같은지도 본다. 상수에 여유분을 두면 그만큼 목록만 고쳐 늘릴 수 있어서다.

ESLint의 `no-restricted-syntax`로 문자열 리터럴과 템플릿 조각을 잡는 방법도 봤다. 린트는 이미 gate에 있고 바뀐 파일만 보는 affected 경로에도 맞는다. 그런데 `eslint-disable` 주석이 그대로 우회로가 되고 "개수가 줄면 목록도 줄인다"는 검사를 넣을 자리가 없어서 스크립트로 둔다.

#### gate에 붙이는 자리

`build`의 `postbuild` 끝에 `pnpm run verify:design-tokens`를 붙인다. 지금 `verify:rules`, `verify:routing`, `verify:agents`가 같은 자리에서 돈다(`package.json:42`).

- build 입력에 `source`(`packages/*/src/`)와 `scripts`가 이미 들어 있다(`docs/nx.md`의 타깃별 입력 표). 검사가 읽는 경로가 build 캐시 키에 다 들어가므로 `nx.json`을 안 고쳐도 된다.
- gate의 `-t` 목록(`GATE_TARGETS`, `scripts/verify-gate-targets.ts:16`)을 늘리지 않으니 `verify-gate-targets.ts`와 `scripts/ci-plan.ts`도 그대로다.
- PR CI의 affected 경로에서도 build는 늘 돈다(`docs/nx.md`의 "affected일 때 도는 것"). 그래서 이 검사도 늘 돈다.
- 문서도 고친다. 레포 `CLAUDE.md`의 "verify:rules, verify:rule-overlap, verify:routing, verify:agents는 build의 postbuild가 돈다" 줄과 `docs/nx.md`의 postbuild 설명(165줄)에 `verify:design-tokens`를 더한다.

따로 gate 타깃으로 세우는 방법도 있다. 캐시 단위가 작아져서 build를 안 돌리고 이 검사만 다시 할 수 있지만 `GATE_TARGETS`, `nx.json` `targetDefaults`, `ci-plan.ts`, `tests/unit/nx/gate-targets.test.ts`를 같이 고쳐야 한다. 검사 하나가 1초 안쪽이라 postbuild로 충분하다고 본다.

`pnpm gate:fast`에는 넣지 않는다. 고치는 중에 hex 하나 적었다고 빠른 루프가 멈추면 오히려 방해다. 푸시 전 `pnpm gate`에서 잡는다.

### 7. 카탈로그 문서

이미 문서 사이트가 있다. `pnpm visual:docs`(`scripts/build-visual-docs.ts`)가 `buildDocsSite()`(`packages/viewer/src/visual-system/docs-site.ts:475`)를 불러 `.gestalt/visual-docs/index.html` 한 장을 만든다. 페이지는 개요, 색상 실습, 모션, 이행표, 그리고 `CATALOG`(`packages/design-system/src/visual/catalog.ts:131`) 항목 71개(기본 56개, 조합 15개)다. `visual-system/verify.ts`가 사이트 HTML을 실제로 만든 뒤 빠진 항목을 찾는다.

`catalog.ts`는 시각화 요소의 데이터(ID, 용도, 상태, 색 역할, 출처)이고 화면은 `docs-site.ts`가 그린다. 이 구조를 그대로 두고 아래를 더한다.

- **토큰 페이지.** 간격, 글자, 모서리, 그림자, 선 단계를 표와 견본으로 보여 준다. 색 역할은 지금 색상 실습 페이지(`docs-site.ts:189`)가 있으니 역할 목록과 대비 기준(`CONTRAST_RULES`)만 표로 더한다.
- **컴포넌트 페이지.** 배지, 카드, 표, 탭과 5절의 일반 UI 컴포넌트를 상태별(기본, hover, 포커스, 눌림, 쓸 수 없음)로 그리고 각 컴포넌트가 어느 토큰을 읽는지, 어느 화면이 쓰는지(파일 경로)를 같이 적는다. 데이터는 `catalog.ts`에 `COMPONENTS` 배열을 새로 두고 `CatalogOrigin`(`catalog.ts:44`)과 같은 꼴로 출처를 단다.
- **라이트와 다크 나란히.** 지금 사이트는 테마 선택기 하나로 페이지 전체를 바꾼다(`themeRuntimeJs`, `packages/design-system/src/visual/runtime.ts:153`). 토큰과 컴포넌트 견본은 같은 마크업을 두 칸에 그리고 칸마다 다른 테마 변수를 범위로 깐다. `defaultThemeCss(selector)`(`css.ts:15`)가 이미 선택자를 받으니 `colorCssText(resolveColorTheme({ background: 'paper' }))`와 `charcoal`을 칸 선택자에 붙이면 된다.
- **검사.** `verify.ts`에 "컴포넌트 배열에 있는데 페이지에 안 그려진 것"과 "라이트, 다크 중 한쪽에만 그려진 것"을 찾는 문제 항목을 더한다. 지금 `statusBadgeProblems`(`verify.ts:27`)가 쓰는 방식(CSS가 아니라 마크업 속성으로 찾기)을 따른다.

### 8. 실행 순서

PR 하나가 한 가지만 바꾸고 각 PR이 끝나면 허용 목록 숫자가 줄어든다. 화면이 바뀌는 PR(4번부터 10번, 12번)은 세 화면과 구조도를 라이트, 다크로 찍어 PR 전후 스크린샷을 본문에 붙인다. 아래 표의 "하는 일"에 적은 변경(배지 모양 통일, 그림자 두 단계, 대화상자 뒷배경 같은 것)과 단계 밖 값을 가장 가까운 단계에 붙이며 생기는 1~2px 차이 말고 다른 차이가 보이면 그 PR에서 고친다.

| 순서 | PR                                            | 하는 일                                                                                                                                                                                                                                                                            | hex 변화        |
| ---- | --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| 1    | `verify:design-tokens`와 허용 목록            | 검사 스크립트, 허용 목록(지금 값 전부), 테스트, postbuild 연결, `CLAUDE.md`와 `docs/nx.md` 한 줄씩. 화면은 안 바뀐다                                                                                                                                                               | 161 그대로 등록 |
| 2    | 간격, 글자, 모서리, 그림자, 선, 색 역할 토큰  | design-system에 상수와 CSS 변수만 더한다. 해석기에 `surface-raised`, `border-strong`, `focus` 역할과 대비 기준도 더한다. 쓰는 곳은 안 바꾼다                                                                                                                                       | 0               |
| 3    | 해석기 `onFill` 공개                          | `presentation.ts:306`의 중복 계산을 해석기 API로 바꾼다                                                                                                                                                                                                                            | −4              |
| 4    | 범주색 토큰                                   | `theme/category.ts`에 라이트, 다크 두 벌과 대비 규칙을 더하고 `render-classes.ts`부터 옮긴다. 팩 셋과 `PRODUCT_PALETTE`는 같은 PR이나 바로 뒤 PR                                                                                                                                   | −75             |
| 5    | `paper-*`, `media-*` 토큰                     | 폴라로이드, PDF 페이지와 페이지 번호, 아이콘 타일, 영상 플레이어. 아이콘 타일의 `0.15s` 전환(`html-theme.ts:961`)도 모션 토큰으로 바꾼다                                                                                                                                           | −21             |
| 6    | 그림자와 선 토큰 적용                         | 구조도 `--shadow-*`와 화면마다 적은 `box-shadow`를 `--gestalt-shadow-raised`, `-overlay`로 옮긴다. 선 굵기를 `--gestalt-stroke-*`로 옮기고 점선은 `--gestalt-dash-pending` 하나로 남긴다. 사람 단계 노드(`.vs-node.is-human`)와 `cycleHuman` 조합은 점선 대신 기호와 라벨로 바꾼다 | −26             |
| 7    | 상태 배지 공통화                              | `.vs-badge` 기준으로 모양을 하나로 정하고 로컬 PR 상태 표를 `status.ts`에 더한다. 세 화면을 옮긴다                                                                                                                                                                                 | 0               |
| 8    | 카드, 표, 탭 공통화                           | 폐합 규칙에 맞춰 카드 변형(접기, 강조)을 정하고 세 화면을 옮긴다. `--chip`을 `surface-raised`에 이어 카드와 칩을 가른다. 탭은 영상 요약과 컨덕터 두 화면을 옮긴다                                                                                                                  | 0               |
| 9    | 일반 UI 기반                                  | `ui/`에 포커스 링, `.sr-only`, 버튼, 토글 묶음, 입력칸과 선택을 두고 세 화면을 옮긴다. 컨덕터 포커스 링과 `.work-retry` 모양이 여기서 생긴다                                                                                                                                       | 0               |
| 10   | 대화상자, 접기, 팝오버, 링크, 코드, 상태 표시 | `DIALOG_JS`와 `POPOVER_JS`를 떼어 내고 대화상자 두 벌부터 옮긴 뒤 나머지 일반 UI를 옮긴다                                                                                                                                                                                          | −2              |
| 11   | 문서 토큰, 컴포넌트 페이지                    | `docs-site.ts`에 페이지 두 개와 라이트, 다크 나란히 보기, `verify.ts` 문제 항목                                                                                                                                                                                                    | 0               |
| 12   | 별칭 정리                                     | `DIGEST_VAR_BRIDGE`, 구조도 `ROLE_TOKENS`, 다이어리 `.is-diary`의 겹치는 이름을 하나로 모은다                                                                                                                                                                                      | 0               |

hex 변화는 6자리와 6자리 밖 값을 합친 개수다. 1번에서 161개(6자리 115, 3자리 15, 4자리 1, `rgba()` 30)를 올리고 10번이 끝나면 `brand` 28개와 `external-dom` 5개만 남는다. 토큰을 실제로 화면에 쓰는 일(7번부터 10번)은 검사와 토큰이 먼저 들어간 뒤에 해야 옮기는 동안 새 하드코딩이 안 생긴다.

실제로는 12개 단위를 PR 하나에 단위별 커밋으로 나눠 올렸다. 순서는 위 표와 같고 전후 스크린샷도 단위마다 찍었다.

## 정한 것

처음 제안서에서 열린 질문으로 남겼던 것을 아래처럼 정했다.

1. **범주색은 해석기에 넣지 않는다.** 라이트, 다크 두 벌 고정값으로 두고 `contrast.ts`에 대비 검사를 건다. 구조도는 204벌 테마를 다 쓰지 않고 해석기에 넣으면 정적 HTML마다 실리는 `THEME_BOOT_JS`(`theme-color.ts:45`)가 커진다. 대비 검사가 4번 PR에 같이 들어가서 기준을 못 넘는 색은 그 PR에서 고친다.
2. **단계 밖의 값은 가장 가까운 단계로 붙이고 두 단계 한가운데면 위 단계로 간다.** `gap`과 모서리 모두 6px은 8px로, 10px은 12px로 간다(`spaceStepFor`, `theme/tokens.ts`). 모서리는 lg(12px)와 full(999px) 사이 값을 lg로 붙이고 999px과 50%는 그대로 full과 원으로 둔다. full은 알약 모양을 뜻하는 단계라 거리로 고르지 않는다. 대신 모서리 값이 요소 높이의 절반 이상이면 거리와 상관없이 pill로 간다. 높이 20px 배지에 10px 모서리를 준 자리는 이미 알약 모양이라서다(구조도 `html-theme.ts`의 `.badge`, `.bp-more`, `.sw-b`). 이 규칙은 primitive 단계만 고른다. 단계를 고른 뒤 어느 semantic 이름을 읽을지는 역할로 정한다([1절](#1-지각-원리와-토큰)의 모서리 문단). 공통 컴포넌트로 옮기는 자리는 이 규칙을 거치지 않고 컴포넌트의 역할 이름을 바로 읽는다([5절](#5-일반-ui-컴포넌트)의 토큰과 잇기). 단계를 더 두지 않는다. 화면이 1~2px씩 바뀌므로 화면이 바뀌는 PR은 전후 스크린샷을 붙인다([8. 실행 순서](#8-실행-순서)).
3. **문서 사이트는 viewer에 그대로 둔다.** 토큰과 컴포넌트 페이지만 design-system으로 옮기면 사이트가 두 패키지로 갈린다. `docs-site.ts`에 페이지를 더한다.
4. **범주색 PR은 4번 그대로 둔다.** hex가 가장 많이 줄어드는 PR이고 해석기 `onFill`(3번) 뒤에 와야 채운 브릭 위 글자를 같이 옮길 수 있다.
5. **점선은 "빈 자리" 하나로 쓴다.** 사람 단계 노드(`.vs-node.is-human`)와 그 모양을 쓰는 조합(`cycleHuman`, `render-combo.ts:215`)은 기호와 라벨로 바꾼다. 6번 PR에서 한다.
6. **이 제안서는 `docs/proposals/README.md` 표에 넣지 않는다.** 그 표는 인터뷰에서 검증까지 이어지는 설계 묶음이라 성격이 다르다.
7. **일반 UI 클래스 접두어는 `.ui-`로 한다.** 시각화의 `.vs-`는 그대로 둔다. `.gs-` 하나로 묶으면 viewer와 문서 사이트 마크업을 같이 바꿔야 한다.

## 부록 A. viewer hex 분류

### 구조도 범주색 (74개)

노드 종류 색이다. `kindRules()`(`html-theme.ts:183`)가 `.k-<종류>{--kind:...}`로 내보낸다. 라이트와 다크 한 쌍이 한 줄이다.

| 파일                      | 줄  | 종류 (칩 글자)         | 라이트    | 다크      | 대응                           |
| ------------------------- | --- | ---------------------- | --------- | --------- | ------------------------------ |
| `packs/render-classes.ts` | 12  | actor (사람)           | `#b45309` | `#fbbf24` | 새 토큰 `category-*`           |
| `packs/render-classes.ts` | 19  | client                 | `#4f46e5` | `#818cf8` | 새 토큰 `category-*`           |
| `packs/render-classes.ts` | 26  | service                | `#2563eb` | `#60a5fa` | 새 토큰 `category-*`           |
| `packs/render-classes.ts` | 33  | gateway                | `#475569` | `#94a3b8` | 새 토큰 `category-*`           |
| `packs/render-classes.ts` | 40  | store                  | `#dc2626` | `#f87171` | 새 토큰 `category-*`           |
| `packs/render-classes.ts` | 47  | queue                  | `#0f766e` | `#5eead4` | 새 토큰 `category-*`           |
| `packs/render-classes.ts` | 54  | external               | `#57534e` | `#a8a29e` | 새 토큰 `category-*`           |
| `packs/render-classes.ts` | 61  | infra                  | `#9333ea` | `#c084fc` | 새 토큰 `category-*`           |
| `packs/render-classes.ts` | 68  | step                   | `#0891b2` | `#22d3ee` | 새 토큰 `category-*`           |
| `packs/render-classes.ts` | 75  | state                  | `#65a30d` | `#a3e635` | 새 토큰 `category-*`           |
| `packs/render-classes.ts` | 82  | document               | `#c026d3` | `#e879f9` | 새 토큰 `category-*`           |
| `packs/web-product.ts`    | 24  | service (서비스)       | `#2563eb` | `#60a5fa` | render-classes service와 같음  |
| `packs/web-product.ts`    | 36  | service (리모트)       | `#0369a1` | `#7dd3fc` | 새 토큰 `category-*`           |
| `packs/web-product.ts`    | 48  | feature (기능 영역)    | `#0891b2` | `#22d3ee` | render-classes step과 같음     |
| `packs/web-product.ts`    | 59  | screen (화면)          | `#4f46e5` | `#818cf8` | render-classes client와 같음   |
| `packs/web-product.ts`    | 70  | gateway (게이트웨이)   | `#475569` | `#94a3b8` | render-classes gateway와 같음  |
| `packs/web-product.ts`    | 80  | endpoint (API)         | `#059669` | `#34d399` | 새 토큰 `category-*`           |
| `packs/web-product.ts`    | 92  | endpoint (서버)        | `#7c3aed` | `#a78bfa` | 새 토큰 `category-*`           |
| `packs/web-product.ts`    | 102 | endpoint (클라이언트)  | `#d97706` | `#fbbf24` | 새 토큰 `category-*`           |
| `packs/web-product.ts`    | 112 | endpoint (DB)          | `#dc2626` | `#f87171` | render-classes store와 같음    |
| `packs/web-product.ts`    | 123 | datastore (저장소)     | `#be123c` | `#fb7185` | 새 토큰 `category-*`           |
| `packs/web-product.ts`    | 134 | workflow (트리거)      | `#0284c7` | `#38bdf8` | 새 토큰 `category-*`           |
| `packs/web-product.ts`    | 144 | build (빌드)           | `#0d9488` | `#2dd4bf` | 새 토큰 `category-*`           |
| `packs/web-product.ts`    | 154 | artifact (산출물)      | `#9333ea` | `#c084fc` | render-classes infra와 같음    |
| `packs/web-product.ts`    | 164 | artifact (배포 대상)   | `#ea580c` | `#fb923c` | 새 토큰 `category-*`           |
| `packs/web-product.ts`    | 174 | domain (도메인)        | `#db2777` | `#f472b6` | 새 토큰 `category-*`           |
| `packs/web-product.ts`    | 184 | cdn (CDN)              | `#4338ca` | `#a5b4fc` | 새 토큰 `category-*`           |
| `packs/web-product.ts`    | 194 | bucket (버킷)          | `#16a34a` | `#4ade80` | 새 토큰 `category-*`           |
| `packs/web-product.ts`    | 204 | bucket (계정)          | `#57534e` | `#a8a29e` | render-classes external과 같음 |
| `packs/harness.ts`        | 22  | client (AI 클라이언트) | `#a16207` | `#facc15` | 새 토큰 `category-*`           |
| `packs/harness.ts`        | 32  | skill (스킬)           | `#c026d3` | `#e879f9` | render-classes document와 같음 |
| `packs/harness.ts`        | 44  | agent (에이전트)       | `#65a30d` | `#a3e635` | render-classes state와 같음    |
| `packs/harness.ts`        | 57  | agent (MCP 도구)       | `#047857` | `#6ee7b7` | 새 토큰 `category-*`           |

`#fbbf24`(다크)는 actor와 endpoint(클라이언트) 두 쌍이 같이 쓴다. 라이트 값이 달라서 쌍으로는 다르다.

제품 브릭 색(`PRODUCT_PALETTE`, `html-theme.ts:167`~`176`)은 흰 글자를 올리는 진한 색이라 두 테마가 같은 값을 쓴다(`html-theme.ts:166` 주석). 범주색 토큰의 `fill` 쪽으로 옮긴다.

| 줄  | 값        | 대응              |
| --- | --------- | ----------------- |
| 168 | `#0f766e` | `category-*-fill` |
| 169 | `#c2410c` | `category-*-fill` |
| 170 | `#be185d` | `category-*-fill` |
| 171 | `#0369a1` | `category-*-fill` |
| 172 | `#4d7c0f` | `category-*-fill` |
| 173 | `#92400e` | `category-*-fill` |
| 174 | `#6d28d9` | `category-*-fill` |
| 175 | `#475569` | `category-*-fill` |

### 외부 브랜드 색 (28개)

허용 목록에 `reason: "brand"`로 남긴다.

| 파일                         | 줄  | 쓰임새                    | 값                   |
| ---------------------------- | --- | ------------------------- | -------------------- |
| `architecture/html-theme.ts` | 68  | android 로고              | `#3ddc84`, `#3ddc84` |
| `architecture/html-theme.ts` | 69  | documentdb 로고           | `#c925d1`, `#e06ae6` |
| `architecture/html-theme.ts` | 70  | dynamodb 로고             | `#4053d6`, `#7b8af0` |
| `architecture/html-theme.ts` | 71  | elasticsearch 로고        | `#005571`, `#00bfb3` |
| `architecture/html-theme.ts` | 72  | ios 로고                  | `#000000`, `#ffffff` |
| `architecture/html-theme.ts` | 73  | mariadb 로고              | `#003545`, `#5fa8bd` |
| `architecture/html-theme.ts` | 74  | mongodb 로고              | `#47a248`, `#5fbf60` |
| `architecture/html-theme.ts` | 75  | mysql 로고                | `#4479a1`, `#6b9bd1` |
| `architecture/html-theme.ts` | 76  | postgresql 로고           | `#4169e1`, `#7b98ee` |
| `architecture/html-theme.ts` | 77  | redis 로고                | `#ff4438`, `#ff6b61` |
| `architecture/html-theme.ts` | 938 | AWS region 테두리         | `#00A4A6`            |
| `architecture/html-theme.ts` | 939 | AWS VPC 테두리            | `#8C4FFF`            |
| `architecture/html-theme.ts` | 940 | AWS private 서브넷 테두리 | `#00A4A6`            |
| `architecture/html-theme.ts` | 941 | AWS public 서브넷 테두리  | `#7AA116`            |
| `architecture/html-theme.ts` | 943 | GCP 묶음 테두리           | `#4285F4`            |
| `architecture/html-theme.ts` | 944 | Azure 묶음 테두리         | `#0078D4`            |
| `architecture/html-theme.ts` | 950 | Azure VNet 테두리         | `#A4CBFB`            |
| `architecture/html-theme.ts` | 951 | Azure 서브넷 테두리       | `#A4CBFB`            |

로고 색(68~77줄)은 라이트, 다크 순이다. ios 다크의 `#ffffff`는 브랜드 검정이 어두운 화면에서 안 보여서 흰색으로 바꾼 값이다(`html-theme.ts:66` 주석).

### 테마와 무관한 흰 바탕 위 (5개)

어느 테마에서도 바탕이 흰색이라 테마 역할을 쓰면 오히려 대비가 깨진다. 고정 바탕 전용 토큰 `paper`, `paper-text`, `paper-text-muted`, `paper-border`, `paper-accent`를 둔다.

| 파일                         | 줄  | 쓰임새                           | 값        | 대응               |
| ---------------------------- | --- | -------------------------------- | --------- | ------------------ |
| `digest/theme-diary.ts`      | 15  | 폴라로이드 인화지 바탕           | `#fdfdfb` | `paper`            |
| `digest/theme-diary.ts`      | 15  | 폴라로이드 캡션 강조(시간, 출처) | `#1f7a7a` | `paper-accent`     |
| `digest/render-lens.ts`      | 371 | PDF 페이지 번호 글자             | `#57534e` | `paper-text-muted` |
| `architecture/html-theme.ts` | 960 | 아이콘 타일 글자                 | `#3f4753` | `paper-text`       |
| `architecture/html-theme.ts` | 960 | 아이콘 타일 테두리               | `#cdd2d9` | `paper-border`     |

### 해석기 함수 중복 (4개)

| 파일                            | 줄  | 쓰임새                                      | 값                           | 대응                                |
| ------------------------------- | --- | ------------------------------------------- | ---------------------------- | ----------------------------------- |
| `visual-system/presentation.ts` | 306 | 계열 색 위 글자를 검정과 흰색 중에서 고르기 | `#000000` 2개, `#FFFFFF` 2개 | 해석기 `onFill`을 API로 내서 재사용 |

### 남의 페이지 DOM에 넣는 그림 (4개)

리서치 화면이 캡처할 페이지의 개인정보 자리에 끼우는 SVG다. 그 페이지에는 Gestalt 테마 변수가 없다. 허용 목록에 `reason: "external-dom"`으로 남긴다.

| 파일                  | 줄  | 쓰임새                      | 값                              |
| --------------------- | --- | --------------------------- | ------------------------------- |
| `research/pii-dom.ts` | 37  | 대체 아바타 바탕, 사람 모양 | `#e5e7eb`, `#9ca3af`, `#9ca3af` |
| `research/pii-dom.ts` | 47  | 대체 바코드 막대            | `#111827`                       |

## 부록 B. 값 분포를 센 파일

배경의 `border-radius`, `font-size`, `gap`, `padding` 표는 아래 아홉 파일에서 셌다.

- `packages/viewer/src/digest/render-html.ts`
- `packages/viewer/src/digest/render-lens.ts`
- `packages/viewer/src/digest/prd-css.ts`
- `packages/viewer/src/digest/theme-diary.ts`
- `packages/viewer/src/architecture/html-theme.ts`
- `packages/local-pr/src/local-pr-web/html-generator.ts`
- `packages/conductor/src/conductor-web/html.ts`
- `packages/design-system/src/theme/css.ts`
- `packages/design-system/src/theme/graph-theme.ts`

명령은 `grep -oE 'border-radius: ?[0-9.]+(px|%)'`처럼 속성마다 하나씩 돌렸다. `padding`은 단축 속성 값 전체를 문자열로 세서 실제 단계 수보다 많게 나온다.
