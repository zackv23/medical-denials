import SwiftUI

/// The practice signs the HIPAA release (business associate terms) before any claim data is sent.
struct HipaaView: View {
  @Environment(SessionStore.self) private var session
  @State private var info: HipaaInfo?
  @State private var signerName = ""
  @State private var signerTitle = ""
  @State private var npi = ""
  @State private var signature = ""
  @State private var agree = false
  @State private var saving = false
  @State private var error: String?

  var body: some View {
    NavigationStack {
      Form {
        Section {
          Text("Claims contain protected health information. An authorized person at \(session.me?.practice.name ?? "your practice") signs this release once.")
            .foregroundStyle(.secondary)
        }
        Section("Release (\(info?.formVersion ?? "…"))") {
          if let info {
            ScrollView { Text(info.text).font(.footnote).frame(maxWidth: .infinity, alignment: .leading) }
              .frame(minHeight: 180, maxHeight: 280)
          } else { ProgressView() }
        }
        Section("Signer") {
          TextField("Full name", text: $signerName).textContentType(.name)
          TextField("Title (e.g. Practice Manager)", text: $signerTitle).textContentType(.jobTitle)
          TextField("Practice NPI (optional)", text: $npi).keyboardType(.numberPad)
          TextField("Type your full name to sign", text: $signature)
            .font(.system(.body, design: .serif).italic())
          Toggle("I am authorized to sign for this practice and agree to the release.", isOn: $agree)
        }
        if let error { Section { Text(error).foregroundStyle(Theme.danger) } }
        Section {
          Button(saving ? "Signing…" : "Sign release") { Task { await sign() } }
            .buttonStyle(GradientButtonStyle())
            .disabled(saving || !agree || signerName.isEmpty || signerTitle.isEmpty || signature.isEmpty)
            .listRowBackground(Color.clear)
          Button("Sign out", role: .destructive) { Task { await session.signOut() } }
            .frame(maxWidth: .infinity).listRowBackground(Color.clear)
        }
      }
      .navigationTitle("HIPAA release")
      .proclaimBackground()
      .task {
        do { info = try await session.api.get("/api/hipaa") } catch { self.error = error.localizedDescription }
        if signerName.isEmpty { signerName = session.me?.user.name ?? "" }
      }
    }
  }

  private func sign() async {
    saving = true; defer { saving = false }
    do {
      let _: OK = try await session.api.post("/api/hipaa", json: HipaaSignRequest(
        entityName: info?.entityName ?? session.me?.practice.name ?? "", signerName: signerName.trimmingCharacters(in: .whitespaces),
        signerTitle: signerTitle.trimmingCharacters(in: .whitespaces), npi: npi, signature: signature.trimmingCharacters(in: .whitespaces), agree: agree))
      await session.refresh()
    } catch { self.error = error.localizedDescription }
  }
}
