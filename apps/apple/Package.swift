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
            name: "VibemuxKit",
            targets: ["VibemuxKit"]
        ),
        .executable(
            name: "VibemuxMac",
            targets: ["VibemuxMac"]
        ),
    ],
    targets: [
        .target(
            name: "VibemuxKit",
            dependencies: [],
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
