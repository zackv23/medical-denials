import SwiftUI

struct ClaimResultView: View {
  let result: ClaimResult

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 14) {
        Card {
          VStack(alignment: .leading, spacing: 10) {
            HStack { Text(result.form).font(.caption.bold()).foregroundStyle(.secondary); Spacer(); VerdictBadge(verdict: result.verdict) }
            Text(result.summary).font(.body)
            HStack(spacing: 18) {
              stat("Billed", result.billed.dollars)
              stat("At risk", result.dollarsAtRisk.dollars)
              stat("Denial risk", result.denialRisk.capitalized)
            }
            if !result.predictedCarcs.isEmpty {
              Text("Likely payer codes: " + result.predictedCarcs.map { "CARC \($0)" }.joined(separator: ", "))
                .font(.caption).foregroundStyle(.secondary)
            }
          }
        }
        if result.findings.isEmpty {
          Card { Label("No problems found. This claim is ready to submit.", systemImage: "checkmark.seal.fill").foregroundStyle(Theme.ok) }
        }
        ForEach(Array(result.findings.enumerated()), id: \.offset) { _, f in FindingCard(finding: f) }
      }
      .padding()
      .frame(maxWidth: 820).frame(maxWidth: .infinity)
    }
    .navigationTitle(result.claimId)
    .navigationBarTitleDisplayMode(.inline)
    .proclaimBackground()
    .toolbar {
      ShareLink(item: report) { Image(systemName: "square.and.arrow.up") }
    }
  }

  private func stat(_ label: String, _ value: String) -> some View {
    VStack(alignment: .leading, spacing: 2) {
      Text(label).font(.caption2).foregroundStyle(.secondary)
      Text(value).font(.subheadline.bold()).foregroundStyle(Theme.metallic)
    }
  }

  /// Plain-text worklist for the biller (no patient names are in the result).
  private var report: String {
    var s = "Proclaim precheck: claim \(result.claimId) (\(result.form))\n\(result.summary)\n"
    for (i, f) in result.findings.enumerated() {
      s += "\n\(i + 1). [\(f.severity)] \(f.title)\n   \(f.message)\n   Fix: \(f.fix)\n"
      if let c = f.predictedCarc { s += "   Likely CARC \(c)\(f.predictedRarc.map { " / RARC \($0)" } ?? "")\n" }
      if f.dollarsAtRisk > 0 { s += "   At risk: \(f.dollarsAtRisk.dollars)\n" }
    }
    return s
  }
}

struct FindingCard: View {
  let finding: Finding
  var body: some View {
    Card(padding: 16) {
      VStack(alignment: .leading, spacing: 10) {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
          SeverityDot(severity: finding.severity)
          Text(finding.title).font(.headline)
          Spacer()
          if finding.dollarsAtRisk > 0 { Text(finding.dollarsAtRisk.dollars).font(.subheadline.bold()).foregroundStyle(Theme.gold) }
        }
        Text(finding.message).font(.subheadline)
        VStack(alignment: .leading, spacing: 4) {
          Text("How to fix").font(.caption.bold()).foregroundStyle(Theme.pink)
          Text(finding.fix).font(.subheadline)
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.surfaceHigh, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        ScrollView(.horizontal, showsIndicators: false) { HStack(spacing: 8) {
          tag(finding.severity.capitalized)
          if let f = finding.field { tag("Field \(f)") }
          if !finding.lines.isEmpty { tag("Line " + finding.lines.map(String.init).joined(separator: ", ")) }
          if let c = finding.predictedCarc { tag("CARC \(c)") }
          if let r = finding.predictedRarc { tag("RARC \(r)") }
          if let code = finding.suggestedCode { tag("Suggest \(code)") }
        } }
        .font(.caption2)
      }
    }
  }
  private func tag(_ t: String) -> some View {
    Text(t).padding(.horizontal, 8).padding(.vertical, 3).background(Color.white.opacity(0.06), in: Capsule())
  }
}
