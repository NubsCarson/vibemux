// swift-tools-version: 6.0
import Foundation
import PackageDescription

let packageDir = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
let ghosttyXCFrameworkPath = packageDir.appendingPathComponent("Frameworks/GhosttyKit.xcframework").path
let hasGhosttyKit = FileManager.default.fileExists(atPath: ghosttyXCFrameworkPath)

var vibemuxKitDependencies: [Target.Dependency] = [
    "VibemuxLiveActivityKit",
    .product(name: "SwiftTerm", package: "SwiftTerm"),
]
var vibemuxKitLinkerSettings: [LinkerSetting] = []
var extraTargets: [Target] = []

if hasGhosttyKit {
    vibemuxKitDependencies.append("GhosttyKit")
    vibemuxKitLinkerSettings.append(contentsOf: [
        .linkedFramework("Metal"),
        .linkedFramework("QuartzCore"),
        .linkedLibrary("c++"),
    ])
    extraTargets.append(
        .binaryTarget(
            name: "GhosttyKit",
            path: "Frameworks/GhosttyKit.xcframework"
        )
    )
}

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
            dependencies: vibemuxKitDependencies,
            path: "Sources/VibemuxKit",
            linkerSettings: vibemuxKitLinkerSettings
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
    ] + extraTargets
)
