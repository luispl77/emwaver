/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

//
//  ContentView.swift
//  EMWaver
//
//  Created by Luís Lopes on 4/11/25.
//

import SwiftUI

struct ContentView: View {
    @EnvironmentObject var bleManager: USBManager
    @State private var selection: String = "Home"
    @State private var showWelcome: Bool = false

    init() {
        Self.applyBarAppearance()
    }

    var body: some View {
        ZStack {
            TabView(selection: $selection) {
                tab("Home", icon: "NavHome") { EMWaverView() }
                tab("Remotes", icon: "NavRemotes") { RemotesView() }
                tab("Sampler", icon: "NavSampler") { SamplerView() }
                tab("Sub-GHz", icon: "NavSubGHz") { ISMView() }
                tab("Packet", icon: "NavPacket") { PacketModeView() }
            }
            .tint(EMWColor.sky)
            .onAppear(perform: checkFirstLaunch)

            if showWelcome {
                WelcomeView(onDismiss: {
                    withAnimation(.easeInOut(duration: 0.5)) {
                        showWelcome = false
                    }
                    UserDefaults.standard.set(true, forKey: "hasSeenWelcome")
                })
                .transition(.opacity)
                .zIndex(1)
            }
        }
        .preferredColorScheme(.dark)
    }

    private func tab<V: View>(_ title: String, icon: String, @ViewBuilder _ content: () -> V) -> some View {
        NavigationStack { content() }
            .tabItem {
                Image(icon).renderingMode(.template)
                Text(title)
            }
            .tag(title)
    }

    /// Transparent bars with a hairline instead of a shadow, over the graticule.
    private static func applyBarAppearance() {
        let nav = UINavigationBarAppearance()
        nav.configureWithTransparentBackground()
        nav.shadowColor = UIColor(EMWColor.line2)
        nav.titleTextAttributes = [
            .foregroundColor: UIColor(EMWColor.ink),
            .font: UIFont(name: "SpaceGrotesk-Medium", size: 18) ?? .systemFont(ofSize: 18, weight: .medium),
        ]
        UINavigationBar.appearance().standardAppearance = nav
        UINavigationBar.appearance().compactAppearance = nav
        UINavigationBar.appearance().scrollEdgeAppearance = nav

        let bar = UITabBarAppearance()
        bar.configureWithTransparentBackground()
        bar.backgroundColor = UIColor(EMWColor.navScrim)
        bar.shadowColor = UIColor(EMWColor.line2)
        let font = UIFont(name: "SpaceGrotesk-Medium", size: 11) ?? .systemFont(ofSize: 11, weight: .medium)
        for item in [bar.stackedLayoutAppearance, bar.inlineLayoutAppearance, bar.compactInlineLayoutAppearance] {
            item.normal.iconColor = UIColor(EMWColor.inkFade)
            item.normal.titleTextAttributes = [.foregroundColor: UIColor(EMWColor.inkFade), .font: font]
            item.selected.iconColor = UIColor(EMWColor.sky)
            item.selected.titleTextAttributes = [.foregroundColor: UIColor(EMWColor.sky), .font: font]
        }
        UITabBar.appearance().standardAppearance = bar
        UITabBar.appearance().scrollEdgeAppearance = bar
    }

    private func checkFirstLaunch() {
        let hasSeenWelcome = UserDefaults.standard.bool(forKey: "hasSeenWelcome")
        if !hasSeenWelcome {
            showWelcome = true
        }
    }
}

#Preview {
    ContentView()
        .environmentObject(USBManager())
}
