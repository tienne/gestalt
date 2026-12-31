import Foundation

/// 호스트의 local-transport.ts, ios/runner-protocol.ts와 같은 값이다. 바꾸면 양쪽을 함께 고친다.
enum RunnerProtocol {
  static let version = 1

  static let readyKey = "gestalt_ready"
  static let tokenVariable = "GESTALT_TOKEN"
  static let portVariable = "GESTALT_PORT"

  enum Method: String {
    case hello = "hello"
    case readTree = "read_tree"
    case tap = "tap"
    case inputText = "input_text"
    case swipe = "swipe"
    case back = "back"
    case launchApp = "launch_app"
    case capture = "capture"
    case close = "close"
  }

  /// internal이 아닌 코드는 기기를 조작하기 전에만 던진다.
  enum ErrorCode: String {
    case unauthorized = "unauthorized"
    case badRequest = "bad_request"
    case unsupported = "unsupported"
    case rejected = "rejected"
    case `internal` = "internal"
  }
}

struct RunnerFailure: Error {
  let code: RunnerProtocol.ErrorCode
  let message: String
}
