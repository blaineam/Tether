// swift-tools-version: 6.0
import PackageDescription
let package = Package(
    name: "golden-shooter",
    platforms: [.macOS(.v14)],
    dependencies: [
        .package(path: "../../../Pinline/PinlineCore"),
        .package(path: "../../../Ridgeshot/RidgeshotCore"),
    ],
    targets: [.executableTarget(name: "golden",
        dependencies: [.product(name: "PinlineCore", package: "PinlineCore"),
                       .product(name: "RidgeshotCore", package: "RidgeshotCore")],
        swiftSettings: [.swiftLanguageMode(.v5)])]
)
