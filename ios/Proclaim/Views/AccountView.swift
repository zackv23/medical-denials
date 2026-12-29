import SwiftUI
import ClerkKit
import ClerkKitUI

struct AccountView: View {
  @Environment(Clerk.self) private var clerk
  @Environment(SessionStore.self) private var session
  @State private var showProfile = false
  @State private var confirmDelete = false
  @State private var deleting = false
  @State private var error: String?

  var body: some View {
    NavigationStack {
      Form {
        if let me = session.me {
          Section("Practice") {
            LabeledContent("Name", value: me.practice.name)
            LabeledContent("Specialty", value: Specialty(rawValue: me.practice.specialty)?.label ?? me.practice.specialty)
            LabeledContent("Doctors", value: "\(me.practice.doctorCount)")
            LabeledContent("HIPAA release", value: me.hipaaSigned ? "Signed" : "Not signed")
          }
          Section("You") {
            LabeledContent("Name", value: me.user.name)
            LabeledContent("Email", value: me.user.email)
            Button("Profile and security") { showProfile = true }
          }
        }
        Section("Help") {
          Link("Privacy policy", destination: AppConfig.privacyURL)
          Link("Support", destination: AppConfig.supportURL)
          LabeledContent("Version", value: Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "")
        }
        Section {
          Button("Sign out") { Task { await session.signOut() } }
          Button(deleting ? "Deleting…" : "Delete account and practice data", role: .destructive) { confirmDelete = true }
            .disabled(deleting)
        } footer: {
          Text("Deleting removes your practice, its claims, files and keys from Proclaim and closes your sign-in. This can't be undone.")
        }
        if let error { Section { Text(error).foregroundStyle(Theme.danger) } }
      }
      .navigationTitle("Account")
      .proclaimBackground()
      .refreshable { await session.refresh() }
      .sheet(isPresented: $showProfile) { UserProfileView().environment(\.clerkTheme, Theme.clerk) }
      .confirmationDialog("Delete your Proclaim account?", isPresented: $confirmDelete, titleVisibility: .visible) {
        Button("Delete everything", role: .destructive) { Task { await deleteAccount() } }
      } message: {
        Text("Your practice's claims, uploads and API keys are deleted now.")
      }
    }
  }

  private struct DeleteRequest: Encodable { let confirm: String }

  private func deleteAccount() async {
    deleting = true; defer { deleting = false }
    do {
      let _: OK = try await session.api.post("/api/account", json: DeleteRequest(confirm: "DELETE"), method: "DELETE")
      _ = try? await clerk.user?.delete()
      await session.signOut()
    } catch { self.error = error.localizedDescription }
  }
}
