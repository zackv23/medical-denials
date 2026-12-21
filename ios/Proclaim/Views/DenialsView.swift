import SwiftUI
import UniformTypeIdentifiers

/// Denied claims imported from 835 remittances, with status tracking and appeal letters.
struct DenialsView: View {
  @Environment(SessionStore.self) private var session
  @State private var denials: [Denial] = []
  @State private var status: DenialStatus?
  @State private var loading = true
  @State private var importing = false
  @State private var banner: String?
  @State private var error: String?

  var body: some View {
    NavigationStack {
      List {
        Section {
          Picker("Status", selection: $status) {
            Text("All").tag(DenialStatus?.none)
            ForEach(DenialStatus.allCases) { Text($0.label).tag(DenialStatus?.some($0)) }
          }
          if let banner { Label(banner, systemImage: "checkmark.circle.fill").foregroundStyle(Theme.ok) }
          if let error { Label(error, systemImage: "exclamationmark.triangle.fill").foregroundStyle(Theme.danger) }
        }
        .listRowBackground(Theme.surface)
        if !loading && denials.isEmpty {
          Section {
            Text("No denials here. Tap + to upload an 835 remittance (ERA) or a denial CSV.").foregroundStyle(.secondary)
          }
          .listRowBackground(Theme.surface)
        }
        Section {
          ForEach(denials) { d in
            NavigationLink(value: d) {
              VStack(alignment: .leading, spacing: 4) {
                HStack {
                  Text(d.claimId).font(.headline.monospaced())
                  Spacer()
                  Text(d.deniedCents.dollars).font(.subheadline.bold()).foregroundStyle(Theme.gold)
                }
                Text("CARC \(d.carc) · \(d.category ?? "Other")").font(.caption).foregroundStyle(.secondary)
                HStack {
                  Text(d.payer ?? "Payer not listed").font(.caption2).foregroundStyle(.secondary)
                  Spacer()
                  Text(DenialStatus(rawValue: d.status)?.label ?? d.status).font(.caption2.bold()).foregroundStyle(Theme.pink)
                }
              }
            }
          }
        }
        .listRowBackground(Theme.surface)
      }
      .overlay { if loading && denials.isEmpty { ProgressView() } }
      .navigationTitle("Denials")
      .proclaimBackground()
      .navigationDestination(for: Denial.self) { DenialDetailView(denial: $0) { await load() } }
      .toolbar {
        Button { importing = true } label: { Image(systemName: "plus") }
          .accessibilityLabel("Upload 835 or CSV")
      }
      .fileImporter(isPresented: $importing, allowedContentTypes: PrecheckView.types + [.commaSeparatedText]) { r in
        Task { await upload(r) }
      }
      .refreshable { await load() }
      .task(id: status) { await load() }
    }
  }

  private func load() async {
    loading = true; defer { loading = false }
    do {
      let list: DenialList = try await session.api.get("/api/claims", query: status.map { [URLQueryItem(name: "status", value: $0.rawValue)] } ?? [])
      denials = list.claims; error = nil
    } catch { self.error = error.localizedDescription }
  }

  private func upload(_ picked: Result<URL, Error>) async {
    banner = nil; error = nil
    do {
      let url = try picked.get()
      let scoped = url.startAccessingSecurityScopedResource()
      defer { if scoped { url.stopAccessingSecurityScopedResource() } }
      let data = try Data(contentsOf: url)
      let r = try await session.api.upload(fileName: url.lastPathComponent, data: data)
      banner = r.claimsImported > 0
        ? "Imported \(r.claimsImported) denied claim\(r.claimsImported == 1 ? "" : "s") (\(r.deniedCents.dollars))."
        : "Uploaded. No denials found in that file (\(r.kind))."
      await load()
    } catch APIError.hipaaRequired { await session.refresh() }
    catch { self.error = error.localizedDescription }
  }
}

struct DenialDetailView: View {
  @Environment(SessionStore.self) private var session
  @State var denial: Denial
  var onChange: () async -> Void
  @State private var letter: String?
  @State private var error: String?

  var body: some View {
    Form {
      Section("Denial") {
        LabeledContent("Claim", value: denial.claimId)
        LabeledContent("Payer", value: denial.payer ?? "Not listed")
        LabeledContent("Denied", value: denial.deniedCents.dollars)
        LabeledContent("Reason (CARC)", value: denial.carc)
        if let c = denial.category { LabeledContent("Category", value: c) }
      }
      if let a = denial.recommendedAction { Section("Recommended action") { Text(a) } }
      Section("Status") {
        Picker("Status", selection: Binding(get: { denial.status }, set: { s in Task { await setStatus(s) } })) {
          ForEach(DenialStatus.allCases) { Text($0.label).tag($0.rawValue) }
        }
      }
      Section("Appeal letter") {
        if let letter {
          Text(letter).font(.footnote).textSelection(.enabled)
          ShareLink(item: letter) { Label("Share or print", systemImage: "square.and.arrow.up") }
        } else {
          Button("Draft appeal letter") { Task { await draft() } }
        }
      }
      if let error { Section { Text(error).foregroundStyle(Theme.danger) } }
    }
    .navigationTitle(denial.claimId)
    .navigationBarTitleDisplayMode(.inline)
    .proclaimBackground()
  }

  private func setStatus(_ s: String) async {
    let old = denial.status
    denial.status = s
    do { let _: OK = try await session.api.post("/api/claims/\(denial.id)", json: StatusUpdate(status: s), method: "PATCH"); await onChange() }
    catch { denial.status = old; self.error = error.localizedDescription }
  }
  private func draft() async {
    do { let r: AppealLetter = try await session.api.get("/api/claims/\(denial.id)/appeal"); letter = r.letter }
    catch { self.error = error.localizedDescription }
  }
}
