import XCTest

/// 고른 칸에 글을 넣는다.
/// 입력한 글을 실행 로그와 테스트 결과 파일(.xcresult)에 남기지 않는다. XCUIElement.typeText는 둘 다에 그대로 적는다.
/// 그래서 XCTest가 안에서 쓰는 입력 이벤트를 만들어 보낸다. 공개되지 않은 이름이라 다른 Xcode에는 없을 수 있다.
/// 그때는 typeText로 넣고 비밀번호 칸이면 거절한다.
@MainActor
enum QuietTyping {
  private typealias AddText =
    @convention(c) (NSObject, Selector, NSString, Double, UInt, ObjCBool) -> Void
  private typealias Send =
    @convention(c) (NSObject, Selector, AutoreleasingUnsafeMutablePointer<NSError?>) -> ObjCBool

  private static let addText = NSSelectorFromString("typeText:atOffset:typingSpeed:shouldRedact:")
  private static let addPath = NSSelectorFromString("addPointerEventPath:")
  private static let synthesize = NSSelectorFromString("synthesizeWithError:")
  private static let charactersPerSecond: UInt = 60

  /// 방금 켠 기기의 첫 입력은 키보드가 뜨는 동안 앞쪽 글자가 빠진다. 첫 글자를 따로 보내 키보드가 뜬 뒤에 나머지를 넣는다.
  static func type(_ text: String, into focused: XCUIElement) throws {
    for part in [text.prefix(1), text.dropFirst()] where !part.isEmpty {
      try send(String(part), into: focused)
    }
  }

  private static func send(_ text: String, into focused: XCUIElement) throws {
    guard let path = make("XCPointerEventPath", "initForTextInput"), path.responds(to: addText),
      let record = make("XCSynthesizedEventRecord", "initWithName:", "text input"),
      record.responds(to: addPath), record.responds(to: synthesize)
    else {
      guard focused.elementType != .secureTextField else {
        throw RunnerFailure(
          code: .rejected, message: "이 Xcode에서는 글이 로그에 남아서 비밀번호 칸에는 넣지 않아요")
      }
      focused.typeText(text)
      return
    }
    unsafeBitCast(path.method(for: addText), to: AddText.self)(
      path, addText, text as NSString, 0, charactersPerSecond, true)
    _ = record.perform(addPath, with: path)
    var failure: NSError?
    let sent = unsafeBitCast(record.method(for: synthesize), to: Send.self)(
      record, synthesize, &failure)
    guard sent.boolValue else {
      throw RunnerFailure(
        code: .internal, message: failure?.localizedDescription ?? "글을 넣지 못했어요")
    }
  }

  private static func make(
    _ className: String, _ initializer: String, _ argument: String? = nil
  ) -> NSObject? {
    let selector = NSSelectorFromString(initializer)
    guard let type = NSClassFromString(className) as? NSObject.Type,
      type.instancesRespond(to: selector),
      let blank = type.perform(NSSelectorFromString("alloc"))
    else { return nil }
    // alloc이 넘긴 소유권을 init이 가져가고 새로 돌려준다
    return blank.takeUnretainedValue().perform(selector, with: argument)?
      .takeRetainedValue() as? NSObject
  }
}
