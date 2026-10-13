// swift-tools-version:5.9
import PackageDescription

let package = Package(
    name: "emw",
    platforms: [.macOS(.v12)],
    targets: [
        .executableTarget(name: "emw", path: "Sources/emw")
    ]
)
