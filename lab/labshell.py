"""The EMWaver Lab shell: the Naten shell's runtime (one agent, its boards, the app it builds) with three
changes. Identity comes from the gate in front (Cloudflare Access, then the console gate) instead of passwords.
The agent gets firmware tools (`fw_build`) and device tools (`device_*`). And every page carries the device
bridge (/lab/bridge.js), which is the only way the agent reaches hardware: the board is plugged into the
computer running the browser, never into this machine. Spec: docs/lab.md.
"""

import base64
import hashlib
import json
import os
import queue
import re
import subprocess
import threading
import time

from kernel.attach import Trigger, new_id
from kernel.tools import spec, truncate
from shell.naten import Naten

LAB = os.path.dirname(os.path.abspath(__file__))
S = {"type": "string"}
PEOPLE = {e.strip().lower() for e in os.environ.get("LAB_PEOPLE", "luis@continualmi.com,maarnotto@gmail.com,emwavers@gmail.com").split(",") if e.strip()}
PAGE_GONE = 20  # seconds without a poll from a page before the agent is told no page is open


class Devices:
    """What the open lab page has plugged in, and the requests the agent makes of it. The page long-polls
    /lab/device/next, does the request with WebUSB / Web Serial / Web Bluetooth, and posts the result."""

    def __init__(self, folder, wake):
        self.folder, self.wake = folder, wake
        self.logs = os.path.join(folder, "devices")
        os.makedirs(self.logs, exist_ok=True)
        self.pending, self.results, self.lock = queue.Queue(), {}, threading.Lock()
        self.seen, self.devices, self.watches = 0.0, [], {}  # watches: device -> [regex]

    def open(self):
        return time.time() - self.seen < PAGE_GONE

    def ask(self, kind, args, timeout=60):
        if not self.open():
            return "error: no lab page is open, so no hardware is reachable. Ask on the board for the page to be opened (and the board plugged in)."
        rid, done = new_id(), threading.Event()
        with self.lock:
            self.results[rid] = [done, None]
        self.pending.put({"id": rid, "kind": kind, **args})
        if not done.wait(timeout):
            with self.lock:
                self.results.pop(rid, None)
            return f"error: the page did not answer within {timeout}s (closed, asleep, or waiting for someone to pick a device)"
        with self.lock:
            out = self.results.pop(rid)[1]
        return ("ok" if out.get("ok") else "error") + (": " + out["text"] if out.get("text") else "")

    def next(self, wait=25):
        self.seen = time.time()
        try:
            return self.pending.get(timeout=wait)
        except queue.Empty:
            return None
        finally:
            self.seen = time.time()

    def result(self, body):
        with self.lock:
            slot = self.results.get(str(body.get("id", "")))
            if slot:
                slot[1] = {"ok": bool(body.get("ok")), "text": str(body.get("text", ""))[:20000]}
                slot[0].set()

    def log_path(self, device):
        return os.path.join(self.logs, re.sub(r"[^\w.-]", "_", device or "device") + ".log")

    def log(self, device, text):
        with open(self.log_path(device), "a", encoding="utf-8") as f:
            f.write(text)
        for pattern in self.watches.get(device, []):
            for line in text.splitlines():
                if re.search(pattern, line):
                    self.wake("device", f"{device} printed a line matching /{pattern}/: {line[:500]}")
                    break

    def event(self, body):
        """Connected, disconnected, reset: always worth a turn; a stream of lines never is."""
        kind, device = str(body.get("kind", "")), str(body.get("device", ""))
        self.wake("device", f"{device}: {kind}" + (f" ({body['text']})" if body.get("text") else ""))

    def tools(self, tools):
        tools.add(spec("device_list", "What the open lab page has connected right now: each device with its API "
                       "(serial, usb, ble, midi), name or VID:PID, and whether it is in a bootloader. Also says whether a "
                       "page is open at all.", []), lambda a: self.list())
        tools.add(spec("device_flash", "Flash fw/<target>/'s built image to the board through the open page (WebUSB DFU "
                       "for STM32). Run fw_build first. The page checks the image's sha256 before writing. Someone may have "
                       "to press BOOT0+reset, or pick the bootloader in Chrome the first time: the result says so.",
                       ["target"], target=S), self.flash)
        tools.add(spec("device_send", "Write to a connected device (a serial port, for now). data is text unless hex is "
                       "true. Whatever the device answers lands in its log (device_log).", ["device", "data"],
                       device=S, data=S, hex={"type": "boolean"}), self.send)
        tools.add(spec("device_log", "The last lines a device printed (its log is devices/<device>.log in your folder).",
                       ["device"], device=S, lines={"type": "integer"}), self.read_log)
        tools.add(spec("device_watch", "Wake me when a device prints a line matching a regex (a boot banner, an error). "
                       "Lines never wake you otherwise. pattern empty clears the device's watches.", ["device", "pattern"],
                       device=S, pattern=S), self.watch)

    def list(self):
        if not self.open():
            return "no lab page is open"
        return json.dumps({"page": "open", "devices": self.devices}, indent=1) if self.devices else "a page is open; nothing is connected"

    def flash(self, a):
        target = re.sub(r"[^\w.-]", "", str(a.get("target", "")))
        manifest, err = load_target(self.folder, target)
        if err:
            return err
        image = os.path.join(self.folder, "fw", target, manifest["image"])
        if not os.path.isfile(image):
            return f"error: no fw/{target}/{manifest['image']}; run fw_build first"
        data = open(image, "rb").read()
        return self.ask("flash", {"target": target, "url": f"/lab/image/{target}", "sha256": hashlib.sha256(data).hexdigest(),
                                  "size": len(data), "flash": manifest.get("flash", {}), "usb": manifest.get("usb", {})}, timeout=300)

    def send(self, a):
        return self.ask("send", {"device": str(a.get("device", "")), "data": str(a.get("data", "")), "hex": bool(a.get("hex"))}, timeout=30)

    def read_log(self, a):
        path = self.log_path(str(a.get("device", "")))
        if not os.path.isfile(path):
            return "nothing logged from that device yet"
        with open(path, encoding="utf-8", errors="replace") as f:
            return truncate("".join(f.readlines()[-int(a.get("lines") or 100):]), tail=True)

    def watch(self, a):
        device, pattern = str(a.get("device", "")), str(a.get("pattern", ""))
        if not pattern:
            self.watches.pop(device, None)
            return "cleared"
        try:
            re.compile(pattern)
        except re.error as err:
            return f"error: {err}"
        self.watches.setdefault(device, []).append(pattern)
        return f"watching {device} for /{pattern}/"


def load_target(folder, target):
    path = os.path.join(folder, "fw", target, "target.json")
    if not target or not os.path.isfile(path):
        return None, f"error: no fw/{target}/target.json (see the firmware skill)"
    try:
        manifest = json.load(open(path))
        assert isinstance(manifest.get("build"), str) and isinstance(manifest.get("image"), str)
    except (ValueError, AssertionError):
        return None, 'error: target.json needs at least {"build": "<command>", "image": "<path to the .bin>"}'
    return manifest, None


def fw_build(folder, a):
    target = re.sub(r"[^\w.-]", "", str(a.get("target", "")))
    manifest, err = load_target(folder, target)
    if err:
        return err
    where = os.path.join(folder, "fw", target)
    try:
        r = subprocess.run(["bash", "-c", manifest["build"]], cwd=where, capture_output=True, text=True, errors="replace", timeout=600)
    except subprocess.TimeoutExpired:
        return "error: the build took over 10 minutes"
    out = (r.stdout + r.stderr).strip()
    if r.returncode:
        return f"error: the build failed (exit {r.returncode}):\n" + truncate(out, tail=True, lines=80)
    image = os.path.join(where, manifest["image"])
    if not os.path.isfile(image):
        return f"error: the build passed but made no {manifest['image']}:\n" + truncate(out, tail=True, lines=40)
    data = open(image, "rb").read()
    return (f"built fw/{target}/{manifest['image']}: {len(data)} bytes, sha256 {hashlib.sha256(data).hexdigest()}\n"
            + truncate(out, tail=True, lines=25))


class Lab(Naten):
    """Naten's window, settings and console; the gate's identity; the device bridge."""

    def __init__(self, runtime):
        super().__init__(runtime)
        self.devices = Devices(runtime.folder, self.wake)
        self.devices.tools(runtime.kernel.tools)
        runtime.kernel.tools.add(spec("fw_build", "Build fw/<target>/ with the command in its target.json, on this machine's "
                                      "toolchains (arm-none-eabi-gcc for STM32). Returns the image's size and sha256, or the "
                                      "compiler errors.", ["target"], target=S), lambda a: fw_build(runtime.folder, a))
        self.bridge = open(os.path.join(LAB, "page", "bridge.js"), encoding="utf-8").read() if os.path.isfile(os.path.join(LAB, "page", "bridge.js")) else ""

    def wake(self, name, text):
        self.r.attach.inbox.put(Trigger(new_id(), name, f"[{name}]", text))

    # -- identity: the gate in front signs people in; we only read who it says

    def identity(self, headers, local):
        # `local` is not checked: inside pasta's namespace the gate's connections arrive from the host's address, not
        # loopback. What makes the header trustworthy is that pasta forwards only the host's 127.0.0.1:$LAB_PORT,
        # the same loopback trust the kernel Watch gives the gate.
        email = (headers.get("X-Watch-Email") or headers.get("Cf-Access-Authenticated-User-Email") or headers.get("X-Kernel-Email") or "").strip().lower()
        if email not in PEOPLE:
            return ""
        if not self.db.q("SELECT 1 FROM entities WHERE email = ?", email):
            self.db.person(email, role="operator")
        return email

    def route(self, h, path, method, args, user):
        if path == "/lab/bridge.js":
            return h.send(200, self.bridge, kind="text/javascript; charset=utf-8")
        if user is None:
            if path.startswith(("/lab/", "/api/")):
                return h.send(401, {"error": "sign in through the gate"})
            return h.send(403, "Not signed in. EMWaver Lab is reached through lab.emwaver.ai.", kind="text/plain")
        if path in ("/core/", "/core/console") or path == "/" and not self.r.app.page():
            return h.send(200, self.page, kind="text/html; charset=utf-8")
        if path == "/api/logout":
            return h.send(200, {"ok": True})
        if path.startswith("/lab/"):
            return self.lab_route(h, path, method, args, user)
        return super().route(h, path, method, args, user)

    def lab_route(self, h, path, method, args, user):
        d = self.devices
        if path == "/lab/device/next":
            req = d.next(min(int(args.get("wait", 25)), 25))
            return h.send(200, {"request": req})
        if method != "POST" and not path.startswith("/lab/image/"):
            return h.send(405, {"error": "POST"})
        if path == "/lab/device/result":
            d.result(h.body())
        elif path == "/lab/device/state":
            d.seen, d.devices = time.time(), list(h.body().get("devices", []))[:20]
        elif path == "/lab/device/log":
            body = h.body(1 << 20)
            d.log(str(body.get("device", "")), str(body.get("text", "")))
        elif path == "/lab/device/event":
            d.event(h.body())
        elif path.startswith("/lab/image/"):
            target = re.sub(r"[^\w.-]", "", path[11:])
            manifest, err = load_target(self.r.folder, target)
            image = not err and os.path.join(self.r.folder, "fw", target, manifest["image"])
            if not image or not os.path.isfile(image):
                return h.send(404, {"error": "no image"})
            return h.send(200, open(image, "rb").read(), kind="application/octet-stream")
        else:
            return h.send(404, {"error": "not found"})
        return h.send(200, {"ok": True})


def pack(agent_core_pack):
    """Naten's pack (app skills, SDK, logo) with the lab's prompt and skills over it, and the SDK loading the bridge."""
    from kernel.knowledge import load
    out = dict(agent_core_pack)
    for k, v in load(os.path.join(LAB, "knowledge")).items():
        out[k] = v
    out["sdk.js"] = out.get("sdk.js", "") + "\n;(() => { if (window.__labBridge) return; window.__labBridge = 1; " \
        "const s = document.createElement('script'); s.src = '/lab/bridge.js'; document.head.appendChild(s); })();\n"
    return out


def b64(data):
    return base64.b64encode(data).decode()
