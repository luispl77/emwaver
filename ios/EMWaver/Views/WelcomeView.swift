/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

import SwiftUI

struct WelcomeView: View {
    @Environment(\.openURL) private var openURL
    let onDismiss: () -> Void

    var body: some View {
        VStack(spacing: 0) {
            Spacer()

            Image("Wordmark")
                .resizable()
                .scaledToFit()
                .frame(width: 200)
                .accessibilityLabel("EMWaver")
                .padding(.bottom, EMWSpace.xl)

            VStack(spacing: EMWSpace.md) {
                Text("You'll need an EMWaver board — a pocket-sized device that plugs straight into your phone's USB-C port. No pairing, no drivers, no accounts.")
                Text("It does two things well: 433 MHz sub-GHz radio, and infrared receive and transmit.")
            }
            .font(EMWFont.body)
            .foregroundStyle(EMWColor.inkDim)
            .lineSpacing(5)
            .multilineTextAlignment(.center)
            .fixedSize(horizontal: false, vertical: true)

            Spacer()

            VStack(spacing: EMWSpace.sm) {
                Button("Get started", action: onDismiss)
                    .buttonStyle(EMWButtonStyle(kind: .solid, expand: true))
                Button("Documentation and setup") {
                    if let url = URL(string: "https://emwaver.ai") {
                        openURL(url)
                    }
                }
                .buttonStyle(EMWButtonStyle(kind: .plain, expand: true))
            }
            .padding(.top, EMWSpace.xl)
        }
        .padding(EMWSpace.xl)
        .background(GraticuleBackground())
        .preferredColorScheme(.dark)
    }
}

#Preview {
    WelcomeView(onDismiss: {})
}
