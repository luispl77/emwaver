/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

import UIKit

/// Everything the shell needs to know about the web app it wraps.
enum ShellConfig {
    /// The page the app opens on.
    static let startURL = URL(string: "https://emwaver.ai/")!

    /// Hosts that stay inside the app (this domain and its subdomains).
    /// Anything else opens in Safari (SFSafariViewController).
    static let appDomain = "emwaver.ai"

    /// Native sign-in: Google refuses OAuth inside WKWebView, so sign-in runs in
    /// ASWebAuthenticationSession and ends at emwaver://signed-in?code=…
    static let signInURL = URL(string: "https://emwaver.ai/signin?native=ios")!
    static let callbackScheme = "emwaver"
    static let callbackHost = "signed-in"
    static let redeemBaseURL = URL(string: "https://emwaver.ai/api/auth/redeem")!

    /// Matches the Lab's --paper (#0A0E16) so nothing flashes white.
    static let backgroundColor = UIColor(red: 10.0 / 255.0, green: 14.0 / 255.0, blue: 22.0 / 255.0, alpha: 1)

    /// Script message handler names (window.webkit.messageHandlers.<name>).
    static let midiHandlerName = "emwmidi"
    static let nativeHandlerName = "emwnative"

    /// CFBundleShortVersionString, e.g. "1.1" (window.emwNative.version).
    static var shortVersion: String {
        Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "0"
    }

    static func isAppHost(_ host: String?) -> Bool {
        guard let h = host?.lowercased(), !h.isEmpty else { return false }
        return h == appDomain || h.hasSuffix("." + appDomain)
    }

    /// The redeem URL for a one-time sign-in code.
    static func redeemURL(code: String) -> URL? {
        var c = URLComponents(url: redeemBaseURL, resolvingAgainstBaseURL: false)
        c?.queryItems = [URLQueryItem(name: "code", value: code)]
        return c?.url
    }
}
