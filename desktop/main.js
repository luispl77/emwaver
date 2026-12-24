'use strict';

const fs = require('fs');
const path = require('path');
const {
  app,
  BrowserWindow,
  Menu,
  dialog,
  ipcMain,
  session,
  shell,
} = require('electron');

const APP_URL = process.env.EMWAVER_URL || 'https://emwaver.ai/';
const ALLOWED_ORIGINS = new Set([new URL(APP_URL).origin]);
const PROTOCOL = 'emwaver-desktop';
const BG_COLOR = '#0d1117';

// Keep Electron profile, cookies, and USB grants isolated from any other EMWaver app data folder.
app.setPath('userData', path.join(app.getPath('appData'), 'EMWaver Desktop'));

// Known USB VID:PID hints so the board picker shows friendly names alongside raw IDs.
const KNOWN_BOARDS = {
  '2e8a:0003': 'Raspberry Pi Pico (RP2040 BOOTSEL)',
  '2e8a:000a': 'Raspberry Pi Pico (RP2040 Serial)',
  '2e8a:000f': 'Raspberry Pi Pico 2 (RP2350 BOOTSEL)',
  '0483:df11': 'STM32 DFU Bootloader',
  '0483:5740': 'STM32 USB / MIDI',
  '1a86:7523': 'CH340 USB-Serial Adapter',
  '1a86:55d4': 'CH9102 USB-Serial Adapter',
  '10c4:ea60': 'CP2102 USB-Serial Bridge',
  '303a:1001': 'ESP32-S3 / C3 USB JTAG/Serial',
  '303a:0002': 'ESP32-S2 USB Serial',
  '2341:0043': 'Arduino Uno',
  '2341:0001': 'Arduino Uno',
  '0403:6001': 'FTDI USB-Serial Adapter',
};

const HARDWARE_PERMISSIONS = new Set([
  'serial',
  'usb',
  'midi',
  'midiSysex',
  'clipboard-sanitized-write',
  'fileSystem',
  'fullscreen',
]);

let mainWindow = null;
let pickerWindow = null;
let pendingPick = null;
let pendingDeepLink = null;

function statePath(name) {
  return path.join(app.getPath('userData'), name);
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(file, value) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(value, null, 2));
  } catch (err) {
    console.warn('Could not persist', file, err.message);
  }
}

function isAllowedOrigin(rawUrl) {
  if (!rawUrl) return false;
  try {
    return ALLOWED_ORIGINS.has(new URL(rawUrl).origin);
  } catch {
    return false;
  }
}

function hexId(val) {
  if (val === undefined || val === null || val === '') return '';
  if (typeof val === 'number') return val.toString(16).padStart(4, '0');
  const s = String(val).replace(/^0x/i, '').toLowerCase();
  return s.padStart(4, '0');
}

function deviceKey(vid, pid) {
  const v = hexId(vid);
  const p = hexId(pid);
  return v && p ? `${v}:${p}` : '';
}

function loadGrants() {
  const raw = readJson(statePath('device-grants.json'), { serial: [], usb: [] });
  return {
    serial: new Set(Array.isArray(raw.serial) ? raw.serial : []),
    usb: new Set(Array.isArray(raw.usb) ? raw.usb : []),
  };
}

function saveGrants(grants) {
  writeJson(statePath('device-grants.json'), {
    serial: [...grants.serial].sort(),
    usb: [...grants.usb].sort(),
  });
}

function clearGrants(grants) {
  grants.serial.clear();
  grants.usb.clear();
  saveGrants(grants);
}

function loadWindowBounds() {
  const saved = readJson(statePath('window-bounds.json'), null);
  if (!saved || typeof saved.width !== 'number' || typeof saved.height !== 'number') {
    return { width: 1320, height: 860 };
  }
  return {
    width: Math.max(820, saved.width),
    height: Math.max(600, saved.height),
    ...(typeof saved.x === 'number' && typeof saved.y === 'number' ? { x: saved.x, y: saved.y } : {}),
  };
}

function saveWindowBounds(win) {
  if (!win || win.isDestroyed() || win.isMinimized() || win.isFullScreen()) return;
  writeJson(statePath('window-bounds.json'), win.getBounds());
}

function describeSerialPort(port) {
  const vid = hexId(port.vendorId);
  const pid = hexId(port.productId);
  const key = deviceKey(vid, pid);
  const hint = KNOWN_BOARDS[key] || '';
  const name = port.displayName || hint || port.portName || 'Serial device';
  const meta = [port.portName, key ? key.toUpperCase() : '', port.manufacturer || ''].filter(Boolean).join(' · ');
  return { id: port.portId, key, title: name, detail: hint && name !== hint ? `${hint} · ${meta}` : meta };
}

function describeUsbDevice(device) {
  const vid = hexId(device.vendorId);
  const pid = hexId(device.productId);
  const key = deviceKey(vid, pid);
  const hint = KNOWN_BOARDS[key] || '';
  const name = device.productName || hint || 'USB device';
  const meta = [key ? key.toUpperCase() : '', device.manufacturerName || '', device.serialNumber || ''].filter(Boolean).join(' · ');
  return { id: device.deviceId, key, title: name, detail: hint && name !== hint ? `${hint} · ${meta}` : meta };
}

function openBoardPicker(kind, items) {
  return new Promise((resolve) => {
    if (pendingPick) {
      pendingPick.finish(null);
    }
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      pendingPick = null;
      if (pickerWindow && !pickerWindow.isDestroyed()) {
        pickerWindow.close();
      }
      pickerWindow = null;
      resolve(result);
    };
    pendingPick = { kind, items, finish };

    pickerWindow = new BrowserWindow({
      width: 480,
      height: Math.min(540, Math.max(300, 190 + items.length * 64)),
      parent: mainWindow || undefined,
      modal: Boolean(mainWindow),
      resizable: false,
      minimizable: false,
      maximizable: false,
      show: false,
      backgroundColor: BG_COLOR,
      title: kind === 'usb' ? 'Connect USB device' : 'Connect serial board',
      webPreferences: {
        preload: path.join(__dirname, 'preload-picker.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    pickerWindow.setMenuBarVisibility(false);
    pickerWindow.loadFile(path.join(__dirname, 'picker.html'));
    pickerWindow.once('ready-to-show', () => pickerWindow.show());
    pickerWindow.on('closed', () => finish(null));
  });
}

ipcMain.handle('picker:get-data', () => {
  if (!pendingPick) return { kind: 'serial', items: [] };
  return { kind: pendingPick.kind, items: pendingPick.items };
});

ipcMain.on('picker:select', (_ev, payload) => {
  if (!pendingPick) return;
  if (!payload || !payload.id) {
    pendingPick.finish(null);
    return;
  }
  pendingPick.finish({ id: payload.id, remember: Boolean(payload.remember) });
});

ipcMain.on('picker:cancel', () => {
  if (pendingPick) pendingPick.finish(null);
});

function handleDeepLink(rawUrl) {
  if (!rawUrl || !rawUrl.startsWith(`${PROTOCOL}://`)) return;
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return;
  }
  if (parsed.hostname !== 'signed-in' && parsed.pathname !== '/signed-in') return;
  const code = parsed.searchParams.get('code');
  if (!code) return;

  if (!mainWindow || mainWindow.isDestroyed()) {
    pendingDeepLink = rawUrl;
    return;
  }

  const redeemUrl = new URL('/api/auth/redeem', APP_URL);
  redeemUrl.searchParams.set('code', code);
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
  mainWindow.loadURL(redeemUrl.toString());
}

function findDeepLinkInArgv(argv) {
  return argv.find((arg) => typeof arg === 'string' && arg.startsWith(`${PROTOCOL}://`)) || null;
}

function openExternalSignIn() {
  const url = new URL('/signin', APP_URL);
  url.searchParams.set('native', 'desktop');
  shell.openExternal(url.toString());
}

function setupHardwareSession(ses, grants) {
  ses.setPermissionCheckHandler((webContents, permission, requestingOrigin) => {
    const origin = requestingOrigin || (webContents && webContents.getURL()) || '';
    return HARDWARE_PERMISSIONS.has(permission) && isAllowedOrigin(origin);
  });

  ses.setPermissionRequestHandler((webContents, permission, callback, details) => {
    const origin = (details && details.requestingUrl) || (webContents && webContents.getURL()) || '';
    callback(HARDWARE_PERMISSIONS.has(permission) && isAllowedOrigin(origin));
  });

  ses.setDevicePermissionHandler((details) => {
    if (!isAllowedOrigin(details.origin)) return false;
    const d = details.device || {};
    const key = deviceKey(d.vendorId, d.productId);
    if (!key) return false;
    if (details.deviceType === 'serial') return grants.serial.has(key);
    if (details.deviceType === 'usb') return grants.usb.has(key);
    return false;
  });

  ses.on('select-serial-port', async (event, portList, webContents, callback) => {
    event.preventDefault();
    if (!isAllowedOrigin(webContents && webContents.getURL()) || !portList || !portList.length) {
      return callback('');
    }
    const items = portList.map(describeSerialPort);
    const remembered = items.filter((item) => item.key && grants.serial.has(item.key));
    if (remembered.length === 1) {
      return callback(remembered[0].id);
    }
    const choice = await openBoardPicker('serial', items);
    if (!choice) return callback('');
    const picked = items.find((i) => i.id === choice.id);
    if (choice.remember && picked && picked.key) {
      grants.serial.add(picked.key);
      saveGrants(grants);
    }
    callback(choice.id);
  });

  ses.on('select-usb-device', async (event, details, callback) => {
    event.preventDefault();
    const list = (details && details.deviceList) || [];
    const origin = (details && details.frame && details.frame.url) || '';
    if (!isAllowedOrigin(origin) || !list.length) {
      return callback();
    }
    const items = list.map(describeUsbDevice);
    const remembered = items.filter((item) => item.key && grants.usb.has(item.key));
    if (remembered.length === 1) {
      return callback(remembered[0].id);
    }
    const choice = await openBoardPicker('usb', items);
    if (!choice) return callback();
    const picked = items.find((i) => i.id === choice.id);
    if (choice.remember && picked && picked.key) {
      grants.usb.add(picked.key);
      saveGrants(grants);
    }
    callback(choice.id);
  });
}

function buildMenu(grants) {
  const isMac = process.platform === 'darwin';
  const template = [
    ...(isMac
      ? [{
          label: app.name,
          submenu: [
            { role: 'about' },
            { type: 'separator' },
            { role: 'hide' },
            { role: 'hideOthers' },
            { role: 'unhide' },
            { type: 'separator' },
            { role: 'quit' },
          ],
        }]
      : []),
    {
      label: 'File',
      submenu: [
        { label: 'Sign in in Browser…', click: () => openExternalSignIn() },
        { label: 'Open EMWaver in Browser', click: () => shell.openExternal(APP_URL) },
        { type: 'separator' },
        isMac ? { role: 'close' } : { role: 'quit' },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        { type: 'separator' },
        { role: 'toggleDevTools' },
      ],
    },
    {
      label: 'Boards',
      submenu: [
        {
          label: 'Forget Remembered USB/Serial Boards',
          click: async () => {
            const count = grants.serial.size + grants.usb.size;
            clearGrants(grants);
            await dialog.showMessageBox(mainWindow, {
              type: 'info',
              title: 'EMWaver',
              message: count ? `Cleared ${count} remembered board permission(s).` : 'No remembered boards saved.',
            });
          },
        },
      ],
    },
    {
      label: 'Help',
      submenu: [
        { label: 'EMWaver Learn', click: () => shell.openExternal(new URL('/learn', APP_URL).toString()) },
        { label: 'Open Hardware Files', click: () => shell.openExternal(new URL('/device', APP_URL).toString()) },
        { label: 'GitHub (MIT Source)', click: () => shell.openExternal('https://github.com/luispl77/emwaver') },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createMainWindow() {
  const bounds = loadWindowBounds();
  mainWindow = new BrowserWindow({
    ...bounds,
    minWidth: 820,
    minHeight: 600,
    show: false,
    backgroundColor: BG_COLOR,
    title: 'EMWaver',
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
    },
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    if (pendingDeepLink) {
      const link = pendingDeepLink;
      pendingDeepLink = null;
      handleDeepLink(link);
    }
  });

  mainWindow.on('resize', () => saveWindowBounds(mainWindow));
  mainWindow.on('move', () => saveWindowBounds(mainWindow));
  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  const wc = mainWindow.webContents;
  const ua = wc.getUserAgent();
  if (!ua.includes('EMWaverDesktop/')) {
    wc.setUserAgent(`${ua} EMWaverDesktop/${app.getVersion()}`);
  }

  // Intercept external links and /signin so OAuth runs in the user's real browser.
  wc.setWindowOpenHandler(({ url }) => {
    if (isAllowedOrigin(url)) {
      const parsed = new URL(url);
      if (parsed.pathname === '/signin') {
        openExternalSignIn();
        return { action: 'deny' };
      }
      return { action: 'allow' };
    }
    shell.openExternal(url);
    return { action: 'deny' };
  });

  wc.on('will-navigate', (event, url) => {
    if (url.startsWith('file://')) return;
    if (!isAllowedOrigin(url)) {
      event.preventDefault();
      shell.openExternal(url);
      return;
    }
    const parsed = new URL(url);
    if (parsed.pathname === '/signin' && parsed.searchParams.get('native') !== 'desktop') {
      event.preventDefault();
      openExternalSignIn();
    }
  });

  wc.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (!isMainFrame || errorCode === -3) return; // -3 is ERR_ABORTED (navigation cancelled)
    if (validatedURL && validatedURL.startsWith('file://')) return;
    reportTelemetry('native', 'desktop_load_fail', `${errorCode}: ${errorDescription || ''}`, {
      platform: process.platform,
    });
    mainWindow.loadFile(path.join(__dirname, 'offline.html'), {
      query: { url: APP_URL },
    });
  });

  wc.on('render-process-gone', (_event, details) => {
    reportTelemetry('native', 'desktop_renderer_gone', details && details.reason ? details.reason : 'unknown', {
      platform: process.platform,
      exitCode: details ? details.exitCode : -1,
    });
  });

  mainWindow.loadURL(APP_URL);
}

function reportTelemetry(kind, name, msg, meta) {
  try {
    const endpoint = new URL('/api/telemetry', APP_URL).toString();
    fetch(endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'user-agent': `EMWaverDesktop/${app.getVersion()} (${process.platform}; ${process.arch})`,
      },
      body: JSON.stringify({ kind, name, msg: String(msg || '').slice(0, 500), meta: meta || undefined }),
    }).catch(() => {});
  } catch {}
}

process.on('uncaughtException', (err) => {
  reportTelemetry('native', 'desktop_uncaught', err && (err.message || String(err)), { platform: process.platform });
});

process.on('unhandledRejection', (reason) => {
  reportTelemetry('native', 'desktop_rejection', reason && (reason.message || String(reason)), { platform: process.platform });
});

// Register emwaver:// protocol so browser sign-in returns straight to the desktop app.
if (process.defaultApp && process.argv.length >= 2) {
  app.setAsDefaultProtocolClient(PROTOCOL, process.execPath, [path.resolve(process.argv[1])]);
} else {
  app.setAsDefaultProtocolClient(PROTOCOL);
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    const link = findDeepLinkInArgv(argv);
    if (link) {
      handleDeepLink(link);
    } else if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.on('open-url', (event, url) => {
    event.preventDefault();
    handleDeepLink(url);
  });

  app.whenReady().then(() => {
    const grants = loadGrants();
    setupHardwareSession(session.defaultSession, grants);
    buildMenu(grants);
    const startupLink = findDeepLinkInArgv(process.argv);
    if (startupLink) pendingDeepLink = startupLink;
    createMainWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
