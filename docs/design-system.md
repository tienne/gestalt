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

## 문서 뼈대와 CSP

HTML 한 장을 통째로 내는 화면은 `ui/document.ts`의 `htmlDocument`로 뼈대를 찍는다. doctype, charset, (선택) generator meta, (선택) CSP meta, viewport, referrer meta, title, 테마 부트 순서는 여기서 정하고 화면은 head 꼬리(style, 자기 script)와 body만 넘긴다. CSP meta는 정책이 그 뒤 요소에만 걸리므로 viewport, referrer, 테마 부트보다 앞에 둔다. 응답 헤더 CSP가 nonce로 여는 화면(peer 뷰어, 로컬 PR 웹, 컨덕터 서버 화면)은 `themeBoot: true`에 `nonce`를 같이 넘기고 body 안의 다른 script에는 화면이 같은 nonce를 붙인다. 리퍼러 정책을 서버 헤더가 정하는 화면은 `referrer: false`로 meta를 뺀다. viewport는 기본값을 쓰고 영상 요약처럼 `viewport-fit=cover`가 필요한 화면만 `viewport`로 바꾼다. 그래프 화면(graph-viz)은 CDN 스크립트를 받아서 CSP 없이 뼈대만 쓰고 테마 부트는 `GRAPH_THEME_HEAD`가 싣는다. 시각 시스템 문서 사이트는 자기 저장 키로 테마 런타임을 돌려서 공용 테마 부트를 안 싣는다.

정책 문자열은 `ui/csp.ts`의 `buildCsp`로 만든다. 지시문은 적은 순서대로 이어지고 인라인 본문은 `cspHash`(하나씩, 적은 순서)나 `cspHashes`(중복을 빼고 정렬)로 연다. `*_JS_SHA256` 상수는 `sha256Base64`로 만든다. 화면마다 정책이 다른 이유(공유본은 `connect-src 'none'`, 서버 화면은 `'self'`)는 그 화면 코드에 남긴다. nonce는 `cspNonce`로 감싼다. meta CSP와 응답 헤더 CSP(`LIBRARY_CSP`, `DIGEST_CSP`, 컨덕터, 로컬 PR, peer 서버) 모두 `buildCsp`로 만든다.

## 스킨 토큰

`ui/css.ts`와 `theme/css.ts`의 공용 조각(배지, 카드, 표, 탭, 공통 시각화)은 아래 토큰만 읽는다. 깊이는 그림자가 아니라 표면 단계와 헤어라인 테두리로 나눈다.

| 묶음      | 토큰                                                                                                                  | 쓰는 자리                                                                                                                                                       |
| --------- | --------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 표면      | `--gestalt-color-surface-0`부터 `surface-3`까지                                                                       | 0 캔버스, 1 카드와 내비, 2 팝오버와 대화상자, 3 버튼에 마우스를 올렸을 때 바탕                                                                                  |
| 글자      | `text-primary`, `text-secondary`, `text-tertiary`, `text-disabled`                                                    | 제목과 본문, 보조 설명, 상대 시간과 빈 상태와 placeholder, 꺼진 버튼                                                                                            |
| 테두리    | `line-subtle`, `line-strong`                                                                                          | 카드와 표의 기본 선, 마우스를 올린 컨트롤                                                                                                                       |
| 모서리    | `--gestalt-radius-tab` 8px, `input` 10px, `panel` 12px, `dialog` 12px, `pill` 999px                                   | 탭과 토글 묶음 안 버튼, 입력칸과 보조 버튼, 패널과 팝오버, 대화상자, 주 버튼과 배지와 칩. 나머지 역할은 [모서리 역할](#모서리-역할)에 있다                      |
| 굵기      | `--gestalt-weight-regular` 400, `semibold` 600, `bold` 650, `heavy` 750                                               | 본문, 버튼과 배지와 탭과 표 머리, 제목과 강조 숫자, 대문자 라벨                                                                                                 |
| 글자 크기 | `--gestalt-type-<단계>-size`, `-line`, `-tracking`                                                                    | caption, body, title, headline, display, eyebrow 여섯 단계. 자간은 따로 토큰이 없고 단계 묶음 안에 크기, 줄 높이와 함께 있다([글자 크기 단계](#글자-크기-단계)) |
| 반투명    | `--gestalt-tint-badge` 5%, `tint-card` 2%, `tint-input-line` 8%                                                       | 배지와 단계 띠 바탕, 작은 카드 바탕, 입력칸 테두리. 모두 `text-primary`를 섞어 배경 밝기를 따른다                                                               |
| 선과 깊이 | `--gestalt-hairline`, `--gestalt-ring`, `--gestalt-shadow-card`, `shadow-raised`, `shadow-panel`, `shadow-tab-active` | 헤어라인 굵기, 테두리 대신 쓰는 링, 떠 있는 카드, 팝오버와 메뉴, 대화상자, 활성 탭과 눌린 토글                                                                  |

- 예전 역할 이름(`background`, `surface`, `surface-raised`, `text`, `text-muted`, `border`, `border-strong`)은 사다리 값을 그대로 가리키는 별칭으로 남아 있다. 기능 그룹 화면이 아직 읽고 있어서 지우지 않는다. 새 규칙은 사다리 이름을 쓴다.
- 스킨에서 바깥으로 번지는 그림자는 팝오버(`shadow-raised`)와 대화상자(`shadow-panel`)에만 쓴다. 카드와 패널은 테두리로 구분한다. `packages/design-system/tests/unit/ui/skin.test.ts`가 스킨 CSS(`UI_CSS`, `SHARED_COMPONENT_CSS`, `VISUAL_CSS`)를 읽어 아래를 확인한다. 굵기는 regular, semibold, bold, heavy 토큰만 쓰고 숫자로 적은 굵기가 없다. 모서리는 역할 토큰 여덟 개(tab, input, panel, dialog, prompt-card, card, map, pill)와 0, 50%만 쓴다. 팝오버와 대화상자 밖에 바깥 그림자가 없고 그라데이션도 없다. 지운 옛 토큰 이름이 스킨 CSS에 다시 나오지 않는지도 같은 테스트가 본다.
- 기능 그룹 화면(`packages/viewer`)도 같은 규칙을 따른다. 떠 있는 플레이어와 렌즈의 아래 시트, PRD 아래 막대, 아키텍처 뷰의 서랍과 시트, 다이어리 테마의 공책 쪽과 메모지는 테두리로 나눈다. 테두리만으로 구분이 약한 렌즈 아래 시트와 PRD 아래 막대는 바탕도 `surface-2`로 한 칸 올렸다. 바깥 그림자는 메뉴와 검색 목록, 테마 선택 같은 팝오버에만 남는다. `packages/viewer/tests/unit/visual-system/outer-shadow.test.ts`가 viewer 소스에서 overlay 그림자 변수(`--gestalt-shadow-raised`, `--shadow-pop`)를 쓰거나 흐림 값이 0보다 큰 `box-shadow`를 숫자로 적은 규칙이 팝오버(`.pmenu`, `.pop`, `.search-list`, `.theme-switch`)인지 확인한다. 안쪽 그림자와 `0 0 0 Npx` 고리, `0 1px 0` 같은 흐림 없는 선은 테두리 대용이라 세지 않는다. 옛 이름 `shadow-overlay`와 `popover-shadow`는 PR6에서 토큰을 지우면서 목록에서도 뺐다. 사용처를 다른 그림자 이름으로 옮기는 PR이 생기면 그 이름도 같은 PR에서 목록에 더한다.
- 강조색은 눌린 버튼과 활성 탭 밑줄, 진행 중 표시처럼 화면당 주요 액션과 활성 표시에만 쓴다. 공통 시각화(`VISUAL_CSS`)의 인용 테두리와 강조 카드 같은 장식 테두리는 `line-strong`, 머리글과 숫자 같은 강조 글자는 `text-primary`를 쓴다. 막대의 마지막 값과 점 채움, 도넛 호처럼 값을 그리는 자리는 데이터 색 `series-1`을 쓴다. `skin.test.ts`가 `VISUAL_CSS`에서 강조색을 쓰는 규칙이 활성 표시(`.vs-focus`, `.is-focus`)와 출처 링크인지 확인한다. 리포트 화면 CSS(digest와 렌즈, 슬라이드, PRD, 위젯, 다이어리 테마)도 같은 규칙이다. 장식 테두리는 `line-strong`, 강조 글자는 `text-primary`나 `text-secondary`를 쓴다. 맞음과 긍정, 안내처럼 뜻이 있는 글자는 상태색(`success-text`, `info-text`)을 쓰고 데이터 색이 필요한 히트맵은 `series-1`을 쓴다. `packages/viewer/tests/unit/visual-system/accent-use.test.ts`가 이름에 `accent`가 든 변수를 쓰는 규칙의 선택자를 허용 목록(링크, 현재 위치와 지금 가리키는 원문 자리, 눌린 상태, 포커스, 진행 중 표시, 새 내용이 온 탭, 체크박스와 슬라이더)과 대조하고 목록마다 남긴 이유를 적어 둔다. 두 viewer 테스트는 선택자를 괄호 밖 쉼표로 나누고 `:is()`를 풀어 조각마다 본다. 이름만 비슷한 선택자가 허용 목록에 걸리지 않는지 음성 테스트로 함께 확인한다.
- 위 표는 취향 캔버스에서 뽑은 새 토큰의 요약이다. 값과 쓰는 자리는 [새 스킨 토큰](#새-스킨-토큰)에 있다. 옛 토큰은 PR6에서 지웠고 옛 이름과 새 이름의 대응은 [옛 토큰에서 새 토큰으로](#옛-토큰에서-새-토큰으로)에 이력으로 남겼다.

### 종이 톤 변형

`theme/warm-paper.ts`는 크림색 종이 바탕과 세리프 제목을 쓰는 화면이 골라 켜는 변형이다. 지금은 코드 투어와 온보딩 페이지가 켠다. 기본 카탈로그(`COLOR_CATALOG`)의 `paper` 프리셋을 바꾸면 digest와 렌즈의 밝은 배경까지 같이 바뀌고 테마 선택기 항목과 부트 스크립트 바이트도 달라져서, 카탈로그 밖에 따로 두고 해석기만 같이 쓴다.

| 토큰                                                          | 쓰는 자리                                                                      |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `--gestalt-color-sheet`                                       | 캔버스 위에 올린 종이 카드 바탕. 밝은 톤에서 캔버스보다 한 톤 밝다             |
| `--gestalt-color-mark`, `mark-subtle`                         | 섹션 머리표와 제목 안 강조 단어 글자, 그 뒤 옅은 바탕. 누르는 자리에는 안 쓴다 |
| `--gestalt-color-role-screen`부터 `backstage`                 | 보이는 화면, 바깥으로 나가는 문, 두뇌, 기억, 무대 뒤 다섯 역할의 선과 도형 색  |
| `--gestalt-font-serif`                                        | 큰 제목과 부제. 시스템 세리프만 쓰고 웹 폰트를 받지 않는다                     |
| `--gestalt-type-display-size` 44px, `type-headline-size` 36px | 첫 화면 제목, 섹션 제목                                                        |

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

## 새 스킨 토큰

서체 역할과 굵기, 글자 크기 단계, 모서리, 링과 그림자, 모션을 취향 캔버스에서 뽑은 값으로 바꾼다. 색(배경 프리셋 6개, 강조색 34개, 상태색, 데이터 계열색)과 4 배수 간격은 그대로 둔다. 바꾸는 일은 PR 여섯 개로 나눠 순서대로 쌓았고 PR6에서 옛 토큰을 지워 이행이 끝났다. 각 PR은 자기 범위 밖 파일을 건드리지 않는다.

| PR  | 하는 일                                                                                    |
| --- | ------------------------------------------------------------------------------------------ |
| PR1 | 새 토큰 추가, 이 문서의 이행표와 스크린샷 대상, 사용처 목록, 하드코딩 증가 차단 검사       |
| PR2 | `packages/design-system/src/ui`와 `theme/css.ts`, `theme/graph-theme.ts`의 사용처 이전     |
| PR3 | viewer의 digest, lens, research 사용처 이전                                                |
| PR4 | viewer의 architecture, visual-system(문서 사이트), blick, explain-view 사용처 이전         |
| PR5 | code-graph의 graph-viz, peer, local-pr-web, conductor-web 사용처 이전                      |
| PR6 | 옛 토큰 이름과 옛 모션 값 삭제, MotionId를 새 값으로 전환, `radius-tile`을 `radius-card`로 |

범위 밖이어도 어느 PR에서나 고칠 수 있는 파일이 있다. 범위 안 소스를 옮기느라 바뀌는 래칫 기록 `scripts/design-hardcode-ratchet.json`과 그 소스의 출력을 담은 스냅샷과 생성물, 이 문서의 이행표, 스킨 규칙 테스트 세 개(`packages/design-system/tests/unit/ui/skin.test.ts`, `packages/viewer/tests/unit/visual-system/outer-shadow.test.ts`, `packages/viewer/tests/unit/visual-system/accent-use.test.ts`)다. 예를 들면 blick 정적 화면의 스냅샷(`packages/viewer/tests/unit/blick/__snapshots__/blick-static.html`), architecture의 옛 HTML 해시(`packages/viewer/tests/fixtures/architecture-legacy/html-hashes.json`), 발표 템플릿(`plugin/role-agents/presentation-designer/templates/`)이 있다. 생성물과 스냅샷은 생성 명령으로만 갱신하고 손으로 고치지 않는다. 스킨 규칙 테스트에서 고칠 수 있는 범위는 좁다. 그 PR이 옮긴 소스는 새 토큰 이름(이행표 오른쪽 칸)을 쓴다. 이 이름을 허용 목록이나 탐지 목록에 더하고 더는 안 쓰는 옛 이름을 빼는 데까지만 고친다. 토큰을 거치지 않은 값을 허용하거나 검사 대상을 줄이거나 테스트를 건너뛰게(skip) 하지 않는다. 탐지 목록은 옛 이름만 남겨 두면 실패 없이 그 자리를 놓친다. `outer-shadow.test.ts`의 `SHADOW_VAR`가 그런 목록이라 `shadow-overlay`를 `shadow-raised`로 옮기고 목록을 그대로 두면 테스트는 통과하는데 그 자리를 더는 보지 않는다. 그래서 옛 이름을 새 이름으로 옮기는 PR은 새 이름도 탐지 목록에 함께 더한다. PR3에서 `shadow-overlay`를 옮긴다면 `SHADOW_VAR`에 `gestalt-shadow-raised`를 같은 커밋으로 더한다. 그 밖의 화면 소스는 자기 범위 밖이면 고치지 않는다.

PR1은 새 값을 새 이름으로만 더한다. 옛 토큰은 이름과 값을 그대로 두므로 PR1을 머지해도 기존 화면의 모양은 그대로다. 문서 사이트 토큰 페이지(docs-site)만 새 토큰 그룹의 행이 늘어 달라지고 나머지 화면은 한 픽셀도 바뀌지 않는다. 새 토큰은 `theme/tokens.ts`의 `FONT_ROLE_TOKENS`, `WEIGHT_STEP_TOKENS`, `TYPE_TOKENS`, `RADIUS_ROLE_TOKENS`, `RING_TOKENS`, `SHADOW_TONE_TOKENS`와 `theme/motion.ts`의 `MOTION_STEP_TOKENS`에 있다. 파일별 사용처는 [`design-system-inventory.md`](./design-system-inventory.md)에 있다.

### 서체 역할

| 토큰                     | 값                                                                                         | 쓰는 자리                |
| ------------------------ | ------------------------------------------------------------------------------------------ | ------------------------ |
| `--gestalt-font-heading` | `"Pretendard",-apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo",system-ui,sans-serif` | 제목                     |
| `--gestalt-font-rounded` | `ui-rounded,"SF Pro Rounded"` 뒤에 `--gestalt-font-sans` 스택                              | 버튼, 탭, 칩 같은 컨트롤 |
| `--gestalt-font-sans`    | 기존 값 그대로                                                                             | 본문                     |
| `--gestalt-font-mono`    | 기존 값 그대로                                                                             | 라벨과 용어              |

- 옛 `--gestalt-font-serif`는 남기지만 제목 기본값으로 쓰지 않는다.
- 웹폰트를 원격에서 불러오지 않는다. 사용자 기기에 깔린 글꼴만 쓰고 Pretendard나 SF Pro Rounded가 없는 기기는 목록 뒤쪽 시스템 글꼴로 넘어간다.

### 굵기

| 토큰                        | 값  | 비고                             |
| --------------------------- | --- | -------------------------------- |
| `--gestalt-weight-regular`  | 400 | 기존 토큰. 값이 같아 이름을 유지 |
| `--gestalt-weight-semibold` | 600 |                                  |
| `--gestalt-weight-bold`     | 650 |                                  |
| `--gestalt-weight-heavy`    | 750 |                                  |

650과 750은 100 단위가 아니다. 가변 글꼴(`-apple-system`인 SF Pro, Pretendard Variable)에서는 그 굵기 그대로 그려진다. 정적 글꼴(Pretendard 정적 배포본, Apple SD Gothic Neo)만 있으면 CSS 글꼴 맞춤 규칙에 따라 500보다 무거운 요청은 그보다 무거운 쪽에서 가장 가까운 굵기를 고른다. 그래서 650은 700(Bold)으로, 750은 800(ExtraBold)으로 그려진다. 600은 정적 글꼴에도 SemiBold가 있어 그대로다. 같은 화면도 기기에 깔린 글꼴에 따라 굵기가 한 단계 차이 날 수 있으니 스크린샷 비교는 같은 기기에서 찍는다.

### 글자 크기 단계

단계마다 `--gestalt-type-<단계>-size`, `-line`, `-tracking`을 한 묶음으로 둔다. PR1 때 남아 있던 옛 `text-*`, `tracking-*`와 이름이 겹치지 않게 `type-`을 붙였다. 자간은 이 묶음에만 있고 따로 토큰이 없다.

| 단계     | size   | line   | tracking | 그 밖                                                                           |
| -------- | ------ | ------ | -------- | ------------------------------------------------------------------------------- |
| caption  | 11.5px | 15.5px | 없음     |                                                                                 |
| body     | 15px   | 1.45   | 없음     |                                                                                 |
| title    | 20px   | 24px   | -0.015em |                                                                                 |
| headline | 36px   | 41px   | -0.017em |                                                                                 |
| display  | 44px   | 47.5px | -0.023em |                                                                                 |
| eyebrow  | 11px   | 없음   | 0.118em  | `--gestalt-type-eyebrow-weight`는 `--gestalt-weight-heavy`, `-case`는 uppercase |

caption 줄 높이 15.5px는 스펙에 없어서 취향 캔버스 값을 따랐다.

### 모서리 역할

| 토큰                           | 값    | 쓰는 자리                    |
| ------------------------------ | ----- | ---------------------------- |
| `--gestalt-radius-tab`         | 8px   | 탭, 토글 묶음 안 버튼        |
| `--gestalt-radius-input`       | 10px  | 입력칸, 보조 버튼, 선택 상자 |
| `--gestalt-radius-panel`       | 12px  | 패널, 목록 행, 팝오버        |
| `--gestalt-radius-dialog`      | 12px  | 대화상자                     |
| `--gestalt-radius-prompt-card` | 14px  | 프롬프트 카드                |
| `--gestalt-radius-card`        | 20px  | 누르는 큰 카드               |
| `--gestalt-radius-map`         | 22px  | 지도                         |
| `--gestalt-radius-pill`        | 999px | 주 버튼, 배지, 칩            |

여덟 개 모두 `RADIUS_ROLE_TOKENS`에 있다. 스펙 이름은 card 20px인데 옛 `--gestalt-radius-card`(12px)와 이름이 겹쳤다. 그래서 PR1부터 PR5까지는 `--gestalt-radius-tile`로 두었고 PR6에서 옛 card를 지운 뒤 tile을 card로 바꿨다. `pill`도 PR6에서 옛 모서리 묶음을 지우면서 이 묶음으로 옮겼다.

### 링과 그림자

테두리는 border 대신 링 `--gestalt-ring`(`0 0 0 var(--gestalt-hairline) var(--gestalt-color-line-subtle)`)으로 낸다. border와 달리 상자 크기를 바꾸지 않아 그림자와 한 줄로 겹쳐 쓸 수 있다. 그림자와 같이 쓸 때는 `box-shadow: var(--gestalt-ring), var(--gestalt-shadow-card)`처럼 쉼표로 잇는다. `shadow-panel`과 `shadow-tab-active`는 자기 하이라이트 링을 이미 갖고 있어 `--gestalt-ring`을 겹치지 않는다.

강제 색 모드(`@media (forced-colors:active)`)는 box-shadow를 지운다. 링이나 `shadow-panel`, `shadow-tab-active`로 윤곽을 그리던 상자는 테두리가 사라져서 같은 조각 CSS의 forced-colors 블록에서 `border:var(--gestalt-stroke-thin) solid`로 되살린다. 색은 적지 않고 강제 색 모드의 시스템 색에 맡긴다. 지금은 `ui/css.ts`의 팝오버와 대화상자, `ui/blick/css.ts`의 패널과 캔버스, 활성 카드 머리(`.blick-card.is-active .blick-card-head`) 같은 상자가 그렇다. `skin.test.ts`는 `UI_CSS`와 `BLICK_CSS` 묶음마다 box-shadow에 `--gestalt-ring`이나 `--gestalt-shadow-panel`, `--gestalt-shadow-tab-active`를 쓰는 선택자가 모두 forced-colors 블록에서 `var(--gestalt-stroke-thin) solid` 값으로 border를 되살리는지 확인한다. 묶음 단위로 보므로 블록을 다른 조각에 둬도 테스트는 통과한다. 그래도 블록은 같은 조각 CSS에 둔다. 이런 선택자를 새로 더하면 그 블록에도 넣어야 테스트가 통과한다.

링 선 색(`line-subtle`)은 배경 6개와 강조색 34개 대비 테스트(`visual/contrast.ts`의 `CONTRAST_RULES`)에 넣지 않았다. 기존 테두리와 같은 역할 색이고 기존에도 3:1 대비를 요구하지 않았다.

그림자는 테마마다 값이 달라 `DESIGN_TOKENS`에 싣지 않는다. `theme/css.ts`의 `shadowCssVars(tone)`이 톤별 그림자 변수를 내고 테마 블록이 이걸 함께 싣는다. 영상 요약(digest) 계열 화면이 쓰는 `theme/theme-color.ts`의 `digestThemeCss()`는 자기 블록 세 개(밝은 `:root`, OS 다크 모드 미디어 쿼리 블록, `:root[data-theme="dark"]`) 안에 그림자 변수를 같이 싣는다. 그래서 그 화면들에서도 `--gestalt-shadow-*`가 풀린다. PR5까지는 `shadowThemeCss()`가 같은 선택자의 블록 세 개를 따로 만들어 끝에 덧붙였다. PR6에서 이 함수를 지우고 기존 블록에 합쳤다. 합치기로 줄어든 건 선택자 껍데기 100바이트쯤이다. 아키텍처 뷰가 내보내는 웹 페이지 HTML은 PR6 전체로 1.5KB쯤 줄었는데 대부분 옛 토큰 이름 선언을 지운 몫이다.

| 토큰                          | 어두운 테마(캡처 값)                                              | 밝은 테마(도출 값)                             |
| ----------------------------- | ----------------------------------------------------------------- | ---------------------------------------------- |
| `--gestalt-shadow-card`       | `0 1px 2px rgba(0,0,0,.3),0 4px 14px rgba(0,0,0,.25)`             | `0 1px 2px` ink 9%, `0 4px 14px` ink 8%        |
| `--gestalt-shadow-raised`     | `0 2px 6px rgba(0,0,0,.35),0 18px 48px rgba(0,0,0,.5)`            | `0 2px 6px` ink 11%, `0 18px 48px` ink 15%     |
| `--gestalt-shadow-panel`      | `0 0 0 hairline rgba(255,255,255,.06),0 10px 40px rgba(0,0,0,.5)` | `0 0 0 hairline` ink 6%, `0 10px 40px` ink 15% |
| `--gestalt-shadow-tab-active` | `0 0 0 hairline rgba(255,255,255,.07),0 1px 3px rgba(0,0,0,.35)`  | `0 0 0 hairline` ink 7%, `0 1px 3px` ink 11%   |

표의 hairline은 `var(--gestalt-hairline)`이다. ink N%는 `color-mix(in srgb, var(--gestalt-color-text-primary) N%, transparent)`이다.

### 밝은 테마 그림자 도출

어두운 테마 값은 취향 캔버스에서 캡처했다. 캔버스에는 밝은 테마 캡처가 없어서 밝은 테마 값은 어두운 값에서 도출했다. 규칙은 세 가지다.

- 구조(겹 수, 오프셋, 흐림)는 그대로 둔다.
- 검정 대신 `text-primary`를 섞어 배경 톤을 따르게 하고 바깥 그림자 불투명도는 어두운 값에 0.3을 곱해 정수 퍼센트로 반올림한다.
- 흰 하이라이트 링은 밝은 배경에서 안 보이므로 불투명도는 그대로 두고 색만 `text-primary`로 바꾼다.

### 모션 단계

`theme/motion.ts`의 `MOTION_STEP_TOKENS`에 있고 `MOTION_TOKENS` 끝에 함께 실린다. `MOTION_TOKENS`에는 이 단계 말고 `--gestalt-motion-stagger`(80ms), `--gestalt-motion-activity`(1200ms), `--gestalt-motion-ambient`(3200ms), `--gestalt-motion-flash`(1500ms), `--gestalt-ease-linear`만 있다. MotionId 일곱 개는 PR6에서 이 단계를 가리키게 바꿨고 여덟 번째 `motion-ambient`는 아이소메트릭 장면과 함께 더했다([MotionId 전환](#motionid-전환)). `prefers-reduced-motion` 처리는 그대로다.

| 단계    | 시간                               | 이징                                                   |
| ------- | ---------------------------------- | ------------------------------------------------------ |
| press   | `--gestalt-duration-press` 120ms   | 지정 없음(눌림 축소)                                   |
| color   | `--gestalt-duration-color` 150ms   | `--gestalt-ease-color` ease                            |
| base    | `--gestalt-duration-base` 200ms    | `--gestalt-ease-base` cubic-bezier(0.2, 0.8, 0.2, 1)   |
| pop     | `--gestalt-duration-pop` 450ms     | `--gestalt-ease-pop` cubic-bezier(0.2, 1.3, 0.4, 1)    |
| guide   | `--gestalt-duration-guide` 320ms   | `--gestalt-ease-guide` cubic-bezier(0.2, 0.9, 0.25, 1) |
| fade-up | `--gestalt-duration-fade-up` 400ms | base 이징을 쓴다                                       |
| view-in | `--gestalt-duration-view-in` 200ms | `--gestalt-ease-view-in` ease-out                      |

### 그림 진입

그림이 화면에 들어올 때 차례로 띄우는 모션은 `visual/enter-motion.ts` 한 곳에 있고 영상 요약, 렌즈, 온보딩이 같이 쓴다. `ENTER_RUNTIME_JS`가 `window.gestaltEnter(선택자)`를 정의한다. 화면이 이 함수를 부르면 대상 그림에 `vs-armed`를 붙이고 그림이 화면에 35% 들어오면 `vs-play`를 붙인다. 그림이 화면보다 길면 화면 높이의 35%를 채웠을 때 붙인다.

- 숨기는 규칙은 `.vs-armed:not(.vs-play)`에만 건다. 스크립트가 안 돌면 처음부터 끝 상태로 그린다.
- 키프레임은 `from`만 적고 fill-mode는 `backwards`다. 끝 상태는 요소의 원래 값을 따른다. 그래서 단계 넘기기로 흐리게 둔 항목이 진입이 끝난 뒤 다시 진해지지 않는다.
- 모든 규칙을 `@media screen`으로 감싸고 `data-gestalt-motion="reduce"`이면 안 건다. 인쇄와 PDF, reduce에서는 최종 상태를 바로 그린다. OS 설정으로 움직임을 줄였으면 런타임이 무장하지 않는다. 이 판정은 페이지를 불러와 `gestaltEnter`를 부를 때 한 번만 해서 그 뒤 설정을 바꿔도 이미 무장한 그림은 그대로다.
- 자리(up, mark, pop, rise, draw, trail, fade, frame, grow)마다 MotionId가 정해져 있다(`ENTER_ROLE_MOTION`). 시간은 모션 단계 토큰만 쓰고 무한 반복은 없다. 차례 간격은 `--vs-enter-step`, 그림이 시작하는 시각은 `--vs-enter-base`로 바꾼다.
- 공용 그림(`.vs-fig`)은 `VISUAL_ENTER_ROLES` 표를 쓴다. 렌더러가 차례 번호를 안 적어서 런타임이 무장할 때 `ENTER_NUMBERED` 순서대로 `--i`를 붙인다. 영상 요약 도식은 `enterMotionCss`에 자기 자리 표를 넘겨 같은 규칙을 만든다(`digest/diagram-css.ts`). 자리 표의 선택자는 쉼표로 구분한 단순 선택자만 받는다. 쉼표마다 그림 선택자를 앞에 붙여서 `:is()`처럼 괄호 안에 쉼표가 든 선택자는 깨진다.
- 위젯 단계 공개(`WIDGET_REVEAL_CSS`)는 `vs-revealed` 클래스에만 건다. 단계 런타임이 숨어 있던 단계를 보이게 바꿀 때 이 클래스를 붙이므로 첫 렌더에는 돌지 않는다. 온보딩은 `visualsCss`가, 영상 요약과 렌즈, 문서 사이트는 `diagramMotionCss`가 싣는다.

### 아이소메트릭 장면

`visual/iso-scene/`은 노드와 연결을 2:1 아이소메트릭 장면으로 그린다. 카탈로그 id는 `iso-scene`(flow-structure)이고 단계 넘기기와 묶은 조합은 `combo-iso-steps`다. 문서 사이트 예시는 viewer의 `visual-system/iso-examples.ts`에 있다.

- 스타일(flavor)은 `dts`와 `wks` 둘이다. dts는 굵은 잉크 외곽과 종이 무대, 꺾은선 연결을 쓰고 wks는 면마다 둥근 테두리와 곧은 연결, 안쪽 패널을 쓴다. 색은 둘 다 테마 토큰에서 `oklch(from ...)`로 윗면과 옆면을 뽑아서 밝은 테마와 어두운 테마가 같은 코드로 돈다. 상대 색을 못 읽는 브라우저에서는 `@supports` 밖에 둔 `color-mix` 기본값으로 면 색을 칠한다. 제품 색값은 없다.
- 도형은 바닥 다각형을 올려 세우는 함수(`extrude`) 하나에서 나온다. 프리셋은 box, slab, cylinder, hex, figure, tower, rack, building, ghost다. 글리프는 24칸 SVG 경로로 직접 그렸다.
- 자리는 화면 칸(`at: { col, row }`)으로 적는다. 한 칸이 가로 56px, 세로 28px이다. 안 적으면 연결 순서로 층을 나눠 왼쪽에서 오른쪽으로 놓는다.
- 배치는 `layoutScene` 하나가 계산하고 렌더러와 `lintIsoScene`이 같은 결과를 쓴다. 꺾은선은 다른 노드를 덜 지나가는 모서리를 고르고 태그와 연결 라벨은 같은 단계에 함께 보이는 라벨과 배지, 패킷 경로를 피해 자리를 옮긴다. 패킷이 흐르는 선의 라벨은 선 위에 얹지 않고 패킷이 지나갈 만큼 옆으로 비켜 놓는다. 패킷이 라벨 밑으로 숨지도 않고 글자를 덮지도 않게 하려고 이렇게 했다.
- lint는 없는 노드를 가리키는 연결, 같은 id, 바닥에서 겹치는 노드를 오류로 낸다. 함께 보이는 라벨끼리 겹치면 `label-overlap`, 라벨이 상태 배지나 연결 자물쇠를 덮으면 `badge-overlap`, 패킷 가운데가 라벨 밑으로 지나가면 `packet-overlap`, 단계 번호가 단계 수를 넘거나 1 이상의 정수가 아니거나 `[a, b]` 범위가 뒤집혔으면 `step-range`, 지표 `values` 개수가 단계 수와 다르면 `metric-length` 경고다. 같은 id가 있으면 라벨 자리를 믿을 수 없어 라벨이 겹치거나 가리는지는 보지 않는다. `packet-overlap`은 자기 선과 남의 선에 같은 기준을 쓴다. 움직이는 패킷의 가장자리를 스치는 자리와 패킷이 흐려지는 선 양 끝 12%는 넘어간다.
- 상태(on, warn, pwned, shield, lock)와 보이기는 `IsoWhen`(항상, k단계부터, [a, b] 구간)으로 단계에 건다. 렌더러는 마지막 단계 모습으로 그리고 `data-iso`에 조건을 남긴다. 단계 런타임이 `gestalt-visual-step` 이벤트를 내면 `ISO_SCENE_JS`가 클래스와 지표 값, 노드의 `aria-label` 상태 낱말을 바꾼다.
- 연결 위 토큰(봉투, 봉인, 열쇠, 점)은 `motion-ambient` 주기로 흐른다. 움직임을 줄인 환경에서는 흐르지 않고 렌더러가 놓은 자리에 멈춘다. 보는 중에 움직임 줄이기를 켜도 그 자리로 돌아간다. 인쇄할 때는 `beforeprint`에서 프레임을 멈추고 토큰을 같은 자리로 되돌린다.
- 좁은 화면에서는 장면을 글자가 읽히는 폭 아래로 줄이지 않고 가로로 스크롤한다. 스크롤 영역은 키보드 초점을 받는다. 인쇄에서는 다시 줄여 한 폭에 담는다.
- 기존 관계 그래프 데이터는 `isoFromNodeGraph`로 옮긴다.

### 영상 요약 도식이 viewer에 남은 이유

영상 요약 도식 렌더러(`packages/viewer/src/digest/svg.ts`, `svg-extended.ts`)는 온보딩과 아키텍처 트리맵도 불러 쓰지만 design-system으로 옮기지 않는다. 두 파일은 digest의 내용 스키마에 기대고 있다. `svg.ts`는 `schema.ts`의 `Cite`를 받아 도식 글자마다 영상 시각을 가리키는 `data-sec` 속성을 찍고 `svg-extended.ts`는 `diagram-schema.ts`의 `GridActor`로 칸을 그린다. design-system은 viewer를 import하지 못하므로 렌더러를 옮기려면 이 zod 스키마까지 함께 내려야 하고 그러면 digest가 내용으로 정한 약속이 시각화 층에 들어온다. 그래서 글자 폭 어림(`visual/text-width.ts`)과 반올림(`visual/round.ts`)처럼 스키마를 모르는 조각만 design-system으로 내리고 도식 렌더러는 viewer에 둔다. `visual/catalog.ts`는 이 두 파일을 경로로만 적어 둔다.

## 옛 토큰에서 새 토큰으로

PR2부터 PR5까지 이 절의 표대로 사용처를 옮겼고 PR6에서 옛 이름을 지워 이행이 끝났다. [토큰 이름](#토큰-이름)과 [MotionId 전환](#motionid-전환) 표는 무엇이 무엇으로 바뀌었는지 남긴 이력이다. [직접 적은 값](#직접-적은-값) 표는 지금도 쓴다. 래칫에 남은 직접 값을 토큰으로 옮길 때 이 표로 새 토큰을 고른다. 표 아래의 작은 요소 예외는 그 문단을 따른다. 표에 없는 값을 만나면 코드를 고치기 전에 표부터 고친다.

### 토큰 이름

| 옛 이름(값)                                                                                      | 새 이름                                                                       | 비고                                                                                                                                                      |
| ------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--gestalt-radius-badge` (4px)                                                                   | `--gestalt-radius-pill`, 인라인 코드와 구절 표시는 `--gestalt-radius-tab`     | 배지, 칩, 용어 표식은 알약 모양. 여러 줄로 갈라지는 인라인 코드와 구절 표시는 알약이 맞지 않아 PR6에서 tab으로 정했다(explain-view `render.ts`의 두 자리) |
| `--gestalt-radius-sm` (4px)                                                                      | `--gestalt-radius-tab`                                                        | kbd 같은 작은 표식. 배지 역할이면 pill                                                                                                                    |
| `--gestalt-radius-md` (6px), `--gestalt-radius-control`                                          | `--gestalt-radius-input`                                                      | 입력칸, 보조 버튼, 선택 상자. 주 버튼은 pill, 탭과 토글 묶음 안 버튼은 tab                                                                                |
| `--gestalt-radius-lg` (12px), 옛 `--gestalt-radius-card` (12px)                                  | `--gestalt-radius-panel`                                                      | 패널, 목록 행, 팝오버. 대화상자는 dialog, 누르는 큰 카드는 새 card(20px)                                                                                  |
| `--gestalt-radius-full` (999px)                                                                  | `--gestalt-radius-pill`                                                       | 값 같음                                                                                                                                                   |
| `--gestalt-radius-pill`                                                                          | 그대로                                                                        | 값이 같아 이름을 유지                                                                                                                                     |
| `--gestalt-radius-tile` (20px)                                                                   | `--gestalt-radius-card` (20px)                                                | PR1부터 PR5까지 쓴 임시 이름. 옛 card(12px)를 지운 PR6에서 바꿨다                                                                                         |
| `--gestalt-weight-regular` (400)                                                                 | 그대로                                                                        | 값이 같아 이름을 유지                                                                                                                                     |
| `--gestalt-weight-medium` (510)                                                                  | `--gestalt-weight-semibold` (600)                                             |                                                                                                                                                           |
| `--gestalt-weight-strong` (590)                                                                  | `--gestalt-weight-bold` (650)                                                 |                                                                                                                                                           |
| `--gestalt-font-size-11`                                                                         | `--gestalt-type-eyebrow-size`(대문자 라벨) 또는 `--gestalt-type-caption-size` |                                                                                                                                                           |
| `--gestalt-font-size-12`, `--gestalt-text-caption`                                               | `--gestalt-type-caption-size`                                                 |                                                                                                                                                           |
| `--gestalt-font-size-13`, `-14`, `-16`, `--gestalt-text-body`                                    | `--gestalt-type-body-size`                                                    | 줄 높이는 `--gestalt-type-body-line`                                                                                                                      |
| `--gestalt-font-size-20`, `-24`, `--gestalt-text-title`                                          | `--gestalt-type-title-size`                                                   | line, tracking도 title 단계                                                                                                                               |
| `--gestalt-font-size-28`, `--gestalt-text-headline`                                              | `--gestalt-type-headline-size`                                                |                                                                                                                                                           |
| `--gestalt-font-size-40`, `--gestalt-text-display`                                               | `--gestalt-type-display-size`                                                 |                                                                                                                                                           |
| `--gestalt-tracking-display`                                                                     | `--gestalt-type-display-tracking`                                             |                                                                                                                                                           |
| `--gestalt-tracking-title`                                                                       | `--gestalt-type-title-tracking`                                               |                                                                                                                                                           |
| `--gestalt-tracking-body`                                                                        | 지움(자간 0)                                                                  | 새 body 단계에는 자간이 없다                                                                                                                              |
| `--gestalt-font-serif` (제목에 쓴 자리)                                                          | `--gestalt-font-heading`                                                      | serif 토큰은 남긴다                                                                                                                                       |
| `--gestalt-shadow-overlay`, `--gestalt-popover-shadow`                                           | `--gestalt-shadow-raised`                                                     | 팝오버, 메뉴                                                                                                                                              |
| `--gestalt-shadow-edge`                                                                          | `--gestalt-ring`                                                              | 안쪽 선에서 바깥 링으로 바뀐다                                                                                                                            |
| `--gestalt-shadow-active`                                                                        | `--gestalt-shadow-tab-active`                                                 | 눌린 토글, 활성 탭                                                                                                                                        |
| `--gestalt-motion-fast` (160ms)                                                                  | `--gestalt-duration-color`                                                    | 색, 테두리 바뀜                                                                                                                                           |
| `--gestalt-motion-base` (280ms)                                                                  | `--gestalt-duration-base`                                                     |                                                                                                                                                           |
| `--gestalt-motion-slow` (800ms)                                                                  | `--gestalt-duration-fade-up`                                                  |                                                                                                                                                           |
| `--gestalt-ease-enter`, `--gestalt-ease-move`                                                    | `--gestalt-ease-base`                                                         |                                                                                                                                                           |
| `--gestalt-motion-stagger` (80ms), `--gestalt-motion-activity` (1200ms), `--gestalt-ease-linear` | 그대로                                                                        | 순서 지연과 반복 회전이라 새 모션 단계에 대응하는 자리가 없다                                                                                             |

### MotionId 전환

PR6에서 MotionId 일곱 개가 가리키는 값을 새 모션 단계로 바꿨다. `PR6 전` 칸의 `motion-fast`, `motion-base`, `motion-slow`, `ease-enter`, `ease-move`는 같은 PR에서 지웠다. peer의 `.ev.fresh`와 공용 `.vs-ev.is-new`는 PR6 전부터 fade-up과 ease-base를 써서 바뀐 것이 없다.

| MotionId          | PR6 전                                              | 지금                                                       |
| ----------------- | --------------------------------------------------- | ---------------------------------------------------------- |
| `motion-enter`    | `motion-base` 280ms, `ease-enter`, `motion-stagger` | `duration-fade-up` 400ms, `ease-base`, stagger 그대로      |
| `motion-reveal`   | `motion-base` 280ms, `ease-enter`                   | `duration-view-in` 200ms, `ease-view-in`                   |
| `motion-emphasis` | `motion-fast` 160ms, `ease-move`                    | `duration-color` 150ms, `ease-color`                       |
| `motion-data`     | `motion-slow` 800ms, `ease-move`                    | `duration-fade-up` 400ms, `ease-base`                      |
| `motion-navigate` | `motion-base` 280ms, `ease-move`                    | `duration-base` 200ms, `ease-base`                         |
| `motion-live`     | `motion-slow` 800ms, `ease-move`                    | `duration-fade-up` 400ms, `ease-base`                      |
| `motion-activity` | `motion-activity` 1200ms, `ease-linear`             | 그대로                                                     |
| `motion-ambient`  | 없음                                                | `motion-ambient` 3200ms, `ease-linear`(iso-scene에서 추가) |

### 직접 적은 값

토큰 없이 값을 직접 적은 자리는 아래 구간으로 새 토큰을 고른다. 모서리는 높이의 절반으로 알약 모양을 낸 자리인지 먼저 본다. 그런 자리는 아래 px 구간보다 앞서 pill로 간다.

| 종류      | 값                                                                                                                                                                                 | 새 토큰                                                                                                                                              |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| 글자 크기 | 12px 이하                                                                                                                                                                          | caption (대문자 라벨이면 eyebrow)                                                                                                                    |
| 글자 크기 | 13~16px                                                                                                                                                                            | body                                                                                                                                                 |
| 글자 크기 | 17~24px                                                                                                                                                                            | title                                                                                                                                                |
| 글자 크기 | 26~36px                                                                                                                                                                            | headline                                                                                                                                             |
| 글자 크기 | 40px 이상                                                                                                                                                                          | display                                                                                                                                              |
| 글자 크기 | `clamp()` 양 끝                                                                                                                                                                    | 양 끝 각각 위 구간 토큰, vw 그대로, 자간은 큰 쪽                                                                                                     |
| 글자 크기 | 코드가 그 글자의 폭을 재는 상수와 CSS 글자 크기가 같은 SVG 도식 글자(`digest/svg.ts`의 `FONT` 13, `ROOT_FONT` 14, `STAT_FONT` 40과 `digest/svg-extended.ts`의 `GRID_NOTE_FONT` 11) | 새 토큰 없음. 그대로 두고 래칫에 남긴다 (CSS만 키우면 글자가 상자를 넘친다). 재는 상수보다 작게 그리는 글자는 줄여도 안 넘치니 12px 이하 행을 따른다 |
| 굵기      | 450 이하                                                                                                                                                                           | `--gestalt-weight-regular`                                                                                                                           |
| 굵기      | 500~600                                                                                                                                                                            | semibold                                                                                                                                             |
| 굵기      | 610~700                                                                                                                                                                            | bold                                                                                                                                                 |
| 굵기      | 750 이상                                                                                                                                                                           | heavy                                                                                                                                                |
| 모서리    | 3px 이하(막대, 밑줄)                                                                                                                                                               | pill                                                                                                                                                 |
| 모서리    | 3px 이하 중 막대나 밑줄이 아닌 자리(체크박스, 작은 색 칸, 종이 모서리, 원본 위 강조 상자, 작은 페이지 번호 라벨, 점선 외곽선을 두른 글자)                                          | 새 토큰 없음. 그대로 두고 래칫에 남긴다 (pill로 바꾸면 사각형이 원이나 알약 모양이 된다)                                                             |
| 모서리    | 3px 이하, 인라인 code                                                                                                                                                              | tab (4~6px 줄의 작은 표식과 모양을 맞춘다)                                                                                                           |
| 모서리    | 16px 안팎 정사각 체크박스의 4px                                                                                                                                                    | 새 토큰 없음. 그대로 두고 래칫에 남긴다 (tab 8px면 원이 된다)                                                                                        |
| 모서리    | 4~6px                                                                                                                                                                              | 역할로 나눈다. 배지는 pill, 컨트롤은 input, 작은 표식은 tab, 접는 상자와 안내 상자, 목록 칸 같은 작은 상자는 input                                   |
| 모서리    | 7px, 9px                                                                                                                                                                           | 4~6px처럼 역할로 나눈다                                                                                                                              |
| 모서리    | 높이의 절반(18px에 9px, 22px에 11px, 10px에 5px, 16px에 8px, 28px에 14px)으로 알약 모양을 낸 자리                                                                                  | pill (모양이 같다)                                                                                                                                   |
| 모서리    | 8px                                                                                                                                                                                | tab                                                                                                                                                  |
| 모서리    | 10px                                                                                                                                                                               | input                                                                                                                                                |
| 모서리    | 12px                                                                                                                                                                               | panel (대화상자는 dialog)                                                                                                                            |
| 모서리    | 14px                                                                                                                                                                               | prompt-card                                                                                                                                          |
| 모서리    | 16~20px                                                                                                                                                                            | card (표 아래 선행 조건 참고)                                                                                                                        |
| 모서리    | 22px 이상                                                                                                                                                                          | map                                                                                                                                                  |
| 모서리    | 50%                                                                                                                                                                                | 그대로 (원, 래칫이 안 센다)                                                                                                                          |
| 모서리    | 한쪽만 둥근 조합(`12px 12px 0 0`). 20px 안팎 꼬리표의 `3px 3px 0 0`은 pill이면 반원이 된다                                                                                         | 모서리마다 위 구간. 꼬리표는 그대로 두고 래칫에                                                                                                      |
| 그림자    | `0 0 0 1px` 선 색, `inset 0 0 0 1px` 선 색                                                                                                                                         | `--gestalt-ring`                                                                                                                                     |
| 그림자    | 활성 탭, 눌린 토글의 `inset 0 0 0 1px` 선 색                                                                                                                                       | `--gestalt-shadow-tab-active` (선 색 행보다 역할을 먼저 본다)                                                                                        |
| 그림자    | 흐림 16px 미만, 떠 있는 카드                                                                                                                                                       | card                                                                                                                                                 |
| 그림자    | 흐림 16px 이상, 팝오버, 마우스를 올리면 뜨는 카드                                                                                                                                  | raised                                                                                                                                               |
| 그림자    | 대화상자                                                                                                                                                                           | panel                                                                                                                                                |
| 그림자    | 강조색 고리(`0 0 0 3px` accent), 안쪽 강조 막대(`inset 3px 0 0` accent), currentColor 고리                                                                                         | 새 토큰 없음. 그대로 두고 래칫에 남긴다                                                                                                              |
| 그림자    | 점 둘레를 배경색으로 띄우는 고리(`0 0 0 3px` 카드색)                                                                                                                               | 새 토큰 없음. 그대로 두고 래칫에 남긴다                                                                                                              |
| 그림자    | 아래쪽 선만 긋는 `0 1px 0` 선 색(붙박이 머리의 구분선). 링은 네 변을 다 그려서 맞지 않는다                                                                                         | 새 토큰 없음. 그대로 두고 래칫에 남긴다                                                                                                              |
| 모션 시간 | 130ms 이하                                                                                                                                                                         | press                                                                                                                                                |
| 모션 시간 | 131~180ms                                                                                                                                                                          | color                                                                                                                                                |
| 모션 시간 | 181~260ms                                                                                                                                                                          | base                                                                                                                                                 |
| 모션 시간 | 261~360ms                                                                                                                                                                          | guide                                                                                                                                                |
| 모션 시간 | 361~600ms                                                                                                                                                                          | fade-up (튀는 등장은 pop)                                                                                                                            |
| 모션 시간 | 601ms 이상, 한 번 도는 강조나 진입                                                                                                                                                 | fade-up                                                                                                                                              |
| 모션 시간 | 601ms 이상이면서 정해진 횟수만 반복(무한 아님)                                                                                                                                     | 새 토큰 없음. 그대로 두고 래칫에 남긴다                                                                                                              |
| 모션 시간 | 숨길 때 늦추는 `visibility 0s linear 0.2s`. visibility는 끝에서만 바뀌어 동작이 같다                                                                                               | `visibility` 뒤에 같은 단계 시간만 적는다                                                                                                            |
| 모션 시간 | 무한 반복                                                                                                                                                                          | `--gestalt-motion-activity`                                                                                                                          |
| 모션 시간 | 차례로 나타나는 순서 지연(`calc(var(--i) * 70ms)` 같은 자리). 시간 구간표를 따르지 않는다                                                                                          | `--gestalt-motion-stagger`                                                                                                                           |

card 행에는 선행 조건이 있다. 지금은 `LEGACY_TOKEN` 목록에 옛 card 이름이 남아 있어서 새 `--gestalt-radius-card`(20px)를 쓰면 `verify:design-hardcode`가 legacy-token으로 세어 실패한다. 이 목록을 먼저 정리해야 card로 옮길 수 있다([세는 것](#세는-것) 참고).

글자를 담지 않은 작은 요소는 표가 고른 토큰의 반지름이 짧은 변의 절반 이상이면 원이나 알약이 된다. 색 견본과 범례 견본, 로고 바탕판, 아이콘 버튼이 여기에 들고 정사각이 아닌 직사각형도 같다. 이런 자리는 원래 값이 3px 이하이든 4~6px이든 표를 따르지 않고 원래 값 그대로 두며 래칫에 남긴다. 16px 키 카드 로고의 4px는 4~6px 행대로 옮기면 tab 8px이 되어 원이 되므로 그대로 둔다. 20px 아이콘 버튼의 5px도 input 10px이 되면 원이 되므로 마찬가지다. 높이 14px 범례 견본의 4px도 tab 8px이 되면 알약이 되므로 그대로 둔다. 글자를 담은 배지와 표식은 알약이 되어도 이 예외가 아니라 위의 4~6px 행을 따른다. 원래부터 변의 절반으로 원을 낸 자리는 이 예외가 아니라 위의 "높이의 절반" 행을 따라 pill로 옮긴다.

캔버스 안 글자 크기는 이 표로 옮기지 않는다. 레이아웃이 글자 폭을 상수로 두고 카드와 칩 너비를 계산하는 자리라 글자 크기만 바꾸면 너비가 어긋난다. 후속 작업에서 상수와 함께 옮기고 그때까지는 래칫에 남긴다.

## 화면 확인

화면이 바뀌는 PR마다 대상 화면을 수정 전후로 찍어 PR 본문에 붙인다. 절차는 `plugin/skills/_shared/before-screenshot.md`를 따른다. 이미지는 레포에 커밋하지 않는다.

### 찍는 조건

- 뷰포트 1280×800, headless Chrome
- 어두운 테마 charcoal과 밝은 테마 paper 두 벌, 강조색 cyan
- `Date` 고정, 테스트 fixture 데이터
- 테마는 localStorage 키 `gestalt-digest-color`, `gestalt-visual-docs-color`, `gestalt-presentation-color`에 `{background, accent}`를 넣고 `<html data-theme>`을 `dark`나 `light`로 둔다.
- 굵기 650과 750은 기기 글꼴에 따라 다르게 그려지므로([굵기](#굵기)) 전후를 같은 기기에서 찍는다.

### 대상 화면

파일 칸은 fixture가 있으면 fixture, 없으면 렌더 함수가 있는 파일이다.

| 화면         | 렌더 함수                                             | 파일                                                              |
| ------------ | ----------------------------------------------------- | ----------------------------------------------------------------- |
| docs-site    | `buildDocsSite()`                                     | `packages/viewer/src/visual-system/docs-site.ts`                  |
| digest       | `renderDigestHtml(sampleDigest, sampleTranscript)`    | `packages/viewer/tests/unit/digest/fixture.ts`                    |
| lens         | `renderDigestHtml(lensDigest, lensTranscript)`        | `packages/viewer/tests/unit/lens/fixture.ts`                      |
| research     | `renderResearchHtml(parseResearch(sampleResearch()))` | `packages/viewer/tests/unit/research/fixture.ts`                  |
| explain-view | `renderExplainView(INPUT)`                            | `packages/viewer/tests/unit/explain-view/fixtures.ts`             |
| blick        | `renderBlickPage(buildBlickList(...))`                | `packages/viewer/tests/unit/blick/fixtures.ts`                    |
| architecture | `renderArchitectureHtml(infraIr)`                     | `packages/viewer/tests/fixtures/architecture-categories/infra.ts` |
| graph-viz    | `generateVisualizationHtml(...)`                      | 노드와 엣지 몇 개                                                 |
| peer         | `renderViewerHtml()`                                  | `packages/peer/src/peer/viewer-html.ts`                           |
| local-pr     | `generatePrListHtml([])`                              | `packages/local-pr/src/local-pr-web/html-generator.ts`            |
| conductor    | `renderBrowseSnapshot()`                              | `packages/conductor/src/conductor-web/html.ts`                    |

### PR별 대상

| PR  | 대상                                         | 기대                                                                                                                                                                                                                                                   |
| --- | -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| PR1 | 11개 전부                                    | docs-site 토큰 페이지만 새 토큰 행이 늘고 나머지는 전후가 픽셀까지 같다                                                                                                                                                                                |
| PR2 | 11개 전부                                    | 공용 CSS(`theme/css.ts`)를 모든 화면이 읽는다                                                                                                                                                                                                          |
| PR3 | digest, lens, research                       |                                                                                                                                                                                                                                                        |
| PR4 | architecture, docs-site, blick, explain-view |                                                                                                                                                                                                                                                        |
| PR5 | graph-viz, peer, local-pr, conductor         |                                                                                                                                                                                                                                                        |
| PR6 | 11개 전부                                    | 끝났다. explain-view 인라인 코드와 구절 표시 모서리가 4px에서 8px로, 문서 사이트 사이드 내비 모서리가 8px에서 10px로 바뀌었다. docs-site 토큰 페이지는 옛 토큰 묶음이 빠지고 새 묶음만 남는다. 나머지 화면은 이름만 바뀌어 전후가 픽셀까지 같아야 한다 |

## 하드코딩 증가 차단

`verify:design-hardcode`(`scripts/verify-design-hardcode.ts`)는 토큰 없이 직접 적은 값을 파일별로 세어 기록 `scripts/design-hardcode-ratchet.json`과 대조한다. 기록은 내려가기만 하는 래칫이다. gate의 build 단계 postbuild가 `verify:design-tokens` 뒤에 돌린다.

### 세는 것

`packages/*/src`와 `src`의 `.ts` 파일에서 여섯 종류를 센다. `var(...)`를 걷어 낸 뒤 판정한다.

| 종류           | 세는 값                                                                                                                                                                                                                       |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `font-size`    | px로 적은 `font-size`, `font` 줄임 속성, SVG `font-size` 속성                                                                                                                                                                 |
| `font-weight`  | 숫자로 적은 굵기                                                                                                                                                                                                              |
| `radius`       | px로 적은 모서리                                                                                                                                                                                                              |
| `shadow`       | 토큰과 `none`, `inset` 같은 낱말만 남지 않는 `box-shadow`                                                                                                                                                                     |
| `motion`       | 시간을 적은 `transition`, `animation`                                                                                                                                                                                         |
| `legacy-token` | PR6에서 지운 옛 토큰 이름 참조. 지금은 0이고 다시 나타나면 센다. 옛 card(12px)와 이름이 같은 새 `--gestalt-radius-card`(20px)도 지금은 여기서 세진다. 지운 `--gestalt-popover-shadow`는 목록에 없어 다시 나타나도 세지 않는다 |

템플릿 문자열 보간 바로 뒤에 단위를 붙인 값(`font-size:${size}px`, `transition: opacity ${ms}ms`)도 숫자를 직접 적은 것과 같게 센다. 보간 안에 단위까지 적은 리터럴(`font-size: ${big ? '15px' : '13px'}`)도 센다. 단위는 대소문자를 가리지 않아 `13PX`도 센다. 값은 선언 끝(`;`, `}`)이나 문자열을 닫는 따옴표에서 끊고 줄바꿈에서는 끊지 않는다. `transition:` 뒤에서 줄을 바꾸고 다음 줄에 `200ms`를 적어도 선언 끝까지 한 값으로 본다. 보간도 줄을 넘겨 적으면(`font-size:${\n big ? a : b\n}px`) 여는 `${`부터 닫는 `}`까지 한 덩어리로 읽는다. 보간 안의 중괄호는 한 단계(`${fn({a:1})}px`, `${f({x:1}) ? '8px' : '4px'}`)까지 짝을 맞춰 읽는다.

기록은 파일 경로마다 종류별 개수를 적는다. 0인 종류는 적지 않는다.

`legacy-token`을 세는 정규식(`scripts/verify-design-hardcode.ts`의 `LEGACY_TOKEN`)은 지운 이름 목록을 그대로 들고 있다. 이 목록에 옛 `radius-card`(12px)가 들어 있어서 PR6에서 이름을 바꾼 새 `--gestalt-radius-card`(20px)와 겹친다. 지금은 새 card를 쓰는 소스가 없어 문제가 없지만 누가 `var(--gestalt-radius-card)`를 쓰면 legacy-token으로 세진다. 정리 방법은 후속에서 정한다. 그 전에 새 card를 쓰는 PR은 legacy-token이 늘어 실패하므로 그 PR보다 이 정리가 먼저다. 목록에는 PR6에서 지운 `--gestalt-popover-shadow`도 빠져 있어서 `skin.test.ts`의 정규식과 어긋나 있다.

### 세지 않는 것

- 토큰을 정의하는 파일 `theme/tokens.ts`, `theme/motion.ts`
- 커스텀 속성 선언(`--x: 12px`)
- em, rem, 퍼센트로 적은 크기
- 50% 모서리
- 보간만 있고 단위가 붙지 않은 값(`font-size:${size}`, `box-shadow:${shadow}`). 보간 안에 단위까지 적은 리터럴이 있으면 센다.
- 레포 밖을 가리키는 심링크. 레포 안을 가리키는 심링크는 센다.

알고 남긴 빈틈이 있다. 화면 안 커스텀 속성에 값을 직접 담아 `var()`로 쓰면 안 잡힌다. 지금은 `architecture/html-theme.ts`의 `--card-shadow: 0 0 0 transparent` 두 곳뿐이다. CSS 선언 꼴이 아닌 자리도 세지 않는다. 따옴표로 감싼 속성 키(`{ 'font-size': '13px' }`)와 camelCase 속성(`fontSize`), `style.setProperty('border-radius', '4px')`가 그렇다. 보간 안 중괄호가 두 단계 이상 겹치면(`${f({a:{b:1}})}px`) 보간을 한 덩어리로 읽지 못해 셈이 어긋날 수 있다. 보간 안 문자열에 `}`가 들어 있어도(`${x ? '}' : ''}px`) 같다. 두 경우 모두 지금은 보간 뒤 단위를 놓쳐 0건으로 센다. `tests/unit/scripts/verify-design-hardcode.test.ts`의 테스트 '알려진 한계: 보간 안 두 단계 중괄호와 문자열 속 }는 보간 뒤 단위를 놓친다'가 이 동작을 고정한다.

### 실패 조건

- 파일의 개수가 기록보다 많다. 메시지는 `<파일>: <종류> 개수가 N개로 기록(M개)보다 많다` 꼴이다.
- 파일의 개수가 기록보다 적은데 기록을 내리지 않았다. 메시지는 `<파일>: <종류> 개수가 N개로 줄었다` 꼴이다.
- 기록이 기준 ref의 기록보다 많다. 메시지는 `<파일>: <종류> 기록이 N개로 <ref> 기준(M개)보다 많다` 꼴이다. 같은 PR 안에서 기록을 같이 올려 검사를 넘기는 길을 막는다.

기준 비교는 파일별, 종류별로 한다. 기준 ref의 기록과 지금 기록 파일을 파일마다 종류마다 맞대어 하나라도 많으면 실패한다. 다른 파일에서 줄인 몫으로 늘어난 파일을 메우지 못하고 다른 종류가 줄어도 늘어난 종류를 메우지 못한다. 기준 기록에 없던 파일이 새로 생기면 그 파일의 기준은 0이다. 파일을 옮기거나 이름을 바꾸면 새 경로는 기준이 0이라 옛 경로의 개수를 이어받지 못한다. 옮기기만 하는 PR로 나눠도 같다. 하드코딩이 남은 파일을 옮기는 PR은 그 파일의 직접 값을 토큰으로 바꿔 개수를 0으로 만들어야 통과한다.

기준 ref는 PR CI에서 그 PR의 base 브랜치다. GitHub이 넣어 주는 `GITHUB_BASE_REF`를 `origin/<base>`로 쓴다. `GITHUB_BASE_REF`가 없거나 브랜치 이름으로 쓸 수 없는 값(`..`이 들어 있거나 `-`로 시작하는 값)이면 `origin/main`을 쓴다. CI는 main을 base로 둔 PR에만 돈다(`.github/workflows/ci.yml`의 `pull_request.branches`). 앞 PR 브랜치를 base로 쌓은 PR은 CI가 안 돌고 로컬 gate에는 `GITHUB_BASE_REF`가 없어 `origin/main`이 기준이다.

기준 ref에 기록 파일이 없으면 기준 비교는 건너뛴다. 이 검사를 들여오는 PR1이 그렇다. PR1이 main에 머지되기 전에 그 위에 쌓은 PR도 같다. 이때는 기록을 올려도 검사가 막지 못하므로 리뷰에서 `scripts/design-hardcode-ratchet.json` diff에 늘어난 숫자가 없는지 본다(아래 기록 내리기). 기준 ref 자체를 못 읽으면 그 브랜치만 `git fetch origin <브랜치>`로 한 번 받아 오고 그래도 못 읽으면 실패한다. 로컬에서 오프라인이라 실패했다면 네트워크가 되는 곳에서 `git fetch origin main`을 한 뒤 다시 돌린다. 경고만 남기고 넘어가는 길은 일부러 두지 않았다. 검사를 끄는 수단을 늘리지 않으려는 것이다. 같은 까닭으로 끄기 주석(`// verify-design-hardcode-disable` 같은 것)도 지원하지 않는다. 그런 주석을 적어도 그 자리를 그대로 센다.

git은 `-c core.fsmonitor=false -c core.hooksPath=/dev/null`로 부른다. 레포 설정에 걸린 훅이나 fsmonitor 명령이 검사 도중에 돌지 않게 하려는 것이다. 테스트는 이 보장을 기준 ref를 받아 오는(fetch) 경로에서 확인한다(`tests/unit/scripts/verify-design-hardcode.test.ts`의 "기준 ref를 받아 올 때 레포 설정의 fsmonitor와 훅을 돌리지 않는다").

### 기록 내리기

사용처를 옮긴 뒤 기록을 다시 뽑는다.

```bash
pnpm tsx scripts/verify-design-hardcode.ts --print > scripts/design-hardcode-ratchet.json
```

실패 메시지가 알려 주는 숫자로 고쳐도 된다. 다시 뽑은 diff에는 줄어든 숫자만 있어야 한다. 늘어난 줄이 보이면 기록을 올리지 말고 코드를 토큰으로 바꾼다. PR1 시점 합계와 파일별 숫자, PR6 뒤 남은 숫자는 [`design-system-inventory.md`](./design-system-inventory.md)에 있다. 그 뒤로 바뀐 숫자는 `--print`로 본다.
