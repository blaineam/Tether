//
//  GhostReplayData.swift
//  WiseFlyerCore
//
//  Compact ghost recording data for opponent replay visualization.
//  Optimized to fit within GKTurnBasedMatch's 64KB matchData limit.
//

import Foundation

/// A single snapshot of the bird's state at a point in time.
/// Uses compact Int16 types to minimize storage (estimated ~6 bytes per snapshot).
public struct GhostSnapshot: Codable, Sendable {
    /// Milliseconds from game start (max ~65 seconds which is plenty for typical games)
    public let timestampMs: UInt16

    /// Normalized Y position scaled to Int16 range for compact storage
    /// Actual Y = (yPosition / Int16.max) * sceneHeight
    public let yPosition: Int16

    /// True if a tap/flap occurred at this frame
    public let didTap: Bool

    public init(timestampMs: UInt16, yPosition: Int16, didTap: Bool) {
        self.timestampMs = timestampMs
        self.yPosition = yPosition
        self.didTap = didTap
    }
}

/// Complete ghost replay data for one player's attempt.
/// At 15Hz sampling for 60 seconds = 900 snapshots = ~5.4KB uncompressed.
public struct GhostReplayData: Codable, Sendable {
    /// Data format version for future compatibility
    public let version: UInt8

    /// Final score achieved before death
    public let finalScore: Int

    /// Time from game start to death (in seconds)
    public let deathTimestamp: TimeInterval

    /// Sequence of position/tap snapshots
    public var snapshots: [GhostSnapshot]

    public init(finalScore: Int, deathTimestamp: TimeInterval, snapshots: [GhostSnapshot]) {
        self.version = 1
        self.finalScore = finalScore
        self.deathTimestamp = deathTimestamp
        self.snapshots = snapshots
    }

    /// Compress the replay data for efficient storage in matchData
    public func toCompressedData() throws -> Data {
        let encoder = JSONEncoder()
        let json = try encoder.encode(self)
        return try (json as NSData).compressed(using: .lzfse) as Data
    }

    /// Decompress replay data from matchData storage
    public static func fromCompressedData(_ data: Data) throws -> GhostReplayData {
        let decompressed = try (data as NSData).decompressed(using: .lzfse) as Data
        return try JSONDecoder().decode(GhostReplayData.self, from: decompressed)
    }
}

/// Records bird positions during gameplay for ghost replay.
/// Uses playable area normalization (above floor) for cross-device compatibility.
public class GhostRecorder {
    private var snapshots: [GhostSnapshot] = []
    private var startTime: TimeInterval = 0
    private let sceneHeight: CGFloat
    private let floorHeight: CGFloat
    private let playableHeight: CGFloat
    private let sampleInterval: TimeInterval = 1.0 / 15.0  // 15 Hz sampling
    private var lastSampleTime: TimeInterval = 0

    public init(sceneHeight: CGFloat, floorHeight: CGFloat) {
        self.sceneHeight = sceneHeight
        self.floorHeight = floorHeight
        self.playableHeight = sceneHeight - floorHeight
    }

    /// Call this when gameplay starts
    public func start(at time: TimeInterval) {
        startTime = time
        lastSampleTime = time
        snapshots = []
    }

    /// Record the current frame. Call this every update().
    /// - Parameters:
    ///   - time: Current game time
    ///   - birdY: Bird's Y position
    ///   - didTap: True if the player tapped this frame
    public func recordFrame(at time: TimeInterval, birdY: CGFloat, didTap: Bool) {
        // Always record taps immediately for accurate replay
        // Sample position at fixed interval to keep data compact
        let shouldSample = didTap || (time - lastSampleTime >= sampleInterval)

        guard shouldSample else { return }

        lastSampleTime = time
        let elapsed = time - startTime

        // Cap at UInt16.max (~65 seconds)
        let timestampMs = UInt16(min(elapsed * 1000, Double(UInt16.max)))

        // Normalize Y position relative to PLAYABLE area (above floor)
        // This ensures cross-device compatibility regardless of screen size/aspect ratio
        guard playableHeight > 0, birdY.isFinite else { return }

        // Calculate position as ratio of playable area (0 = floor, 1 = top)
        let positionAboveFloor = birdY - floorHeight
        let ratio = positionAboveFloor / playableHeight
        guard ratio.isFinite else { return }

        // Clamp to valid range and scale to Int16
        let clampedRatio = max(-0.5, min(1.5, ratio))  // Allow some out-of-bounds
        let normalizedValue = clampedRatio * CGFloat(Int16.max)
        guard normalizedValue >= CGFloat(Int16.min), normalizedValue <= CGFloat(Int16.max) else { return }

        let normalizedY = Int16(normalizedValue)

        snapshots.append(GhostSnapshot(
            timestampMs: timestampMs,
            yPosition: normalizedY,
            didTap: didTap
        ))
    }

    /// Finalize and return the ghost replay data
    public func finalize(score: Int, deathTime: TimeInterval) -> GhostReplayData {
        return GhostReplayData(
            finalScore: score,
            deathTimestamp: deathTime - startTime,
            snapshots: snapshots
        )
    }

    /// Reset for a new recording session
    public func reset() {
        snapshots = []
        startTime = 0
        lastSampleTime = 0
    }
}
