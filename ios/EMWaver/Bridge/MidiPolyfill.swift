/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

import Foundation

/// The JavaScript injected at document start into every frame (page world).
///
/// 1. window.emwNative (alias window.EMWaverNative) — always:
///    {platform:"ios", version:<CFBundleShortVersionString>, midi:Bool,
///    signIn(next?), openExternal(url)} so the Lab can tell it runs in the app
///    (lab/ui/index.html skips Chrome's MIDI permission query when it sees it).
/// 2. navigator.requestMIDIAccess({sysex}) — only when the browser has none
///    (always, on iOS today): a Web MIDI subset backed by MidiBridge.swift via
///    the "emwmidi" message handler. See MidiBridge.swift for the protocol.
enum MidiPolyfill {
    static func source(shellVersion: String) -> String {
        let safeVersion = shellVersion.filter { $0.isLetter || $0.isNumber || " .()-".contains($0) }
        return script.replacingOccurrences(of: "__EMW_SHELL_VERSION__", with: safeVersion)
    }

    private static let script = #"""
(function () {
  'use strict';
  if (window.__emwmidi || window.emwNative) return;
  var handlers = window.webkit && window.webkit.messageHandlers;
  if (!handlers) return;

  var nativeApi = {
    platform: 'ios',
    version: '__EMW_SHELL_VERSION__',
    midi: false,
    signIn: function (next) {
      try { handlers.emwnative.postMessage({ op: 'signin', next: next ? String(next) : null }); return true; }
      catch (e) { return false; }
    },
    openExternal: function (url) {
      try { handlers.emwnative.postMessage({ op: 'open', url: String(url) }); return true; }
      catch (e) { return false; }
    }
  };

  var bridge = handlers.emwmidi;
  window.emwNative = window.EMWaverNative = nativeApi;
  if (!bridge || typeof navigator.requestMIDIAccess === 'function') return;
  nativeApi.midi = true;

  var token = Math.random().toString(36).slice(2) + Date.now().toString(36);
  var access = null;
  var sysexAllowed = false;
  var portCache = Object.create(null);

  function call(msg) {
    msg.t = token;
    return bridge.postMessage(msg);
  }

  function toB64(bytes) {
    var s = '';
    for (var i = 0; i < bytes.length; i += 0x8000) {
      s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    }
    return btoa(s);
  }

  function fromB64(b64) {
    var s = atob(b64);
    var out = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }

  function report(err) {
    setTimeout(function () { throw err; }, 0);
  }

  function fire(target, type, props) {
    var ev = new Event(type);
    for (var k in props) Object.defineProperty(ev, k, { value: props[k], enumerable: true });
    var handler = target['on' + type];
    if (typeof handler === 'function') {
      try { handler.call(target, ev); } catch (e) { report(e); }
    }
    target.dispatchEvent(ev);
  }

  function changed(port) {
    fire(port, 'statechange', { port: port });
    if (access) fire(access, 'statechange', { port: port });
  }

  function toBytes(data) {
    var out;
    if (ArrayBuffer.isView(data) && data.BYTES_PER_ELEMENT === 1) {
      out = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    } else if (data && typeof data.length === 'number') {
      out = new Uint8Array(data.length);
      for (var i = 0; i < data.length; i++) {
        var v = data[i];
        if (typeof v !== 'number' || v < 0 || v > 255 || v !== Math.floor(v)) {
          throw new TypeError('MIDI data must be bytes (0-255); got ' + v + ' at index ' + i);
        }
        out[i] = v;
      }
    } else {
      throw new TypeError('send() expects a Uint8Array or an array of bytes');
    }
    if (out.length === 0) throw new TypeError('send() got no bytes');
    if (out[0] < 0x80) throw new TypeError('A MIDI message must start with a status byte');
    var inSysex = false;
    for (var j = 0; j < out.length; j++) {
      if (out[j] === 0xF0) inSysex = true;
      else if (out[j] === 0xF7) inSysex = false;
    }
    if (inSysex) throw new TypeError('Unterminated System Exclusive message (no F7)');
    return out;
  }

  class MIDIPort extends EventTarget {
    constructor(info, type) {
      super();
      this.id = info.id;
      this.type = type;
      this.state = 'connected';
      this.connection = 'closed';
      this.onstatechange = null;
      this._update(info);
    }
    _update(info) {
      this.name = info.name || '';
      this.manufacturer = info.manufacturer || '';
      this.version = info.version || '';
    }
    open() {
      if (this.connection === 'closed') {
        this.connection = this.state === 'connected' ? 'open' : 'pending';
        changed(this);
      }
      return Promise.resolve(this);
    }
    close() {
      if (this.connection !== 'closed') {
        this.connection = 'closed';
        changed(this);
      }
      return Promise.resolve(this);
    }
  }

  class MIDIInput extends MIDIPort {
    constructor(info) {
      super(info, 'input');
      this._onmidimessage = null;
    }
    get onmidimessage() { return this._onmidimessage; }
    set onmidimessage(fn) {
      this._onmidimessage = fn;
      if (fn) this.open();
    }
    addEventListener(type, listener, options) {
      super.addEventListener(type, listener, options);
      if (type === 'midimessage') this.open();
    }
  }

  class MIDIOutput extends MIDIPort {
    constructor(info) { super(info, 'output'); }
    send(data, timestamp) {
      var bytes = toBytes(data);
      if (!sysexAllowed && bytes.indexOf(0xF0) !== -1) {
        throw new DOMException('System exclusive messages need requestMIDIAccess({sysex: true})', 'InvalidAccessError');
      }
      if (this.state !== 'connected') throw new DOMException('MIDI output is disconnected', 'InvalidStateError');
      if (this.connection === 'closed') this.open();
      var id = this.id;
      var d = toB64(bytes);
      var go = function () {
        call({ op: 'send', id: id, d: d }).catch(function (e) {
          console.error('EMWaver MIDI send failed:', (e && e.message) || e);
        });
      };
      var delay = typeof timestamp === 'number' && timestamp > 0 ? timestamp - performance.now() : 0;
      if (delay > 1) setTimeout(go, delay); else go();
    }
    clear() {}
  }

  class MIDIAccess extends EventTarget {
    constructor() {
      super();
      this.inputs = new Map();
      this.outputs = new Map();
      this.onstatechange = null;
    }
    get sysexEnabled() { return sysexAllowed; }
  }

  function applyPorts(ports, notify) {
    [['inputs', MIDIInput], ['outputs', MIDIOutput]].forEach(function (kind) {
      var map = access[kind[0]];
      var list = (ports && ports[kind[0]]) || [];
      var seen = Object.create(null);
      list.forEach(function (info) {
        seen[info.id] = true;
        var port = portCache[info.id];
        if (!port) {
          port = portCache[info.id] = new kind[1](info);
          map.set(port.id, port);
          if (notify) changed(port);
          return;
        }
        port._update(info);
        if (!map.has(port.id)) map.set(port.id, port);
        if (port.state !== 'connected') {
          port.state = 'connected';
          if (port.connection === 'pending') port.connection = 'open';
          if (notify) changed(port);
        }
      });
      Array.from(map.keys()).forEach(function (id) {
        if (seen[id]) return;
        var port = map.get(id);
        map.delete(id);
        port.state = 'disconnected';
        if (port.connection === 'open') port.connection = 'pending';
        if (notify) changed(port);
      });
    });
  }

  function push(t, m) {
    if (t !== token) return false;
    try {
      if (m && m.ports && access) applyPorts(m.ports, true);
      if (m && m.events && access) {
        for (var i = 0; i < m.events.length; i++) {
          var e = m.events[i];
          var port = access.inputs.get(e.p);
          if (!port || port.connection !== 'open') continue;
          var data = fromB64(e.d);
          if (data[0] === 0xF0 && !sysexAllowed) continue;
          fire(port, 'midimessage', { data: data, receivedTime: performance.now() });
        }
      }
    } catch (err) {
      report(err);
    }
    return true;
  }

  Object.defineProperty(window, '__emwmidi', { value: Object.freeze({ push: push }) });

  // One MIDIAccess per frame: every call resolves to the same object.
  function requestMIDIAccess(options) {
    var wantSysex = !!(options && options.sysex);
    return call({ op: 'open', sysex: wantSysex }).then(function (reply) {
      if (wantSysex) sysexAllowed = true;
      if (!access) {
        access = new MIDIAccess();
        applyPorts(reply && reply.ports, false);
      } else {
        applyPorts(reply && reply.ports, true);
      }
      return access;
    }, function (err) {
      throw new DOMException((err && err.message) || 'MIDI is not available', 'NotSupportedError');
    });
  }

  try {
    Object.defineProperty(Navigator.prototype, 'requestMIDIAccess', {
      value: requestMIDIAccess, configurable: true, writable: true
    });
  } catch (e) {
    navigator.requestMIDIAccess = requestMIDIAccess;
  }
  ['MIDIPort', 'MIDIInput', 'MIDIOutput', 'MIDIAccess'].forEach(function (name, i) {
    if (!(name in window)) window[name] = [MIDIPort, MIDIInput, MIDIOutput, MIDIAccess][i];
  });
})();
"""#
}
