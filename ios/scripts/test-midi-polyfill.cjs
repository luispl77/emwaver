// EMWaver — Copyright (c) 2026 Luís Marnoto. All rights reserved.
//
// Runs the Web MIDI polyfill embedded in ios/EMWaver/Bridge/MidiPolyfill.swift
// under node with a fake WebKit bridge, so the JS half of the bridge can be
// checked without a Mac:   node ios/scripts/test-midi-polyfill.cjs
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const swiftPath = path.join(__dirname, '..', 'EMWaver', 'Bridge', 'MidiPolyfill.swift');
const swift = fs.readFileSync(swiftPath, 'utf8');
const js = swift.split('#"""\n')[1].split('\n"""#')[0].replace('__EMW_SHELL_VERSION__', '1.1');

const sent = [];
const ports = {
  inputs: [{ id: 'in-1', name: 'EMWaver', manufacturer: 'x', version: '1' }],
  outputs: [{ id: 'out-2', name: 'EMWaver', manufacturer: 'x', version: '1' }],
};
global.window = global;
// node 22 has its own navigator/Navigator; replace them with a bare browser-like pair
function FakeNavigator() {}
Object.defineProperty(global, 'Navigator', { value: FakeNavigator, configurable: true, writable: true });
Object.defineProperty(global, 'navigator', { value: new FakeNavigator(), configurable: true, writable: true });
global.webkit = {
  messageHandlers: {
    emwmidi: {
      postMessage(m) {
        sent.push(m);
        return Promise.resolve(m.op === 'open' ? { ports } : true);
      },
    },
    emwnative: { postMessage(m) { sent.push(m); } },
  },
};
(0, eval)(js);
(0, eval)(js); // a second injection is a no-op

(async () => {
  assert.equal(window.emwNative.platform, 'ios');
  assert.equal(window.emwNative.version, '1.1');
  assert.equal(window.emwNative, window.EMWaverNative);
  assert.equal(typeof navigator.requestMIDIAccess, 'function');

  const a = await navigator.requestMIDIAccess({ sysex: true });
  const b = await navigator.requestMIDIAccess();
  assert.equal(a, b, 'same access on every call');
  assert.equal(a.sysexEnabled, true);
  assert.ok(a.inputs instanceof Map && a.outputs instanceof Map);
  const inp = a.inputs.get('in-1');
  assert.equal(inp.name, 'EMWaver');
  assert.equal(inp.state, 'connected');
  assert.equal(inp.connection, 'closed');
  const token = sent[0].t;

  // receive: both handler styles, Uint8Array data, timeStamp; unknown port ignored
  const got = [];
  inp.onmidimessage = (e) => got.push(['on', Array.from(e.data), typeof e.timeStamp]);
  inp.addEventListener('midimessage', (e) => got.push(['ev', e.data instanceof Uint8Array]));
  assert.equal(inp.connection, 'open');
  const b64 = Buffer.from([0xF0, 0x7D, 0x45, 0xF7]).toString('base64');
  assert.equal(window.__emwmidi.push('wrong-token', { events: [] }), false);
  assert.equal(window.__emwmidi.push(token, { events: [{ p: 'in-1', d: b64 }, { p: 'in-9', d: b64 }] }), true);
  assert.deepEqual(got, [['on', [0xF0, 0x7D, 0x45, 0xF7], 'number'], ['ev', true]]);

  // send
  const out = a.outputs.get('out-2');
  out.send([0x90, 60, 100]);
  out.send(new Uint8Array([0xF0, 1, 2, 0xF7]));
  const sends = sent.filter((m) => m.op === 'send');
  assert.equal(sends.length, 2);
  assert.deepEqual([...Buffer.from(sends[0].d, 'base64')], [0x90, 60, 100]);
  assert.equal(sends[1].id, 'out-2');
  assert.equal(sends[1].t, token);
  assert.throws(() => out.send([0xF0, 1]), TypeError);
  assert.throws(() => out.send([300]), TypeError);

  // hot-plug: unplug then replug, onstatechange and addEventListener both fire
  const changes = [];
  a.onstatechange = (e) => changes.push(['on', e.port.id, e.port.state]);
  a.addEventListener('statechange', (e) => changes.push(['ev', e.port.id, e.port.state]));
  window.__emwmidi.push(token, { ports: { inputs: [], outputs: ports.outputs } });
  assert.equal(a.inputs.size, 0);
  assert.equal(inp.state, 'disconnected');
  assert.equal(inp.connection, 'pending');
  window.__emwmidi.push(token, { ports });
  assert.equal(a.inputs.get('in-1'), inp, 'stable port object across replug');
  assert.equal(inp.connection, 'open');
  assert.deepEqual(changes, [
    ['on', 'in-1', 'disconnected'], ['ev', 'in-1', 'disconnected'],
    ['on', 'in-1', 'connected'], ['ev', 'in-1', 'connected'],
  ]);

  // a throwing page handler must not make push() throw (Swift would drop the frame)
  inp.onmidimessage = () => { throw new Error('page bug'); };
  let reported = 0;
  process.on('uncaughtException', () => { reported++; });
  assert.equal(window.__emwmidi.push(token, { events: [{ p: 'in-1', d: b64 }] }), true);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(reported, 1);

  window.emwNative.signIn('/x');
  assert.deepEqual(sent[sent.length - 1], { op: 'signin', next: '/x' });
  console.log('MIDI polyfill: all checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
