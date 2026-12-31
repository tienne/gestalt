import XCTest

/// 고른 칸에 글을 넣는다.
/// XCUIElement.typeText는 넣은 글을 실행 로그와 결과 묶음에 그대로 적어서 비밀번호가 디스크에 남는다.
/// 그래서 XCTest가 안에서 쓰는 입력 이벤트를 만들어 보낸다. 공개되지 않은 이름이라 다른 Xcode에는 없을 수 있다.
@MainActor
enum QuietTyping {
  private typealias AddText =
    @convention(c) (NSObject, Selector, NSString, Double, UInt, ObjCBool) -> Void
  private typealias Send =
    @convention(c) (NSObject, Selector, AutoreleasingUnsafeMutablePointer<NSError?>) -> ObjCBool

  private static let addText = NSSelectorFromString("typeText:atOffset:typingSpeed:shouldRedact:")
  private static let addPath = NSSelectorFromString("addPointerEventPath:")
  private static let send = NSSelectorFromString("synthesizeWithError:")
  private static let charactersPerSecond: UInt = 60

  static func type(_ text: String, into focused: XCUIElement) throws {
    guard let path = make("XCPointerEventPath", "initForTextInput"), path.responds(to: addText),
      let record = make("XCSynthesizedEventRecord", "initWithName:", "text input"),
      record.responds(to: addPath), record.responds(to: send)
    else {
      focused.typeText(text)
      return
    }
    unsafeBitCast(path.method(for: addText), to: AddText.self)(
      path, addText, text as NSString, 0, charactersPerSecond, true)
    _ = record.perform(addPath, with: path)
    var failure: NSError?
    guard unsafeBitCast(record.method(for: send), to: Send.self)(record, send, &failure).boolValue
    else {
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
