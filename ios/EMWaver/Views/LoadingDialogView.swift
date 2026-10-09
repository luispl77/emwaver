/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

import SwiftUI

struct LoadingDialogView: View {
    let title: String
    let progress: Double
    let completedSteps: Int
    let totalSteps: Int
    let currentCommand: String
    let onCancel: () -> Void
    
    var body: some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: EMWSpace.lg) {
                HStack(alignment: .firstTextBaseline) {
                    Text(title).font(EMWFont.title).foregroundStyle(EMWColor.ink)
                    Spacer()
                    Text("\(completedSteps) / \(totalSteps)").emwMeta()
                }

                ProgressView(value: progress)
                    .tint(EMWColor.sky)

                VStack(alignment: .leading, spacing: EMWSpace.xs) {
                    Text("Current command").emwLabel()
                    Text(currentCommand)
                        .lineLimit(3)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .emwWell()
                }

                Spacer()
            }
            .padding(EMWSpace.gutter)
            .emwScreen("")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel", action: onCancel)
                        .foregroundStyle(EMWColor.inkDim)
                }
            }
        }
        .presentationDetents([.medium])
        .preferredColorScheme(.dark)
    }
}

#Preview {
    LoadingDialogView(
        title: "Initializing CC1101",
        progress: 0.5,
        completedSteps: 25,
        totalSteps: 50,
        currentCommand: "spi xfer --cs=10 --tx=0xF1,0x00 --rx=2",
        onCancel: {}
    )
}
