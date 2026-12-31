# Architecture View

코드와 맥락 소스에서 찾은 근거로 아키텍처 그림을 그린다. 그림에 그은 실선은 전부 "코드나 스펙에서 확인했다"는 주장이다. 근거를 못 찾은 연결은 점선이나 미해결 질문으로 남는다. 빈칸이 많은 그림이 틀린 그림보다 낫다는 게 출발점이다.

뷰는 둘이다.

| 뷰             | 흐름                                                                |
| -------------- | ------------------------------------------------------------------- |
| `screen-chain` | 화면 → 백엔드 엔드포인트 → 백엔드 앱 모듈 → 외부 서비스와 DB 테이블 |
| `deploy-path`  | 배포 단위별 트리거 → 빌드 → 산출물 → 배포 대상                      |

`/architecture` 스킬이 이 흐름을 드라이빙하고 `ges_architecture` MCP 도구가 검증과 렌더를 맡는다. 스킬 절차는 [`plugin/skills/architecture/SKILL.md`](../plugin/skills/architecture/SKILL.md)에 있다.

웹 제품 말고 다른 대상도 그린다. 네트워크와 실행 환경, 데이터 파이프라인, 조직과 업무 시스템은 IR에 [어휘 팩](./architecture-view/ir.md#어휘-팩)을 적어 그 분야의 kind로 그린다. "누가 무엇을 어떤 순서로 주고받나"처럼 질문 하나에 답하는 그림은 [질문별 그림](./architecture-view/flows.md#질문별-그림)으로 같은 뷰 안에 얹는다. 질문별 그림은 세 번째 뷰가 아니다. 뷰의 노드와 엣지를 가리켜 다시 그린 그림이라 같은 IR, 같은 HTML에 들어간다.

저장소: `.gestalt/architecture/` (뷰별 IR JSON과 HTML 두 개, 질문별 그림이 있으면 `views/` 아래 JSON)

---

주제별 문서는 `architecture-view/` 아래에 나눠 뒀다.

- [IR 구조와 어휘 팩](./architecture-view/ir.md): 누가 무엇을 하는지, IR 구조, 어휘 팩, 스택 카탈로그와 레이어 증거
- [코드 투어](./architecture-view/code-tour.md)
- [근거와 검증](./architecture-view/validation.md): 근거와 선 모양, 검증 규칙, 공개 범위와 shared 렌더, 결정적 렌더
- [드릴다운](./architecture-view/drilldown.md)
- [흐름과 질문별 그림](./architecture-view/flows.md): 도메인 흐름, 질문별 그림, 라이브 Ask, 그림 후보
- [저장과 그 밖](./architecture-view/storage.md): render stats, 저장 위치, 읽기 전용 도구 걸러내기, 글로벌 맥락 후보, 미해결 질문 루프, Skills

---

## `ges_architecture` MCP 툴

액션 목록, 공통 파라미터, 액션별 파라미터와 응답은 [MCP 툴 하위 문서](./architecture-view/mcp-tool.md)에 있다.
