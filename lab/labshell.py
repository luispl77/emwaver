"""The EMWaver Lab shell, as small as it can be: agent-core's runtime and password shell, with sign-in taken from
Cloudflare Access instead of passwords. Nothing else. The agent builds everything hardware-related itself: its app
calls WebUSB / Web Serial / Web Bluetooth from the browser, and it compiles firmware with bash on the toolchains
the sandbox (run.sh) provides. Spec: docs/lab.md.
"""

import base64
import hashlib
import json
import os
import re
import threading
import time

from shell.passwords import Passwords

LAB = os.path.dirname(os.path.abspath(__file__))
PEOPLE = {e.strip().lower() for e in os.environ.get("LAB_PEOPLE", "luis@continualmi.com,maarnotto@gmail.com,emwavers@gmail.com").split(",") if e.strip()}
TEAM = os.environ.get("LAB_ACCESS_TEAM", "continualmi.cloudflareaccess.com")
AUD = os.environ.get("LAB_ACCESS_AUD", "")  # the "EMWaver Lab" Access application's audience tag


def _b64(s):
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


class Access:
    """Cloudflare Access JWTs, verified with the stdlib (RS256 by modular exponentiation, as the console gate does).
    The header can't be trusted on its own: anything on the compose network can reach the relay."""

    def __init__(self, team, aud):
        self.team, self.aud, self.keys, self.fetched, self.lock = team, aud, {}, 0.0, threading.Lock()

    def refresh(self, force=False):
        with self.lock:
            age = time.time() - self.fetched
            if self.keys and (age < 43200 if not force else age < 60):
                return
            import urllib.request
            with urllib.request.urlopen(f"https://{self.team}/cdn-cgi/access/certs", timeout=10) as r:
                data = json.load(r)
            keys = {k["kid"]: (int.from_bytes(_b64(k["n"]), "big"), int.from_bytes(_b64(k["e"]), "big"))
                    for k in data.get("keys", []) if k.get("kty") == "RSA"}
            if keys:
                self.keys, self.fetched = keys, time.time()

    def email(self, token):
        parts = (token or "").split(".")
        if len(parts) != 3 or not self.aud:
            return ""
        try:
            header, payload, sig = json.loads(_b64(parts[0])), json.loads(_b64(parts[1])), _b64(parts[2])
            if header.get("alg") != "RS256":
                return ""
            self.refresh()
            if header.get("kid") not in self.keys:
                self.refresh(force=True)
        except (ValueError, OSError):
            return ""
        key = self.keys.get(header.get("kid"))
        if not key:
            return ""
        n, e = key
        k = (n.bit_length() + 7) // 8
        if len(sig) != k:
            return ""
        info = bytes.fromhex("3031300d060960864801650304020105000420") + hashlib.sha256(f"{parts[0]}.{parts[1]}".encode()).digest()
        if pow(int.from_bytes(sig, "big"), e, n).to_bytes(k, "big") != b"\x00\x01" + b"\xff" * (k - len(info) - 3) + b"\x00" + info:
            return ""
        aud = payload.get("aud")
        if payload.get("exp", 0) <= time.time() or payload.get("iss") != f"https://{self.team}" or self.aud not in (aud if isinstance(aud, list) else [aud]):
            return ""
        return (payload.get("email") or "").lower()


class Lab(Passwords):
    """agent-core's window, settings and console, signed in by the gate instead of a password."""

    def __init__(self, runtime):
        super().__init__(runtime)
        self.access = Access(TEAM, AUD)

    def identity(self, headers, local):
        """The Cloudflare Access JWT, verified here; then the person must be in LAB_PEOPLE."""
        cookie = re.search(r"(?:^|;\s*)CF_Authorization=([^;\s]+)", headers.get("Cookie") or "")
        email = self.access.email(headers.get("Cf-Access-Jwt-Assertion") or (cookie[1] if cookie else ""))
        if email not in PEOPLE:
            return ""
        if not self.db.q("SELECT 1 FROM entities WHERE email = ?", email):
            self.db.person(email, role="operator")
        return email

    def route(self, h, path, method, args, user):
        if user is None:
            return h.send(403, "Not signed in. EMWaver Lab is reached through lab.emwaver.ai.", kind="text/plain")
        if path == "/api/logout":
            return h.send(200, {"ok": True})
        return super().route(h, path, method, args, user)


def pack(agent_core_pack):
    """agent-core's pack (app skills, SDK) with the lab's prompt and skills over it."""
    from shell.server import load  # agent-core's, so the lab never imports the kernel itself
    return {**agent_core_pack, **load(os.path.join(LAB, "knowledge"))}
