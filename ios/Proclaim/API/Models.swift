import Foundation

// MARK: - Account

struct Me: Decodable {
  let user: User
  let practice: Practice
  let hipaaSigned: Bool
  struct User: Decodable { let id: String; let email: String; let name: String }
  struct Practice: Decodable { let id: String; let name: String; let doctorCount: Int; let specialty: String }
}

enum Specialty: String, CaseIterable, Identifiable, Codable {
  case primaryCare = "primary_care", pediatrics, acuteCare = "acute_care", other
  var id: String { rawValue }
  var label: String {
    switch self {
    case .primaryCare: "Primary care"
    case .pediatrics: "Pediatrics"
    case .acuteCare: "Urgent / acute care"
    case .other: "Other"
    }
  }
}

struct OnboardRequest: Encodable { let practiceName: String; let doctorCount: Int; let specialty: String; let name: String }

struct HipaaInfo: Decodable {
  let formVersion: String
  let text: String
  let entityName: String
}
struct HipaaSignRequest: Encodable {
  let entityName: String; let signerName: String; let signerTitle: String; let npi: String; let signature: String; let agree: Bool
}

// MARK: - Dashboard

struct Summary: Decodable {
  let byStatus: [StatusCount]
  let totalDeniedCents: Int
  let recoveredCents: Int
  let specialtyLabel: String
  struct StatusCount: Decodable, Identifiable { let status: String; let n: Int; let cents: Int; var id: String { status } }
}

// MARK: - Denials (from 835 remittances)

struct DenialList: Decodable { let claims: [Denial] }
struct Denial: Decodable, Identifiable, Hashable {
  let id: String
  let claimId: String
  let payer: String?
  let deniedCents: Int
  let carc: String
  let category: String?
  let recommendedAction: String?
  var status: String
  let notes: String?
  let createdAt: String
}
enum DenialStatus: String, CaseIterable, Identifiable {
  case new, inReview = "in_review", appealed, resubmitted, paid, writtenOff = "written_off"
  var id: String { rawValue }
  var label: String {
    switch self {
    case .new: "New"
    case .inReview: "In review"
    case .appealed: "Appealed"
    case .resubmitted: "Resubmitted"
    case .paid: "Paid"
    case .writtenOff: "Written off"
    }
  }
}
struct StatusUpdate: Encodable { let status: String }
struct AppealLetter: Decodable { let letter: String }
struct UploadResult: Decodable { let kind: String; let claimsImported: Int; let deniedCents: Int }

// MARK: - Pre-submission claim check (/api/v1/check)

struct CheckResponse: Decodable {
  let engineVersion: String
  let claims: Int
  let ready: Int
  let fixBeforeSubmit: Int
  let review: Int
  let dollarsAtRisk: Double
  let results: [ClaimResult]
  let disclaimer: String
  let source: Source?
  struct Source: Decodable { let format: String; let transaction: String; let testFile: Bool; let warnings: [String] }
}

struct ClaimResult: Decodable, Identifiable, Hashable {
  let claimId: String
  let form: String
  let verdict: String
  let denialRisk: String
  let summary: String
  let billed: Double
  let dollarsAtRisk: Double
  let predictedCarcs: [String]
  let findings: [Finding]
  var id: String { claimId }
}

struct Finding: Decodable, Identifiable, Hashable {
  let rule: String
  let kind: String
  let severity: String
  let title: String
  let field: String?
  let message: String
  let fix: String
  let predictedCarc: String?
  let predictedRarc: String?
  let dollarsAtRisk: Double
  let lines: [Int]
  let suggestedCode: String?
  var id: String { "\(rule)-\(field ?? "")-\(lines.map(String.init).joined(separator: ","))-\(suggestedCode ?? "")" }
}

extension Int {
  var dollars: String { (Double(self) / 100).formatted(.currency(code: "USD")) }
}
extension Double {
  var dollars: String { formatted(.currency(code: "USD")) }
}
