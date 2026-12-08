### 온보딩 투어가 맞는 자리

"이 레포 처음 온 사람한테 어디부터 보라고 할지 정리해줘"처럼 새로 합류한 개발자가 코드를 읽는 순서를 원할 때 쓴다. 화면에서 DB까지 근거로 잇는 그림이 필요하면 screen-chain이고 이 절이 아니다. 투어는 IR을 세션이 쓰지 않는다. 고를 파일과 링 값, hot spot은 코드 그래프가 정하고 세션은 설명만 붙인다. Step 0~7을 타지 않는다.

### 순서

1. **코드 그래프가 있는지 본다.** `ges_code_graph`의 `db_exists`가 false면 [build-graph](../../build-graph/SKILL.md)로 먼저 빌드한다. tour 액션은 그래프가 없으면 `MISSING_GRAPH`로 끝난다.

2. **설명 없이 `tour`를 부른다.**

   ```json
   { "action": "tour" }
   ```

   - 진입점은 `package.json`의 `main`과 `bin`, 그다음 `src/index.ts`, `main.py`, `server.js`, `main.go` 같은 이름 규칙으로 찾는다. 사용자가 진입점을 말했거나 응답 `summary.entrySource`가 `none`이면 `entryFiles`에 레포 기준 경로를 넣어 다시 부른다.
   - 읽는 사람을 말했으면 `reader`에 넣는다(`junior`, `peer` 등). 구조 그림 상자에서 쉬운 이름과 기술 용어 중 어느 쪽을 크게 보일지가 바뀐다.
   - 이 호출로 `.gestalt/architecture/tour.html`이 이미 나온다. 개요, 구조, 도구, hot spot, 파일 다섯 섹션이 설명 없이 숫자와 코드로 채워진다.

3. **응답 `describe`를 보고 파일을 연다.** `describe.stops`의 경로를 순서대로 읽고 `describe.sketch`의 상자가 실제로 무엇을 하는지 확인한다. `facts`는 코드 그래프가 판정한 문장이라 고치지 않는다.

4. **설명을 붙여 다시 부른다.**

   ```json
   {
     "action": "tour",
     "tourDescriptions": {
       "overview": "주문을 받아 결제하고 DB에 쓰는 서버예요.",
       "stops": { "src/server.ts": "요청을 받아 라우터로 넘겨요." },
       "sketch": { "layer:server": "주문 API를 받아요." },
       "scenarios": [
         {
           "title": "주문 한 건이 지나가는 길",
           "question": "주문 버튼을 누르면 어디를 거치나요?",
           "steps": [
             { "from": "you", "to": "layer:ui", "label": "주문 버튼을 누른다" },
             { "from": "layer:ui", "to": "layer:server", "label": "주문 API를 부른다" }
           ]
         }
       ]
     }
   }
   ```

   - 모든 칸이 선택이다. 모르는 경로나 상자 id는 버리고 `UNKNOWN_STOP`, `UNKNOWN_SKETCH_NODE` 경고로 돌아온다. 경고가 오면 `describe`에 있는 값으로 고쳐 다시 부른다.
   - 시나리오 단계의 `from`과 `to`는 구조 그림 상자 id다. 그림에 선이 없는 단계는 점선으로 그려진다. 선을 지어내지 않는다.
   - 다시 부를 때마다 설명 전체를 새로 넘긴다. 앞 호출의 설명은 저장하지 않는다.

5. **보고한다.** `htmlPath`를 열어 보여주고 고른 파일 수와 진입점을 어떻게 찾았는지(`entrySource`), 바뀐 파일 수(`changedStops`)를 한 줄씩 말한다. `SECRET_MASKED` 경고가 있으면 어느 파일인지 알린다. 값은 말하지 않는다.

### 페이지 글

설명은 [Step 6 페이지 글](../SKILL.md#페이지-글) 규칙을 따른다. 사용자 프롬프트의 언어로, 한국어면 해요체로 쓴다. 파일 설명은 그 파일이 하는 일을 한두 문장으로 쓰고 코드에 없는 의도나 계획은 적지 않는다.

### 하지 않는 것

투어 HTML 하나로 끝낸다. 3D 코드 도시, 알고리즘 비교, 질문창, 로딩 화면 같은 화면은 만들지 않는다. 새 스킬을 만들지 않고 이 스킬 안에서 돈다.
