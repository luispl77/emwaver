/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

import SwiftUI
import WebKit

/// The whole app: one full-screen web view on the Lab's background colour.
/// The page draws under the status bar and home indicator and pads itself
/// with env(safe-area-inset-*) (its viewport has viewport-fit=cover).
struct ContentView: View {
    var body: some View {
        ShellWebView()
            .background(Color(uiColor: ShellConfig.backgroundColor))
            .ignoresSafeArea()
            .preferredColorScheme(.dark)
            .onOpenURL { url in
                // emwaver://signed-in?code=… arriving outside the sign-in sheet
                NotificationCenter.default.post(name: .emwaverOpenURL, object: url)
            }
    }
}

struct ShellWebView: UIViewRepresentable {
    func makeCoordinator() -> WebShellCoordinator {
        WebShellCoordinator()
    }

    func makeUIView(context: Context) -> WKWebView {
        let webView = context.coordinator.makeWebView()
        webView.load(URLRequest(url: ShellConfig.startURL))
        return webView
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {}
}
