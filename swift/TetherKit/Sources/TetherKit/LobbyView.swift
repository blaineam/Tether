import SwiftUI

/// Host: create lobby → share link/QR → Start. Guest: enter code → join.
/// Accent is a calm teal/indigo; no yellow or gold anywhere.
public struct LobbyView: View {
    @Bindable var lobby: Lobby
    var minimumPlayers: Int
    var onStart: () -> Void
    @State private var mode: Mode = .choose
    @State private var codeInput = ""
    @State private var busy = false
    @FocusState private var codeFocused: Bool

    enum Mode { case choose, host, guest }

    public init(lobby: Lobby, minimumPlayers: Int = 2, onStart: @escaping () -> Void) {
        self.lobby = lobby; self.minimumPlayers = minimumPlayers; self.onStart = onStart
    }

    static let accent = Color(red: 0.20, green: 0.55, blue: 0.85)
    static let accent2 = Color(red: 0.42, green: 0.36, blue: 0.90)

    public var body: some View {
        ZStack {
            LinearGradient(colors: [Color(white: 0.07), Color(red: 0.08, green: 0.10, blue: 0.18)],
                           startPoint: .top, endPoint: .bottom).ignoresSafeArea()
            ScrollView {
                VStack(spacing: 22) {
                    header
                    switch mode {
                    case .choose: choose
                    case .host: hostPanel
                    case .guest: guestPanel
                    }
                    if let err = lobby.lastError {
                        Label(LocalizedStringKey(err), systemImage: "exclamationmark.triangle.fill")
                            .font(.footnote).foregroundStyle(.red.opacity(0.9))
                    }
                }
                .padding(24).frame(maxWidth: 480)
            }
        }
        .preferredColorScheme(.dark)
        .animation(.snappy, value: mode)
        .animation(.snappy, value: lobby.peers)
    }

    private var header: some View {
        VStack(spacing: 6) {
            Image(systemName: "point.3.connected.trianglepath.dotted")
                .font(.system(size: 34, weight: .semibold))
                .foregroundStyle(LinearGradient(colors: [Self.accent, Self.accent2], startPoint: .leading, endPoint: .trailing))
            Text("Play together").font(.title2.bold())
            Text("Friends can join from any browser").font(.subheadline).foregroundStyle(.secondary)
        }
    }

    private var choose: some View {
        VStack(spacing: 12) {
            bigButton("Host a game", "person.2.fill", filled: true) {
                mode = .host
                Task { busy = true; _ = await lobby.createLobby(); busy = false }
            }
            bigButton("Join with a code", "keyboard", filled: false) { mode = .guest }
        }
    }

    private var hostPanel: some View {
        VStack(spacing: 18) {
            if let url = lobby.inviteURL, let code = lobby.code {
                qr
                Text(code).font(.system(size: 40, weight: .heavy, design: .monospaced)).kerning(6)
                #if os(tvOS)
                // No share sheet on Apple TV: show the link to type or scan with a phone.
                Text(url.absoluteString).font(.footnote).foregroundStyle(.secondary).multilineTextAlignment(.center)
                #else
                ShareLink(item: url, message: Text("Join my game")) {
                    Label("Share invite link", systemImage: "square.and.arrow.up")
                        .frame(maxWidth: .infinity).padding(.vertical, 12)
                }.buttonStyle(.bordered).tint(Self.accent)
                #endif
            } else if busy || lobby.lastError == nil {
                ProgressView("Creating lobby…").padding(.vertical, 40)
            } else {
                bigButton("Try again", "arrow.clockwise", filled: false) {
                    Task { busy = true; _ = await lobby.createLobby(); busy = false }
                }
            }
            roster
            Button { onStart() } label: {
                Text(lobby.peers.count >= minimumPlayers ? LocalizedStringKey("Start") : LocalizedStringKey("Waiting for players…"))
                    .font(.headline).frame(maxWidth: .infinity).padding(.vertical, 14)
            }
            .buttonStyle(.borderedProminent).tint(Self.accent)
            .disabled(lobby.peers.count < minimumPlayers || !lobby.isConnected)
            backButton
        }
    }

    private var guestPanel: some View {
        VStack(spacing: 18) {
            if lobby.isConnected {
                roster
                Text(lobby.isHost ? LocalizedStringKey("You're the host now") : LocalizedStringKey("Waiting for the host to start…"))
                    .font(.callout).foregroundStyle(.secondary)
                if lobby.isHost {
                    Button("Start", action: onStart).buttonStyle(.borderedProminent).tint(Self.accent)
                        .disabled(lobby.peers.count < minimumPlayers)
                }
            } else {
                TextField("CODE", text: $codeInput)
                    .textFieldStyle(.plain).multilineTextAlignment(.center)
                    .font(.system(size: 36, weight: .heavy, design: .monospaced)).kerning(6)
                    .autocorrectionDisabled().focused($codeFocused)
                    #if os(iOS)
                    .textInputAutocapitalization(.characters)
                    #endif
                    .padding(.vertical, 14)
                    .background(.white.opacity(0.07), in: RoundedRectangle(cornerRadius: 16))
                    .onSubmit(join)
                bigButton("Join", "arrow.right.circle.fill", filled: true, action: join)
                    .disabled(busy || RelayClient.normalize(code: codeInput).count < 4)
            }
            backButton
        }
        .onAppear { codeFocused = true }
    }

    private func join() {
        Task { busy = true; _ = await lobby.join(code: codeInput); busy = false }
    }

    private var qr: some View {
        Group {
            if let img = lobby.inviteQR() {
                Image(decorative: img, scale: 1).interpolation(.none).resizable().scaledToFit()
                    .padding(12).background(.white, in: RoundedRectangle(cornerRadius: 18))
                    .frame(width: 200, height: 200)
                    .accessibilityLabel("Invite QR code")
            }
        }
    }

    private var roster: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("PLAYERS").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
            ForEach(lobby.peers) { p in
                HStack {
                    Circle().fill(p.id == lobby.hostId ? Self.accent : Self.accent2.opacity(0.7)).frame(width: 10, height: 10)
                    if p.id == lobby.myId { Text("\(p.name) (you)") } else { Text(verbatim: p.name) }
                    Spacer()
                    if p.id == lobby.hostId { Text("Host").font(.caption).foregroundStyle(.secondary) }
                }
                .padding(.horizontal, 14).padding(.vertical, 10)
                .background(.white.opacity(0.06), in: RoundedRectangle(cornerRadius: 12))
                .transition(.scale.combined(with: .opacity))
            }
            if lobby.state != .connected && lobby.state != .idle {
                Label("Reconnecting…", systemImage: "wifi.exclamationmark").font(.caption).foregroundStyle(.secondary)
            }
        }.frame(maxWidth: .infinity, alignment: .leading)
    }

    private var backButton: some View {
        Button("Back") { Task { await lobby.leave(); mode = .choose } }
            .font(.callout).foregroundStyle(.secondary)
    }

    private func bigButton(_ title: LocalizedStringKey, _ icon: String, filled: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Label(title, systemImage: icon).font(.headline)
                .frame(maxWidth: .infinity).padding(.vertical, 14)
                .background(filled ? AnyShapeStyle(LinearGradient(colors: [Self.accent, Self.accent2], startPoint: .leading, endPoint: .trailing)) : AnyShapeStyle(.white.opacity(0.08)),
                            in: RoundedRectangle(cornerRadius: 16))
                .foregroundStyle(.white)
        }.buttonStyle(.plain)
    }
}
