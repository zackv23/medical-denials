import SwiftUI
import ClerkKit

/// First sign-in: create the practice (POST /api/onboard).
struct OnboardingView: View {
  @Environment(Clerk.self) private var clerk
  @Environment(SessionStore.self) private var session
  @State private var practiceName = ""
  @State private var yourName = ""
  @State private var doctors = 1
  @State private var specialty: Specialty = .primaryCare
  @State private var saving = false
  @State private var error: String?

  var body: some View {
    NavigationStack {
      Form {
        Section {
          Text("Tell us about your practice so checks use the right rules.").foregroundStyle(.secondary)
        }
        Section("Practice") {
          TextField("Practice name", text: $practiceName).textContentType(.organizationName)
          Picker("Specialty", selection: $specialty) {
            ForEach(Specialty.allCases) { Text($0.label).tag($0) }
          }
          Stepper("Doctors: \(doctors)", value: $doctors, in: 1...1000)
        }
        Section("You") {
          TextField("Your full name", text: $yourName).textContentType(.name)
        }
        if let error { Section { Text(error).foregroundStyle(Theme.danger) } }
        Section {
          Button(saving ? "Saving…" : "Continue") { Task { await save() } }
            .buttonStyle(GradientButtonStyle())
            .disabled(saving || practiceName.trimmingCharacters(in: .whitespaces).isEmpty)
            .listRowBackground(Color.clear)
          Button("Sign out", role: .destructive) { Task { await session.signOut() } }
            .frame(maxWidth: .infinity)
            .listRowBackground(Color.clear)
        }
      }
      .navigationTitle("Set up your practice")
      .proclaimBackground()
      .onAppear {
        if yourName.isEmpty, let u = clerk.user { yourName = [u.firstName, u.lastName].compactMap { $0 }.joined(separator: " ") }
      }
    }
  }

  private func save() async {
    saving = true; defer { saving = false }
    do {
      let _: OK = try await session.api.post("/api/onboard", json: OnboardRequest(
        practiceName: practiceName.trimmingCharacters(in: .whitespaces), doctorCount: doctors,
        specialty: specialty.rawValue, name: yourName.trimmingCharacters(in: .whitespaces)))
      await session.refresh()
    } catch { self.error = error.localizedDescription }
  }
}
