import SwiftUI
import ClerkKit

struct RootView: View {
  @Environment(Clerk.self) private var clerk
  @Environment(SessionStore.self) private var session

  var body: some View {
    ZStack {
      Theme.background.ignoresSafeArea()
      switch session.phase {
      case .loading:
        VStack(spacing: 16) {
          BrandMark(size: 72)
          ProgressView().tint(Theme.gold)
        }
      case .signedOut:
        WelcomeView()
      case .onboarding:
        OnboardingView()
      case .hipaa:
        HipaaView()
      case .ready:
        MainTabView()
      case .failed(let message):
        ErrorStateView(message: message) { Task { await session.refresh() } }
      }
    }
    .task(id: clerk.user?.id) {
      // Wait for Clerk to restore a saved session before deciding what to show.
      for _ in 0..<150 where !clerk.isLoaded { try? await Task.sleep(for: .milliseconds(100)) }
      await session.refresh()
    }
  }
}

struct ErrorStateView: View {
  let message: String
  let retry: () -> Void
  var body: some View {
    VStack(spacing: 16) {
      Image(systemName: "wifi.exclamationmark").font(.system(size: 44)).foregroundStyle(Theme.metallic)
      Text("Can't reach Proclaim").font(.title3.bold())
      Text(message).font(.callout).foregroundStyle(.secondary).multilineTextAlignment(.center)
      Button("Try again", action: retry).buttonStyle(GradientButtonStyle())
    }
    .padding(32)
  }
}
