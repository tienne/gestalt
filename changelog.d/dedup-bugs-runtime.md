---
section: Fixed
---

- **KB 문서에 파일에 든 선언 목록이 안 나오고 앞 20줄만 나오던 문제를 고쳤어요.** `ges_generate_kb`가 파일 경로를 함수 id처럼 조회해서 결과가 늘 비어 있었어요. 이제 파일 노드에서 CONTAINS를 따라 닿는 함수, 클래스, 타입을 `### Functions` 같은 절로 적어요. Java와 Objective-C처럼 메서드를 클래스 밑에 붙이는 언어도 메서드까지 나와요. `CodeGraphEngine.fileDeclarations`가 새로 생겼어요. TS 인터페이스와 타입 별칭은 파일에 CONTAINS로 안 붙어 있어서 이번에 이었어요. 이미 만든 그래프는 다음 빌드나 KB 생성 때 한 번 전부 다시 파싱해요.
- **로컬 임베딩을 동시에 부르면 모델을 두 번 받던 문제를 고쳤어요.** `LocalEmbeddingProvider`가 로딩 중인 Promise를 들고 있다가 같이 기다리게 했고 로딩이 실패하면 다음 호출에서 다시 받아요.
- **explain-view에서만 저장된 테마가 안 먹던 문제를 고쳤어요.** 다른 화면처럼 head에 테마 부트 스크립트를 싣고 CSP `script-src`에 그 해시를 더했어요.
