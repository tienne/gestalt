---
section: Fixed
---

- **명령이 수십만 개 든 파일이 레포에 있어도 명령 판정이 멈추지 않아요.** 셸 스크립트나 문서, 소스에서 모은 명령을 `push(...)`로 펼쳐서 1MB가 안 되는 파일에서도 `RangeError`가 났어요. 이제 하나씩 넣어요.
  - 같은 실수가 비밀 값을 가리는 코드와 명령을 거절하는 코드에도 있었어요. 이제 `packages/core/src/utils`와 `packages/engine/src/execute/command-trust`에서 `push(...배열)`을 쓰면 `pnpm lint`가 실패해요. 다만 `gestalt.json` 명령을 읽는 파일은 이 검사에서 뺐어요. 이 파일에서 펼치는 배열은 길어야 128개예요.
