import Foundation
import Observation
import ClerkKit

/// Where the signed-in user is in setup: Clerk sign-in, practice onboarding, HIPAA release, then the app.
enum Phase: Equatable {
  case loading
  case signedOut
  case onboarding
  case hipaa
  case ready
  case failed(String)
}

@MainActor
@Observable
final class SessionStore {
  var phase: Phase = .loading
  var me: Me?
  let api = APIClient()

  /// Re-reads the account from the API and moves to the right phase.
  func refresh() async {
    guard Clerk.shared.user != nil else { phase = .signedOut; me = nil; return }
    do {
      let me: Me = try await api.get("/api/me")
      self.me = me
      phase = me.hipaaSigned ? .ready : .hipaa
    } catch APIError.onboardingRequired {
      phase = .onboarding
    } catch APIError.unauthenticated {
      phase = .signedOut
    } catch {
      phase = .failed(error.localizedDescription)
    }
  }

  func signOut() async {
    try? await Clerk.shared.auth.signOut()
    me = nil
    phase = .signedOut
  }
}
