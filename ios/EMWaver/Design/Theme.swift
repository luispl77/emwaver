/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

import SwiftUI

// "Instrument" — the same tokens as android/app/src/main/res/values/tokens.xml,
// which transcribes the token block at the top of web/app/globals.css. Values are
// #AARRGGBB exactly as Android writes them, so the two files diff by eye. When a
// colour changes, change it in all three.

extension Color {
    init(argb: UInt32) {
        self.init(.sRGB,
                  red: Double((argb >> 16) & 0xFF) / 255,
                  green: Double((argb >> 8) & 0xFF) / 255,
                  blue: Double(argb & 0xFF) / 255,
                  opacity: Double((argb >> 24) & 0xFF) / 255)
    }
}

enum EMWColor {
    static let paper = Color(argb: 0xFF0A0E16)
    static let paper2 = Color(argb: 0xFF0E1422)
    static let paperDeep = Color(argb: 0xFF06080E)
    static let ink = Color(argb: 0xFFE8EEF6)
    static let inkDim = Color(argb: 0xB3E8EEF6)
    static let inkFade = Color(argb: 0x6BE8EEF6)
    static let inkGhost = Color(argb: 0x4DE8EEF6)

    static let line = Color(argb: 0x1FE8EEF6)
    static let line2 = Color(argb: 0x12E8EEF6)

    static let aqua = Color(argb: 0xFF1FA8FF)
    static let aquaBright = Color(argb: 0xFF7FCAFF)
    static let sky = Color(argb: 0xFF2EE6F0)
    static let copper = Color(argb: 0xFFFFB020)
    static let danger = Color(argb: 0xFFFF5C6E)
    static let confirm = Color(argb: 0xFF6EE7B7)
    static let onAccent = Color(argb: 0xFF04121F)

    static let surface = Color(argb: 0x0DFFFFFF)
    static let surface2 = Color(argb: 0x14FFFFFF)
    static let well = Color(argb: 0x47000000)
    static let wellDeep = Color(argb: 0x57000000)
    static let navScrim = Color(argb: 0x8C06080E)

    static let aquaTint = Color(argb: 0x1A1FA8FF)
    static let aquaTint2 = Color(argb: 0x291FA8FF)
    static let aquaBorder = Color(argb: 0x521FA8FF)
    static let skyTint = Color(argb: 0x1A2EE6F0)
    static let skyBorder = Color(argb: 0x472EE6F0)
    static let copperTint = Color(argb: 0x1FFFB020)
    static let copperBorder = Color(argb: 0x52FFB020)
    static let dangerTint = Color(argb: 0x1FFF5C6E)
    static let dangerBorder = Color(argb: 0x4DFF5C6E)
    static let confirmTint = Color(argb: 0x1F34D399)
    static let confirmBorder = Color(argb: 0x4D34D399)

    static let grid = Color(argb: 0x0D1FA8FF)
    static let glowAqua = Color(argb: 0x331FA8FF)
    static let glowSky = Color(argb: 0x242EE6F0)
}

// One spacing scale and one radius scale on a 4pt base — android res/values/dimens.xml.
enum EMWSpace {
    static let hair: CGFloat = 2
    static let xs: CGFloat = 4
    static let sm: CGFloat = 8
    static let md: CGFloat = 12
    static let lg: CGFloat = 16
    static let xl: CGFloat = 24
    static let gutter: CGFloat = 16
    static let cardGap: CGFloat = 14
}

enum EMWRadius {
    static let well: CGFloat = 10
    static let button: CGFloat = 11
    static let card: CGFloat = 14
    static let key: CGFloat = 13
}

enum EMWSize {
    static let button: CGFloat = 44
    static let buttonSmall: CGFloat = 36
    static let well: CGFloat = 40
    static let segment: CGFloat = 32
    static let gridCell: CGFloat = 32
}

// Space Grotesk says what a thing IS; IBM Plex Mono says what it MEASURES. Every
// frequency, register, hex byte, timing and terminal line is mono.
enum EMWFont {
    static func display(_ size: CGFloat) -> Font { .custom("SpaceGrotesk-Regular", size: size) }
    static func displayMedium(_ size: CGFloat) -> Font { .custom("SpaceGrotesk-Medium", size: size) }
    static func displayBold(_ size: CGFloat) -> Font { .custom("SpaceGrotesk-Bold", size: size) }
    static func mono(_ size: CGFloat) -> Font { .custom("IBMPlexMono-Regular", size: size) }
    static func monoSemibold(_ size: CGFloat) -> Font { .custom("IBMPlexMono-SemiBold", size: size) }

    static let title = displayMedium(18)
    static let label = displayMedium(10)
    static let body = display(14)
    static let action = displayMedium(14)
    static let readoutLarge = monoSemibold(26)
    static let readout = monoSemibold(15)
    static let monoBody = mono(12)
    static let monoSmall = mono(11)
    static let terminal = mono(12)
    static let key = displayBold(15)
    static let chip = monoSemibold(10)
}

extension View {
    /// The uppercase micro-label that opens every group: DEVICE, TERMINAL, RADIO.
    func emwLabel() -> some View {
        font(EMWFont.label)
            .tracking(0.9)
            .textCase(.uppercase)
            .foregroundStyle(EMWColor.inkFade)
    }

    func emwBody() -> some View {
        font(EMWFont.body).foregroundStyle(EMWColor.ink)
    }

    func emwReadout(large: Bool = false) -> some View {
        font(large ? EMWFont.readoutLarge : EMWFont.readout)
            .tracking(large ? -0.5 : 0)
            .foregroundStyle(EMWColor.ink)
    }

    func emwMono() -> some View {
        font(EMWFont.monoBody).foregroundStyle(EMWColor.inkDim)
    }

    func emwMeta() -> some View {
        font(EMWFont.monoSmall).foregroundStyle(EMWColor.inkFade)
    }

    /// A card: a 5% fill and a hairline. No shadow, ever.
    func emwCard(padding: CGFloat = EMWSpace.md) -> some View {
        self.padding(padding)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: EMWRadius.card, style: .continuous)
                .fill(EMWColor.surface))
            .overlay(RoundedRectangle(cornerRadius: EMWRadius.card, style: .continuous)
                .strokeBorder(EMWColor.line, lineWidth: 1))
    }

    /// An input well: darker than the card it sits on, so a field reads as sunk.
    func emwWell(deep: Bool = false) -> some View {
        self.font(EMWFont.monoBody)
            .foregroundStyle(EMWColor.ink)
            .padding(.horizontal, EMWSpace.md)
            .frame(minHeight: EMWSize.well)
            .background(RoundedRectangle(cornerRadius: EMWRadius.well, style: .continuous)
                .fill(deep ? EMWColor.wellDeep : EMWColor.well))
            .overlay(RoundedRectangle(cornerRadius: EMWRadius.well, style: .continuous)
                .strokeBorder(EMWColor.line, lineWidth: 1))
    }

    /// A system List on the graticule: rows become 5% cards, separators hairlines.
    func emwList(_ title: String) -> some View {
        self.scrollContentBackground(.hidden)
            .background(GraticuleBackground())
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbarBackground(.hidden, for: .navigationBar)
    }

    func emwRow() -> some View {
        self.listRowBackground(EMWColor.surface)
            .listRowSeparatorTint(EMWColor.line2)
    }

    /// The well's fill and hairline without its padding or height — for logs,
    /// hex dumps and charts that size themselves.
    func emwInset(deep: Bool = true) -> some View {
        self.background(RoundedRectangle(cornerRadius: EMWRadius.well, style: .continuous)
                .fill(deep ? EMWColor.wellDeep : EMWColor.well))
            .clipShape(RoundedRectangle(cornerRadius: EMWRadius.well, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: EMWRadius.well, style: .continuous)
                .strokeBorder(EMWColor.line, lineWidth: 1))
    }

    /// The busy spinner, on a card rather than a system material.
    func emwBusy(_ busy: Bool) -> some View {
        overlay {
            if busy {
                ProgressView()
                    .tint(EMWColor.sky)
                    .padding(24)
                    .background(RoundedRectangle(cornerRadius: EMWRadius.card, style: .continuous)
                        .fill(EMWColor.paper2))
                    .overlay(RoundedRectangle(cornerRadius: EMWRadius.card, style: .continuous)
                        .strokeBorder(EMWColor.line, lineWidth: 1))
            }
        }
    }

    /// Every screen: graticule behind, transparent nav bar, gutter on the scroll.
    func emwScreen(_ title: String) -> some View {
        self.background(GraticuleBackground())
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbarBackground(.hidden, for: .navigationBar)
    }
}

// MARK: - Buttons

/// Tinted is the default. Solid is rationed to one per screen; warm means
/// something goes on the air.
struct EMWButtonStyle: ButtonStyle {
    enum Kind { case tint, plain, solid, warm, danger }

    var kind: Kind = .tint
    var small = false
    var expand = false

    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        let (fg, bg, border) = colors
        let shape = RoundedRectangle(cornerRadius: EMWRadius.button, style: .continuous)
        return configuration.label
            .font(small ? EMWFont.displayMedium(13) : EMWFont.action)
            .tracking(-0.14)
            .foregroundStyle(fg)
            .padding(.horizontal, small ? EMWSpace.md : EMWSpace.lg)
            .frame(maxWidth: expand ? .infinity : nil, minHeight: small ? EMWSize.buttonSmall : EMWSize.button)
            .background(shape.fill(bg))
            .overlay(shape.strokeBorder(border, lineWidth: kind == .solid ? 0 : 1))
            .overlay(shape.fill(Color.white.opacity(configuration.isPressed ? 0.08 : 0)))
            .contentShape(shape)
            .opacity(isEnabled ? 1 : 0.4)
    }

    private var colors: (Color, Color, Color) {
        switch kind {
        case .tint: return (EMWColor.aquaBright, EMWColor.aquaTint, EMWColor.aquaBorder)
        case .plain: return (EMWColor.ink, EMWColor.surface2, EMWColor.line)
        case .solid: return (EMWColor.onAccent, EMWColor.aqua, .clear)
        case .warm: return (EMWColor.copper, EMWColor.copperTint, EMWColor.copperBorder)
        case .danger: return (EMWColor.danger, EMWColor.dangerTint, EMWColor.dangerBorder)
        }
    }
}

extension ButtonStyle where Self == EMWButtonStyle {
    static var emw: EMWButtonStyle { EMWButtonStyle() }
    static var emwPlain: EMWButtonStyle { EMWButtonStyle(kind: .plain) }
    static var emwSolid: EMWButtonStyle { EMWButtonStyle(kind: .solid) }
    static var emwWarm: EMWButtonStyle { EMWButtonStyle(kind: .warm) }
    static var emwDanger: EMWButtonStyle { EMWButtonStyle(kind: .danger) }
}

// MARK: - Components

/// Live-state chip: LINKED, REC, RX, IDLE.
struct StatusChip: View {
    enum Tone { case sky, copper, danger, muted }

    let text: String
    var tone: Tone = .sky

    var body: some View {
        let (fg, bg, border) = colors
        HStack(spacing: 5) {
            Circle().fill(fg).frame(width: 5, height: 5)
            Text(text)
                .font(EMWFont.chip)
                .tracking(0.4)
                .textCase(.uppercase)
        }
        .foregroundStyle(fg)
        .padding(.horizontal, EMWSpace.sm)
        .padding(.vertical, 3)
        .background(Capsule().fill(bg))
        .overlay(Capsule().strokeBorder(border, lineWidth: 1))
    }

    private var colors: (Color, Color, Color) {
        switch tone {
        case .sky: return (EMWColor.sky, EMWColor.skyTint, EMWColor.skyBorder)
        case .copper: return (EMWColor.copper, EMWColor.copperTint, EMWColor.copperBorder)
        case .danger: return (EMWColor.danger, EMWColor.dangerTint, EMWColor.dangerBorder)
        case .muted: return (EMWColor.inkDim, EMWColor.surface, EMWColor.line)
        }
    }
}

/// A card with its micro-label, the shape every group on every screen takes.
struct EMWSection<Content: View>: View {
    let label: String
    @ViewBuilder var content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: EMWSpace.sm) {
            Text(label).emwLabel()
            content
        }
        .emwCard()
    }
}

/// The site's background: paper gradient, two corner glows, and a faint 32pt
/// measurement grid. It is why cards can be 5% fills — they float on something.
struct GraticuleBackground: View {
    var body: some View {
        GeometryReader { geo in
            let w = geo.size.width
            let h = geo.size.height
            ZStack {
                LinearGradient(stops: [
                    .init(color: EMWColor.paper, location: 0),
                    .init(color: EMWColor.paper, location: 0.6),
                    .init(color: EMWColor.paperDeep, location: 1),
                ], startPoint: .top, endPoint: .bottom)
                RadialGradient(colors: [EMWColor.glowAqua, .clear],
                               center: UnitPoint(x: 0.15, y: 0),
                               startRadius: 0, endRadius: w * 1.5)
                RadialGradient(colors: [EMWColor.glowSky, .clear],
                               center: UnitPoint(x: 0.85, y: 0.18),
                               startRadius: 0, endRadius: w * 1.2)
                Path { p in
                    var x: CGFloat = 0
                    while x <= w { p.move(to: CGPoint(x: x, y: 0)); p.addLine(to: CGPoint(x: x, y: h)); x += EMWSize.gridCell }
                    var y: CGFloat = 0
                    while y <= h { p.move(to: CGPoint(x: 0, y: y)); p.addLine(to: CGPoint(x: w, y: y)); y += EMWSize.gridCell }
                }
                .stroke(EMWColor.grid, lineWidth: 0.5)
            }
        }
        .ignoresSafeArea()
    }
}

/// Segmented control in the instrument style; the system one cannot be restyled.
struct EMWSegmented<T: Hashable>: View {
    let options: [(T, String)]
    @Binding var selection: T

    var body: some View {
        HStack(spacing: 2) {
            ForEach(options.indices, id: \.self) { i in
                let value = options[i].0
                let title = options[i].1
                let on = value == selection
                Button { selection = value } label: {
                    Text(title)
                        .font(EMWFont.displayMedium(13))
                        .foregroundStyle(on ? EMWColor.aquaBright : EMWColor.inkDim)
                        .frame(maxWidth: .infinity, minHeight: EMWSize.segment)
                        .background(RoundedRectangle(cornerRadius: 8, style: .continuous)
                            .fill(on ? EMWColor.aquaTint2 : .clear))
                        .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous)
                            .strokeBorder(on ? EMWColor.aquaBorder : .clear, lineWidth: 1))
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
        }
        .padding(2)
        .background(RoundedRectangle(cornerRadius: EMWRadius.well, style: .continuous).fill(EMWColor.well))
        .overlay(RoundedRectangle(cornerRadius: EMWRadius.well, style: .continuous)
            .strokeBorder(EMWColor.line, lineWidth: 1))
    }
}

/// A labelled input well.
struct EMWField: View {
    let label: String
    @Binding var text: String
    var placeholder = ""
    var keyboard: UIKeyboardType = .default

    var body: some View {
        VStack(alignment: .leading, spacing: EMWSpace.xs) {
            Text(label).emwLabel()
            TextField("", text: $text, prompt: Text(placeholder).foregroundStyle(EMWColor.inkFade))
                .keyboardType(keyboard)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled(true)
                .tint(EMWColor.sky)
                .emwWell()
        }
    }
}

/// A labelled dropdown in the same well as a text field.
struct EMWPickerField<T: Hashable>: View {
    let label: String
    let options: [(T, String)]
    @Binding var selection: T

    var body: some View {
        VStack(alignment: .leading, spacing: EMWSpace.xs) {
            Text(label).emwLabel()
            Menu {
                ForEach(options.indices, id: \.self) { i in
                    Button(options[i].1) { selection = options[i].0 }
                }
            } label: {
                HStack {
                    Text(title)
                    Spacer()
                    Image("Chevron")
                        .renderingMode(.template)
                        .resizable()
                        .frame(width: 14, height: 14)
                        .foregroundStyle(EMWColor.inkFade)
                }
                .frame(maxWidth: .infinity)
                .emwWell()
            }
        }
    }

    private var title: String {
        options.first(where: { $0.0 == selection })?.1 ?? ""
    }
}

