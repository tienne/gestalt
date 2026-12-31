import XCTest

/// 요청 하나를 화면 조작으로 바꾼다. 좌표는 지금 방향의 왼쪽 위가 0,0이고 단위는 포인트다.
@MainActor
final class ScreenActions {
  private static let defaultSwipe: TimeInterval = 0.3
  private static let minimumSwipe: TimeInterval = 0.05
  private static let edgeSwipe: TimeInterval = 0.2
  /// UIKit이 뒤로 가기 버튼에 붙이는 이름. Safari의 도구 막대도 같은 이름을 쓴다
  private static let backButton = "BackButton"
  private static let launchTimeout: TimeInterval = 10

  private let front = FrontApp()

  func perform(
    _ method: RunnerProtocol.Method, _ params: RequestServer.Object
  ) throws -> RequestServer.Object {
    switch method {
    case .readTree:
      return try TreeReader.read(front.current(), screenSize: front.screenSize)
    case .tap:
      try tap(at: point(params, "x", "y"))
    case .inputText:
      try inputText(string(params, "text"))
    case .swipe:
      try swipe(
        from: point(params, "fromX", "fromY"), to: point(params, "toX", "toY"),
        duration: optionalNumber(params, "durationMs").map { $0 / 1000 } ?? Self.defaultSwipe)
    case .back:
      return ["via": try back()]
    case .launchApp:
      try launch(string(params, "bundleId"))
    case .capture:
      return ["png": capture().base64EncodedString()]
    case .hello, .close:
      break
    }
    return [:]
  }

  private func tap(at point: CGPoint) throws {
    coordinate(try touchableApp(front.current().app, point), point).tap()
  }

  private func inputText(_ text: String) throws {
    let app = front.current().app
    let focused = app.descendants(matching: .any)
      .matching(NSPredicate(format: "hasKeyboardFocus == true")).firstMatch
    guard focused.exists else {
      throw RunnerFailure(code: .rejected, message: "글을 넣을 칸이 골라져 있지 않아요")
    }
    try QuietTyping.type(text, into: focused)
  }

  private func swipe(from start: CGPoint, to end: CGPoint, duration: TimeInterval) throws {
    let app = try touchableApp(front.current().app, start, end)
    drag(app, from: start, to: end, duration: duration)
  }

  /// 뒤로 가기 버튼이 있으면 누르고 없으면 왼쪽 끝에서 민다. 앱이 밀기를 안 받으면 화면이 그대로다.
  private func back() throws -> String {
    let current = front.current()
    guard current.bundleId != FrontApp.homeScreen else {
      throw RunnerFailure(code: .rejected, message: "떠 있는 앱이 없어 뒤로 갈 화면이 없어요")
    }
    let app = try touchableApp(current.app)
    let button = app.buttons[Self.backButton].firstMatch
    if button.exists, button.isEnabled, button.isHittable {
      button.tap()
      return "button"
    }
    let frame = app.frame
    let start = CGPoint(x: 0, y: frame.midY)
    let end = CGPoint(x: frame.width * 0.8, y: frame.midY)
    drag(app, from: start, to: end, duration: Self.edgeSwipe)
    return "edge_swipe"
  }

  private func launch(_ bundleId: String) throws {
    guard !front.isMissing(bundleId) else {
      throw RunnerFailure(code: .rejected, message: "기기에 없는 앱이에요: \(bundleId)")
    }
    let app = front.application(bundleId)
    app.activate()
    front.launched(bundleId)
    guard app.wait(for: .runningForeground, timeout: Self.launchTimeout),
      front.waitUntilCurrent(bundleId, timeout: Self.launchTimeout)
    else {
      throw RunnerFailure(code: .internal, message: "앱이 앞으로 나오지 않았어요: \(bundleId)")
    }
  }

  /// 가로 화면은 세로 픽셀에 회전 표시만 붙어 온다. 표시를 안 읽는 도구에서도 트리와 방향이 같게 다시 그린다.
  private func capture() -> Data {
    let screenshot = XCUIScreen.main.screenshot()
    let image = screenshot.image
    guard image.imageOrientation != .up else { return screenshot.pngRepresentation }
    let format = UIGraphicsImageRendererFormat()
    format.scale = image.scale
    format.opaque = true
    format.preferredRange = .standard
    return UIGraphicsImageRenderer(size: image.size, format: format).pngData { _ in
      image.draw(at: .zero)
    }
  }

  private func coordinate(_ app: XCUIApplication, _ point: CGPoint) -> XCUICoordinate {
    app.coordinate(withNormalizedOffset: .zero)
      .withOffset(CGVector(dx: point.x, dy: point.y))
  }

  private func drag(
    _ app: XCUIApplication, from start: CGPoint, to end: CGPoint, duration: TimeInterval
  ) {
    let distance = hypot(end.x - start.x, end.y - start.y)
    // 속도가 0이면 XCTest가 러너를 끝낸다. adb처럼 같은 자리를 그 시간만큼 누른다
    guard distance > 0 else { return coordinate(app, start).press(forDuration: duration) }
    let velocity = XCUIGestureVelocity(distance / max(duration, Self.minimumSwipe))
    coordinate(app, start).press(
      forDuration: 0, thenDragTo: coordinate(app, end), withVelocity: velocity,
      thenHoldForDuration: 0)
  }

  /// iPad 창 모드에서 트리 좌표는 창 기준인데 탭은 화면 기준으로 들어가 다른 곳이 눌린다. 창의 위치를 알 수 없어 거절한다.
  private func touchableApp(_ app: XCUIApplication, _ points: CGPoint...) throws -> XCUIApplication {
    let frame = app.frame
    guard front.fillsScreen(frame) else {
      throw RunnerFailure(
        code: .rejected, message: "앱이 창으로 떠 있어 좌표가 어긋나요. 앱을 전체 화면으로 바꿔 주세요")
    }
    guard points.allSatisfy({ frame.contains($0) }) else {
      throw RunnerFailure(code: .rejected, message: "화면 밖 좌표예요")
    }
    return app
  }

  private func string(_ params: RequestServer.Object, _ key: String) throws -> String {
    guard let value = params[key] as? String, !value.isEmpty else {
      throw RunnerFailure(code: .badRequest, message: "\(key)가 없어요")
    }
    return value
  }

  private func optionalNumber(_ params: RequestServer.Object, _ key: String) throws -> Double? {
    guard let value = params[key] else { return nil }
    guard let number = value as? Double, number.isFinite, number >= 0 else {
      throw RunnerFailure(code: .badRequest, message: "\(key)는 0 이상의 숫자여야 해요")
    }
    return number
  }

  private func point(
    _ params: RequestServer.Object, _ xKey: String, _ yKey: String
  ) throws -> CGPoint {
    guard let x = try optionalNumber(params, xKey), let y = try optionalNumber(params, yKey) else {
      throw RunnerFailure(code: .badRequest, message: "\(xKey)와 \(yKey)가 필요해요")
    }
    return CGPoint(x: x, y: y)
  }
}
