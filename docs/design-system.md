# 디자인 시스템 ui 조각의 약속

`packages/design-system/src/ui`의 조각(대화상자, 팝오버, 접기, 토글 묶음 등)은 세 층으로 나뉜다. 층끼리는 클래스 이름이 아니라 data 속성과 ARIA 속성으로 이어진다. 이 문서의 표가 그 약속이고 `packages/design-system/tests/unit/ui/contract.test.ts`가 표를 읽어 코드와 대조한다. 값을 바꾸려면 표와 `ui/contract.ts`를 같이 고친다.

## 층

| 층          | 파일                                      | 하는 일                                                                | 읽는 것                    |
| ----------- | ----------------------------------------- | ---------------------------------------------------------------------- | -------------------------- |
| 구조와 동작 | `ui/html.ts`, `ui/script.ts`, 화면 마크업 | 요소를 만들고 data 속성과 ARIA 속성을 찍는다. 스크립트는 상태만 바꾼다 | 이 문서의 약속             |
| 모양        | `ui/css.ts`                               | `[data-scope="dialog"][data-part="content"]` 꼴 선택자로만 꾸민다      | data 속성, ARIA 속성, 토큰 |
| 토큰        | `theme/`                                  | 색과 간격, 글자 같은 값을 CSS 변수로 낸다                              | 없음                       |

- 스크립트(`DIALOG_JS`, `POPOVER_JS`, `AGO_JS`)는 클래스를 읽지 않는다. `.ui-` 선택자와 `classList`, `className`을 쓰지 않고 data 속성과 ARIA 속성으로 요소를 찾는다.
- 열림 상태는 브라우저 기본 기능이 들고 있다. `dialog[open]`과 `details[open]`이 바뀌면 같은 요소의 `data-state`를 `open`이나 `closed`로, `aria-pressed`가 바뀌면 `on`이나 `off`로 맞춘다. 이 맞추기는 `DIALOG_JS`나 `POPOVER_JS`를 실은 화면에서만 스크립트가 한다. 그 밖의 화면에서는 `open`, `closed`, `on`, `off`가 처음 값에 머문다. 그래서 `ui/css.ts`는 이 네 값을 선택자로 쓰지 않고 눌림과 열림을 ARIA와 `[open]`으로 고른다.
- 기능 그룹 화면은 조각에 자기 클래스(`blick-pill`, `zoom-close` 등)를 더 붙여 위치나 크기를 고친다. 이 클래스는 약속 밖이라 스크립트와 `ui/css.ts`가 읽지 않는다.
- `ui/css.ts`는 scope를 `:where()`에 넣어 `:where([data-scope="dialog"])[data-part="content"]` 꼴로 쓴다. 기본 규칙의 우선순위는 클래스 하나와 같다. 그래서 기능 그룹이 자기 클래스 하나로 위치나 크기를 고치는 규칙이 전처럼 이긴다. `(0,1,0)`인 것은 기본 규칙뿐이다. `:hover`, `[aria-pressed="true"]`, `[aria-disabled="true"]`, `:disabled`, 조용한 버튼의 `:not([aria-pressed="true"])`는 `:where()` 밖에 조건이 더 붙어 클래스 하나보다 높다. 기능 그룹이 상태 모양을 바꾸려면 `.blick-chip[aria-pressed="true"]`처럼 자기 클래스에 같은 상태를 붙여 `UI_CSS` 뒤에 싣는다. 기능 그룹 CSS가 조각을 고를 때도 `.blick-cam [data-scope="button"]`처럼 자기 클래스 하나에 data 속성 하나를 붙인다.

## 스킨 토큰

`ui/css.ts`와 `theme/css.ts`의 공용 조각(배지, 카드, 표, 탭, 공통 시각화)은 아래 토큰만 읽는다. 깊이는 그림자가 아니라 표면 단계와 헤어라인 테두리로 나눈다.

| 묶음      | 토큰                                                                             | 쓰는 자리                                                                                         |
| --------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| 표면      | `--gestalt-color-surface-0`부터 `surface-3`까지                                  | 0 캔버스, 1 카드와 내비, 2 팝오버와 대화상자, 3 버튼에 마우스를 올렸을 때 바탕                    |
| 글자      | `text-primary`, `text-secondary`, `text-tertiary`, `text-disabled`               | 제목과 본문, 보조 설명, 상대 시간과 빈 상태와 placeholder, 꺼진 버튼                              |
| 테두리    | `line-subtle`, `line-strong`                                                     | 카드와 표의 기본 선, 마우스를 올린 컨트롤                                                         |
| 모서리    | `--gestalt-radius-control` 6px, `card` 12px, `pill` 999px, `badge` 4px           | 버튼과 입력칸, 카드와 패널과 대화상자, 알약과 토글 묶음, 작은 표식                                |
| 굵기      | `--gestalt-weight-regular` 400, `medium` 510, `strong` 590                       | 본문, 버튼과 배지와 탭과 표 머리, 제목                                                            |
| 자간      | `--gestalt-tracking-display` -0.022em, `title` -0.012em, `body` -0.011em         | 48px 이상, 20~32px, 15px 글자. 그 밖의 크기에는 붙이지 않는다                                     |
| 반투명    | `--gestalt-tint-badge` 5%, `tint-card` 2%, `tint-input-line` 8%                  | 배지와 단계 띠 바탕, 작은 카드 바탕, 입력칸 테두리. 모두 `text-primary`를 섞어 배경 밝기를 따른다 |
| 선과 깊이 | `--gestalt-hairline`, `--gestalt-shadow-edge`, `shadow-overlay`, `shadow-active` | 헤어라인 굵기, border를 못 쓰는 자리의 안쪽 선, 팝오버와 대화상자의 바깥 그림자, 활성 고리        |

- 예전 역할 이름(`background`, `surface`, `surface-raised`, `text`, `text-muted`, `border`, `border-strong`)은 사다리 값을 그대로 가리키는 별칭으로 남아 있다. 기능 그룹 화면이 아직 읽고 있어서 지우지 않는다. 새 규칙은 사다리 이름을 쓴다.
- 바깥으로 번지는 그림자는 `shadow-overlay` 하나이고 스킨에서는 팝오버와 대화상자에만 쓴다. 카드와 패널은 테두리로 구분한다. `packages/design-system/tests/unit/ui/skin.test.ts`가 스킨 CSS(`UI_CSS`, `SHARED_COMPONENT_CSS`, `VISUAL_CSS`)를 읽어 굵기 600 이상, 네 토큰과 0, 50% 밖의 모서리, 팝오버와 대화상자 밖의 바깥 그림자, 그라데이션이 없는지 확인한다.
- 기능 그룹 화면(`packages/viewer`)도 같은 규칙을 따른다. 떠 있는 플레이어와 렌즈의 아래 시트, PRD 아래 막대, 아키텍처 뷰의 서랍과 시트, 다이어리 테마의 공책 쪽과 메모지는 테두리로 나눈다. 테두리만으로 구분이 약한 렌즈 아래 시트와 PRD 아래 막대는 바탕도 `surface-2`로 한 칸 올렸다. 바깥 그림자는 메뉴와 검색 목록, 테마 선택 같은 팝오버에만 남는다. `packages/viewer/tests/unit/visual-system/outer-shadow.test.ts`가 viewer 소스에서 overlay 그림자 변수(`shadow-overlay`, `--shadow-pop`, `popover-shadow`)를 쓰거나 흐림 값이 0보다 큰 `box-shadow`를 숫자로 적은 규칙이 팝오버(`.pmenu`, `.pop`, `.search-list`, `.theme-switch`)인지 확인한다. 안쪽 그림자와 `0 0 0 Npx` 고리, `0 1px 0` 같은 흐림 없는 선은 테두리 대용이라 세지 않는다.
- 강조색은 눌린 버튼과 활성 탭 밑줄, 진행 중 표시처럼 화면당 주요 액션과 활성 표시에만 쓴다. 공통 시각화(`VISUAL_CSS`)의 인용 테두리와 강조 카드 같은 장식 테두리는 `line-strong`, 머리글과 숫자 같은 강조 글자는 `text-primary`를 쓴다. 막대의 마지막 값과 점 채움, 도넛 호처럼 값을 그리는 자리는 데이터 색 `series-1`을 쓴다. `skin.test.ts`가 `VISUAL_CSS`에서 강조색을 쓰는 규칙이 활성 표시(`.vs-focus`, `.is-focus`)와 출처 링크인지 확인한다. 리포트 화면 CSS(digest와 렌즈, 슬라이드, PRD, 위젯, 다이어리 테마)도 같은 규칙이다. 장식 테두리는 `line-strong`, 강조 글자는 `text-primary`나 `text-secondary`를 쓴다. 맞음과 긍정, 안내처럼 뜻이 있는 글자는 상태색(`success-text`, `info-text`)을 쓰고 데이터 색이 필요한 히트맵은 `series-1`을 쓴다. `packages/viewer/tests/unit/visual-system/accent-use.test.ts`가 이름에 `accent`가 든 변수를 쓰는 규칙의 선택자를 허용 목록(링크, 현재 위치와 지금 가리키는 원문 자리, 눌린 상태, 포커스, 진행 중 표시, 새 내용이 온 탭, 체크박스와 슬라이더)과 대조하고 목록마다 남긴 이유를 적어 둔다. 두 viewer 테스트는 선택자를 괄호 밖 쉼표로 나누고 `:is()`를 풀어 조각마다 본다. 이름만 비슷한 선택자가 허용 목록에 걸리지 않는지 음성 테스트로 함께 확인한다.

### 종이 톤 변형

`theme/warm-paper.ts`는 크림색 종이 바탕과 세리프 제목을 쓰는 화면이 골라 켜는 변형이다. 지금은 온보딩 투어만 켠다. 기본 카탈로그(`COLOR_CATALOG`)의 `paper` 프리셋을 바꾸면 digest와 렌즈의 밝은 배경까지 같이 바뀌고 테마 선택기 항목과 부트 스크립트 바이트도 달라져서, 카탈로그 밖에 따로 두고 해석기만 같이 쓴다.

| 토큰                                          | 쓰는 자리                                                                      |
| --------------------------------------------- | ------------------------------------------------------------------------------ |
| `--gestalt-color-sheet`                       | 캔버스 위에 올린 종이 카드 바탕. 밝은 톤에서 캔버스보다 한 톤 밝다              |
| `--gestalt-color-mark`, `mark-subtle`         | 섹션 머리표와 제목 안 강조 단어 글자, 그 뒤 옅은 바탕. 누르는 자리에는 안 쓴다 |
| `--gestalt-color-role-screen`부터 `backstage` | 보이는 화면, 바깥으로 나가는 문, 두뇌, 기억, 무대 뒤 다섯 역할의 선과 도형 색      |
| `--gestalt-font-serif`                        | 큰 제목과 부제. 시스템 세리프만 쓰고 웹 폰트를 받지 않는다                     |
| `--gestalt-text-display` 40px, `headline` 28px | 첫 화면 제목, 섹션 제목                                                         |

- `warmPaperThemeCss()`는 기본 테마 CSS 뒤에 실어야 같은 변수를 덮는다. 선택자 구조는 `digestThemeCss()`와 같아서 OS 다크 모드와 `data-theme`을 그대로 따른다.
- `checkWarmPaperContrast()`가 캔버스와 종이 카드 위에서 글자와 `mark`는 4.5:1, 역할 색은 3:1을 넘는지 본다. `warm-paper.test.ts`가 이걸 돈다.

## data-scope

조각의 종류다. 조각을 이루는 요소마다 같은 값을 단다.

| 값             | 조각      | 기준 요소                       | 쓰는 data-part                 | 쓰는 data-state        |
| -------------- | --------- | ------------------------------- | ------------------------------ | ---------------------- |
| `dialog`       | 대화상자  | `dialog`                        | trigger, content, close, label | open, closed           |
| `popover`      | 팝오버    | `details`                       | root, trigger, content         | open, closed           |
| `disclosure`   | 접기      | `details`                       | root, trigger, content         | open, closed           |
| `toggle-group` | 토글 묶음 | `div[role=group]` 안의 `button` | root, item                     | on, off                |
| `steps`        | 단계 띠   | `ol` 안의 `li`                  | root, item, indicator, label   | done, current, pending |
| `task-row`     | 작업 행   | `li`나 `div`                    | root, indicator, label         | active, inactive       |
| `field`        | 입력칸    | `input`, `select`               | root                           | 없음                   |
| `button`       | 버튼      | `button`                        | root                           | on, off                |
| `empty`        | 비어 있음 | `p`나 `div`                     | root                           | 없음                   |
| `ago`          | 상대 시간 | `time[datetime]`                | root                           | 없음                   |

`dialog`에는 root가 없다. `dialog` 요소가 곧 content라서 감싸는 요소를 따로 두지 않는다. `button`의 `on`과 `off`는 `aria-pressed`가 있는 버튼에만 붙는다. 모양 층은 눌림을 `aria-pressed`로, 열림을 `[open]`으로 읽는다. 스크립트가 없는 화면에서 `data-state`가 처음 값에 머물러도 모양이 어긋나지 않게 하려는 것이다.

## data-part

조각 안에서 요소가 맡는 자리다.

| 값          | 자리                                                    | 쓰는 data-scope                                                               |
| ----------- | ------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `root`      | 조각을 감싸는 요소                                      | popover, disclosure, toggle-group, steps, task-row, field, button, empty, ago |
| `trigger`   | 여닫는 요소(`summary`, 여는 버튼)                       | dialog, popover, disclosure                                                   |
| `content`   | 열리면 보이는 요소(`dialog`, 팝오버 패널, 접기 본문)    | dialog, popover, disclosure                                                   |
| `item`      | 묶음 안의 한 칸(토글 버튼, 단계)                        | toggle-group, steps                                                           |
| `close`     | 닫기 버튼                                               | dialog                                                                        |
| `indicator` | 상태를 그림으로 보이는 표시(돌아가는 표시, 상태 아이콘) | steps, task-row                                                               |
| `label`     | 이름 글자(대화상자 제목, 단계 이름, 작업 제목)          | dialog, steps, task-row                                                       |

## data-state

상태다. `data-state`가 붙는 요소는 조각마다 정해져 있다.

| 값         | 뜻              | 쓰는 data-scope             | 붙는 요소                          |
| ---------- | --------------- | --------------------------- | ---------------------------------- |
| `open`     | 열림            | dialog, popover, disclosure | dialog는 content, 나머지는 root    |
| `closed`   | 닫힘            | dialog, popover, disclosure | dialog는 content, 나머지는 root    |
| `on`       | 눌림            | toggle-group, button        | toggle-group은 item, button은 root |
| `off`      | 안 눌림         | toggle-group, button        | toggle-group은 item, button은 root |
| `active`   | 진행 중         | task-row                    | root                               |
| `inactive` | 진행 중이 아님  | task-row                    | root                               |
| `done`     | 끝난 단계       | steps                       | item                               |
| `current`  | 지금 단계       | steps                       | item                               |
| `pending`  | 아직 안 온 단계 | steps                       | item                               |

`current` 단계에는 `aria-current="step"`도 같이 단다.

## 조건부 속성

값이 있을 때만 출력에 나온다. 값이 없으면 속성 자체를 찍지 않는다.

| 속성               | 값                       | 붙는 때                                      | 같이 다는 ARIA                         |
| ------------------ | ------------------------ | -------------------------------------------- | -------------------------------------- |
| `data-disabled`    | 빈 값                    | 요소가 비활성일 때                           | `disabled` 또는 `aria-disabled="true"` |
| `data-orientation` | `horizontal`, `vertical` | 묶음의 방향을 정했을 때(toggle-group, steps) | `aria-orientation`                     |

## 보조 속성

상태는 아니지만 모양을 고르는 데 필요한 값이다. 이것도 값이 있을 때만 찍는다.

| 속성           | 값                  | 쓰는 data-scope             | 뜻                                                                                             |
| -------------- | ------------------- | --------------------------- | ---------------------------------------------------------------------------------------------- |
| `data-tone`    | `warning`, `danger` | steps                       | 단계 색. 사람 판단 대기는 `warning`, 실패는 `danger`다                                         |
| `data-variant` | `quiet`, `button`   | button, disclosure, popover | `quiet`는 테두리와 바탕을 걷은 조용한 모양, `button`은 팝오버 여는 요소를 버튼 모양으로 그린다 |

대화상자의 close는 따로 지정하지 않아도 버튼 모양이다. 토글 묶음의 item도 버튼 모양에 알약 모서리를 쓴다.

## 조각별 예

```html
<button type="button" data-scope="dialog" data-part="trigger">크게 보기</button>
<dialog data-scope="dialog" data-part="content" data-state="closed" aria-labelledby="t">
  <h2 id="t" data-scope="dialog" data-part="label">그림 크게 보기</h2>
  <button type="button" data-scope="dialog" data-part="close">닫기</button>
</dialog>

<details data-scope="popover" data-part="root" data-state="closed">
  <summary data-scope="popover" data-part="trigger">테마</summary>
  <div data-scope="popover" data-part="content">…</div>
</details>

<div data-scope="toggle-group" data-part="root" role="group" aria-label="보기">
  <button
    type="button"
    data-scope="toggle-group"
    data-part="item"
    data-state="on"
    aria-pressed="true"
  >
    요약
  </button>
  <button
    type="button"
    data-scope="toggle-group"
    data-part="item"
    data-state="off"
    aria-pressed="false"
  >
    원문
  </button>
</div>

<ol data-scope="steps" data-part="root" aria-label="단계">
  <li data-scope="steps" data-part="item" data-state="done">Interview</li>
  <li
    data-scope="steps"
    data-part="item"
    data-state="current"
    data-tone="warning"
    aria-current="step"
  >
    Spec
  </li>
  <li data-scope="steps" data-part="item" data-state="pending">Plan</li>
</ol>
```

## 대조 테스트가 보는 것

`contract.test.ts`는 아래를 확인한다.

- 이 문서의 표 값이 `ui/contract.ts`의 상수와 같다.
- `ui/html.ts` 빌더 출력에서 `data-scope`가 붙은 요소의 `data-part`와 `data-state`가 표에서 그 scope에 허용한 값이다.
- `packages/design-system`, `packages/viewer`, `packages/local-pr`, `packages/conductor` 소스에 적힌 `data-scope` 리터럴과 같은 태그의 `data-part`, `data-state` 리터럴이 표에 있는 값이다.
- 같은 소스에 예전 `.ui-*` 클래스가 아래 표의 자리에만 남아 있다.

빌더는 `toggleGroupHtml`과 `disclosureHtml`만 있고 대화상자나 단계 띠는 화면이 마크업을 직접 쓴다. 그래서 테스트는 빌더 출력과 함께 소스에 적힌 마크업 리터럴도 본다.

## 남겨 둔 `.ui-*` 클래스

예전에는 층 사이를 `.ui-button`, `.ui-dialog` 같은 클래스로 이었다. 지금 `ui/css.ts`와 스크립트는 클래스를 읽지 않는다. 다른 패키지 테스트가 클래스로 요소를 찾는 자리 세 곳만 클래스를 그대로 남겼다.

| 파일                                              | 클래스       | 남긴 까닭                                                                                                    |
| ------------------------------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------ |
| `packages/design-system/src/theme/graph-theme.ts` | `ui-popover` | peer 패키지의 뷰어 테스트(`packages/peer/tests/unit/peer/viewer.test.ts`)가 테마 팝오버를 이 클래스로 찾는다 |
| `packages/viewer/src/digest/render-slides.ts`     | `ui-dialog`  | 대화상자 키보드 테스트가 이 클래스를 확인한다                                                                |
| `packages/viewer/src/digest/viewer-js.ts`         | `ui-dialog`  | 위와 같다                                                                                                    |

그 테스트를 data 속성으로 옮기면 이 클래스도 지운다. 새 마크업에는 `.ui-*` 클래스를 달지 않는다.
