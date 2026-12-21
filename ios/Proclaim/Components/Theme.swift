import SwiftUI
import ClerkKitUI

/// Dark mode with metallic purple, pink and gold, matching the Proclaim web app.
enum Theme {
  static let background = Color(red: 0.035, green: 0.027, blue: 0.067)
  static let surface = Color(red: 0.085, green: 0.066, blue: 0.14)
  static let surfaceHigh = Color(red: 0.12, green: 0.095, blue: 0.19)
  static let purple = Color(red: 0.55, green: 0.36, blue: 0.96)
  static let pink = Color(red: 0.96, green: 0.36, blue: 0.70)
  static let gold = Color(red: 0.96, green: 0.78, blue: 0.38)
  static let danger = Color(red: 1.0, green: 0.38, blue: 0.42)
  static let ok = Color(red: 0.36, green: 0.86, blue: 0.62)

  /// Brushed-metal sweep: purple to pink to gold.
  static let metallic = LinearGradient(
    stops: [
      .init(color: purple, location: 0),
      .init(color: Color(red: 0.78, green: 0.45, blue: 0.95), location: 0.32),
      .init(color: pink, location: 0.58),
      .init(color: Color(red: 1.0, green: 0.86, blue: 0.62), location: 0.82),
      .init(color: gold, location: 1),
    ],
    startPoint: .topLeading, endPoint: .bottomTrailing)

  static let cardStroke = LinearGradient(
    colors: [purple.opacity(0.7), pink.opacity(0.35), gold.opacity(0.6)],
    startPoint: .topLeading, endPoint: .bottomTrailing)

  static let glow = RadialGradient(
    colors: [purple.opacity(0.35), pink.opacity(0.12), .clear],
    center: .topLeading, startRadius: 10, endRadius: 520)

  static let clerk = ClerkTheme(
    colors: .init(
      primary: pink,
      background: surface,
      input: surfaceHigh,
      danger: danger,
      success: ok,
      warning: gold,
      foreground: .white,
      mutedForeground: Color.white.opacity(0.62),
      primaryForeground: .white,
      inputForeground: .white,
      neutral: Color.white.opacity(0.5),
      ring: purple,
      muted: surfaceHigh,
      border: Color.white.opacity(0.14)))
}

struct Card<Content: View>: View {
  var padding: CGFloat = 18
  @ViewBuilder var content: Content
  var body: some View {
    content
      .padding(padding)
      .frame(maxWidth: .infinity, alignment: .leading)
      .background(Theme.surface, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
      .overlay(RoundedRectangle(cornerRadius: 20, style: .continuous).strokeBorder(Theme.cardStroke, lineWidth: 1))
  }
}

struct GradientButtonStyle: ButtonStyle {
  @Environment(\.isEnabled) private var enabled
  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .font(.headline)
      .foregroundStyle(.white)
      .padding(.vertical, 14).padding(.horizontal, 22)
      .frame(maxWidth: .infinity)
      .background(Theme.metallic.opacity(enabled ? 1 : 0.4), in: Capsule())
      .shadow(color: Theme.pink.opacity(0.35), radius: configuration.isPressed ? 4 : 14, y: 6)
      .scaleEffect(configuration.isPressed ? 0.98 : 1)
  }
}

struct BrandMark: View {
  var size: CGFloat = 40
  var body: some View {
    ZStack {
      RoundedRectangle(cornerRadius: size * 0.28, style: .continuous).fill(Theme.metallic)
      Image(systemName: "checkmark.shield.fill")
        .font(.system(size: size * 0.5, weight: .bold))
        .foregroundStyle(.white)
        .shadow(color: .black.opacity(0.25), radius: 2, y: 1)
    }
    .frame(width: size, height: size)
    .accessibilityHidden(true)
  }
}

struct MetricTile: View {
  let title: String
  let value: String
  var systemImage: String
  var body: some View {
    Card(padding: 14) {
      VStack(alignment: .leading, spacing: 6) {
        Label(title, systemImage: systemImage).font(.caption.weight(.semibold)).foregroundStyle(.secondary)
        Text(value).font(.title2.bold()).foregroundStyle(Theme.metallic).minimumScaleFactor(0.6).lineLimit(1)
      }
    }
  }
}

struct VerdictBadge: View {
  let verdict: String
  var body: some View {
    let (text, color): (String, Color) = switch verdict {
    case "ready": ("Ready", Theme.ok)
    case "fix_before_submit": ("Fix before submit", Theme.danger)
    default: ("Review", Theme.gold)
    }
    Text(text)
      .font(.caption.weight(.bold))
      .padding(.horizontal, 10).padding(.vertical, 4)
      .foregroundStyle(color)
      .background(color.opacity(0.14), in: Capsule())
      .overlay(Capsule().strokeBorder(color.opacity(0.5)))
  }
}

struct SeverityDot: View {
  let severity: String
  var body: some View {
    Circle().fill(color).frame(width: 10, height: 10)
  }
  var color: Color {
    switch severity {
    case "critical": Theme.danger
    case "high": Theme.pink
    case "revenue": Theme.gold
    default: Theme.purple
    }
  }
}

extension View {
  /// Screen background: near-black with a purple glow.
  func proclaimBackground() -> some View {
    background(ZStack { Theme.background; Theme.glow }.ignoresSafeArea())
      .scrollContentBackground(.hidden)
  }
}
