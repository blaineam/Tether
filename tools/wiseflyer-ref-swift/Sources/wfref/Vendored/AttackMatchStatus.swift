//
//  AttackMatchStatus.swift
//  WiseFlyerCore
//
//  Current state of an Attack match.
//

import Foundation

/// Current state of an Attack match
public enum AttackMatchStatus: String, Codable, Sendable {
    case active      // Match is in progress
    case completed   // Someone got all 6 letters
    case abandoned   // Player quit or disconnected
}
