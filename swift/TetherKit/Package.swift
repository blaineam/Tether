// swift-tools-version: 5.9
import PackageDescription
import Foundation

// The Rust Tri-Add core is an optional XCFramework (scripts/build-xcframework.sh).
// When present the demo links it; the library itself never depends on it.
let hasFFI = FileManager.default.fileExists(
    atPath: URL(fileURLWithPath: #filePath).deletingLastPathComponent()
        .appendingPathComponent("Frameworks/TriAddFFI.xcframework").path)

var targets: [Target] = [
    .target(name: "TetherKit"),
    .executableTarget(
        name: "TetherKitDemo",
        dependencies: ["TetherKit"] + (hasFFI ? [.target(name: "TriAddFFI")] : []),
        swiftSettings: hasFFI ? [.define("TRIADD_FFI")] : []),
    .testTarget(name: "TetherKitTests", dependencies: ["TetherKit"]),
]
if hasFFI { targets.append(.binaryTarget(name: "TriAddFFI", path: "Frameworks/TriAddFFI.xcframework")) }

let package = Package(
    name: "TetherKit",
    platforms: [.iOS(.v17), .macOS(.v14), .tvOS(.v17)],
    products: [.library(name: "TetherKit", targets: ["TetherKit"])],
    targets: targets)
