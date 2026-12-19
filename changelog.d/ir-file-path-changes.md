---
section: Changed
---

- **MCP 도구들이 IR JSON을 같은 로더로 읽으면서 0.197.0부터 달라졌는데 그때 안 적은 응답이 있어요.** 이번에 바꾼 코드는 없고 지금 동작을 테스트로 고정했어요.
  - prd의 `viewPath`와 research의 `irPath`에 절대 경로를 주면 `..`나 `//`, 끝의 `/`를 글자로 정리한 뒤에 읽어요. 예전에는 받은 그대로 열었어요. 상대 경로와 이미 정리된 절대 경로는 전과 같아요.
    - 있는 파일 뒤에 `/`를 붙이면 `VIEW_NOT_FOUND`, `IR_NOT_FOUND`로 끝나지 않고 그 파일을 읽어요.
    - 심볼릭 링크 폴더 뒤에 `..`가 오면 링크가 가리키는 쪽이 아니라 글자로 푼 경로에서 찾아요. 거기에 파일이 없으면 `VIEW_NOT_FOUND`, `IR_NOT_FOUND`예요.
    - 읽기 권한이 없는 파일은 전처럼 `VIEW_NOT_JSON`, `IR_NOT_JSON`이지만 문구의 경로가 정리된 꼴로 나와요.
  - architecture의 `irPath`가 없는 파일이거나 자기를 가리키는 링크, 중간에 파일이 낀 경로, 실행 권한 없는 폴더 안의 파일이면 `IR_READ_ERROR` 문구의 원인이 `open` 오류에서 `stat` 오류로 바뀌어요(`ENOENT: no such file or directory, stat '…'`). 코드는 전과 같은 `IR_READ_ERROR`예요. 0.197.0 항목에는 없는 파일만 적었어요.
  - 이름 있는 파이프(FIFO)처럼 일반 파일이 아닌 경로는 폴더와 똑같이 읽지 않고 끝나요. 예전에는 파이프 내용을 읽어서 검증했어요. architecture irPath는 `IR_READ_ERROR`, architecture tour의 `tour.data.json`은 `INVALID_INPUT`, research slug 저장본은 `IR_NOT_FOUND`예요. prd와 onboarding, research의 irPath는 예전에도 파이프를 읽지 않았어요.
