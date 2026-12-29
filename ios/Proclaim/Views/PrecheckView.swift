import SwiftUI
import UniformTypeIdentifiers

/// Pick an ANSI X12 837 file, send it to /api/v1/check, and show every claim's verdict, fixes and dollars at risk.
struct PrecheckView: View {
  @Environment(SessionStore.self) private var session
  @State private var importing = false
  @State private var running = false
  @State private var fileName: String?
  @State private var response: CheckResponse?
  @State private var error: String?
  @State private var filter: Filter = .all

  enum Filter: String, CaseIterable, Identifiable {
    case all = "All", fix = "Fix first", review = "Review", ready = "Ready"
    var id: String { rawValue }
  }

  static let types: [UTType] = [UTType("com.proclaimhealth.x12"), .plainText, .text, .data].compactMap { $0 }

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 16) {
          Card {
            VStack(alignment: .leading, spacing: 12) {
              Text("Check claims before you submit").font(.title3.bold())
              Text("Choose an 837P (professional) or 837I (institutional) file exported from your EHR or practice management system. Nothing is stored; results stay on this screen.")
                .font(.subheadline).foregroundStyle(.secondary)
              Button {
                importing = true
              } label: {
                Label(running ? "Checking…" : "Choose 837 file", systemImage: "doc.badge.plus")
              }
              .buttonStyle(GradientButtonStyle())
              .disabled(running)
              Button {
                Task { await runSample() }
              } label: {
                Label("Try a sample file", systemImage: "sparkles")
                  .font(.subheadline.weight(.semibold))
                  .frame(maxWidth: .infinity)
                  .padding(.vertical, 10)
                  .overlay(Capsule().strokeBorder(Theme.cardStroke))
              }
              .disabled(running)
              .accessibilityHint("Checks 25 synthetic test claims so you can see how results look")
              if let fileName { Label(fileName, systemImage: "doc.text").font(.footnote).foregroundStyle(.secondary) }
            }
          }
          if running { ProgressView("Parsing and checking claims…").frame(maxWidth: .infinity).padding() }
          if let error {
            Card { Label(error, systemImage: "exclamationmark.triangle.fill").foregroundStyle(Theme.danger) }
          }
          if let r = response { results(r) }
        }
        .padding()
        .frame(maxWidth: 820)
        .frame(maxWidth: .infinity)
      }
      .navigationTitle("Precheck")
      .proclaimBackground()
      .sensoryFeedback(.success, trigger: response?.results.count ?? -1) { _, new in new > 0 }
      .sensoryFeedback(.error, trigger: error) { _, new in new != nil }
      .navigationDestination(for: ClaimResult.self) { ClaimResultView(result: $0) }
      .fileImporter(isPresented: $importing, allowedContentTypes: Self.types) { picked in
        Task { await run(picked) }
      }
    }
  }

  @ViewBuilder private func results(_ r: CheckResponse) -> some View {
    LazyVGrid(columns: [GridItem(.adaptive(minimum: 150), spacing: 12)], spacing: 12) {
      MetricTile(title: "Recoverable", value: r.dollarsAtRisk.dollars, systemImage: "dollarsign.circle")
      MetricTile(title: "Fix first", value: "\(r.fixBeforeSubmit) of \(r.claims)", systemImage: "exclamationmark.shield")
      MetricTile(title: "Review", value: "\(r.review)", systemImage: "eye")
      MetricTile(title: "Ready", value: "\(r.ready)", systemImage: "checkmark.seal")
    }
    if let s = r.source {
      Text("\(s.transaction) file\(s.testFile ? " (test indicator T)" : "") · engine \(r.engineVersion)")
        .font(.caption).foregroundStyle(.secondary)
      ForEach(s.warnings.prefix(5), id: \.self) { Label($0, systemImage: "info.circle").font(.caption).foregroundStyle(Theme.gold) }
    }
    Picker("Show", selection: $filter) { ForEach(Filter.allCases) { Text($0.rawValue).tag($0) } }
      .pickerStyle(.segmented)
    let rows = r.results
      .filter { switch filter { case .all: true; case .fix: $0.verdict == "fix_before_submit"; case .review: $0.verdict == "review"; case .ready: $0.verdict == "ready" } }
      .sorted { $0.dollarsAtRisk > $1.dollarsAtRisk }
    if rows.isEmpty { Text("No claims in this view.").foregroundStyle(.secondary).frame(maxWidth: .infinity).padding() }
    LazyVStack(spacing: 10) {
      ForEach(rows) { c in
        NavigationLink(value: c) { ClaimRow(result: c) }
          .buttonStyle(.plain)
          .accessibilityElement(children: .combine)
          .accessibilityHint("Shows findings and fixes")
      }
    }
    Text(r.disclaimer).font(.caption2).foregroundStyle(.secondary)
  }

  private func run(_ picked: Result<URL, Error>) async {
    error = nil
    do {
      let url = try picked.get()
      let scoped = url.startAccessingSecurityScopedResource()
      defer { if scoped { url.stopAccessingSecurityScopedResource() } }
      let data = try Data(contentsOf: url)
      await check(data, name: url.lastPathComponent)
    } catch {
      self.error = "Couldn't open that file: \(error.localizedDescription)"
    }
  }

  /// The 25-claim synthetic 837P test file the site publishes (test indicator T, no real patients).
  private func runSample() async {
    error = nil
    running = true
    do {
      let (data, resp) = try await URLSession.shared.data(from: AppConfig.apiBaseURL.appendingPathComponent("samples/sample-837p.txt"))
      guard (resp as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.badServerResponse) }
      running = false
      await check(data, name: "Sample 837P (25 synthetic test claims)")
    } catch {
      running = false
      self.error = "Couldn't download the sample file. Check your connection and try again."
    }
  }

  private func check(_ data: Data, name: String) async {
    guard data.count <= 25 * 1024 * 1024 else { error = "That file is larger than 25 MB. Split it into smaller batches."; return }
    guard String(decoding: data.prefix(200), as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines).hasPrefix("ISA") else {
      error = "This isn't an ANSI X12 file. Choose the 837 file your system exports (it starts with ISA)."
      return
    }
    fileName = name
    running = true; defer { running = false }
    do {
      response = try await session.api.checkX12(data)
      filter = (response?.fixBeforeSubmit ?? 0) > 0 ? .fix : .all
    } catch APIError.hipaaRequired {
      await session.refresh()
    } catch {
      self.error = error.localizedDescription
    }
  }
}

struct ClaimRow: View {
  let result: ClaimResult
  var body: some View {
    Card(padding: 14) {
      VStack(alignment: .leading, spacing: 8) {
        HStack {
          Text(result.claimId).font(.headline.monospaced())
          Spacer()
          VerdictBadge(verdict: result.verdict)
        }
        Text(result.summary).font(.subheadline).foregroundStyle(.secondary).lineLimit(3)
        HStack {
          Text("Billed \(result.billed.dollars)").font(.caption)
          Spacer()
          if result.dollarsAtRisk > 0 {
            Text("\(result.dollarsAtRisk.dollars) at risk").font(.caption.bold()).foregroundStyle(Theme.gold)
          }
          Image(systemName: "chevron.right").font(.caption).foregroundStyle(.secondary)
        }
      }
    }
  }
}
