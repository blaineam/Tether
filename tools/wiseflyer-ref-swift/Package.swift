// swift-tools-version: 6.0
import PackageDescription
let package = Package(
    name: "wfref",
    platforms: [.macOS(.v14)],
    targets: [.executableTarget(name: "wfref",
        exclude: ["Vendored/README.md"],
        swiftSettings: [.swiftLanguageMode(.v5)])]
)
