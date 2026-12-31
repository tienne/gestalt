---
section: Fixed
---

- **설치가 중간에 끊긴 npx 캐시를 CLI 런처가 스스로 치우고 다시 받아요.** 그동안은 캐시 폴더에 `node_modules`만 남고 `package.json`이 없으면 npm이 설치가 끝난 줄 알고 건너뛰어서 런처가 몇 번을 돌려도 `could not resolve`로 실패했고 컨덕터 패널도 오류로 떴어요.
  - 다른 npm이 잠금을 잡고 있거나 바뀐 지 3분이 안 된 폴더는 설치 중일 수 있어서 안 건드려요.
