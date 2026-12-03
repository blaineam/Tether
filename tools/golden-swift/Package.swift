// swift-tools-version: 6.0
import PackageDescription
let package = Package(
    name: "golden",
    platforms: [.macOS(.v14)],
    dependencies: [.package(path: "../../../Tri-Add/TriAddCore")],
    targets: [.executableTarget(name: "golden",
        dependencies: [.product(name: "TriAddCore", package: "TriAddCore")],
        swiftSettings: [.swiftLanguageMode(.v5)])]
)
