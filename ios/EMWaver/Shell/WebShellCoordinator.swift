/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

import AuthenticationServices
import SafariServices
import UIKit
import WebKit

extension Notification.Name {
    /// Posted by ContentView.onOpenURL with the URL as the object.
    static let emwaverOpenURL = Notification.Name("ai.emwaver.openURL")
}

/// Owns the web view: navigation policy, native sign-in, external links,
/// downloads, JS dialogs and media permissions.
final class WebShellCoordinator: NSObject, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate,
    WKScriptMessageHandler, ASWebAuthenticationPresentationContextProviding {

    private weak var webView: WKWebView?
    private var authSession: ASWebAuthenticationSession?
    private var downloadDestinations: [ObjectIdentifier: URL] = [:]
    private var openURLObserver: NSObjectProtocol?

    deinit {
        if let openURLObserver { NotificationCenter.default.removeObserver(openURLObserver) }
    }

    // MARK: - Setup

    func makeWebView() -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()  // persistent: the emw_id session cookie survives
        config.applicationNameForUserAgent = "Mobile/15E148 EMWaverApp/\(ShellConfig.shortVersion)"
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []

        let controller = config.userContentController
        MidiBridge.shared.install(into: controller)
        controller.add(WeakMessageHandler(self), contentWorld: .page, name: ShellConfig.nativeHandlerName)

        let webView = WKWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.allowsBackForwardNavigationGestures = true
        webView.allowsLinkPreview = false
        webView.isOpaque = false
        webView.backgroundColor = ShellConfig.backgroundColor
        webView.underPageBackgroundColor = ShellConfig.backgroundColor
        webView.scrollView.backgroundColor = ShellConfig.backgroundColor
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.scrollView.bounces = false  // no rubber-band, no pull-to-refresh
        if #available(iOS 16.4, *) {
            webView.isInspectable = true
        }

        self.webView = webView
        MidiBridge.shared.webView = webView

        openURLObserver = NotificationCenter.default.addObserver(
            forName: .emwaverOpenURL, object: nil, queue: .main
        ) { [weak self] note in
            if let url = note.object as? URL { self?.handleCallback(url) }
        }
        return webView
    }

    // MARK: - Navigation policy

    func webView(_ webView: WKWebView,
                 decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url else {
            decisionHandler(.allow)
            return
        }
        if navigationAction.shouldPerformDownload {
            decisionHandler(.download)
            return
        }

        let scheme = url.scheme?.lowercased() ?? ""
        let isMainFrame = navigationAction.targetFrame?.isMainFrame ?? true  // nil: new window

        if scheme == ShellConfig.callbackScheme {
            decisionHandler(.cancel)
            handleCallback(url)
            return
        }
        if ["about", "blob", "data", "javascript"].contains(scheme) {
            decisionHandler(.allow)
            return
        }
        if scheme != "http" && scheme != "https" {
            decisionHandler(.cancel)  // mailto:, tel:, sms:, itms-apps:, …
            UIApplication.shared.open(url)
            return
        }
        if isMainFrame, isSignInURL(url) {
            decisionHandler(.cancel)
            startSignIn(next: signInNext(from: url))
            return
        }
        if isMainFrame, !ShellConfig.isAppHost(url.host) || !ShellConfig.isInAppPath(url.path) {
            decisionHandler(.cancel)
            openExternally(url)
            return
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView,
                 decidePolicyFor navigationResponse: WKNavigationResponse,
                 decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        if let http = navigationResponse.response as? HTTPURLResponse,
           let disposition = http.value(forHTTPHeaderField: "Content-Disposition"),
           disposition.lowercased().hasPrefix("attachment") {
            decisionHandler(.download)
            return
        }
        decisionHandler(navigationResponse.canShowMIMEType ? .allow : .download)
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        download.delegate = self
    }

    private func reportTelemetry(kind: String, name: String, msg: String) {
        guard let url = URL(string: "https://\(ShellConfig.appDomain)/api/telemetry") else { return }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue("EMWaverApp/\(ShellConfig.shortVersion)", forHTTPHeaderField: "User-Agent")
        let body: [String: Any] = ["kind": kind, "name": name, "msg": String(msg.prefix(500))]
        req.httpBody = try? JSONSerialization.data(withJSONObject: body)
        URLSession.shared.dataTask(with: req).resume()
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        let ns = error as NSError
        if ns.code != NSURLErrorCancelled {
            reportTelemetry(kind: "native", name: "ios_load_fail", msg: "\(ns.domain) \(ns.code): \(error.localizedDescription)")
        }
        showLoadError(error)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        let ns = error as NSError
        if ns.code != NSURLErrorCancelled {
            reportTelemetry(kind: "native", name: "ios_nav_fail", msg: "\(ns.domain) \(ns.code): \(error.localizedDescription)")
        }
        showLoadError(error)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        reportTelemetry(kind: "native", name: "ios_webproc_terminated", msg: "WKWebView content process terminated")
        if webView.url != nil {
            webView.reload()
        } else {
            webView.load(URLRequest(url: ShellConfig.startURL))
        }
    }

    // MARK: - New windows (target=_blank, window.open)

    func webView(_ webView: WKWebView,
                 createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction,
                 windowFeatures: WKWindowFeatures) -> WKWebView? {
        guard let url = navigationAction.request.url else { return nil }
        let scheme = url.scheme?.lowercased() ?? ""
        if scheme == "http" || scheme == "https" {
            if isSignInURL(url) {
                startSignIn(next: signInNext(from: url))
            } else if ShellConfig.isAppHost(url.host), ShellConfig.isInAppPath(url.path) {
                webView.load(navigationAction.request)
            } else {
                openExternally(url)
            }
        } else if scheme != "about" && scheme != "javascript" && !scheme.isEmpty {
            UIApplication.shared.open(url)
        }
        return nil
    }

    // MARK: - Native sign-in

    /// Google (accounts.google.com), the Firebase auth handler, or the Lab's own
    /// /signin page — unless it is already the native variant.
    private func isSignInURL(_ url: URL) -> Bool {
        let host = url.host?.lowercased() ?? ""
        if host == "accounts.google.com" { return true }
        if url.path.hasPrefix("/__/auth/") { return true }
        if ShellConfig.isAppHost(host), url.path == "/signin" {
            let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
            return !items.contains { $0.name == "native" }
        }
        return false
    }

    private func signInNext(from url: URL) -> String? {
        guard ShellConfig.isAppHost(url.host), url.path == "/signin" else { return nil }
        return URLComponents(url: url, resolvingAgainstBaseURL: false)?
            .queryItems?.first { $0.name == "next" }?.value
    }

    private func startSignIn(next: String?) {
        guard authSession == nil else { return }
        var components = URLComponents(url: ShellConfig.signInURL, resolvingAgainstBaseURL: false)
        if let next, !next.isEmpty {
            let items = components?.queryItems ?? []
            components?.queryItems = items + [URLQueryItem(name: "next", value: next)]
        }
        guard let url = components?.url else { return }

        let session = ASWebAuthenticationSession(url: url, callbackURLScheme: ShellConfig.callbackScheme) { [weak self] callbackURL, error in
            DispatchQueue.main.async {
                guard let self else { return }
                self.authSession = nil
                if let callbackURL {
                    self.handleCallback(callbackURL)
                } else if let error, (error as? ASWebAuthenticationSessionError)?.code != .canceledLogin {
                    self.showAlert(title: "Sign-in failed", message: error.localizedDescription)
                }
            }
        }
        session.presentationContextProvider = self
        session.prefersEphemeralWebBrowserSession = false  // reuse the Safari Google login
        authSession = session
        if !session.start() {
            authSession = nil
            showAlert(title: "Sign-in failed", message: "Could not open the sign-in window.")
        }
    }

    /// emwaver://signed-in?code=<one-time code> → load the redeem URL, which sets
    /// the emw_id cookie in this web view's data store and redirects to /.
    private func handleCallback(_ url: URL) {
        guard url.scheme?.lowercased() == ShellConfig.callbackScheme else { return }
        let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        if url.host?.lowercased() == ShellConfig.callbackHost,
           let code = items.first(where: { $0.name == "code" })?.value, !code.isEmpty,
           let redeem = ShellConfig.redeemURL(code: code) {
            webView?.load(URLRequest(url: redeem))
        } else if let message = items.first(where: { $0.name == "error" })?.value {
            showAlert(title: "Sign-in failed", message: message)
        }
    }

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        if let window = webView?.window { return window }
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        for scene in scenes {
            if let window = scene.windows.first(where: { $0.isKeyWindow }) ?? scene.windows.first {
                return window
            }
        }
        return ASPresentationAnchor()
    }

    // MARK: - Messages from the page (window.emwNative)

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard ShellConfig.isAppHost(message.frameInfo.securityOrigin.host),
              let body = message.body as? [String: Any],
              let op = body["op"] as? String else { return }
        switch op {
        case "signin":
            startSignIn(next: body["next"] as? String)
        case "open":
            if let s = body["url"] as? String, let url = URL(string: s),
               let scheme = url.scheme?.lowercased(), scheme == "http" || scheme == "https" {
                openExternally(url)
            }
        default:
            break
        }
    }

    // MARK: - External links

    private func openExternally(_ url: URL) {
        guard let presenter = topViewController() else {
            UIApplication.shared.open(url)
            return
        }
        let safari = SFSafariViewController(url: url)
        safari.preferredControlTintColor = .label
        safari.preferredBarTintColor = ShellConfig.backgroundColor
        safari.dismissButtonStyle = .close
        presenter.present(safari, animated: true)
    }

    // MARK: - Downloads → share sheet

    func download(_ download: WKDownload,
                  decideDestinationUsing response: URLResponse,
                  suggestedFilename: String,
                  completionHandler: @escaping (URL?) -> Void) {
        let dir = FileManager.default.temporaryDirectory
            .appendingPathComponent("downloads", isDirectory: true)
            .appendingPathComponent(UUID().uuidString, isDirectory: true)
        do {
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        } catch {
            completionHandler(nil)
            return
        }
        let name = (suggestedFilename as NSString).lastPathComponent
        let file = dir.appendingPathComponent(name.isEmpty ? "download" : name)
        downloadDestinations[ObjectIdentifier(download)] = file
        completionHandler(file)
    }

    func downloadDidFinish(_ download: WKDownload) {
        guard let file = downloadDestinations.removeValue(forKey: ObjectIdentifier(download)) else { return }
        share(file)
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        downloadDestinations.removeValue(forKey: ObjectIdentifier(download))
        reportTelemetry(kind: "native", name: "ios_download_fail", msg: error.localizedDescription)
        showAlert(title: "Download failed", message: error.localizedDescription)
    }

    private func share(_ file: URL) {
        guard let presenter = topViewController() else { return }
        let sheet = UIActivityViewController(activityItems: [file], applicationActivities: nil)
        if let pop = sheet.popoverPresentationController, let view = webView {
            pop.sourceView = view
            pop.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.midY, width: 1, height: 1)
        }
        presenter.present(sheet, animated: true)
    }

    // MARK: - Camera / microphone

    func webView(_ webView: WKWebView,
                 requestMediaCapturePermissionFor origin: WKSecurityOrigin,
                 initiatedByFrame frame: WKFrameInfo,
                 type: WKMediaCaptureType,
                 decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        // The system camera/microphone prompt (Info.plist strings) still applies.
        decisionHandler(ShellConfig.isAppHost(origin.host) ? .grant : .deny)
    }

    // MARK: - JS dialogs

    func webView(_ webView: WKWebView,
                 runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping () -> Void) {
        guard let presenter = topViewController() else { completionHandler(); return }
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler() })
        presenter.present(alert, animated: true)
    }

    func webView(_ webView: WKWebView,
                 runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping (Bool) -> Void) {
        guard let presenter = topViewController() else { completionHandler(false); return }
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(false) })
        alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(true) })
        presenter.present(alert, animated: true)
    }

    func webView(_ webView: WKWebView,
                 runJavaScriptTextInputPanelWithPrompt prompt: String,
                 defaultText: String?,
                 initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping (String?) -> Void) {
        guard let presenter = topViewController() else { completionHandler(nil); return }
        let alert = UIAlertController(title: nil, message: prompt, preferredStyle: .alert)
        alert.addTextField { $0.text = defaultText }
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(nil) })
        alert.addAction(UIAlertAction(title: "OK", style: .default) { [weak alert] _ in
            completionHandler(alert?.textFields?.first?.text ?? "")
        })
        presenter.present(alert, animated: true)
    }

    // MARK: - Helpers

    private func showLoadError(_ error: Error) {
        let ns = error as NSError
        // Cancelled loads, and loads turned into downloads or handed to the
        // sign-in sheet / Safari ("frame load interrupted"), are not errors.
        if ns.domain == NSURLErrorDomain && ns.code == NSURLErrorCancelled { return }
        if ns.domain == "WebKitErrorDomain" && (ns.code == 102 || ns.code == 204) { return }

        let message = ns.localizedDescription
            .replacingOccurrences(of: "&", with: "&amp;")
            .replacingOccurrences(of: "<", with: "&lt;")
        let bg = "#0A0E16"
        let html = """
        <!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
        <style>html,body{height:100%;margin:0;background:\(bg);color:#E6EAF2;font:16px/1.5 -apple-system,sans-serif}
        body{display:grid;place-items:center;padding:24px;box-sizing:border-box;text-align:center}
        a{display:inline-block;margin-top:16px;padding:10px 20px;border-radius:10px;background:#1E2A3D;color:#fff;text-decoration:none}
        p{color:#9AA4B5}</style></head><body><div><h2>EMWaver can't reach emwaver.ai</h2>
        <p>\(message)</p><a href="\(ShellConfig.startURL.absoluteString)">Try again</a></div></body></html>
        """
        webView?.loadHTMLString(html, baseURL: nil)
    }

    private func showAlert(title: String, message: String) {
        guard let presenter = topViewController() else { return }
        let alert = UIAlertController(title: title, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default))
        presenter.present(alert, animated: true)
    }

    private func topViewController() -> UIViewController? {
        var top = webView?.window?.rootViewController
        while let presented = top?.presentedViewController {
            top = presented
        }
        return top
    }
}

/// Breaks the retain cycle WKUserContentController → handler → web view.
private final class WeakMessageHandler: NSObject, WKScriptMessageHandler {
    weak var target: WKScriptMessageHandler?

    init(_ target: WKScriptMessageHandler) {
        self.target = target
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        target?.userContentController(userContentController, didReceive: message)
    }
}
