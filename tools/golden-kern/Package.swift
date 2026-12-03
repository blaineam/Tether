// swift-tools-version: 6.0
import PackageDescription
let package = Package(
    name: "golden-kern",
    platforms: [.macOS(.v14)],
    dependencies: [.package(path: "../../../Kern/KernCore")],
    targets: [.executableTarget(name: "golden-kern",
        dependencies: [.product(name: "KernCore", package: "KernCore")],
        path: "Sources/golden",
        swiftSettings: [.swiftLanguageMode(.v5)])]
)
