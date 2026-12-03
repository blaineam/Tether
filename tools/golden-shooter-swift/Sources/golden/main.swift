import Foundation

// Emits golden vectors for crates/shooter-core. usage: golden <out.json>
struct DMathVec: Codable { var x: Double; var exp: Double; var sin: Double; var cos: Double }
struct Golden: Codable { var dmath: [DMathVec]; var pinline: GameGolden; var ridgeshot: GameGolden }

var dm: [DMathVec] = []
var x = -30.0
while x < 30.0 { let (s, c) = dsincos(x); dm.append(DMathVec(x: x, exp: dexp(x), sin: s, cos: c)); x += 0.731 }
for v in [0.0, 1.5707963267948966, -1.5707963267948966, 3.141592653589793, 100.0, -0.5] {
    let (s, c) = dsincos(v); dm.append(DMathVec(x: v, exp: dexp(v), sin: s, cos: c))
}

let g = MainActor.assumeIsolated { Golden(dmath: dm, pinline: genPinline(), ridgeshot: genRidgeshot()) }
let enc = JSONEncoder(); enc.outputFormatting = [.sortedKeys]
try! enc.encode(g).write(to: URL(fileURLWithPath: CommandLine.arguments[1]))
print("pinline shots \(g.pinline.shots.count) engine-steps \(g.pinline.engineStepsChecked); ridgeshot shots \(g.ridgeshot.shots.count) engine-steps \(g.ridgeshot.engineStepsChecked)")
