# 디자인 시스템 ui 조각의 약속

`packages/design-system/src/ui`의 조각(대화상자, 팝오버, 접기, 토글 묶음 등)은 세 층으로 나뉜다. 층끼리는 클래스 이름이 아니라 data 속성과 ARIA 속성으로 이어진다. 이 문서의 표가 그 약속이고 `packages/design-system/tests/unit/ui/contract.test.ts`가 표를 읽어 코드와 대조한다. 값을 바꾸려면 표와 `ui/contract.ts`를 같이 고친다.

## 층

| 층          | 파일                                      | 하는 일                                                                | 읽는 것                    |
| ----------- | ----------------------------------------- | ---------------------------------------------------------------------- | -------------------------- |
| 구조와 동작 | `ui/html.ts`, `ui/script.ts`, 화면 마크업 | 요소를 만들고 data 속성과 ARIA 속성을 찍는다. 스크립트는 상태만 바꾼다 | 이 문서의 약속             |
| 모양        | `ui/css.ts`                               | `[data-scope="dialog"][data-part="content"]` 꼴 선택자로만 꾸민다      | data 속성, ARIA 속성, 토큰 |
| 토큰        | `theme/`                                  | 색과 간격, 글자 같은 값을 CSS 변수로 낸다                              | 없음                       |

- 스크립트(`DIALOG_JS`, `POPOVER_JS`, `AGO_JS`)는 클래스를 읽지 않는다. `.ui-` 선택자와 `classList`, `className`을 쓰지 않고 data 속성과 ARIA 속성으로 요소를 찾는다.
- 열림 상태는 브라우저 기본 기능이 들고 있다. `dialog[open]`과 `details[open]`이 바뀌면 스크립트가 같은 요소의 `data-state`를 `open`이나 `closed`로 맞춘다. 눌림 상태도 `aria-pressed`가 기준이고 `data-state`는 거기 맞춰 `on`이나 `off`가 된다.
- 기능 그룹 화면은 조각에 자기 클래스(`trail-pill`, `zoom-close` 등)를 더 붙여 위치나 크기를 고친다. 이 클래스는 약속 밖이라 스크립트와 `ui/css.ts`가 읽지 않는다.
- `ui/css.ts`는 scope를 `:where()`에 넣어 `:where([data-scope="dialog"])[data-part="content"]` 꼴로 쓴다. 우선순위가 클래스 하나와 같아서 기능 그룹이 자기 클래스 하나로 조각 규칙을 덮던 자리가 그대로 이긴다. 기능 그룹 CSS가 조각을 고를 때도 `.trail-cam [data-scope="button"]`처럼 자기 클래스 하나에 data 속성 하나를 붙인다.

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

예전에는 층 사이를 `.ui-button`, `.ui-dialog` 같은 클래스로 이었다. 지금 `ui/css.ts`와 스크립트는 클래스를 읽지 않는다. 다른 패키지 테스트가 클래스로 요소를 찾는 자리 세 곳만 표식으로 남겼다.

| 파일                                              | 클래스       | 남긴 까닭                                           |
| ------------------------------------------------- | ------------ | --------------------------------------------------- |
| `packages/design-system/src/theme/graph-theme.ts` | `ui-popover` | peer 뷰어 테스트가 테마 팝오버를 이 클래스로 찾는다 |
| `packages/viewer/src/digest/render-slides.ts`     | `ui-dialog`  | 대화상자 키보드 테스트가 이 클래스를 확인한다       |
| `packages/viewer/src/digest/viewer-js.ts`         | `ui-dialog`  | 위와 같다                                           |

그 테스트를 data 속성으로 옮기면 이 클래스도 지운다. 새 마크업에는 `.ui-*` 클래스를 달지 않는다.
