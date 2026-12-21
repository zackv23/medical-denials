import SwiftUI
import ClerkKit
import ClerkKitUI

struct WelcomeView: View {
  @Environment(Clerk.self) private var clerk
  @State private var authMode: AuthView.Mode?

  var body: some View {
    VStack(spacing: 28) {
      Spacer()
      BrandMark(size: 88)
      VStack(spacing: 10) {
        Text("Proclaim")
          .font(.system(size: 44, weight: .heavy, design: .rounded))
          .foregroundStyle(Theme.metallic)
        Text("Catch claim denials before you submit.")
          .font(.title3.weight(.semibold))
          .multilineTextAlignment(.center)
        Text("Check 837 claim files for missing documentation, CPT and ICD-10 mismatches and payer rules. Get the fix and the dollars at stake for every claim.")
          .font(.callout)
          .foregroundStyle(.secondary)
          .multilineTextAlignment(.center)
      }
      VStack(alignment: .leading, spacing: 12) {
        Bullet("doc.text.magnifyingglass", "Upload an 837P or 837I file from Files")
        Bullet("exclamationmark.shield", "See each likely denial with the payer's reason code")
        Bullet("dollarsign.circle", "Know what you recover by fixing it first")
      }
      Spacer()
      VStack(spacing: 12) {
        Button("Create an account") { authMode = .signUp }.buttonStyle(GradientButtonStyle())
        Button("Sign in") { authMode = .signIn }
          .font(.headline)
          .frame(maxWidth: .infinity).padding(.vertical, 12)
          .overlay(Capsule().strokeBorder(Theme.cardStroke))
      }
      Text("For primary care, pediatric and urgent care practices.")
        .font(.footnote).foregroundStyle(.secondary)
    }
    .padding(28)
    .frame(maxWidth: 560)
    .proclaimBackground()
    .onChange(of: clerk.user?.id) { _, id in if id != nil { authMode = nil } }
    .sheet(item: $authMode) { mode in
      AuthView(mode: mode).environment(\.clerkTheme, Theme.clerk)
    }
  }
}

extension AuthView.Mode: @retroactive Identifiable {
  public var id: String { rawValue }
}

private struct Bullet: View {
  let icon: String, text: String
  init(_ icon: String, _ text: String) { self.icon = icon; self.text = text }
  var body: some View {
    HStack(spacing: 12) {
      Image(systemName: icon).font(.title3).foregroundStyle(Theme.metallic).frame(width: 28)
      Text(text).font(.subheadline)
    }
  }
}
