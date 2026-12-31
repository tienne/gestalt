import CryptoKit
import Darwin
import Foundation

/// 기기 자신의 127.0.0.1로만 요청을 받는다.
/// 연결 하나에 요청 하나이고 한 번에 하나씩 처리한다. 요청을 받기 전에 토큰을 안다는 것을 먼저 보인다.
final class RequestServer: @unchecked Sendable {
  typealias Object = [String: Any]
  typealias Handler = (RunnerProtocol.Method, Object) throws -> Object

  struct ListenError: Error, CustomStringConvertible {
    let step: String
    let reason: String
    var description: String { "\(step): \(reason)" }
  }

  /// 이 시간 동안 접속이 없으면 스스로 끝낸다. 호스트가 정리하지 못하고 죽은 경우를 위한 것이다.
  private static let idleTimeout: TimeInterval = 300
  private static let backlog: Int32 = 8

  private let token: Data
  private let handler: Handler
  private var listener: Int32 = -1
  private var closed = false

  init(token: String, handler: @escaping Handler) {
    self.token = Data(token.utf8)
    self.handler = handler
  }

  func open(port: UInt16) throws {
    listener = socket(AF_INET, SOCK_STREAM, 0)
    guard listener >= 0 else { throw listenError("socket") }
    // 앞 세션의 끝난 연결이 남아 있어도 같은 포트를 바로 다시 쓴다
    var reuse: Int32 = 1
    setsockopt(
      listener, SOL_SOCKET, SO_REUSEADDR, &reuse, socklen_t(MemoryLayout<Int32>.size))
    var address = sockaddr_in()
    address.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
    address.sin_family = sa_family_t(AF_INET)
    address.sin_port = port.bigEndian
    address.sin_addr.s_addr = INADDR_LOOPBACK.bigEndian
    let bound = withUnsafePointer(to: &address) { pointer in
      pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) {
        bind(listener, $0, socklen_t(MemoryLayout<sockaddr_in>.size))
      }
    }
    guard bound == 0 else { throw listenError("bind") }
    guard listen(listener, Self.backlog) == 0 else { throw listenError("listen") }
  }

  private func listenError(_ step: String) -> ListenError {
    ListenError(step: step, reason: String(cString: strerror(errno)))
  }

  /// close 요청을 받거나 오래 접속이 없을 때까지 돌아오지 않는다.
  func serve() {
    defer { Darwin.close(listener) }
    while !closed {
      guard waitUntilReadable(listener, until: Date(timeIntervalSinceNow: Self.idleTimeout)) else {
        return
      }
      let accepted = accept(listener, nil, nil)
      guard accepted >= 0 else { continue }
      // 상대가 중간에 끊은 것은 그 연결에서 끝난다. 다음 연결은 계속 받는다
      try? handle(LocalConnection(socket: accepted))
    }
  }

  private func handle(_ connection: LocalConnection) throws {
    let proved = try answer(connection) { try self.prove(connection.readLine()) }
    if proved {
      try answer(connection) { try self.dispatch(connection.readLine()) }
    }
  }

  /// 성공으로 답했으면 true.
  @discardableResult
  private func answer(_ connection: LocalConnection, _ reply: () throws -> Object) throws -> Bool {
    var response: Object
    do {
      response = ["ok": true, "result": try reply()]
    } catch let closed as LocalConnection.Closed {
      throw closed
    } catch let failure as RunnerFailure {
      response = Self.errorResponse(failure.code, failure.message)
    } catch {
      response = Self.errorResponse(.internal, String(describing: error))
    }
    // 못 바꾸는 값이 섞이면 직렬화가 던지지 않고 프로세스를 끝낸다
    if !JSONSerialization.isValidJSONObject(response) {
      response = Self.errorResponse(.internal, "결과를 JSON으로 바꾸지 못했어요")
    }
    var line = try JSONSerialization.data(withJSONObject: response)
    line.append(UInt8(ascii: "\n"))
    try connection.write(line)
    return response["ok"] as? Bool == true
  }

  private static func errorResponse(
    _ code: RunnerProtocol.ErrorCode, _ message: String
  ) -> Object {
    ["ok": false, "error": ["code": code.rawValue, "message": message]]
  }

  private func parse(_ line: Data) throws -> Object {
    guard let object = try? JSONSerialization.jsonObject(with: line) as? Object else {
      throw RunnerFailure(code: .badRequest, message: "JSON 객체가 아니에요")
    }
    return object
  }

  private func checkVersion(_ message: Object) throws {
    if message["v"] as? Int == RunnerProtocol.version { return }
    throw RunnerFailure(code: .unsupported, message: "모르는 형식 버전이에요")
  }

  private func prove(_ line: Data) throws -> Object {
    let greeting = try parse(line)
    try checkVersion(greeting)
    guard let nonce = greeting["nonce"] as? String, !nonce.isEmpty else {
      throw RunnerFailure(code: .badRequest, message: "nonce가 없어요")
    }
    let proof = HMAC<SHA256>.authenticationCode(
      for: Data(nonce.utf8), using: SymmetricKey(data: token))
    return ["proof": proof.map { String(format: "%02x", $0) }.joined()]
  }

  private func dispatch(_ line: Data) throws -> Object {
    let request = try parse(line)
    // 토큰을 버전과 요청 이름보다 먼저 본다. 틀린 토큰에는 그 둘의 검사 결과를 알려주지 않는다
    guard isToken(request["token"]) else {
      throw RunnerFailure(code: .unauthorized, message: "세션 토큰이 달라요")
    }
    try checkVersion(request)
    let name = request["method"] as? String ?? ""
    guard let method = RunnerProtocol.Method(rawValue: name) else {
      throw RunnerFailure(code: .unsupported, message: "모르는 요청이에요: \(name)")
    }
    switch method {
    case .hello:
      return ["protocol": RunnerProtocol.version]
    case .close:
      closed = true
      return [:]
    default:
      return try handler(method, request["params"] as? Object ?? [:])
    }
  }

  /// 앞에서부터 몇 글자가 맞는지에 따라 걸리는 시간이 달라지지 않게 견준다.
  private func isToken(_ value: Any?) -> Bool {
    guard let received = value as? String else { return false }
    let key = SymmetricKey(size: .bits256)
    let expected = HMAC<SHA256>.authenticationCode(for: token, using: key)
    return HMAC<SHA256>.isValidAuthenticationCode(
      expected, authenticating: Data(received.utf8), using: key)
  }
}
