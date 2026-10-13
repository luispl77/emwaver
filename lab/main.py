"""EMWaver Lab: a shell on the kernel. The kernel's `Session` is the agent and its boards and `Logins` its model sign-in;
this file adds only what a shell must: who is signed in (Cloudflare Access), an HTTP API for the board and the logins,
the lab's own page (ui/), and the agent's apps: apps/<name>/ in its folder (app.json, web/, fw/), each web/ served as
it is at /app/<name>/. Templates are apps saved in this repo at lab/templates/<name>/ (writable from the sandbox, so
"Save as template" lands in git's working tree); "Use template" copies one into apps/. No app building: the agent
writes plain HTML and JS, which the browser runs as written, and its pages reach hardware with WebUSB, Web Serial and
Web Bluetooth. Run inside the sandbox by run.sh. Spec: docs/lab.md.

  LAB_STATE   where the lab keeps everything; the agent's folder is $LAB_STATE/app   default ~/.continualmi/lab
  LAB_PORT    the port, on every address inside the sandbox (pasta forwards only the host's 127.0.0.1)   default 3470
  LAB_ACCESS_AUD, LAB_ACCESS_TEAM, LAB_PEOPLE   the Access app, its team, and who may sign in
"""

import base64
import hashlib
import json
import mimetypes
import os
import re
import shutil
import sys
import threading
import time
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, quote, unquote, urlsplit

LAB = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(LAB, "kernel"))

from kernel.boards.session import Session  # noqa: E402
from kernel.harness.knowledge import Knowledge, load  # noqa: E402
from kernel.harness.login import Logins  # noqa: E402

NAME = "EMWaver SI"  # the agent, as people see it on their board (Luís 20103)
TITLE = "EMWaver"
PLACEHOLDER = ("<!doctype html><meta charset=utf-8><title>Building</title><body style=\"background:#0a0f16;color:#8a96a8;"
               "font:15px system-ui;display:grid;place-items:center;height:100vh;margin:0\">EMWaver SI is building this app.</body>")
SESSION = "emw_session"  # the verified Access JWT, re-set by /login on path / so every route sees it
TEAM = os.environ.get("LAB_ACCESS_TEAM", "continualmi.cloudflareaccess.com")
AUD = os.environ.get("LAB_ACCESS_AUD", "")
PEOPLE = {e.strip().lower() for e in os.environ.get("LAB_PEOPLE", "luis@continualmi.com,maarnotto@gmail.com,emwavers@gmail.com").split(",") if e.strip()}
UI = os.path.join(LAB, "ui")
TEMPLATES = os.path.join(LAB, "templates")
APP_NAME = re.compile(r"[a-z0-9][a-z0-9-]{0,39}")
# What a template never carries: build output, fetched vendor code, images built from source.
SKIP = shutil.ignore_patterns("memory", "workspace", "build", "vendor", "node_modules", ".git", "*.bin", "*.elf", "*.map", "*.hex", "*.o", "*.d", "__pycache__")


def b64url(s):
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


class Access:
    """Cloudflare Access JWTs, verified with the stdlib (RS256 by modular exponentiation). The header is not trusted on
    its own: anything that reaches the port could send one."""

    def __init__(self, team, aud):
        self.team, self.aud, self.keys, self.fetched, self.lock = team, aud, {}, 0.0, threading.Lock()

    def refresh(self, force=False):
        with self.lock:
            age = time.time() - self.fetched
            if self.keys and age < (60 if force else 43200):
                return
            with urllib.request.urlopen(f"https://{self.team}/cdn-cgi/access/certs", timeout=10) as r:
                data = json.load(r)
            keys = {k["kid"]: (int.from_bytes(b64url(k["n"]), "big"), int.from_bytes(b64url(k["e"]), "big"))
                    for k in data.get("keys", []) if k.get("kty") == "RSA"}
            if keys:
                self.keys, self.fetched = keys, time.time()

    def email(self, token):
        parts = (token or "").split(".")
        if len(parts) != 3 or not self.aud:
            return ""
        try:
            header, payload, sig = json.loads(b64url(parts[0])), json.loads(b64url(parts[1])), b64url(parts[2])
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
        info = bytes.fromhex("3031300d060960864801650304020105000420") + hashlib.sha256(f"{parts[0]}.{parts[1]}".encode()).digest()
        if len(sig) != k or pow(int.from_bytes(sig, "big"), e, n).to_bytes(k, "big") != b"\x00\x01" + b"\xff" * (k - len(info) - 3) + b"\x00" + info:
            return ""
        aud = payload.get("aud")
        if payload.get("exp", 0) <= time.time() or payload.get("iss") != f"https://{self.team}" or self.aud not in (aud if isinstance(aud, list) else [aud]):
            return ""
        return (payload.get("email") or "").lower()


class Lab:
    """One kernel entity per app, per person (Luis 20215, 20218): users/<who>/apps/<name>/ is that entity's folder
    (AGENTS.md, memory/, web/, fw/, workspace/) and users/<who>/entities/<name>/ its kernel state (kernel.db,
    attaches). The app's chat is its owner's board in that entity. The model logins are shared by all of them."""

    def __init__(self, state, port):
        self.state, self.port = state, port
        self.users = os.path.join(state, "users")
        os.makedirs(self.users, exist_ok=True)
        self.logins = Logins(state, default=os.environ.get("LAB_MODEL", "claude-sonnet-5-5"))
        self.pack = load(os.path.join(LAB, "knowledge"))
        self.access, self.sessions, self.lock = Access(TEAM, AUD), {}, threading.RLock()

    @staticmethod
    def who(email):
        return re.sub(r"[^a-z0-9]+", "-", email.lower()).strip("-")

    def apps(self, email):
        path = os.path.join(self.users, self.who(email), "apps")
        os.makedirs(path, exist_ok=True)
        return path

    def session(self, email, name):
        """The person's app's entity, started on first use; None when they have no such app."""
        with self.lock:
            key = (self.who(email), name)
            if key in self.sessions:
                return self.sessions[key]
            folder = os.path.join(self.apps(email), name)
            if not self.describe(self.apps(email), name):
                return None
            if not os.path.isfile(os.path.join(folder, "AGENTS.md")):
                shutil.copy2(os.path.join(LAB, "seed", "AGENTS.md"), os.path.join(folder, "AGENTS.md"))
            state = os.path.join(self.users, self.who(email), "entities", name)
            os.makedirs(state, exist_ok=True)
            pack = {k: v.replace("{app}", name) if k == "prompt.md" else v for k, v in self.pack.items()}
            s = Session(folder, NAME, Knowledge(folder, NAME, pack, prompt="prompt.md"), None, state, logins=self.logins,
                        readable=["/src/emwaver"])
            s.start()
            self.sessions[key] = s
            return s

    def create(self, email, name, title, description, template=None):
        """A new app folder: a template's copy, or a placeholder page its entity replaces. Then its entity."""
        folder = os.path.join(self.apps(email), name)
        if template:
            shutil.copytree(os.path.join(TEMPLATES, template), folder, ignore=SKIP)
        else:
            os.makedirs(os.path.join(folder, "web"))
            with open(os.path.join(folder, "web", "index.html"), "w", encoding="utf-8") as f:
                f.write(PLACEHOLDER)
        meta_path, meta = os.path.join(folder, "app.json"), {}
        if os.path.isfile(meta_path):
            with open(meta_path, encoding="utf-8") as f:
                meta = json.load(f)
        meta.update({k: v for k, v in (("title", title), ("description", description)) if v})
        with open(meta_path, "w", encoding="utf-8") as f:
            json.dump(meta, f, indent=2, ensure_ascii=False)
        return self.session(email, name)

    def free_name(self, email, text):
        base = "-".join(re.findall(r"[a-z0-9]+", text.lower())[:4])[:32].strip("-") or "app"
        name, n = base, 2
        while os.path.exists(os.path.join(self.apps(email), name)):
            name, n = f"{base}-{n}", n + 1
        return name

    @staticmethod
    def describe(root, name):
        """An app or template folder as the page lists it; None when it is not one."""
        folder = os.path.join(root, name)
        if not APP_NAME.fullmatch(name) or not os.path.isdir(os.path.join(folder, "web")):
            return None
        try:
            with open(os.path.join(folder, "app.json"), encoding="utf-8") as f:
                meta = json.load(f)
        except (OSError, ValueError):
            meta = {}
        newest = max((os.path.getmtime(os.path.join(d, f)) for d, _, fs in os.walk(os.path.join(folder, "web")) for f in fs), default=0)
        return {"name": name, "title": str(meta.get("title") or name), "description": str(meta.get("description") or ""),
                "board": str(meta.get("board") or ""), "updated": int(newest)}

    def listed(self, root):
        found = [self.describe(root, n) for n in sorted(os.listdir(root))] if os.path.isdir(root) else []
        return [a for a in found if a]

    def token(self, headers):
        """The first Access JWT that verifies for someone allowed in: the header Access adds on /login, its own cookie,
        or the lab's copy of it (SESSION), which /login sets on path / whatever path Access scoped its cookie to."""
        cookies = headers.get("Cookie") or ""
        for t in [headers.get("Cf-Access-Jwt-Assertion")] + [m[1] for n in ("CF_Authorization", SESSION)
                                                             for m in [re.search(rf"(?:^|;\s*){n}=([^;\s]+)", cookies)] if m]:
            if t and self.access.email(t) in PEOPLE:
                return t
        return None

    def user(self, headers):
        token = self.token(headers)
        email = self.access.email(token) if token else ""
        return {"email": email, "name": email.split("@")[0]} if email else None

    def serve(self):
        for who in sorted(os.listdir(self.users)):  # every app's entity runs, so its attaches and pending turns resume
            for a in self.listed(os.path.join(self.users, who, "apps")):
                self.session(who, a["name"])
        lab = self
        ThreadingHTTPServer(("0.0.0.0", self.port), type("H", (Handler,), {"lab": lab})).serve_forever()


class Handler(BaseHTTPRequestHandler):
    lab: Lab
    protocol_version = "HTTP/1.1"

    def log_message(self, *args):
        pass

    def do_GET(self):
        try:
            self.route()
        except (BrokenPipeError, ConnectionResetError):
            pass

    do_POST = do_DELETE = do_HEAD = do_GET

    def send(self, status, body, kind=None, headers=()):
        data = body if isinstance(body, bytes) else body.encode() if isinstance(body, str) else json.dumps(body).encode()
        self.send_response(status)
        for k, v in [("Content-Type", kind or ("application/json" if isinstance(body, (dict, list)) else "text/plain; charset=utf-8")),
                     ("Content-Length", str(len(data))), ("Cache-Control", "no-store"), *headers]:
            self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(data)

    def body(self, limit=100 << 20):
        size = int(self.headers.get("Content-Length") or 0)
        if size > limit:
            return None
        try:
            return json.loads(self.rfile.read(size) or b"{}")
        except ValueError:
            return None

    def static(self, root, rel):
        path = os.path.realpath(os.path.join(root, rel))
        if os.path.isdir(path):
            path = os.path.join(path, "index.html")
        if not (path == root or path.startswith(os.path.realpath(root) + os.sep)) or not os.path.isfile(path):
            return self.send(404, "not found")
        with open(path, "rb") as f:
            return self.send(200, f.read(), mimetypes.guess_type(path)[0] or "application/octet-stream")

    def route(self):
        lab, url = self.lab, urlsplit(self.path)
        path, args, method = url.path, {k: v[0] for k, v in parse_qs(url.query).items()}, self.command
        user = lab.user(self.headers)
        # Public: the page itself (it asks what to build before anyone signs in) and the templates.
        if path == "/" or path.startswith("/ui/"):
            return self.static(UI, unquote(path[4:]) if path.startswith("/ui/") else "index.html")
        if path == "/api/apps" and not user:
            return self.send(200, {"apps": [], "templates": lab.listed(TEMPLATES)})
        if path == "/login":  # Cloudflare Access guards this one path; reaching it signed in means the PIN worked
            token = lab.token(self.headers)
            if not token:
                return self.send(403, "Not signed in. Sign in at https://emwaver.ai/login.")
            payload = json.loads(b64url(token.split(".")[1]))
            back = args.get("next", "/")
            back = back if back.startswith("/") and not back.startswith("//") else "/"
            return self.send(302, "", headers=[("Location", back), ("Set-Cookie", f"{SESSION}={token}; Path=/; Max-Age="
                                                                f"{max(0, int(payload.get('exp', 0) - time.time()))}; HttpOnly; Secure; SameSite=Lax")])
        if path == "/logout":
            return self.send(302, "", headers=[("Location", "/cdn-cgi/access/logout"),
                                               ("Set-Cookie", f"{SESSION}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax")])
        if not user:
            if path.startswith("/app/"):
                return self.send(302, "", headers=[("Location", "/login?next=" + quote(path))])
            return self.send(401, {"error": "not signed in", "signed_in": False})
        found = re.fullmatch(r"/app/([a-z0-9-]+)(/.*)?", path)
        if found:
            if found[2] is None:
                return self.send(301, "", headers=[("Location", f"/app/{found[1]}/")])
            return self.static(os.path.join(lab.apps(user["email"]), found[1], "web"), unquote(found[2][1:]))
        if path == "/api/apps":
            return self.send(200, {"apps": lab.listed(lab.apps(user["email"])), "templates": lab.listed(TEMPLATES)})
        if path == "/api/me":
            lg = lab.logins
            return self.send(200, {"email": user["email"], "name": user["name"] or user["email"], "title": TITLE, "agent": NAME, "signed_in": True,
                                   "model": lg.chosen() if lg.available() else None, "models": lg.available(), "claude": lg.who("claude"),
                                   "chatgpt": lg.who("chatgpt"), "pending": {k: v for k, v in lg.pending.items() if k in ("kind", "url", "code")}})
        if path.startswith("/api/login/"):
            return self.login(path[11:], method)
        if path == "/api/apps/create" and method == "POST":  # Build on home: a new app, its entity, the request in its chat
            text = str((self.body() or {}).get("text", "")).strip()
            if not text:
                return self.send(400, {"error": "say what to build"})
            ask = re.sub(r"^Board connected:[^\n]*\n?", "", text).strip() or text
            first = ask.split("\n")[0]
            name = lab.free_name(user["email"], first)
            sess = lab.create(user["email"], name, first[:60].rstrip("."), first[:200])
            bid = sess.boards.own(sess.boards.person(user["email"], role="operator"))
            sess.boards.post(bid, user["name"], "human", text)
            sess.wake(bid)
            return self.send(200, {"name": name})
        if path == "/api/apps/new" and method == "POST":
            body = self.body(4096) or {}
            name, template = str(body.get("name", "")), str(body.get("template", ""))
            source = lab.describe(TEMPLATES, template)
            if not source:
                return self.send(400, {"error": "no such template"})
            if not APP_NAME.fullmatch(name):
                return self.send(400, {"error": "a name is lowercase letters, digits and dashes, up to 40"})
            if os.path.exists(os.path.join(lab.apps(user["email"]), name)):
                return self.send(400, {"error": f"there is already an app called {name}"})
            sess = lab.create(user["email"], name, None, None, template)
            bid = sess.boards.own(sess.boards.person(user["email"], role="operator"))
            sess.boards.post(bid, user["name"], "human", f"I started this app from the {source['title']} template. Build what "
                             "it needs (its firmware, from fw/ and its README) so its page can flash it.")
            sess.wake(bid)
            return self.send(200, {"name": name})
        app = str(args.get("app") or "")
        sess = lab.session(user["email"], app) if APP_NAME.fullmatch(app) else None
        if path in ("/api/messages", "/api/post") or path.startswith("/api/file/"):
            if not sess:
                return self.send(404, {"error": "no such app"})
            boards = sess.boards
            person = boards.person(user["email"], role="operator")
            bid = boards.own(person)
        if path == "/api/messages":
            since, seen = int(args.get("since", 0) or 0), boards.version
            rows = boards.messages(bid, since)
            if not rows and since and args.get("wait"):
                boards.wait(seen)
                rows = boards.messages(bid, since)
            return self.send(200, {"messages": [{k: m.get(k) for k in ("id", "author", "kind", "text", "ts", "files")} for m in rows],
                                   "working": boards.working.get(bid)})
        if path == "/api/post" and method == "POST":
            body = self.body() or {}
            text = str(body.get("text", "")).strip()
            uploads = [(f.get("name"), base64.b64decode(f.get("b64", ""))) for f in (body.get("files") or [])[:20]]
            if not text and not uploads:
                return self.send(400, {"error": "empty message"})
            mid = boards.post(bid, person["name"], "human", text, uploads)
            sess.wake(bid)
            return self.send(200, {"id": mid})
        if path == "/api/templates/save" and method == "POST":
            name = str((self.body(4096) or {}).get("app", ""))
            if not lab.describe(lab.apps(user["email"]), name):
                return self.send(400, {"error": "no such app"})
            target = os.path.join(TEMPLATES, name)
            if os.path.isdir(target):
                shutil.rmtree(target)
            shutil.copytree(os.path.join(lab.apps(user["email"]), name), target, ignore=SKIP)
            return self.send(200, {"ok": True})
        if path.startswith("/api/file/"):
            row = boards.file(int(path[10:] or 0), person)
            full = row and boards.inside(row["path"])
            if not full or not os.path.isfile(full):
                return self.send(404, "not found")
            with open(full, "rb") as f:
                return self.send(200, f.read(), mimetypes.guess_type(row["name"])[0] or "application/octet-stream")
        if path == "/api/stream" and method == "POST":  # a page's device output, appended to a file the agent can tail
            name = re.sub(r"[^\w.-]", "_", args.get("name", "device"))[:60]
            if not lab.describe(lab.apps(user["email"]), name):
                return self.send(404, {"error": "no such app"})
            size = int(self.headers.get("Content-Length") or 0)
            if size > 1 << 20:
                return self.send(413, {"error": "too large"})
            folder = os.path.join(lab.apps(user["email"]), name, "workspace", "streams")
            os.makedirs(folder, exist_ok=True)
            with open(os.path.join(folder, name + ".log"), "ab") as f:
                f.write(self.rfile.read(size))
            return self.send(200, {"ok": True})
        return self.send(404, {"error": "not found"})

    def login(self, kind, method):
        lg = self.lab.logins
        body = self.body(4096) or {} if method == "POST" else {}
        try:
            if kind == "claude" and method == "POST":
                return self.send(200, {"ok": bool(lg.claude_finish(str(body["code"])))} if body.get("code") else lg.claude_start())
            if kind == "chatgpt" and method == "POST":
                return self.send(200, lg.chatgpt_start())
            if kind in ("claude", "chatgpt") and method == "DELETE":
                lg.forget(kind)
                return self.send(200, {"ok": True})
            if kind == "model" and method == "POST":
                lg.choose(str(body.get("model", "")))
                return self.send(200, {"ok": True})
        except (RuntimeError, ValueError, KeyError, urllib.error.URLError) as err:
            return self.send(400, {"error": str(err)})
        return self.send(404, {"error": "not found"})


if __name__ == "__main__":
    Lab(os.path.realpath(os.path.expanduser(os.environ.get("LAB_STATE", "~/.continualmi/lab"))),
        int(os.environ.get("LAB_PORT", "3470"))).serve()
