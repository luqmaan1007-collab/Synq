// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "Synq",
    platforms: [.iOS(.v15)],
    products: [
        .library(name: "Synq", type: .dynamic, targets: ["Synq"])
    ],
    targets: [
        .target(name: "Synq")
    ]
)
