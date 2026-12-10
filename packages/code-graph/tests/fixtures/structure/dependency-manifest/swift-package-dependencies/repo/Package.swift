// swift-tools-version:5.9
import PackageDescription

let package = Package(
    name: "AcmeKit",
    platforms: [.iOS(.v16)],
    products: [
        .library(name: "AcmeKit", targets: ["AcmeKit"]),
    ],
    dependencies: [
        .package(url: "https://github.com/apple/swift-collections.git", from: "1.1.0"),
        .package(url: "https://github.com/pointfreeco/swift-snapshot-testing", exact: "1.15.4"),
    ],
    targets: [
        .target(
            name: "AcmeKit",
            dependencies: [
                "AcmeCore",
                .product(name: "Collections", package: "swift-collections"),
            ]
        ),
        .target(name: "AcmeCore"),
        .testTarget(
            name: "AcmeKitTests",
            dependencies: [
                "AcmeKit",
                .product(name: "SnapshotTesting", package: "swift-snapshot-testing"),
            ]
        ),
    ]
)
