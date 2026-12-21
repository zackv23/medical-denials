import SwiftUI

struct MainTabView: View {
  var body: some View {
    TabView {
      PrecheckView()
        .tabItem { Label("Precheck", systemImage: "checkmark.shield") }
      DashboardView()
        .tabItem { Label("Dashboard", systemImage: "chart.bar.xaxis") }
      DenialsView()
        .tabItem { Label("Denials", systemImage: "tray.full") }
      AccountView()
        .tabItem { Label("Account", systemImage: "person.crop.circle") }
    }
  }
}
