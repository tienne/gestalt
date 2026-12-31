import XCTest

/// 테스트 하나가 세션 하나다. close 요청을 받거나 오래 접속이 없을 때까지 요청을 처리한다.
@MainActor
final class GestaltDeviceRunnerUITests: XCTestCase {
  private static let runLoopStep: TimeInterval = 0.5

  private var isServing = false
  private var issues: [String] = []

  /// 조작이 안 되면 XCTest는 던지지 않고 여기로 알린다. 세션을 끝내지 않고 요청의 실패로 돌려준다.
  override func record(_ issue: XCTIssue) {
    guard isServing else { return super.record(issue) }
    issues.append(issue.compactDescription)
  }

  func testServe() throws {
    continueAfterFailure = true
    let environment = ProcessInfo.processInfo.environment
    let token = try XCTUnwrap(
      environment[RunnerProtocol.tokenVariable].flatMap { $0.isEmpty ? nil : $0 })
    let port = try XCTUnwrap(UInt16(environment[RunnerProtocol.portVariable] ?? ""))

    let actions = ScreenActions()
    let server = RequestServer(token: token) { [unowned self] method, params in
      try self.performOnMain { try self.perform(actions, method, params) }
    }
    try server.open(port: port)
    isServing = true
    defer { isServing = false }

    let finished = expectation(description: "session")
    Thread.detachNewThread {
      server.serve()
      finished.fulfill()
    }
    print("\(RunnerProtocol.readyKey)=\(port)")
    fflush(stdout)
    wait(for: [finished], timeout: .infinity)
  }

  private func perform(
    _ actions: ScreenActions, _ method: RunnerProtocol.Method, _ params: RequestServer.Object
  ) throws -> RequestServer.Object {
    issues = []
    let result = try actions.perform(method, params)
    guard issues.isEmpty else {
      throw RunnerFailure(code: .internal, message: issues.joined(separator: "\n"))
    }
    return result
  }

  /// XCUITest는 메인 스레드에서만 부를 수 있고 부르는 동안 런루프를 다시 돌린다.
  /// 메인 큐로 넘기면 그 안에서 큐가 막혀 XCUITest가 기다리는 일이 못 끝난다.
  private nonisolated func performOnMain<Value>(
    _ work: @escaping @MainActor () throws -> Value
  ) throws -> Value {
    let done = DispatchSemaphore(value: 0)
    var result: Result<Value, Error>!
    CFRunLoopPerformBlock(CFRunLoopGetMain(), CFRunLoopMode.commonModes.rawValue) {
      result = Result { try MainActor.assumeIsolated(work) }
      done.signal()
    }
    CFRunLoopWakeUp(CFRunLoopGetMain())
    done.wait()
    return try result.get()
  }
}
