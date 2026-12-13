---
section: Fixed
---

- **정규식 언어 플러그인 다섯 개(java, kotlin, go, python, objc)가 선언을 놓치거나 잘못 잇던 자리를 고쳤어요.** 코드 그래프를 다시 빌드하면 해당 언어 파일의 노드와 엣지가 바뀔 수 있어요.
  - java는 `//` 줄과 `/* */` 구간 안에 주석 처리한 메서드를 더 이상 노드로 만들지 않아요.
  - kotlin은 `fun <T> name(` 꼴 함수를 잡고 `data class X(...) : Base(...)`처럼 주 생성자 뒤에 온 상위 타입도 INHERITS로 이어요. 점 없는 `import Foo`도 엣지로 남겨요.
  - go는 `alias "path"`, `_ "path"`, `. "path"`처럼 별칭이 붙은 import와 들여쓴 `func` 선언을 잡아요.
  - python은 중첩 클래스를 파일 대신 바깥 클래스 아래에 두고 클래스 안 메서드는 들여쓰기 칸 수와 상관없이 잡아요. 함수 안에 든 함수는 전처럼 건너뛰어요.
  - objc는 `@interface`와 `@implementation`에 같이 나온 메서드를 노드 하나로 남겨요.
