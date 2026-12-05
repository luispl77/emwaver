# EMWaver app (web)

The web version of the original EMWaver phone app (android/app/src/main/java/com/emwaver/emwaverandroidapp/),
for the EMWaver board only (STM32F042 + CC1101 + IR LED/receiver, USB-MIDI "EMWaver", fw 1.0.3).
Luís #68456/#68457 (5 Dec 2026): every feature of the original app stays, same depth, no shortcuts, no poor UI/UX.
The AI in the Lab only tunes on top of it.

Runs as a Library app at emwaver.ai/lib/emwaver/ (and /app/<who>/emwaver/ in the Lab): plain ES modules, no build step,
no framework, no CDN. Chrome desktop + Android (Web MIDI, WebUSB for firmware update), and the EMWaver iPhone app
(window.emwNative: Core MIDI behind a requestMIDIAccess polyfill, no WebUSB).

## Files
- web/index.html   shell: side nav (desktop) / bottom tab bar (phone), one <section class="view" id="view-<tab>"> per tab, dialog.
- web/style.css    shared look (same family as the Infrared remote and Sub-GHz apps: dark #0a0e16, --acc #4cc2ff).
- web/app.js       shell: the board connection, router, log, settings, ask(), the board lock, firmware update; mounts the tabs.
- web/emw.js       board driver (Web MIDI SysEx). Shared with the Infrared remote app; extend it, never fork it.
- web/dfu.js       WebUSB DfuSe flasher. web/timings.js signed-µs timings <-> sample bytes. web/log.js stream + localStorage.
- web/ir.js, learn.js, builtin.js   IR protocols, learn decoder, built-in remotes (from the Infrared remote app).
- web/tabs/<tab>.js + web/tabs/<tab>.css   one file pair per tab; the shell links every tab's css itself.
- web/ir/          the offline remote catalogue (android/app/src/main/assets/ir: index.json + keys-N.json), fetched lazily.
- web/fw/emwaver/  manifest.json + emwaver.bin, the bundled firmware (1.0.3, sha256 136c57c6…).

## Tabs (ids)  home · remotes · sampler · subghz · packet · settings
A tab module:

    export default {
      id: 'sampler', title: 'Sampler', icon: '∿',
      mount(section, ctx) { section.innerHTML = `...`; ...; return { show() {}, hide() {}, conn(state) {} }; },
    };

- mount() is called once, at start, with the tab's empty <section> (it writes its own header: `<header class="vh"><h1>..</h1><p>..</p></header>`
  then `.block`s). show()/hide() when the user enters/leaves it; conn(state) on every connection change
  ('none' | 'connecting' | 'ready' | 'silent'). All optional.
- A tab touches only its own section and its own ids (prefix them with the tab id: `sm-`, `rm-`, `sg-`, `pk-`).
- ctx (from app.js):
  - ctx.emw            the Emw instance (emw.ready, emw.info {version, versionText, board, name}, every method in emw.js)
  - ctx.log(line)      the app log (Home tab's log + the Lab stream)
  - ctx.save(k, v) / ctx.saved(k, fallback)   localStorage per app (log.js); key names prefixed with the tab id
  - ctx.settings       { invertCapture: false, refreshMs: 50, bufferLimit: 393216 } (Settings tab); ctx.on('settings', fn)
  - ctx.lock(owner, label) -> true if the board was free (sampling, transmitting, receiving, spectrum all take it);
    ctx.unlock(owner); ctx.locked() -> { owner, label } | null. Never run a streaming command without the lock.
    ctx.on('lock', fn) fires on every change; a tab with a running job shows a dot in the nav.
  - ctx.ask({ title, text, input?, value?, ok?, danger? }) -> Promise<string|true|null>   the app's modal (never window.prompt/confirm)
  - ctx.status(el, msg, cls)   cls '' | 'ok' | 'warn' | 'bad' on a .status element
  - ctx.go(tabId, arg?)  switch tab; the target's show(arg) receives arg (e.g. a signal handed from Sampler to Sub-GHz)
  - ctx.on(event, fn) / ctx.emit(event, detail)   app events: 'settings', 'lock', 'conn', plus tab-to-tab ones
  - ctx.needBoard(section)  shows/hides the shared "No EMWaver connected" strip at the top of a section
  - ctx.esc(s), ctx.uid(), ctx.errText(e), ctx.download(name, text|Blob), ctx.pickFile(accept) -> Promise<File|null>

## Rules
- Same features as the Android screen it ports; read that screen's Java and layout XML before writing it. Phone first
  (390 px wide) and desktop; touch targets >= 40 px; nothing that only works with a mouse (pinch zoom = pointer events).
- Board pins and labels as the firmware and the hardware README say; IR_RX/IR_TX labels in the Sampler are frozen
  (see project memory "Pin labels on hold").
- Send only to devices you own: the legal note stays in the side bar.
- Never a native alert/confirm/prompt; errors go to the tab's .status line in plain words and to ctx.log.
