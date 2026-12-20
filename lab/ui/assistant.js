/* EMWaver Assistant: quick-action guide + instant answers + seamless hand-off to the personal AI agent (/#app=_me). */
(() => {
  'use strict';
  if (window.EmwaverAssistant) return;

  const HW_BASE = '/hardware/files/emwaver-link/';
  const FILES = [
    { label: 'Gerbers (ZIP)', href: HW_BASE + 'Gerber_EMWAVER_LINK_PCB_EMWAVER_LINK_2026-03-26.zip', dl: true },
    { label: 'BOM (CSV)', href: HW_BASE + 'BOM_EMWAVER_LINK_2026-03-26.csv', dl: true },
    { label: 'Pick & Place / CPL (CSV)', href: HW_BASE + 'PickAndPlace_PCB_EMWAVER_LINK_2026-03-26.csv', dl: true },
    { label: 'Schematic (PDF)', href: HW_BASE + 'Schematic_EMWAVER_LINK_2026-03-26.pdf', dl: true },
    { label: 'PCB Layout (PDF)', href: HW_BASE + 'PCB_PCB_EMWAVER_LINK_2026-03-26.pdf', dl: true },
    { label: '3D Case (STL)', href: HW_BASE + 'EMWAVER_LINK_CASE.stl', dl: true },
  ];

  const TOPICS = [
    {
      id: 'gerbers',
      label: 'Download Gerbers',
      prompt: 'Where do I download the EMWaver Gerbers and build files?',
      title: 'EMWaver Gerbers & build files',
      html: `<p>Every manufacturing and design file for the EMWaver board (STM32F042 + 433&nbsp;MHz CC1101 + IR) is open and hosted directly here:</p>
<div class="emwa-files">
  <a class="emwa-file primary" href="${FILES[0].href}" download><span>${FILES[0].label}</span><small>PCB fab</small></a>
  <a class="emwa-file" href="${FILES[1].href}" download><span>${FILES[1].label}</span><small>Parts</small></a>
  <a class="emwa-file" href="${FILES[2].href}" download><span>${FILES[2].label}</span><small>Assembly</small></a>
  <a class="emwa-file" href="${FILES[3].href}" download><span>${FILES[3].label}</span><small>PDF</small></a>
  <a class="emwa-file" href="${FILES[4].href}" download><span>${FILES[4].label}</span><small>PDF</small></a>
  <a class="emwa-file" href="${FILES[5].href}" download><span>${FILES[5].label}</span><small>3D print</small></a>
  <a class="emwa-file" href="https://easyeda.com/editor#project_id=ff8874c19a5b45968e60fea450903b20" target="_blank" rel="noopener"><span>Open in EasyEDA</span><small>Current board</small></a>
  <a class="emwa-file" href="https://oshwlab.com/maarnotto/stm32usb-c_copy_copy_copy_copy_copy_copy_copy_copy_copy_copy_copy_copy" target="_blank" rel="noopener"><span>OSHWLab project</span><small>Schematic &amp; PCB</small></a>
</div>
<p class="emwa-note">Separate next revision (discrete CC1101 + IR, still in design): <a href="/device/unified">EMWaver Unified</a>. Older or expansion boards: <a href="/device">All boards &amp; files</a>.</p>`,
      match: /\b(gerber|gerberg|bom|cpl|clp|pick ?and ?place|schematic|pcb ?pdf|stl|case|zip|download.*file|build ?file|hardware ?file|design ?file|easyeda)\b/i,
    },
    {
      id: 'jlcpcb',
      label: 'Order on JLCPCB',
      prompt: 'How do I order the EMWaver board on JLCPCB?',
      title: 'Order EMWaver on JLCPCB',
      html: `<ol class="emwa-steps">
  <li><b>Download the 3 production files</b> below: Gerbers (ZIP), BOM (CSV), and Pick &amp; Place / CPL (CSV).</li>
  <li><b>Upload the Gerbers:</b> go to <a href="https://jlcpcb.com/" target="_blank" rel="noopener">jlcpcb.com</a> &rarr; <i>Order now</i> &rarr; upload <code>Gerber_EMWAVER_LINK_PCB_EMWAVER_LINK_2026-03-26.zip</code>.</li>
  <li><b>PCB settings:</b> keep the defaults for a 2-layer board (1.6&nbsp;mm FR-4, lead-free HASL or ENIG, black or your preferred solder mask).</li>
  <li><b>Turn on PCB Assembly</b> if you want it populated, then upload the <b>BOM CSV</b> and <b>CPL CSV</b>.</li>
  <li><b>Review carefully:</b> confirm every part matches (especially STM32F042G6U6, CC1101 radio module, USB-C connector, IR receiver/LED, and 433&nbsp;MHz antenna) and verify pin-1/rotation in the placement preview.</li>
  <li><b>When it arrives:</b> inspect for shorts, plug into USB-C, and flash firmware directly from EMWaver (desktop app or Chromium browser).</li>
</ol>
<div class="emwa-files">
  <a class="emwa-file primary" href="${FILES[0].href}" download><span>Gerbers (ZIP)</span><small>Step 1</small></a>
  <a class="emwa-file" href="${FILES[1].href}" download><span>BOM (CSV)</span><small>Assembly</small></a>
  <a class="emwa-file" href="${FILES[2].href}" download><span>CPL (CSV)</span><small>Placement</small></a>
</div>
<p class="emwa-note">The optional clear/printable case STL is on the <a href="/device/emwaver">EMWaver board page</a>.</p>`,
      match: /\b(jlcpcb|jlc|pcbway|manufactur|fabricat|order|assemble|assembly|smd|solder|make one|build the board|buy|get a board)\b/i,
    },
    {
      id: 'what',
      label: 'What EMWaver does',
      prompt: 'What does EMWaver do?',
      title: 'What EMWaver does',
      html: `<p><b>EMWaver</b> is an open-source hardware &amp; software workbench (MIT license) that turns a plain-English request into microcontroller firmware and a live control UI, then flashes your board straight over USB from the desktop app or your browser.</p>
<ul class="emwa-list">
  <li><b>Boards supported:</b> Arduino (AVR), ESP32 / ESP32-S3, ESP8266, STM32 (Blue Pill / Black Pill / F042), Raspberry Pi Pico (RP2040), and the open-hardware EMWaver board.</li>
  <li><b>EMWaver board:</b> compact USB-C dongle (STM32F042 + 433&nbsp;MHz CC1101 radio + infrared RX/TX + 2&times;4 / 1&times;8 expansion headers).</li>
  <li><b>Ready-made apps:</b> open Library tools for infrared remotes, 433&nbsp;MHz signal capture &amp; replay, packet radio, Wi-Fi scanning, GPIO/PWM, or describe your own app.</li>
</ul>
<div class="emwa-links">
  <a href="/lib/emwaver/">Open EMWaver app</a>
  <a href="/learn">5 interactive lessons</a>
  <a href="/device">All boards</a>
</div>`,
      match: /\b(what does|what is|about|overview|feature|capabilit|flipper|why use|emwaver\??$)\b/i,
    },
    {
      id: 'how',
      label: 'How it works',
      prompt: 'How does EMWaver work?',
      title: 'How EMWaver works',
      html: `<ol class="emwa-steps">
  <li><b>Describe what you want:</b> type in plain words (for example, <i>&ldquo;scan Wi-Fi on my ESP32&rdquo;</i> or <i>&ldquo;read my TV remote on EMWaver&rdquo;</i>).</li>
  <li><b>Cloud compile:</b> EMWaver writes the firmware and a matching web control page, then compiles it with the right toolchain (<code>arduino-cli</code>, <code>arm-none-eabi-gcc</code>, Pico SDK, etc.) on the server.</li>
  <li><b>Direct USB flash:</b> the EMWaver desktop app or any Chromium browser flashes the binary straight to your board over USB (serial, DFU, UF2, or USB-MIDI).</li>
  <li><b>Live control:</b> the app talks directly to your board over USB in the same tab.</li>
</ol>
<p class="emwa-note"><b>USB privacy:</b> a site can never scan or touch your USB ports silently. You pick one exact device in the desktop app&rsquo;s board picker or your browser&rsquo;s permission popup, and you can revoke access anytime.</p>`,
      match: /\b(how it works|how does|compile|toolchain|security|safe|scar+y|privacy|permission|webusb|web ?serial|usb access|trust)\b/i,
    },
    {
      id: 'connect',
      label: 'Connect & flash',
      prompt: 'How do I connect a board and flash it?',
      title: 'Connecting & flashing your board',
      html: `<ul class="emwa-list">
  <li><b>Desktop app:</b> standalone app for macOS (Apple Silicon &amp; Intel), Windows, and Linux &mdash; built-in board picker and remembered USB grants, no browser needed.</li>
  <li><b>Web browsers:</b> any Chromium browser works (Chrome, Edge, Brave, Vivaldi, Opera) on desktop, plus Chrome on Android and the iPhone app for USB-MIDI boards.</li>
  <li><b>First connection:</b> click <b>Connect board</b>, pick your USB serial/DFU/MIDI device in the popup, and the page handles flashing and live data.</li>
  <li><b>Bootloader modes:</b> STM32 ROM DFU (hold BOOT0 while plugging in), Raspberry Pi Pico (hold BOOTSEL), ESP32/Arduino (standard USB serial).</li>
</ul>
<div class="emwa-links">
  <a href="/download">Download Desktop app</a>
  <a href="/learn/meet-the-link">Meet your board guide</a>
</div>`,
      match: /\b(connect|flash|dfu|bootsel|midi|browser|chrome|edge|brave|firefox|safari|desktop|mac|windows|linux|android|iphone|ios|driver|install)\b/i,
    },
    {
      id: 'oss',
      label: 'Open source & links',
      prompt: 'Where are the GitHub repo, Discord, and pricing?',
      title: 'Open source, community & pricing',
      html: `<ul class="emwa-list">
  <li><b>Source &amp; hardware (MIT):</b> <a href="https://github.com/luispl77/emwaver" target="_blank" rel="noopener">github.com/luispl77/emwaver</a></li>
  <li><b>Community Discord:</b> <a href="https://discord.gg/WyUrBt7jtX" target="_blank" rel="noopener">discord.gg/WyUrBt7jtX</a></li>
  <li><b>Pricing:</b> free to start with 30 messages (no card needed). EMWaver Unlimited is $9.99/mo.</li>
</ul>
<div class="emwa-links">
  <a href="https://github.com/luispl77/emwaver" target="_blank" rel="noopener">GitHub</a>
  <a href="https://discord.gg/WyUrBt7jtX" target="_blank" rel="noopener">Discord</a>
  <a href="/pricing">Pricing</a>
  <a href="/device">All boards</a>
</div>`,
      match: /\b(github|open ?source|mit|licen[cs]e|repo|code|discord|community|price|pricing|cost|free|plan|subscrib|unlimited|support)\b/i,
    },
  ];

  const SPARK_SVG = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l1.9 5.3L19 10.2l-5.1 1.9L12 17.4l-1.9-5.3L5 10.2l5.1-1.9L12 3z"/><path d="M19 3v3M20.5 4.5h-3M5 18v3M6.5 19.5h-3"/></svg>';
  const SEND_SVG = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 2 11 13"/><path d="M22 2 15 22l-4-9-9-4 20-7z"/></svg>';
  const CLOSE_SVG = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>';

  const CSS = `
.emwa-fab{position:fixed;right:18px;bottom:18px;z-index:940;display:inline-flex;align-items:center;gap:8px;padding:10px 15px;border-radius:999px;border:1px solid #384556;background:#141a22;color:#e6ecf2;font:500 13.5px/1 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;cursor:pointer;box-shadow:0 10px 28px rgba(0,0,0,.38);transition:transform .14s ease,border-color .14s ease,background .14s ease}
.emwa-fab:hover{background:#1a222d;border-color:#7ca0bf;transform:translateY(-1px)}
.emwa-fab svg{color:#7ca0bf;flex:none}
.emwa-fab.emwa-lib{right:14px;bottom:18px}
@media (max-width:760px){
  .emwa-fab.emwa-lib{bottom:calc(68px + env(safe-area-inset-bottom,0px));padding:9px 13px;font-size:13px}
}
@media (prefers-color-scheme: light){
  html:not([data-theme="dark"]) .emwa-fab{background:#ffffff;color:#161b22;border-color:#bcc6d0;box-shadow:0 10px 26px rgba(22,27,34,.14)}
  html:not([data-theme="dark"]) .emwa-fab:hover{background:#f6f7f8;border-color:#3f5d78}
  html:not([data-theme="dark"]) .emwa-fab svg{color:#3f5d78}
}
html[data-theme="light"] .emwa-fab{background:#ffffff;color:#161b22;border-color:#bcc6d0;box-shadow:0 10px 26px rgba(22,27,34,.14)}
html[data-theme="light"] .emwa-fab:hover{background:#f6f7f8;border-color:#3f5d78}
html[data-theme="light"] .emwa-fab svg{color:#3f5d78}
.emwa-back{position:fixed;inset:0;z-index:1100;background:rgba(7,10,15,.52);backdrop-filter:blur(2px);display:flex;justify-content:flex-end;opacity:0;pointer-events:none;transition:opacity .18s ease}
.emwa-back.open{opacity:1;pointer-events:auto}
.emwa-panel{width:min(440px,100vw);height:100%;display:flex;flex-direction:column;background:#0d1117;color:#e6ecf2;border-left:1px solid #26303c;box-shadow:-16px 0 48px rgba(0,0,0,.45);transform:translateX(18px);transition:transform .18s ease;font:400 14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}
.emwa-back.open .emwa-panel{transform:translateX(0)}
.emwa-head{display:flex;align-items:center;gap:10px;padding:calc(14px + env(safe-area-inset-top,0px)) 16px 14px;border-bottom:1px solid #26303c;background:#141a22}
.emwa-head img{width:26px;height:26px;border-radius:7px;flex:none}
.emwa-head-txt{min-width:0;flex:1}
.emwa-head-txt b{display:block;font-size:14.5px;font-weight:600;line-height:1.2}
.emwa-head-txt span{display:block;font-size:12px;color:#9aa8b7;line-height:1.3}
.emwa-close{border:1px solid transparent;background:transparent;color:#9aa8b7;border-radius:8px;padding:6px;cursor:pointer;display:grid;place-items:center}
.emwa-close:hover{background:#26303c;color:#e6ecf2}
.emwa-body{flex:1;overflow-y:auto;padding:16px;display:flex;flex-direction:column;gap:12px}
.emwa-chips{display:flex;flex-wrap:wrap;gap:7px}
.emwa-chip{border:1px solid #384556;background:#141a22;color:#e6ecf2;border-radius:999px;padding:6px 12px;font:500 12.5px/1.2 inherit;cursor:pointer;transition:border-color .14s ease,background .14s ease}
.emwa-chip:hover{border-color:#7ca0bf;background:#1c2531}
.emwa-msg{max-width:94%;border-radius:12px;padding:10px 13px;font-size:13.5px;line-height:1.5;word-wrap:break-word}
.emwa-msg.user{align-self:flex-end;background:#3f5d78;color:#f7f9fb}
.emwa-msg.bot{align-self:flex-start;background:#141a22;border:1px solid #26303c;color:#e6ecf2;width:100%;max-width:100%}
.emwa-msg.bot h4{margin:0 0 6px;font-size:14px;font-weight:600;color:#e6ecf2}
.emwa-msg.bot p{margin:0 0 8px}
.emwa-msg.bot p:last-child{margin-bottom:0}
.emwa-msg.bot a{color:#8eb0ce;text-decoration:underline;text-underline-offset:2px}
.emwa-msg.bot code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;background:#0d1117;border:1px solid #26303c;padding:1px 5px;border-radius:4px;word-break:break-all}
.emwa-steps,.emwa-list{margin:0 0 10px;padding-left:18px;display:flex;flex-direction:column;gap:5px}
.emwa-files{display:grid;grid-template-columns:1fr 1fr;gap:7px;margin:8px 0}
.emwa-file{display:flex;flex-direction:column;gap:2px;padding:8px 10px;border-radius:9px;border:1px solid #384556;background:#0d1117;color:#e6ecf2!important;text-decoration:none!important;font-size:12.5px;font-weight:500}
.emwa-file:hover{border-color:#7ca0bf;background:#171e28}
.emwa-file.primary{border-color:#7ca0bf;background:#182430}
.emwa-file small{font-size:11px;font-weight:400;color:#9aa8b7}
.emwa-links{display:flex;flex-wrap:wrap;gap:7px;margin-top:8px}
.emwa-links a,.emwa-ai-btn{display:inline-flex;align-items:center;gap:5px;padding:6px 11px;border-radius:8px;border:1px solid #384556;background:#0d1117;color:#e6ecf2!important;text-decoration:none!important;font:500 12.5px/1.2 inherit;cursor:pointer}
.emwa-links a:hover,.emwa-ai-btn:hover{border-color:#7ca0bf;background:#171e28}
.emwa-ai-btn{margin-top:8px;border-color:#7ca0bf;color:#e6ecf2!important;background:#182430}
.emwa-note{font-size:12px;color:#9aa8b7}
.emwa-foot{padding:12px 14px calc(12px + env(safe-area-inset-bottom,0px));border-top:1px solid #26303c;background:#141a22;display:flex;flex-direction:column;gap:8px}
.emwa-form{display:flex;gap:8px;align-items:center}
.emwa-form input{flex:1;min-width:0;height:38px;border-radius:10px;border:1px solid #384556;background:#0d1117;color:#e6ecf2;padding:0 12px;font:inherit;font-size:13.5px}
.emwa-form input:focus{outline:none;border-color:#7ca0bf}
.emwa-form button{height:38px;width:38px;flex:none;border-radius:10px;border:0;background:#3f5d78;color:#f7f9fb;cursor:pointer;display:grid;place-items:center}
.emwa-form button:hover{background:#324b62}
.emwa-foot-row{display:flex;align-items:center;justify-content:space-between;font-size:11.5px;color:#788797}
.emwa-foot-row button{border:0;background:none;color:#8eb0ce;font:inherit;cursor:pointer;padding:0;text-decoration:underline;text-underline-offset:2px}
@media (max-width:520px){
  .emwa-panel{width:100vw;border-left:0}
  .emwa-files{grid-template-columns:1fr}
  .emwa-form input{font-size:16px}
}
@media (prefers-color-scheme: light){
  html:not([data-theme="dark"]) .emwa-panel{background:#f6f7f8;color:#161b22;border-left-color:#d8dfe6}
  html:not([data-theme="dark"]) .emwa-head,html:not([data-theme="dark"]) .emwa-foot{background:#eceff2;border-color:#d8dfe6}
  html:not([data-theme="dark"]) .emwa-head-txt span,html:not([data-theme="dark"]) .emwa-note,html:not([data-theme="dark"]) .emwa-foot-row{color:#4f5a66}
  html:not([data-theme="dark"]) .emwa-close{color:#4f5a66}
  html:not([data-theme="dark"]) .emwa-close:hover{background:#d8dfe6;color:#161b22}
  html:not([data-theme="dark"]) .emwa-chip,html:not([data-theme="dark"]) .emwa-msg.bot{background:#ffffff;border-color:#d8dfe6;color:#161b22}
  html:not([data-theme="dark"]) .emwa-msg.bot h4{color:#161b22}
  html:not([data-theme="dark"]) .emwa-chip:hover{border-color:#3f5d78;background:#eceff2}
  html:not([data-theme="dark"]) .emwa-msg.bot a,html:not([data-theme="dark"]) .emwa-foot-row button{color:#34526d}
  html:not([data-theme="dark"]) .emwa-msg.bot code,html:not([data-theme="dark"]) .emwa-file,html:not([data-theme="dark"]) .emwa-links a,html:not([data-theme="dark"]) .emwa-form input{background:#f6f7f8;border-color:#bcc6d0;color:#161b22!important}
  html:not([data-theme="dark"]) .emwa-file.primary,html:not([data-theme="dark"]) .emwa-ai-btn{background:#e7edf3;border-color:#3f5d78;color:#161b22!important}
  html:not([data-theme="dark"]) .emwa-file small{color:#4f5a66}
}
html[data-theme="light"] .emwa-panel{background:#f6f7f8;color:#161b22;border-left-color:#d8dfe6}
html[data-theme="light"] .emwa-head,html[data-theme="light"] .emwa-foot{background:#eceff2;border-color:#d8dfe6}
html[data-theme="light"] .emwa-head-txt span,html[data-theme="light"] .emwa-note,html[data-theme="light"] .emwa-foot-row{color:#4f5a66}
html[data-theme="light"] .emwa-close{color:#4f5a66}
html[data-theme="light"] .emwa-close:hover{background:#d8dfe6;color:#161b22}
html[data-theme="light"] .emwa-chip,html[data-theme="light"] .emwa-msg.bot{background:#ffffff;border-color:#d8dfe6;color:#161b22}
html[data-theme="light"] .emwa-msg.bot h4{color:#161b22}
html[data-theme="light"] .emwa-chip:hover{border-color:#3f5d78;background:#eceff2}
html[data-theme="light"] .emwa-msg.bot a,html[data-theme="light"] .emwa-foot-row button{color:#34526d}
html[data-theme="light"] .emwa-msg.bot code,html[data-theme="light"] .emwa-file,html[data-theme="light"] .emwa-links a,html[data-theme="light"] .emwa-form input{background:#f6f7f8;border-color:#bcc6d0;color:#161b22!important}
html[data-theme="light"] .emwa-file.primary,html[data-theme="light"] .emwa-ai-btn{background:#e7edf3;border-color:#3f5d78;color:#161b22!important}
html[data-theme="light"] .emwa-file small{color:#4f5a66}
`;

  let root = null;
  let bodyEl = null;
  let inputEl = null;
  let isOpen = false;
  const histKey = 'emw.assistant.v1';

  function esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function matchTopic(q) {
    const t = String(q || '').trim();
    if (!t) return null;
    for (const topic of TOPICS) {
      if (topic.match.test(t)) return topic;
    }
    return null;
  }

  function openPersonalAI(text) {
    const q = String(text || '').trim();
    close();
    if (typeof window.emwaverOpenPersonalChat === 'function') {
      window.emwaverOpenPersonalChat(q);
      return;
    }
    if (q) {
      try { sessionStorage.setItem('emw.assistant.pending', q); } catch {}
    }
    location.href = '/#app=_me';
  }

  function saveHistory(items) {
    try { sessionStorage.setItem(histKey, JSON.stringify(items.slice(-16))); } catch {}
  }

  function loadHistory() {
    try {
      const raw = JSON.parse(sessionStorage.getItem(histKey) || '[]');
      return Array.isArray(raw) ? raw : [];
    } catch { return []; }
  }

  let history = loadHistory();

  function renderChips() {
    const wrap = document.createElement('div');
    wrap.className = 'emwa-chips';
    for (const t of TOPICS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'emwa-chip';
      btn.textContent = t.label;
      btn.addEventListener('click', () => ask(t.prompt, t));
      wrap.appendChild(btn);
    }
    return wrap;
  }

  function appendEl(item) {
    if (!bodyEl) return;
    if (item.role === 'user') {
      const div = document.createElement('div');
      div.className = 'emwa-msg user';
      div.textContent = item.text;
      bodyEl.appendChild(div);
    } else if (item.topicId) {
      const topic = TOPICS.find((x) => x.id === item.topicId);
      if (!topic) return;
      const div = document.createElement('div');
      div.className = 'emwa-msg bot';
      div.innerHTML = `<h4>${esc(topic.title)}</h4>${topic.html}`;
      bodyEl.appendChild(div);
    } else {
      const div = document.createElement('div');
      div.className = 'emwa-msg bot';
      div.innerHTML = `<p>That sounds like a question for the full EMWaver AI agent (it can answer custom electronics questions, inspect boards, or build an app for you).</p>`;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'emwa-ai-btn';
      btn.innerHTML = SPARK_SVG + '<span>Ask AI agent</span>';
      btn.addEventListener('click', () => openPersonalAI(item.query || ''));
      div.appendChild(btn);
      bodyEl.appendChild(div);
    }
    bodyEl.scrollTop = bodyEl.scrollHeight;
  }

  function renderAll() {
    if (!bodyEl) return;
    bodyEl.innerHTML = '';
    const intro = document.createElement('div');
    intro.className = 'emwa-msg bot';
    intro.innerHTML = `<h4>How can I help?</h4><p>Pick a quick action below for instant answers and files, or ask anything about EMWaver.</p>`;
    intro.appendChild(renderChips());
    bodyEl.appendChild(intro);
    for (const item of history) appendEl(item);
  }

  function ask(text, forcedTopic) {
    const q = String(text || '').trim();
    if (!q) return;
    const topic = forcedTopic || matchTopic(q);
    const u = { role: 'user', text: q };
    history.push(u);
    appendEl(u);
    if (topic) {
      const b = { role: 'bot', topicId: topic.id };
      history.push(b);
      appendEl(b);
    } else {
      const b = { role: 'bot', query: q };
      history.push(b);
      appendEl(b);
    }
    saveHistory(history);
  }

  function ensureDOM() {
    if (root) return;
    const st = document.createElement('style');
    st.textContent = CSS;
    document.head.appendChild(st);

    root = document.createElement('div');
    root.className = 'emwa-back';
    root.setAttribute('aria-hidden', 'true');
    root.innerHTML = `
<aside class="emwa-panel" role="dialog" aria-modal="true" aria-label="EMWaver Assistant">
  <div class="emwa-head">
    <img src="/ui/logo.png" alt="">
    <div class="emwa-head-txt">
      <b>EMWaver Assistant</b>
      <span>Quick guides, Gerbers &amp; AI help</span>
    </div>
    <button type="button" class="emwa-close" aria-label="Close assistant">${CLOSE_SVG}</button>
  </div>
  <div class="emwa-body"></div>
  <div class="emwa-foot">
    <form class="emwa-form">
      <input type="text" placeholder="Ask about Gerbers, JLCPCB, boards…" aria-label="Ask EMWaver Assistant" autocomplete="off">
      <button type="submit" aria-label="Send">${SEND_SVG}</button>
    </form>
    <div class="emwa-foot-row">
      <span>${location.pathname.startsWith('/lib/') ? '<button type="button" class="emwa-open-acct">Account</button>' : 'Instant answers locally'}</span>
      <button type="button" class="emwa-open-ai">${window.emwNative ? 'Open AI chat (web) &rarr;' : 'Open full AI chat &rarr;'}</button>
    </div>
  </div>
</aside>`;
    document.body.appendChild(root);
    bodyEl = root.querySelector('.emwa-body');
    inputEl = root.querySelector('input');

    root.addEventListener('click', (e) => {
      if (e.target === root) close();
    });
    root.querySelector('.emwa-close').addEventListener('click', close);
    root.querySelector('.emwa-open-ai').addEventListener('click', () => openPersonalAI(''));
    const acctBtn = root.querySelector('.emwa-open-acct');
    if (acctBtn) {
      acctBtn.addEventListener('click', () => {
        close();
        if (window.__emw && typeof window.__emw.go === 'function') window.__emw.go('settings');
        else location.hash = '#settings';
      });
    }
    root.querySelector('.emwa-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const v = inputEl.value.trim();
      if (!v) return;
      inputEl.value = '';
      ask(v);
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && isOpen) close();
    });
    renderAll();
  }

  function open(topicId) {
    ensureDOM();
    isOpen = true;
    root.classList.add('open');
    root.setAttribute('aria-hidden', 'false');
    if (topicId) {
      const t = TOPICS.find((x) => x.id === topicId);
      if (t) ask(t.prompt, t);
    }
    setTimeout(() => { try { inputEl.focus(); } catch {} }, 60);
  }

  function close() {
    if (!root) return;
    isOpen = false;
    root.classList.remove('open');
    root.setAttribute('aria-hidden', 'true');
  }

  function mountFab() {
    if (location.pathname === '/' || location.pathname === '/index.html') return;
    if (document.querySelector('.emwa-fab')) return;
    ensureDOM();
    const fab = document.createElement('button');
    fab.type = 'button';
    fab.className = 'emwa-fab' + (location.pathname.startsWith('/lib/') ? ' emwa-lib' : '');
    fab.setAttribute('aria-label', 'Open EMWaver Assistant');
    fab.innerHTML = SPARK_SVG + '<span>Assistant</span>';
    fab.addEventListener('click', () => open());
    document.body.appendChild(fab);
  }

  window.EmwaverAssistant = { open, close, ask, topics: TOPICS };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mountFab);
  } else {
    mountFab();
  }
})();
