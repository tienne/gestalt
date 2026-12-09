public final class Client {
    public init(baseURL: URL) {}
    public func fetch(_ id: Int) async throws -> Item { fatalError() }
    public func fetch(_ slug: String) async throws -> Item { fatalError() }
    internal func reset() {}
}

public struct Item {
    public let id: Int
}
