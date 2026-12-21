import SwiftUI

/// Denial totals from remittances (835s) the practice has uploaded.
struct DashboardView: View {
  @Environment(SessionStore.self) private var session
  @State private var summary: Summary?
  @State private var error: String?

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 16) {
          if let p = session.me?.practice {
            HStack(spacing: 12) {
              BrandMark(size: 44)
              VStack(alignment: .leading) {
                Text(p.name).font(.title3.bold())
                Text(summary?.specialtyLabel ?? "").font(.subheadline).foregroundStyle(.secondary)
              }
            }
          }
          if let s = summary {
            let open = s.byStatus.filter { !["paid", "written_off"].contains($0.status) }
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 150), spacing: 12)], spacing: 12) {
              MetricTile(title: "Denied", value: s.totalDeniedCents.dollars, systemImage: "xmark.octagon")
              MetricTile(title: "Recovered", value: s.recoveredCents.dollars, systemImage: "arrow.uturn.backward.circle")
              MetricTile(title: "Open", value: open.reduce(0) { $0 + $1.cents }.dollars, systemImage: "hourglass")
              MetricTile(title: "Open claims", value: "\(open.reduce(0) { $0 + $1.n })", systemImage: "tray.full")
            }
            Card {
              VStack(alignment: .leading, spacing: 12) {
                Text("By status").font(.headline)
                if s.byStatus.isEmpty {
                  Text("No denials yet. Upload an 835 remittance on the Denials tab, or run a precheck before you submit.")
                    .font(.subheadline).foregroundStyle(.secondary)
                }
                let maxCents = max(s.byStatus.map(\.cents).max() ?? 1, 1)
                ForEach(s.byStatus) { row in
                  VStack(alignment: .leading, spacing: 4) {
                    HStack {
                      Text(DenialStatus(rawValue: row.status)?.label ?? row.status).font(.subheadline)
                      Spacer()
                      Text("\(row.n) · \(row.cents.dollars)").font(.subheadline.monospacedDigit()).foregroundStyle(.secondary)
                    }
                    GeometryReader { g in
                      Capsule().fill(Theme.metallic).frame(width: max(6, g.size.width * CGFloat(row.cents) / CGFloat(maxCents)))
                    }
                    .frame(height: 6)
                  }
                }
              }
            }
          } else if let error {
            Card { Label(error, systemImage: "exclamationmark.triangle.fill").foregroundStyle(Theme.danger) }
          } else {
            ProgressView().frame(maxWidth: .infinity).padding(40)
          }
        }
        .padding()
        .frame(maxWidth: 820).frame(maxWidth: .infinity)
      }
      .navigationTitle("Dashboard")
      .proclaimBackground()
      .refreshable { await load() }
      .task { await load() }
    }
  }

  private func load() async {
    do { summary = try await session.api.get("/api/summary"); error = nil } catch { self.error = error.localizedDescription }
  }
}
