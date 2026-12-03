//
//  AttackLetter.swift
//  WiseFlyerCore
//
//  The letters in "ATTACK" - players accumulate these when they lose rounds.
//  Match ends when a player has all 6 letters.
//

import Foundation

/// The letters in "ATTACK" that players accumulate when losing rounds.
public enum AttackLetter: String, Codable, CaseIterable, Sendable {
    case A1 = "A"
    case T1 = "T"
    case T2 = "t"  // Lowercase to distinguish in encoding
    case A2 = "a"
    case C  = "C"
    case K  = "K"

    /// Display character for UI (uppercase A, T, T, A, C, K)
    public var displayCharacter: String {
        switch self {
        case .A1, .A2: return "A"
        case .T1, .T2: return "T"
        case .C: return "C"
        case .K: return "K"
        }
    }

    /// The sequence of letters as they're assigned (A-T-T-A-C-K)
    public static let sequence: [AttackLetter] = [.A1, .T1, .T2, .A2, .C, .K]
}
