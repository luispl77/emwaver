/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

import Foundation

/// Client for the IR API on emwaver.ai.
///
/// This is the app's only network dependency. Everything else -- remotes, saved
/// signals, device control -- is local. The API fronts two things the phone
/// cannot reasonably carry: IRDB (the crowd-sourced remote database) and
/// IrpTransmogrifier, which turns a protocol code into the microsecond pulse
/// train the device transmits.
///
/// Mirrors the Android `IrApiClient.java`.
final class IrApiClient {

    static let defaultBaseURL = "https://emwaver.ai"

    /// One remote key as IRDB stores it: a protocol plus device/subdevice/function.
    struct IrCode: Decodable, Identifiable {
        var id: String { "\(functionName)/\(device)/\(subdevice)/\(function)" }
        var functionName: String
        var protocolName: String
        var device: Int
        var subdevice: Int
        var function: Int

        private enum CodingKeys: String, CodingKey {
            case functionname, name, protocolName = "protocol", device, subdevice, function
        }

        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            functionName = (try? c.decode(String.self, forKey: .functionname))
                ?? (try? c.decode(String.self, forKey: .name)) ?? "key"
            protocolName = (try? c.decode(String.self, forKey: .protocolName)) ?? ""
            device = (try? c.decode(Int.self, forKey: .device)) ?? -1
            subdevice = (try? c.decode(Int.self, forKey: .subdevice)) ?? -1
            function = (try? c.decode(Int.self, forKey: .function)) ?? -1
        }

        init(functionName: String, protocolName: String, device: Int, subdevice: Int, function: Int) {
            self.functionName = functionName
            self.protocolName = protocolName
            self.device = device
            self.subdevice = subdevice
            self.function = function
        }
    }

    /// A rendered pulse train, ready to transmit.
    struct RenderedSignal: Decodable {
        var frequencyHz: Int = 38000
        var introUs: [Int] = []
        var repeatUs: [Int] = []
        var endingUs: [Int] = []
        var repeatCount: Int = 1

        /// intro + repeat, which is what a single key press sends.
        var flattened: [Int] { introUs + repeatUs }
    }

    enum ApiError: LocalizedError {
        case unavailable
        case status(Int)
        case malformed

        var errorDescription: String? {
            switch self {
            case .unavailable: return "The IR service is not available right now."
            case .status(let code): return "IR API returned \(code)."
            case .malformed: return "IR API returned something unexpected."
            }
        }
    }

    private let baseURL: String
    private let session: URLSession

    init(baseURL: String = IrApiClient.defaultBaseURL) {
        self.baseURL = baseURL.hasSuffix("/") ? String(baseURL.dropLast()) : baseURL
        let config = URLSessionConfiguration.default
        config.timeoutIntervalForRequest = 20
        self.session = URLSession(configuration: config)
    }

    // MARK: - Browse

    func brands() async throws -> [String] {
        try await stringList(path: "/api/ir/brands", key: "brands")
    }

    func deviceTypes(brand: String) async throws -> [String] {
        try await stringList(path: "/api/ir/brands/\(encode(brand))/devices", key: "deviceTypes")
    }

    /// Without device/subdevice this lists the code files for a brand + type.
    func codeFiles(brand: String, deviceType: String) async throws -> [String] {
        let body = try await getJson(path: "/api/ir/codes?brand=\(encode(brand))&type=\(encode(deviceType))")
        guard let files = body["files"] as? [Any] else { return [] }
        return files.compactMap { entry in
            if let dict = entry as? [String: Any] { return dict["name"] as? String }
            return entry as? String
        }
    }

    func codes(brand: String, deviceType: String, device: String, subdevice: String) async throws -> [IrCode] {
        var path = "/api/ir/codes?brand=\(encode(brand))&type=\(encode(deviceType))"
        if !device.isEmpty { path += "&device=\(encode(device))" }
        if !subdevice.isEmpty { path += "&sub=\(encode(subdevice))" }

        let body = try await getJson(path: path)
        guard let rows = body["codes"] else { return [] }
        let data = try JSONSerialization.data(withJSONObject: rows)
        return (try? JSONDecoder().decode([IrCode].self, from: data)) ?? []
    }

    // MARK: - Render / decode

    /// Turn a protocol code into microsecond pulses plus its carrier frequency.
    func render(protocolName: String, device: Int, subdevice: Int, function: Int) async throws -> RenderedSignal {
        var params: [String: Int] = ["D": device, "F": function]
        if subdevice >= 0 { params["S"] = subdevice }
        let body = try await postJson(path: "/api/ir/render",
                                      body: ["protocol": protocolName, "params": params])
        let data = try JSONSerialization.data(withJSONObject: body)
        guard let signal = try? JSONDecoder().decode(RenderedSignal.self, from: data) else {
            throw ApiError.malformed
        }
        return signal
    }

    /// Best-effort: name the protocol behind a captured pulse train.
    func decode(frequencyHz: Int, timingsUs: [Int]) async throws -> IrCode? {
        let body = try await postJson(path: "/api/ir/decode",
                                      body: ["frequencyHz": frequencyHz, "timingsUs": timingsUs])
        guard let name = body["protocol"] as? String, !name.isEmpty else { return nil }
        let params = body["params"] as? [String: Any] ?? [:]
        return IrCode(functionName: name,
                      protocolName: name,
                      device: params["D"] as? Int ?? -1,
                      subdevice: params["S"] as? Int ?? -1,
                      function: params["F"] as? Int ?? -1)
    }

    /// True when the render/decode sidecar is up. Browsing works regardless.
    func healthy() async -> Bool {
        guard let body = try? await getJson(path: "/api/ir/health") else { return false }
        return body["available"] as? Bool ?? false
    }

    // MARK: - Transport

    private func getJson(path: String) async throws -> [String: Any] {
        guard let url = URL(string: baseURL + path) else { throw ApiError.malformed }
        return try await execute(URLRequest(url: url))
    }

    private func postJson(path: String, body: [String: Any]) async throws -> [String: Any] {
        guard let url = URL(string: baseURL + path) else { throw ApiError.malformed }
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONSerialization.data(withJSONObject: body)
        return try await execute(request)
    }

    private func execute(_ request: URLRequest) async throws -> [String: Any] {
        let (data, response) = try await session.data(for: request)
        if let http = response as? HTTPURLResponse, !(200..<300).contains(http.statusCode) {
            throw http.statusCode == 503 ? ApiError.unavailable : ApiError.status(http.statusCode)
        }
        guard let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            throw ApiError.malformed
        }
        return json
    }

    private func stringList(path: String, key: String) async throws -> [String] {
        let body = try await getJson(path: path)
        return (body[key] as? [String])?.filter { !$0.isEmpty } ?? []
    }

    private func encode(_ value: String) -> String {
        value.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? value
    }
}
