// swift-tools-version: 6.0
import PackageDescription
// Compiles COPIES of the Tilebreak app's Foundation-only model/rules sources
// (see sync-sources.sh) plus Det*.swift: seeded, canonical-order twins of the
// parts of the app that use global RNG / hash-order iteration.
let package = Package(
    name: "golden-tilebreak",
    platforms: [.macOS(.v14)],
    targets: [.executableTarget(name: "golden", path: "Sources/golden", exclude: ["app/ref", "app/SOURCES.sha256"],
        swiftSettings: [.swiftLanguageMode(.v5)])]
)
