import Foundation
import ClerkKit

enum APIError: LocalizedError {
  case unauthenticated
  case onboardingRequired
  case hipaaRequired
  case billingRequired
  case server(status: Int, message: String)
  case decoding(String)

  var errorDescription: String? {
    switch self {
    case .unauthenticated: "Your session ended. Sign in again."
    case .onboardingRequired: "Finish setting up your practice first."
    case .hipaaRequired: "Sign the HIPAA release before sending claims."
    case .billingRequired: "Your practice needs an active Proclaim plan. Ask your administrator to start one on the web."
    case .server(_, let message): message
    case .decoding(let detail): "Unexpected response from Proclaim (\(detail))."
    }
  }
}

/// Talks to the Proclaim API with the signed-in user's Clerk session token.
struct APIClient: Sendable {
  var baseURL: URL = AppConfig.apiBaseURL

  private static let decoder: JSONDecoder = {
    let d = JSONDecoder()
    d.keyDecodingStrategy = .convertFromSnakeCase
    return d
  }()
  private static let encoder: JSONEncoder = {
    let e = JSONEncoder()
    e.keyEncodingStrategy = .convertToSnakeCase
    return e
  }()

  func get<T: Decodable>(_ path: String, query: [URLQueryItem] = []) async throws -> T {
    try await send(path, method: "GET", query: query)
  }

  func post<T: Decodable, B: Encodable>(_ path: String, json body: B, method: String = "POST") async throws -> T {
    try await send(path, method: method, body: try Self.encoder.encode(body), contentType: "application/json")
  }

  /// Sends an ANSI X12 837 file as-is; the server parses it and checks every claim.
  func checkX12(_ data: Data) async throws -> CheckResponse {
    try await send("/api/v1/check", method: "POST", body: data, contentType: "application/edi-x12")
  }

  /// Multipart upload of an 835 remittance or denial CSV to /api/uploads.
  func upload(fileName: String, data: Data) async throws -> UploadResult {
    let boundary = "proclaim-\(UUID().uuidString)"
    var body = Data()
    body.append("--\(boundary)\r\nContent-Disposition: form-data; name=\"file\"; filename=\"\(fileName.replacingOccurrences(of: "\"", with: "_"))\"\r\nContent-Type: text/plain\r\n\r\n".data(using: .utf8)!)
    body.append(data)
    body.append("\r\n--\(boundary)--\r\n".data(using: .utf8)!)
    return try await send("/api/uploads", method: "POST", body: body, contentType: "multipart/form-data; boundary=\(boundary)")
  }

  private func send<T: Decodable>(_ path: String, method: String, query: [URLQueryItem] = [], body: Data? = nil, contentType: String? = nil) async throws -> T {
    var comps = URLComponents(url: baseURL.appendingPathComponent(path), resolvingAgainstBaseURL: false)!
    if !query.isEmpty { comps.queryItems = query }
    var req = URLRequest(url: comps.url!)
    req.httpMethod = method
    req.timeoutInterval = 60
    req.setValue("application/json", forHTTPHeaderField: "Accept")
    if let contentType { req.setValue(contentType, forHTTPHeaderField: "Content-Type") }
    if let token = try await Clerk.shared.auth.getToken() {
      req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
    }
    req.httpBody = body

    let (data, response) = try await URLSession.shared.data(for: req)
    let status = (response as? HTTPURLResponse)?.statusCode ?? 0
    guard (200..<300).contains(status) else {
      let err = (try? Self.decoder.decode(ServerError.self, from: data))
      switch (status, err?.error) {
      case (401, _): throw APIError.unauthenticated
      case (403, "onboarding_required"): throw APIError.onboardingRequired
      case (_, "hipaa_required"), (409, "sign the HIPAA release first"): throw APIError.hipaaRequired
      case (402, _): throw APIError.billingRequired
      default:
        let detail = err?.errors?.prefix(3).map { "\($0.path): \($0.problem)" }.joined(separator: "\n")
        throw APIError.server(status: status, message: [err?.error ?? "Request failed (\(status)).", detail].compactMap { $0 }.joined(separator: "\n"))
      }
    }
    if T.self == Empty.self { return Empty() as! T }
    do { return try Self.decoder.decode(T.self, from: data) }
    catch { throw APIError.decoding(String(describing: error).prefix(160).description) }
  }
}

struct Empty: Codable {}
struct OK: Decodable { let ok: Bool? }
private struct ServerError: Decodable {
  let error: String?
  let errors: [FieldError]?
  struct FieldError: Decodable { let path: String; let problem: String }
}
