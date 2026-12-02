// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "VibemuxApple",
    platforms: [
        .macOS(.v15),
        .iOS(.v18),
    ],
    products: [
        .library(
            name: "VibemuxLiveActivityKit",
            targets: ["VibemuxLiveActivityKit"]
        ),
        .library(
            name: "VibemuxKit",
            targets: ["VibemuxKit"]
        ),
        .executable(
            name: "VibemuxMac",
            targets: ["VibemuxMac"]
        ),
    ],
    dependencies: [
        .package(url: "https://github.com/migueldeicaza/SwiftTerm.git", from: "1.2.0"),
    ],
    targets: [
        .target(
            name: "VibemuxLiveActivityKit",
            dependencies: [],
            path: "Sources/VibemuxLiveActivityKit"
        ),
        .target(
            name: "VibemuxKit",
            dependencies: [
                "VibemuxLiveActivityKit",
                .product(name: "SwiftTerm", package: "SwiftTerm"),
            ],
            path: "Sources/VibemuxKit"
        ),
        .executableTarget(
            name: "VibemuxMac",
            dependencies: ["VibemuxKit"],
            path: "Sources/VibemuxMac"
        ),
        .testTarget(
            name: "VibemuxKitTests",
            dependencies: ["VibemuxKit"],
            path: "Tests/VibemuxKitTests"
        ),
    ]
)
