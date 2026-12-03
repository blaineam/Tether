// swift-tools-version: 6.0
import PackageDescription
let package = Package(
    name: "golden-zap",
    platforms: [.macOS(.v14)],
    dependencies: [.package(path: "../../../Zap/ZapCore")],
    targets: [.executableTarget(name: "golden",
        dependencies: [.product(name: "ZapCore", package: "ZapCore")],
        swiftSettings: [.swiftLanguageMode(.v5)])]
)
