import SwiftUI
import ClerkKit
import ClerkKitUI

@main
struct ProclaimApp: App {
  @State private var session = SessionStore()

  init() {
    Clerk.configure(publishableKey: AppConfig.clerkPublishableKey)
  }

  var body: some Scene {
    WindowGroup {
      RootView()
        .environment(Clerk.shared)
        .environment(session)
        .environment(\.clerkTheme, Theme.clerk)
        .preferredColorScheme(.dark)
        .tint(Theme.pink)
    }
  }
}

enum AppConfig {
  static let apiBaseURL: URL = {
    let raw = (Bundle.main.object(forInfoDictionaryKey: "ProclaimAPIBaseURL") as? String) ?? ""
    return URL(string: raw.isEmpty ? "https://denialops.zvalos.workers.dev" : raw)!
  }()
  static let clerkPublishableKey: String =
    (Bundle.main.object(forInfoDictionaryKey: "ClerkPublishableKey") as? String) ?? ""
  static let privacyURL = URL(string: "https://denialops.zvalos.workers.dev/privacy.html")!
  static let supportURL = URL(string: "https://denialops.zvalos.workers.dev/support.html")!
}
