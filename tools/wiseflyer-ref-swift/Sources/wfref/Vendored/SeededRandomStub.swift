import Foundation
// Stand-in for WiseFlyerCore's GameplayKit SeededRandom (only generateSeed is used by the models).
enum SeededRandom { static func generateSeed() -> UInt64 { 4242 } }
