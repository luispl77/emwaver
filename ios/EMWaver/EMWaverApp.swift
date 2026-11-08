/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

import SwiftUI

/// EMWaver 1.1: a native shell around EMWaver Lab (https://emwaver.ai) with a
/// Web MIDI bridge over Core MIDI, so Lab pages can talk to USB-MIDI boards on
/// iPhone where Safari has no Web MIDI.
@main
struct EMWaverApp: App {
    var body: some Scene {
        WindowGroup {
            ContentView()
        }
    }
}
