import Darwin
import Foundation

/// 받은 연결 하나. 줄 단위로 읽고 쓰고 정해 둔 시간 안에 안 끝나면 끊는다.
final class LocalConnection {
  struct Closed: Error {}

  private static let maxLineBytes = 1024 * 1024
  private static let chunkBytes = 64 * 1024
  private static let readTimeout: TimeInterval = 5
  private static let writeTimeoutSeconds = 10
  private static let newline = UInt8(ascii: "\n")

  private let socket: Int32
  private var buffered = Data()

  init(socket: Int32) {
    self.socket = socket
    var enabled: Int32 = 1
    let enabledSize = socklen_t(MemoryLayout<Int32>.size)
    setsockopt(socket, SOL_SOCKET, SO_NOSIGPIPE, &enabled, enabledSize)
    var timeout = timeval(tv_sec: Self.writeTimeoutSeconds, tv_usec: 0)
    let timeoutSize = socklen_t(MemoryLayout<timeval>.size)
    setsockopt(socket, SOL_SOCKET, SO_SNDTIMEO, &timeout, timeoutSize)
  }

  deinit {
    Darwin.close(socket)
  }

  func readLine() throws -> Data {
    let deadline = Date(timeIntervalSinceNow: Self.readTimeout)
    var chunk = [UInt8](repeating: 0, count: Self.chunkBytes)
    while true {
      if let end = buffered.firstIndex(of: Self.newline) {
        let line = Data(buffered[..<end])
        buffered = Data(buffered[buffered.index(after: end)...])
        return line
      }
      guard buffered.count <= Self.maxLineBytes else {
        throw RunnerFailure(code: .badRequest, message: "요청이 너무 커요")
      }
      guard waitUntilReadable(socket, until: deadline) else { throw Closed() }
      let count = recv(socket, &chunk, chunk.count, 0)
      guard count > 0 else { throw Closed() }
      buffered.append(contentsOf: chunk[..<count])
    }
  }

  func write(_ data: Data) throws {
    try data.withUnsafeBytes { bytes in
      var sent = 0
      while sent < bytes.count {
        let count = send(socket, bytes.baseAddress! + sent, bytes.count - sent, 0)
        guard count > 0 else { throw Closed() }
        sent += count
      }
    }
  }
}

/// 읽을 것이나 새 연결이 생기면 true, 그 전에 시간이 지나면 false.
func waitUntilReadable(_ socket: Int32, until deadline: Date) -> Bool {
  while true {
    let remaining = deadline.timeIntervalSinceNow
    guard remaining > 0 else { return false }
    var descriptor = pollfd(fd: socket, events: Int16(POLLIN), revents: 0)
    let ready = poll(&descriptor, 1, Int32((remaining * 1000).rounded(.up)))
    if ready > 0 { return true }
    if ready < 0 && errno != EINTR { return false }
  }
}
