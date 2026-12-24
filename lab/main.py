"""EMWaver Lab: a shell on the kernel. The kernel's `Session` is the agent and its boards and `Logins` its model sign-in;
this file adds only what a shell must: who is signed in (Cloudflare Access), an HTTP API for the board and the logins,
the lab's own page (ui/), and the agent's apps: apps/<name>/ in its folder (app.json, web/, fw/), each web/ served as
it is at /app/<name>/. Templates are apps saved in this repo at lab/templates/<name>/ (writable from the sandbox, so
"Save as template" lands in git's working tree); "Use template" copies one into apps/. No app building: the agent
writes plain HTML and JS, which the browser runs as written, and its pages reach hardware with WebUSB, Web Serial and
Web Bluetooth. Run inside the sandbox by run.sh. Spec: docs/lab.md.

  LAB_STATE   where the lab keeps everything; the agent's folder is $LAB_STATE/app   default ~/.continualmi/lab
  LAB_PORT    the port, on every address inside the sandbox (pasta forwards only the host's 127.0.0.1)   default 3470
  LAB_ACCESS_AUD, LAB_ACCESS_TEAM   the Access app and its team; anyone it lets through is signed in
  LAB_ADMINS (or LAB_PEOPLE)   the admins: their apps run on the shared model logins (Settings) and see the repository
  $LAB_STATE/billing.json   the subscription (Luis's personal Stripe, the monthly allowance); absent = off

Everyone else builds only while subscribed. Every app's commands run in jail.sh, a box with that app's folder and its
owner's home, so no agent sees another person's apps, the logins, billing.json or this process.
"""

import base64
import hashlib
import hmac
import json
import mimetypes
import os
import re
import secrets
import shutil
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, quote, unquote, urlsplit

LAB = os.path.dirname(os.path.abspath(__file__))
# KERNEL_DIR points to the private agent runtime checkout (not bundled in the public repo).
KERNEL_DIR = os.environ.get("KERNEL_DIR") or os.path.join(LAB, "kernel")
sys.path.insert(0, os.path.join(KERNEL_DIR, "kernel"))

from kernel.harness.knowledge import Knowledge, load  # noqa: E402
from kernel.harness.models import Chat, ModelError  # noqa: E402

import console  # noqa: E402  (lab/console.py: console.emwaver.ai)
from host import PERSONAL, PERSONAL_TITLE, Host, HostError  # noqa: E402  (lab/host.py: the Lab as the kernel host's OS, Luís 30613)
from preview import Preview  # noqa: E402  (lab/preview.py: the plan a visitor sees before signing in)
from visits import Visits, Telemetry  # noqa: E402  (lab/visits.py: visit funnel + unified app telemetry)
import memory  # noqa: E402  (lab/memory.py: what a person's EMWaver knows about them)
from library import Library, copy_app  # noqa: E402  (lab/library.py: the public app library, Luís 29798)
import auth  # noqa: E402  (lab/auth.py: Firebase sign-in, the lab's own session cookie)
import guests  # noqa: E402  (lab/guests.py: build and use apps with no account, Luís #hertz 61740)

NAME = "EMWaver"  # the agent, as people and the agent itself see it (Luís 28308: "EMWaver", formerly "EMWaver SI")
ENTITY = "EMWaver SI"  # its identity on the boards: kept, so existing chats keep their read cursor and authorship
TITLE = "EMWaver"
PLACEHOLDER = ("<!doctype html><meta charset=utf-8><title>Building</title><body style=\"background:#0a0f16;color:#8a96a8;"
               "font:15px system-ui;display:grid;place-items:center;height:100vh;margin:0\">EMWaver is building this app.</body>")
BOARD_HOSTS = ("board.emwaver.ai",)  # the boards that sign people in through emwaver.ai (/auth/sign-in, Luís #hertz 64739)
SESSION = "emw_session"  # the verified Access JWT, re-set by /login on path / so every route sees it
TEAM = os.environ.get("LAB_ACCESS_TEAM", "")
AUD = os.environ.get("LAB_ACCESS_AUD", "")
ADMINS = {e.strip().lower() for e in (os.environ.get("LAB_ADMINS") or os.environ.get("LAB_PEOPLE") or "").split(",") if e.strip()}
MODEL = os.environ.get("LAB_MODEL", "meta/muse-ember-1.1")  # fallback model id; subscribers never see its name
JAIL = os.path.join(LAB, "jail.sh")
# Fallback pricing when a journal event lacks OpenRouter's exact `usd`: USD per million tokens (input, output) by
# family; a cache write is 1.25x input, a read 0.1x. billing.json "prices": {"ember": [0.07, 0.35]} overrides one;
# "cap_usd" is the month's allowance.
PRICES = {"ember": (0.07, 0.35), "deepseek": (0.15, 0.6), "opus": (5, 25), "sonnet": (3, 15), "haiku": (1, 5), "gpt": (1.25, 10)}
# What the console offers as the agent's model, per role (Luis 27696/27697: switched there, never on emwaver.ai).
# All agents run on OpenRouter; `polis` runs OpenRouter Muse Ember 1.1 with Polis deployment lessons enabled.
DEFAULT_MODEL = "polis"
POLIS_BASE = "meta/muse-ember-1.1"
OPTIONS = [("polis", "Muse Ember 1.1 + Polis", "OpenRouter + Polis"),
           ("openrouter:meta/muse-ember-1.1", "Muse Ember 1.1", "OpenRouter"),
           ("openrouter:deepseek/deepseek-v4.1-flash-1017", "DeepSeek V4.1 Flash 1017", "OpenRouter")]
OPENROUTER = "https://openrouter.ai/api/v1"
LIVE = ("active", "trialing", "past_due")  # past_due: Stripe is still retrying the card
UI = os.path.join(LAB, "ui")
TEMPLATES = os.path.join(LAB, "templates")
# Firmware builds at once on this machine, everyone together (Luís 29719; lab/bin/lab-build): a core left for the Lab
# and the agents. LAB_BUILD_SLOTS overrides.
BUILD_SLOTS = int(os.environ.get("LAB_BUILD_SLOTS") or max(1, (os.cpu_count() or 2) - 1))
APP_NAME = re.compile(r"[a-z0-9][a-z0-9-]{0,39}")
# What a template never carries: build output, fetched vendor code, images built from source.
SKIP = shutil.ignore_patterns("memory", "workspace", "build", "vendor", "node_modules", ".git", "*.bin", "*.elf", "*.map", "*.hex", "*.o", "*.d", "__pycache__")


def b64url(s):
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


# A chat file opened in the page (its viewers, Luís 2026-11-01: datasheets, pinouts, photos): these types show inline,
# every other one is a download. Markup never runs from here: html, xml and scripts go out as plain text, an svg only
# as an image (sandboxed if opened directly), and nothing is sniffed into something else.
INLINE = re.compile(r"image/(png|jpeg|gif|webp|avif|bmp|svg\+xml)|application/pdf|text/plain|audio/[\w.+-]+|video/[\w.+-]+")
AS_TEXT = re.compile(r"text/[\w.+-]+|application/(json|xml|javascript|ecmascript|x-javascript|xhtml\+xml|x-sh|x-python|toml|yaml|x-yaml)|[\w.-]+/[\w.-]+\+(xml|json)")


def file_headers(mime, name, download=False):
    """The Content-Type and headers a chat file is served with: its stored mime (else the name's), inline for what the
    viewers show, `download` (?dl=1) as an attachment."""
    mime = (mime or "").split(";")[0].strip().lower() or mimetypes.guess_type(name or "")[0] or "application/octet-stream"
    if mime != "image/svg+xml" and AS_TEXT.fullmatch(mime):
        mime = "text/plain"
    kind = mime + ("; charset=utf-8" if mime == "text/plain" else "")
    plain = re.sub(r'[^\x20-\x7e]|["\\]', "_", name or "file")
    how = "attachment" if download or not INLINE.fullmatch(mime) else "inline"
    headers = [("Content-Disposition", f"{how}; filename=\"{plain}\"; filename*=UTF-8''{quote(name or 'file', safe='')}"),
               ("X-Content-Type-Options", "nosniff")]
    if mime != "application/pdf":  # Chrome's PDF viewer refuses a sandboxed document; nothing else needs scripts
        headers.append(("Content-Security-Policy", "default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'; sandbox"))
    return kind, headers


def device_filters(d):
    """app.json "device": the picker filters the Lab's Connect board uses (Luís 31031: connecting moves out of the app):
    {"serial": [{usbVendorId, usbProductId?}], "usb": [{vendorId, productId?}]}, numbers only, at most 8 each."""
    out = {}
    if not isinstance(d, dict):
        return out
    for kind, keys in (("serial", ("usbVendorId", "usbProductId")), ("usb", ("vendorId", "productId", "classCode"))):
        rows = []
        for f in (d.get(kind) or [])[:8] if isinstance(d.get(kind), list) else []:
            if isinstance(f, dict):
                row = {k: int(f[k]) for k in keys if isinstance(f.get(k), int) and 0 <= f[k] <= 0xFFFF}
                if row:
                    rows.append(row)
        if rows or d.get(kind) == []:
            out[kind] = rows
    midi = [str(f.get("name"))[:40] for f in (d.get("midi") or [])[:4] if isinstance(f, dict) and f.get("name")] \
        if isinstance(d.get("midi"), list) else []
    if midi:  # a USB-MIDI board (the EMWaver device), found by its port name: {"midi": [{"name": "EMWaver"}]}
        out["midi"] = [{"name": n} for n in midi]
    drv = d.get("drive")
    if isinstance(drv, dict):  # a board flashed by writing a file onto its drive (the Pico's RPI-RP2, Luís 58908)
        name, file = str(drv.get("name") or "")[:24], str(drv.get("file") or "")[:40]
        if re.fullmatch(r"[\w .-]+", name) and re.fullmatch(r"[\w.-]+", file):
            out["drive"] = {"name": name, "file": file}
    return out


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
        if payload.get("exp", 0) <= time.time() or payload.get("iss") != f"https://{self.team}" or not set(self.aud.split(",")) & set(aud if isinstance(aud, list) else [aud]):  # LAB_ACCESS_AUD: one or more apps' audiences, comma-separated (emwaver.ai/login, console.emwaver.ai)
            return ""
        return (payload.get("email") or "").lower()


def form(params, prefix="", out=None):
    """Stripe's form encoding: a[b][0]=v."""
    out = [] if out is None else out
    for k, v in params.items() if isinstance(params, dict) else enumerate(params):
        key = f"{prefix}[{k}]" if prefix else str(k)
        if isinstance(v, (dict, list)):
            form(v, key, out)
        elif v is not None:
            out.append((key, "true" if v is True else "false" if v is False else str(v)))
    return out


class Billing:
    """EMWaver Unlimited subscription: Stripe Checkout in multi-currency subscription mode, webhook, customer portal,
    30-message free trial, and unlimited building for subscribers (with a quiet sliding-window anti-abuse guard).
    Off while $LAB_STATE/billing.json is missing. Usage is still logged to usage.json for operator visibility."""

    EURO_COUNTRIES = {
        "AD", "AT", "BE", "CY", "DE", "EE", "ES", "FI", "FR", "GR", "HR",
        "IE", "IT", "LT", "LU", "LV", "MC", "MT", "NL", "PT", "SI", "SK", "SM", "VA",
    }
    DEFAULT_CURRENCY_LABELS = {
        "usd": "$9.99 / month",
        "eur": "€8.79 / month",
        "gbp": "£7.59 / month",
        "cad": "CA$13.99 / month",
        "aud": "A$14.99 / month",
    }

    def __init__(self, state, users):
        self.path, self.users, self.lock = os.path.join(state, "billing.json"), users, threading.Lock()
        self._recent = {}  # email -> list[float] message timestamps for quiet anti-abuse rate limiting

    def currency_for(self, headers=None):
        """Pick buyer currency from Cloudflare country header (usd default, matching Stripe currency_options)."""
        cc = (headers.get("CF-IPCountry") if headers else None) or ""
        cc = cc.strip().upper()
        if cc in self.EURO_COUNTRIES:
            return "eur"
        if cc == "GB":
            return "gbp"
        if cc == "CA":
            return "cad"
        if cc == "AU":
            return "aud"
        return "usd"

    def price_label(self, headers=None):
        c = self.config()
        cur = self.currency_for(headers)
        labels = c.get("currency_labels") or {}
        if isinstance(labels, dict) and labels.get(cur):
            return labels[cur]
        if c.get("unlimited") is not False and cur in self.DEFAULT_CURRENCY_LABELS:
            return self.DEFAULT_CURRENCY_LABELS[cur]
        return c.get("price_label") or self.DEFAULT_CURRENCY_LABELS["usd"]

    def config(self):
        try:
            with open(self.path, encoding="utf-8") as f:
                return json.load(f)
        except (OSError, ValueError):
            return {}

    def open(self, email=None):
        """Whether `email` (None: the public) can subscribe. With a test key only billing.json "testers" can: since
        anyone can sign in (Google, Luís 28775), a test checkout (card 4242) must not hand strangers a free plan."""
        c = self.config()
        ready = bool(c.get("stripe_key") and c.get("price") and c.get("webhook_secret"))
        if not ready or str(c.get("stripe_key", "")).startswith("sk_live_") or c.get("live"):
            return ready
        return bool(email) and email.lower() in [t.lower() for t in c.get("testers") or []]

    def configured(self):
        c = self.config()
        return bool(c.get("stripe_key") and c.get("price") and c.get("webhook_secret"))

    def stripe(self, method, path, params=None):
        data = urllib.parse.urlencode(form(params or {})).encode() if method == "POST" else None
        req = urllib.request.Request(f"https://api.stripe.com/v1/{path}", data, method=method, headers={
            "Authorization": "Bearer " + self.config()["stripe_key"], "Stripe-Version": "2025-03-31.basil",
            "Content-Type": "application/x-www-form-urlencoded"})
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                return json.load(r)
        except urllib.error.HTTPError as err:
            raise RuntimeError(((json.loads(err.read() or b"{}").get("error") or {}).get("message")) or f"Stripe {err.code}")

    def file(self, email, name):
        folder = os.path.join(self.users, Lab.who(email))
        os.makedirs(folder, exist_ok=True)
        return os.path.join(folder, name)

    def read(self, email, name):
        try:
            with open(self.file(email, name), encoding="utf-8") as f:
                return json.load(f)
        except (OSError, ValueError):
            return {}

    def write(self, email, name, data):
        path = self.file(email, name)
        with open(path + ".tmp", "w", encoding="utf-8") as f:
            json.dump(data, f, indent=2)
        os.replace(path + ".tmp", path)

    @staticmethod
    def month():
        return time.strftime("%Y-%m", time.gmtime())

    def spent(self, email):
        return float((self.read(email, "usage.json").get(self.month()) or {}).get("usd", 0))

    def cap(self):
        return float(self.config().get("cap_usd") or 12)

    def free_cap(self):
        return float(self.config().get("free_usd") or 1.0)

    def trial_limit(self):
        return int(self.config().get("trial_messages") or 30)

    def trial_used(self, email):
        p = self.read(email, "person.json")
        carried = sum(int(v or 0) for v in (p.get("carried_messages") or {}).values())
        return int(p.get("trial_messages") or 0) + carried

    def record_message(self, email):
        now = time.time()
        with self.lock:
            hist = [t for t in self._recent.get(email, []) if now - t < 3600]
            hist.append(now)
            self._recent[email] = hist
            plan = self.plan(email)
            if plan.get("status") not in LIVE:
                p = self.read(email, "person.json")
                p["trial_messages"] = int(p.get("trial_messages") or 0) + 1
                self.write(email, "person.json", p)

    def lifetime(self, email):
        carried = sum(float(v or 0) for v in (self.read(email, "person.json").get("carried") or {}).values())  # a guest's use, signed in later (guests.py)
        return float(sum((m or {}).get("usd", 0) for m in self.read(email, "usage.json").values())) + carried

    def plan(self, email):
        return self.read(email, "plan.json")

    def refusal(self, email):
        """Why this person cannot use the model now; None when they can, else (http_status, message)."""
        plan = self.plan(email)
        now = time.time()
        rate = int(self.config().get("rate_per_hour") or 60)
        with self.lock:
            recent = [t for t in self._recent.get(email, []) if now - t < 3600]
            self._recent[email] = recent
        if len(recent) >= rate:
            return (429, "Please slow down a little before continuing.")
        if plan.get("status") not in LIVE:
            limit = self.trial_limit()
            if self.trial_used(email) < limit:
                return None
            return (402, f"You have used all {limit} free messages. Go Unlimited to keep building.")
        if self.config().get("unlimited", True):
            return None
        if self.spent(email) >= self.cap():
            renews = time.strftime("%-d %B", time.gmtime(plan["period_end"])) if plan.get("period_end") else "next month"
            return (402, f"You have used this month's EMWaver allowance. It renews on {renews}.")
        return None

    def charge(self, email, model, usage, usd=None):
        if isinstance(usd, (int, float)) and usd > 0:
            cost = float(usd)
        else:
            low = (model or "").lower()
            family = next((f for f in PRICES if f in low), "ember")
            cin, cout = (self.config().get("prices") or {}).get(family) or PRICES[family]
            cost = (usage.get("input_tokens", 0) * cin + usage.get("cache_creation_input_tokens", 0) * cin * 1.25
                    + usage.get("cache_read_input_tokens", 0) * cin * 0.1 + usage.get("output_tokens", 0) * cout) / 1e6
        with self.lock:
            book = self.read(email, "usage.json")
            month = book.setdefault(self.month(), {"usd": 0.0, "calls": 0})
            month["usd"], month["calls"] = round(month["usd"] + cost, 6), month["calls"] + 1
            for k, v in usage.items():
                month[k] = month.get(k, 0) + v
            self.write(email, "usage.json", book)

    def checkout(self, email, base, embedded=False, currency=None):
        """A Checkout Session for EMWaver Unlimited: {"url"} for Stripe's hosted page, or with `embedded`
        (and a publishable key in billing.json) {"clientSecret", "publishableKey"} for the embedded modal."""
        c, plan = self.config(), self.plan(email)
        embedded = embedded and bool(c.get("publishable_key"))
        cur = currency if currency in self.DEFAULT_CURRENCY_LABELS else None
        session = self.stripe("POST", "checkout/sessions", {
            "mode": "subscription", "line_items": [{"price": c["price"], "quantity": 1}],
            **({"currency": cur} if cur and c.get("multi_currency", True) else {}),
            **({"customer": plan["customer"]} if plan.get("customer") else {"customer_email": email}),
            "client_reference_id": Lab.who(email), "metadata": {"email": email},
            "subscription_data": {"metadata": {"email": email}}, "allow_promotion_codes": True,
            # Stripe Managed Payments (on by default on the EMWaver account) makes Stripe the merchant of record and
            # does tax itself: it refuses automatic_tax off. "managed": false in billing.json is the opt-out.
            **({"billing_address_collection": "required", "tax_id_collection": {"enabled": True},
                "automatic_tax": {"enabled": bool(c.get("automatic_tax"))}, "managed_payments": {"enabled": False}}
               if c.get("managed") is False else {}),
            **({"customer_update": {"address": "auto", "name": "auto"}} if plan.get("customer") else {}),
            **({"ui_mode": "embedded", "return_url": base + "/?billing=done"} if embedded else
               {"success_url": base + "/?billing=done", "cancel_url": base + "/?billing=cancel"})})
        if embedded:
            return {"clientSecret": session["client_secret"], "publishableKey": c["publishable_key"]}
        return {"url": session["url"]}

    def portal(self, email, base):
        customer = self.plan(email).get("customer")
        if not customer:
            raise RuntimeError("no subscription to manage")
        return self.stripe("POST", "billing_portal/sessions", {"customer": customer, "return_url": base + "/"})["url"]

    def webhook(self, body, signature):
        """A Stripe event, if its signature verifies (HMAC-SHA256 of "t.body", within five minutes). True when it did."""
        secret = self.config().get("webhook_secret") or ""
        parts = [p.split("=", 1) for p in (signature or "").split(",") if "=" in p]
        stamp = next((v for k, v in parts if k == "t"), "")
        want = hmac.new(secret.encode(), stamp.encode() + b"." + body, hashlib.sha256).hexdigest()
        if not (secret and stamp.isdigit() and abs(time.time() - int(stamp)) < 300
                and any(k == "v1" and hmac.compare_digest(v, want) for k, v in parts)):
            return False
        event = json.loads(body)
        obj, kind, at = event["data"]["object"], event.get("type", ""), int(event.get("created") or 0)
        email = ((obj.get("metadata") or {}).get("email") or "").lower()
        if not email or not Lab.who(email):
            return True
        with self.lock:
            plan = self.plan(email)
            if kind == "checkout.session.completed":
                plan.update(email=email, customer=obj.get("customer") or plan.get("customer"),
                            subscription=obj.get("subscription") or plan.get("subscription"))
                if obj.get("status") == "complete" and plan.get("status") not in LIVE and plan.get("event_at", 0) <= at:
                    plan["status"] = "active"  # the subscription event may come later; this one is enough to build
            elif kind.startswith("customer.subscription."):
                if plan.get("event_at", 0) > at and plan.get("subscription") == obj.get("id"):
                    return True  # an older event, arriving late
                item = ((obj.get("items") or {}).get("data") or [{}])[0]
                plan.update(email=email, customer=obj.get("customer"), subscription=obj.get("id"), event_at=at,
                            status="canceled" if kind.endswith(".deleted") else obj.get("status"),
                            cancel_at_period_end=bool(obj.get("cancel_at_period_end")),
                            period_end=obj.get("current_period_end") or item.get("current_period_end"))
            else:
                return True
            self.write(email, "plan.json", plan)
        return True


class ModelsConfig:
    """The console's Models page: which model admins and subscribers run on (OPTIONS specs) and the OpenRouter API
    key behind them. $LAB_STATE/models.json, owner-only."""

    def __init__(self, state):
        self.path = os.path.join(state, "models.json")

    def read(self):
        try:
            with open(self.path, encoding="utf-8") as f:
                cfg = json.load(f)
        except (OSError, ValueError):
            cfg = {}
        cfg.pop("anthropic_key", None)
        cfg.pop("subscribers_on", None)
        valid = {o[0] for o in OPTIONS}
        for role in ("admins", "subscribers"):
            if cfg.get(role) not in valid:
                cfg[role] = DEFAULT_MODEL
        return cfg

    def write(self, cfg):
        clean = dict(cfg)
        clean.pop("anthropic_key", None)
        clean.pop("subscribers_on", None)
        with open(os.open(self.path + ".tmp", os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w", encoding="utf-8") as f:
            json.dump(clean, f, indent=2)
        os.replace(self.path + ".tmp", self.path)

    def ready(self, spec, cfg=None):
        cfg = self.read() if cfg is None else cfg
        return bool(cfg.get("openrouter_key") and any(o[0] == spec for o in OPTIONS))

    def spec(self, role, cfg=None):
        """The model `role` ("admins" or "subscribers") runs on: the console's choice when OpenRouter is configured,
        else DEFAULT_MODEL when OpenRouter is configured, else None."""
        cfg = self.read() if cfg is None else cfg
        chosen = cfg.get(role) or DEFAULT_MODEL
        if self.ready(chosen, cfg):
            return chosen
        return DEFAULT_MODEL if cfg.get("openrouter_key") else None

    def build(self, spec, name=None):
        cfg = self.read()
        key = cfg.get("openrouter_key")
        if not key:
            return None
        if spec == "polis":
            mid = POLIS_BASE
        else:
            kind, _, mid = (spec or "").partition(":")
            if kind != "openrouter" or not mid:
                return None
        return Chat(mid, OPENROUTER, key, {"HTTP-Referer": "https://emwaver.ai", "X-Title": "EMWaver"},
                    body={"usage": {"include": True}})


class Lab:
    """One kernel entity per person, hosted by the kernel's boards host on OpenRouter Muse Ember 1.1 + Polis."""

    def __init__(self, state, port):
        self.state, self.port = state, port
        self.users = os.path.join(state, "users")
        os.makedirs(self.users, exist_ok=True)
        self.billing = Billing(state, self.users)
        self.models, self.admins, self.options = ModelsConfig(state), ADMINS, OPTIONS
        self.pack = load(os.path.join(LAB, "knowledge"))
        self.host = Host(self, LAB)
        self.preview = Preview(state, self.models, NAME)
        self.visits = Visits(state)
        self.telemetry = Telemetry(state)
        self.library = Library(state, self.models)
        self.library.author_of = self.author_of
        self.sessions_auth = auth.Sessions(state)
        self.guests = guests.Guests(state, self.sessions_auth.key)
        self.handoffs = {}  # one-time codes: the iOS app's sign-in in Safari (ASWebAuthenticationSession) handed to its web view
        self.board_codes = {}  # one-time codes: an emwaver.ai sign-in handed to board.emwaver.ai (Luís #hertz 64739)
        self.access, self.sessions, self.lock = Access(TEAM, AUD), {}, threading.RLock()

    @staticmethod
    def who(email):
        return re.sub(r"[^a-z0-9]+", "-", email.lower()).strip("-")

    def email_of(self, who):
        """A person's email from their folder's name (the server starting their apps knows only the folder)."""
        known = self.billing.read(who, "person.json").get("email") if who else None
        return known or next((e for e in ADMINS if self.who(e) == who), who)

    def role(self, email):
        return "admin" if email in ADMINS else "subscriber" if self.billing.plan(email).get("status") in LIVE else "none"

    def apps(self, email):
        path = os.path.join(self.users, self.who(email), "apps")
        os.makedirs(path, exist_ok=True)
        return path

    def policy(self, who, folder, home, admin, support=False):
        """The person's firmware box (Luís 29712: the kernel's sandbox isolates each person's builds): every bash,
        attach and subagent command of their EMWaver runs in a bwrap the kernel builds from this policy, and the file
        tools see exactly its mounts. Inside: the lab's / read-only with /home, /tmp, /run (and /src for subscribers)
        empty; their apps folder and homes writable, /me their agent home; the ARM toolchain and arduino-cli read-only;
        admins also the repository and the shared arduino-cli folder. Not another person's apps, not $LAB_STATE's
        logins, keys or billing. The network is the lab's (run.sh's pasta: the internet, not this machine).
        The kernel host builds the box from it (the agent's spec `sandbox.policy`) and refuses to run without one.
        `support`: Support's box (it installs cores and toolchains, writes skills and templates, reads people's apps)."""
        state = os.environ.get("LAB_STATE") or self.state
        arm = (os.environ.get("LAB_ARM") or "").removesuffix("/usr")
        arduino = os.environ.get("LAB_ARDUINO") or ""
        homedir = os.path.join(state, "support", "home") if support else os.path.join(self.users, who, "home")
        os.makedirs(homedir, exist_ok=True)
        toolchains, skills, builds = os.path.join(state, "toolchains"), os.path.join(state, "skills"), os.path.join(state, "builds")
        for d in (toolchains, os.path.join(toolchains, "bin"), skills, builds):
            os.makedirs(d, exist_ok=True)
        auser, adl = ((f"{state}/arduino/user", f"{state}/arduino/downloads") if admin
                      else (f"{homedir}/Arduino", f"{homedir}/.arduino-downloads"))
        mounts = [{"source": p, "ro": True} for p in (arm, arduino) if p]
        if support:
            # Hard lockdown: Support diagnoses and proposes changes to admins; guest tickets can never mutate
            # shared toolchains, arduino cores, skills, or templates directly.
            mounts += [{"source": "/src/emwaver", "ro": True}, {"source": f"{state}/arduino", "ro": True},
                       {"source": toolchains, "ro": True}, {"source": skills, "ro": True},
                       {"source": os.path.join(LAB, "templates"), "target": "/src/emwaver/lab/templates", "ro": True},
                       {"source": self.users, "ro": True}]
        elif admin:  # the repository is named too, so the file tools (which see only mounts) read it as bash does
            mounts += [{"source": "/src/emwaver", "ro": True}, {"source": f"{state}/arduino"}, {"source": toolchains, "ro": True},
                       {"source": skills, "target": "/lab-skills", "ro": True}]
        else:
            mounts += [{"source": f"{state}/arduino/data", "ro": True},
                       {"source": os.path.join(LAB, "templates"), "target": "/src/emwaver/lab/templates", "ro": True},
                       {"source": os.path.join(LAB, "bin"), "target": "/src/emwaver/lab/bin", "ro": True},
                       {"source": toolchains, "ro": True}, {"source": skills, "target": "/lab-skills", "ro": True}]
        mounts += [{"source": homedir}, {"source": os.path.realpath(folder)},  # /me is the entity's home, bound by the kernel
                   {"source": builds, "target": "/lab-builds"}]  # build slots + build log, shared (lab/bin/lab-build)
        policy = {
            "root": "/", "net": "on", "cgroup": False, "hostname": "support" if support else "app", "home": homedir, "mounts": mounts,
            "tmpfs": ["/tmp", "/run", "/home", "/srv", "/mnt", "/data", "/app"] + ([] if admin or support else ["/src"]),
            "path": f"{toolchains}/bin:/src/emwaver/lab/bin:{arm}/usr/bin:{arduino}/bin:/usr/local/bin:/usr/bin:/bin",
            "env": {"LANG": "C.UTF-8", "TERM": "dumb", "PYTHONDONTWRITEBYTECODE": "1", "LAB_URL": os.environ.get("LAB_URL", ""),
                    "LAB_ARM": os.environ.get("LAB_ARM", ""), "LAB_TOOLCHAINS": toolchains,
                    "LAB_BUILDS": "/lab-builds", "LAB_BUILD_SLOTS": str(BUILD_SLOTS), "ARDUINO_DIRECTORIES_DATA": f"{state}/arduino/data",
                    "ARDUINO_DIRECTORIES_USER": auser, "ARDUINO_DIRECTORIES_DOWNLOADS": adl,
                    "ARDUINO_BOARD_MANAGER_ADDITIONAL_URLS": "https://espressif.github.io/arduino-esp32/package_esp32_index.json,https://arduino.esp8266.com/stable/package_esp8266com_index.json"}}
        return policy

    def session(self, email, name):
        """The host board of the person's app `name` (their one EMWaver runs it), or None when they have no such app."""
        if not self.describe(self.apps(email), name):
            return None
        folder = os.path.join(self.apps(email), name)
        if not os.path.isfile(os.path.join(folder, "AGENTS.md")):
            shutil.copy2(os.path.join(LAB, "seed", "AGENTS.md"), os.path.join(folder, "AGENTS.md"))
        return self.host.board(email, name)

    def support_payer(self):
        return "luis@continualmi.com" if "luis@continualmi.com" in ADMINS else sorted(ADMINS)[0]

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

    def create_from(self, email, name):
        """The entity of an app folder already copied into place (a library app)."""
        return self.session(email, name)

    def free_name(self, email, text):
        base = "-".join(re.findall(r"[a-z0-9]+", text.lower())[:4])[:32].strip("-") or "app"
        if base in ("workspace", "memory"):  # the agent's own folders beside the apps
            base = "app-" + base
        name, n = base, 2
        while os.path.exists(os.path.join(self.apps(email), name)):
            name, n = f"{base}-{n}", n + 1
        return name

    def author_of(self, entry):
        """Who made a library app, as the store shows it: their sign-in name (no handle in brackets), else their email's
        name; their picture when they signed in with one."""
        who = ((entry or {}).get("from") or {}).get("who") or ""
        if not who or not os.path.isdir(os.path.join(self.users, who)):
            return None
        try:
            with open(os.path.join(self.users, who, "person.json"), encoding="utf-8") as f:
                p = json.load(f)
        except (OSError, ValueError):
            p = {}
        name = re.sub(r"\s*\[[^\]]*\]", "", str(p.get("name") or "")).strip()
        if not name:
            email = self.email_of(who) or ""
            name = email.split("@")[0].replace(".", " ").title() if email else ""
        return {"name": name[:60], "picture": str(p.get("picture") or "")[:400]} if name else None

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
                "board": str(meta.get("board") or ""), "icon": str(meta.get("icon") or "")[:24],
                "color": str(meta.get("color") or "")[:16], "updated": int(newest), "device": device_filters(meta.get("device")),
                "lib": str(meta.get("library") or "")[:40], "pic": os.path.isfile(os.path.join(folder, "web", "icon.svg"))}

    def file(self, fid, email):
        """A message's file from the host (GET /v1/files/<id>): its bytes, mime and name. Host.api keeps only the body (and
        would parse a .json file's), so this reads the response itself, for the type and name the page's viewers need."""
        h = self.host
        req = urllib.request.Request(f"{h.url}/v1/files/{int(fid)}?" + urllib.parse.urlencode({"email": email}),
                                     headers={"Authorization": "Bearer " + h.key} if h.key else {})
        try:
            with urllib.request.urlopen(req, timeout=90) as r:
                named = re.search(r"filename\*=UTF-8''([^;\s]+)", r.headers.get("Content-Disposition") or "")
                return r.read(), r.headers.get("Content-Type") or "", unquote(named[1]) if named else ""
        except urllib.error.HTTPError as err:
            raise HostError(err.code, err.read().decode(errors="replace")[:300]) from None

    def listed(self, root):
        found = [self.describe(root, n) for n in sorted(os.listdir(root))] if os.path.isdir(root) else []
        return [a for a in found if a]

    def token(self, headers):
        """The first Access JWT that verifies: the header Access adds on /login, its own cookie, or the lab's copy of
        it (SESSION), which /login sets on path / whatever path Access scoped its cookie to. Who Access lets through
        is its policy's business; what they may do here is `role`."""
        cookies = headers.get("Cookie") or ""
        for t in [headers.get("Cf-Access-Jwt-Assertion")] + [m[1] for n in ("CF_Authorization", SESSION)
                                                             for m in [re.search(rf"(?:^|;\s*){n}=([^;\s]+)", cookies)] if m]:
            if t and self.access.email(t):
                return t
        return None

    def user(self, headers):
        """The signed-in person: the lab's Firebase session (emwaver.ai) first, else an Access JWT (the console, the
        email-code fallback). The console host only takes Access: it is an admin door behind Access's own policy."""
        console_host = (headers.get("Host") or "").split(":")[0].startswith("console.")
        fb = None if console_host else self.sessions_auth.from_headers(headers)
        if fb:
            email, name, picture = fb["email"], fb["name"], fb["picture"]
        else:
            token = self.token(headers)
            email, name, picture = (self.access.email(token) if token else ""), "", ""
        if not email:
            return None
        if fb and email not in ADMINS:
            known = self.billing.read(email, "person.json")
            if known.get("name") != name or known.get("picture") != picture or not known:
                self.billing.write(email, "person.json", {"since": int(time.time()), **known, "email": email, "name": name,
                                                          "picture": picture, "via": "google"})
        if email not in ADMINS and not os.path.isfile(self.billing.file(email, "person.json")):
            self.billing.write(email, "person.json", {"email": email, "since": int(time.time())})
        return {"email": email, "name": name or email.split("@")[0], "picture": picture, "role": self.role(email)}

    def serve(self):
        """As the kernel host's OS (os.boot): on the host's Unix socket (KERNEL_SOCKET / --socket); else on the port."""
        def boot():
            try:
                self.host.refresh()  # every person's EMWaver and Support registered on the host, specs up to date
                self.host.migrate()
            except Exception as err:  # noqa: BLE001
                print(f"host: {err}", flush=True)
        threading.Thread(target=boot, daemon=True, name="host-boot").start()
        threading.Thread(target=self.host.meter_loop, daemon=True, name="host-meter").start()
        threading.Thread(target=self.host.skills_loop, daemon=True, name="host-skills").start()
        lab = self
        H = type("H", (Handler,), {"lab": lab})
        sock = next((sys.argv[i + 1] for i, a in enumerate(sys.argv[:-1]) if a == "--socket"), None) or os.environ.get("KERNEL_SOCKET")
        if sock:
            import socket as so
            if os.path.exists(sock):
                os.unlink(sock)

            class Unix(ThreadingHTTPServer):
                address_family = so.AF_UNIX

                def server_bind(self):
                    self.socket.bind(self.server_address)
                    self.server_name, self.server_port = "lab", 0
            print(f"EMWaver Lab: the OS on {sock}", flush=True)
            Unix(sock, H).serve_forever()
        ThreadingHTTPServer(("0.0.0.0", self.port), H).serve_forever()


# Basic hardening on every response; no full CSP, the pages use inline scripts.
SECURITY_HEADERS = (
    ("Strict-Transport-Security", "max-age=31536000"),
    ("X-Content-Type-Options", "nosniff"),
    ("X-Frame-Options", "SAMEORIGIN"),
    ("Content-Security-Policy", "frame-ancestors 'self'"),
    ("Referrer-Policy", "strict-origin-when-cross-origin"),
)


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
                     ("Content-Length", str(len(data))), ("Cache-Control", "no-store"), *SECURITY_HEADERS, *headers]:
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

    def static_page(self, root, rel):
        """Serve a public HTML subpage with the first-party visit beacon injected once."""
        path = os.path.realpath(os.path.join(root, rel))
        if os.path.isdir(path):
            path = os.path.join(path, "index.html")
        if not (path == root or path.startswith(os.path.realpath(root) + os.sep)) or not os.path.isfile(path):
            return self.send(404, "not found")
        with open(path, "rb") as f:
            data = f.read()
        if path.endswith(".html"):
            tags = b""
            if b"/ui/visit.js" not in data:
                tags += b'<script src="/ui/visit.js" defer></script>'
            if b"/ui/assistant.js" not in data:
                tags += b'<script src="/ui/assistant.js" defer></script>'
            if tags:
                data = data.replace(b"</body>", tags + b"</body>", 1) if b"</body>" in data else data + tags
        return self.send(200, data, mimetypes.guess_type(path)[0] or "text/html; charset=utf-8")

    def route(self):
        lab, url = self.lab, urlsplit(self.path)
        path, args, method = url.path, {k: v[0] for k, v in parse_qs(url.query).items()}, self.command
        user = lab.user(self.headers)
        if (self.headers.get("Host") or "").split(":")[0].startswith("console."):
            return console.route(self, path, args, method, user)
        # Public: the page itself (it asks what to build before anyone signs in) and the templates.
        if path == "/" or path.startswith("/ui/"):
            rel = os.path.normpath(unquote(path[4:])) if path.startswith("/ui/") else ""
            if (rel == "pages" or rel.startswith("pages/")) and not rel.endswith((".css", ".js", ".woff2")):
                return self.send(404, "not found")  # the pages have their own routes; the retired board pages stay unreachable
            return self.static(UI, unquote(path[4:]) if path.startswith("/ui/") else "index.html")
        dev = re.fullmatch(r"/device(?:/([A-Za-z0-9_-]{1,40}))?/?", path)
        if dev:  # the full EMWaver hardware lineup and all 23 board pages
            return self.static_page(os.path.join(UI, "pages", "device"), (dev[1] or "index") + ".html")
        if path.rstrip("/") == "/hardware":  # the short-lived /hardware lineup is the Device page again
            return self.send(302, "", headers=[("Location", "/device")])
        if path.rstrip("/") in ("/pricing", "/terms", "/privacy", "/download", "/mobile"):  # the Lab's own text pages (the old static site's are retired)
            return self.static_page(os.path.join(UI, "pages"), path.strip("/") + ".html")
        hwf = re.fullmatch(r"/hardware/files/([a-z0-9-]{1,40})/((?:easyeda/)?[A-Za-z0-9_.-]{1,120}\.(?:pdf|zip|csv|stl|json|md))", path)
        if hwf:  # every board's open build files (Gerbers, BOM, CPL, schematic, PCB, case, EasyEDA JSON, design brief) from hardware/
            return self.static(os.path.join(os.path.dirname(LAB), "hardware", hwf[1]), hwf[2])
        blog = re.fullmatch(r"/blog(?:/([a-z0-9][a-z0-9-]{0,79}))?/?", path)
        learn = re.fullmatch(r"/learn(?:/([a-z0-9][a-z0-9-]{0,79}))?/?", path)
        if learn:  # the Link's lessons: plain pages in ui/pages/learn (Luís #68434, a learning platform around the Link)
            return self.static_page(os.path.join(UI, "pages", "learn"), (learn[1] or "index") + ".html")
        if blog:  # the blog: plain pages in ui/pages/blog (Luís #62712)
            return self.static_page(os.path.join(UI, "pages", "blog"), (blog[1] or "index") + ".html")
        if path == "/robots.txt":
            return self.send(200, "User-agent: *\nAllow: /\nDisallow: /api/\nSitemap: https://emwaver.ai/sitemap.xml\n", "text/plain")
        if path == "/sitemap.xml":  # the public pages, all device pages, lessons, blog posts and public Library apps
            pages = ["/", "/learn", "/device", "/blog", "/pricing", "/download", "/mobile", "/terms", "/privacy"] + sorted(
                "/device/" + f[:-5] for f in os.listdir(os.path.join(UI, "pages", "device")) if f.endswith(".html") and f != "index.html") + sorted(
                "/learn/" + f[:-5] for f in os.listdir(os.path.join(UI, "pages", "learn")) if f.endswith(".html") and f != "index.html") + sorted(
                "/blog/" + f[:-5] for f in os.listdir(os.path.join(UI, "pages", "blog")) if f.endswith(".html") and f != "index.html") + sorted(
                f"/lib/{e['slug']}/" for e in lab.library.public().get("apps", []) if e.get("slug"))
            body = "".join(f"<url><loc>https://emwaver.ai{p}</loc></url>" for p in pages)
            return self.send(200, '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' + body + "</urlset>", "application/xml")
        if path == "/api/apps" and not user:
            return self.send(200, {"apps": [], "templates": lab.listed(TEMPLATES)})
        if path == "/api/library":  # public: the app library (Luís 29798)
            return self.send(200, lab.library.public())
        libd = re.fullmatch(r"/api/library/app/([a-z0-9][a-z0-9-]{0,39})", path)
        if libd:  # public: one library app's store page (Luís 31082)
            d = lab.library.detail(libd[1])
            return self.send(200, d) if d else self.send(404, {"error": "no such app in the library"})
        lib = re.fullmatch(r"/lib/([a-z0-9][a-z0-9-]{0,39})(/.*)?", path)
        if lib:  # public: a library app's own page, a live preview (inject visit.js for unified web/iOS/Android telemetry)
            if not lib[2]:
                return self.send(302, "", headers=[("Location", path + "/")])
            web = lab.library.web(lib[1])
            if not web:
                return self.send(404, "not found")
            rel = unquote(lib[2][1:])
            full = os.path.realpath(os.path.join(web, rel))
            if os.path.isdir(full):
                full = os.path.join(full, "index.html")
            if (full == os.path.realpath(web) or full.startswith(os.path.realpath(web) + os.sep)) and full.endswith(".html") and os.path.isfile(full):
                with open(full, "rb") as f:
                    data = f.read()
                if b"/ui/visit.js" not in data:
                    tag = b'<script src="/ui/visit.js" defer></script>'
                    data = data.replace(b"</body>", tag + b"</body>", 1) if b"</body>" in data else data + tag
                return self.send(200, data, mimetypes.guess_type(full)[0] or "text/html; charset=utf-8")
            return self.static(web, rel)
        if path == "/api/plans":  # public: whether the subscription is open, and its localized price
            return self.send(200, {
                "open": lab.billing.open(),
                "price": lab.billing.price_label(self.headers) if lab.billing.open() else None,
                "currency": lab.billing.currency_for(self.headers),
                "trial_messages": lab.billing.trial_limit(),
                "unlimited": True,
            })
        if path == "/api/preview" and method == "POST":  # public: a visitor's plan before sign-in, rate-limited (preview.py)
            b = self.body(1 << 16) or {}
            out = lab.preview.answer(self.headers, b.get("text"), b.get("board"))
            return self.send(200 if "plan" in out else 429 if out["error"] in ("limit", "busy") else 400 if out["error"] == "empty" else 503, out)
        if path == "/api/mobile/stats":  # public: live tester count for /mobile (Monte Lua closed-test bar)
            return self.send(200, {
                "android_testers": lab.visits.mobile_testers("android", 0),
                "android_needed": 12,
                "android_days": 14,
                "ios_testers": lab.visits.mobile_testers("ios", 0),
            })
        if path == "/api/visit" and method == "POST":  # public: one funnel step from the page (visits.py)
            b = self.body(4096) or {}
            step = str(b.get("step", ""))
            ok = step in lab.visits.CLIENT and lab.visits.record(step, str(b.get("vid", "")), b.get("src") if isinstance(b.get("src"), dict) else None,
                                          self.headers, user["email"] if user else None, b)
            return self.send(204 if ok else 400, "")
        if path == "/api/telemetry" and method == "POST":  # public: unified first-party errors & app events (web, /lib/, iOS, Android, Desktop)
            b = self.body(8192) or {}
            ok = lab.telemetry.record(b, self.headers, user["email"] if user else None)
            return self.send(204 if ok else 400, "")
        if path == "/api/telemetry/summary" and method == "GET":  # admin only: aggregated errors, hardware events & app usage
            if not user or user["role"] != "admin":
                return self.send(403, {"error": "admin only"})
            try:
                days = max(1, min(90, int(args.get("days") or 7)))
            except ValueError:
                days = 7
            return self.send(200, lab.telemetry.summary(days))
        if path == "/api/billing/webhook" and method == "POST":
            size = int(self.headers.get("Content-Length") or 0)
            body = self.rfile.read(size) if size < 1 << 20 else b""
            try:
                ok = lab.billing.webhook(body, self.headers.get("Stripe-Signature"))
            except (ValueError, KeyError, TypeError):
                ok = False
            return self.send(200 if ok else 400, {"received": ok})
        if path == "/login":  # Cloudflare Access guards this one path; reaching it signed in means the PIN worked
            token = lab.token(self.headers)
            if not token:
                return self.send(403, "Not signed in. Sign in at https://emwaver.ai/login.")
            payload = json.loads(b64url(token.split(".")[1]))
            back = args.get("next", "/")
            back = back if back.startswith("/") and not back.startswith("//") else "/"
            cur, extra = lab.sessions_auth.from_headers(self.headers), []
            if cur and guests.is_guest(cur["email"]):  # a guest signing in with an email code: their apps come along, the guest cookie goes
                real = lab.access.email(token)
                if real:
                    guests.merge(lab, cur["email"], real)
                extra = [("Set-Cookie", lab.sessions_auth.clear())]
            real_email = lab.access.email(token)
            if real_email and not guests.is_guest(real_email):
                try:
                    lab.host.ensure_personal(real_email)
                except Exception as err:  # noqa: BLE001
                    print(f"login personal agent {real_email}: {err}", flush=True)
            return self.send(302, "", headers=[("Location", back), ("Set-Cookie", f"{SESSION}={token}; Path=/; Max-Age="
                                                                f"{max(0, int(payload.get('exp', 0) - time.time()))}; HttpOnly; Secure; SameSite=Lax"), *extra])
        if path == "/signin":  # the sign-in page (Luís 28775, Monte Lua's pattern): Google through Firebase, email code below
            return self.static(UI, "signin.html")
        if path == "/api/auth/config":
            return self.send(200, {"firebase": auth.FIREBASE})
        if path == "/api/auth/firebase" and method == "POST":
            who = auth.verify_firebase(str((self.body(16384) or {}).get("idToken", "")))
            if not who:
                return self.send(401, {"error": "Google did not confirm that sign-in. Try again."})
            cur = lab.sessions_auth.from_headers(self.headers)
            moved = guests.merge(lab, cur["email"], who["email"]) if cur and guests.is_guest(cur["email"]) else []
            try:
                lab.host.ensure_personal(who["email"])
            except Exception as err:  # noqa: BLE001
                print(f"firebase personal agent {who['email']}: {err}", flush=True)
            token = lab.sessions_auth.mint(who["email"], who["name"], who["picture"])
            return self.send(200, {"ok": True, "email": who["email"], "moved": moved}, headers=[("Set-Cookie", lab.sessions_auth.cookie(token))])
        if path == "/api/auth/guest" and method == "POST":  # public: no account, a guest on the spot (guests.py)
            if user:
                return self.send(200, {"ok": True, "guest": guests.is_guest(user["email"])})
            cfg = lab.billing.config()
            email = lab.guests.new(self.headers, int(cfg.get("guest_per_ip") or guests.PER_IP), int(cfg.get("guest_per_day") or guests.PER_DAY))
            if not email:
                return self.send(429, {"error": "limit"})
            lab.billing.write(email, "person.json", {"email": email, "since": int(time.time()), "name": "Guest", "picture": "", "via": "guest"})
            token = lab.sessions_auth.mint(email, "Guest", "")
            return self.send(200, {"ok": True, "guest": True}, headers=[("Set-Cookie", lab.sessions_auth.cookie(token))])
        if path == "/api/auth/handoff" and method == "POST":  # signed in inside the iOS or desktop app's browser sign-in: a code back via custom scheme
            if not user:
                return self.send(401, {"error": "sign in first"})
            data = self.body(4096) or {}
            nk = data.get("native")
            scheme = {"desktop": "emwaver-desktop", "android": "emwaver-android"}.get(nk, "emwaver")
            now = time.time()
            for k in [k for k, v in lab.handoffs.items() if v[1] < now]:
                lab.handoffs.pop(k, None)
            code = secrets.token_urlsafe(24)
            lab.handoffs[code] = (lab.sessions_auth.mint(user["email"], user.get("name") or "", user.get("picture") or ""), now + 120, nk)
            return self.send(200, {"url": f"{scheme}://signed-in?code={code}"})
        if path == "/api/auth/redeem":  # the iOS/Android web view trades the code for its own session cookie, once
            entry = lab.handoffs.pop(str(args.get("code") or ""), None)
            if not entry:
                return self.send(302, "", headers=[("Location", "/signin")])
            token, exp = entry[0], entry[1]
            nk = entry[2] if len(entry) > 2 else None
            if not token or exp < time.time():
                return self.send(302, "", headers=[("Location", "/signin")])
            ua = self.headers.get("User-Agent") or ""
            default_back = "/lib/emwaver/" if (nk in ("ios", "android") or "EMWaverApp/" in ua or "EMWaverAndroidApp/" in ua) else "/"
            back = str(args.get("next") or default_back)
            if not back.startswith("/") or back.startswith("//"):
                back = default_back
            return self.send(302, "", headers=[("Location", back), ("Set-Cookie", lab.sessions_auth.cookie(token))])
        if path == "/auth/sign-in":  # board.emwaver.ai signs people in with their emwaver.ai account (Monte Lua's hand-off, Luís #hertz 64739)
            back = urlsplit(str(args.get("return_to") or ""))
            if back.scheme != "https" or back.hostname not in BOARD_HOSTS:
                return self.send(400, "Unknown return address.")
            if not user or guests.is_guest(user["email"]):  # sign in here first, then come back to this same address
                return self.send(302, "", headers=[("Location", "/signin?next=" + quote(self.path, safe=""))])
            now = time.time()
            for k in [k for k, v in lab.board_codes.items() if v["exp"] < now]:
                lab.board_codes.pop(k, None)
            code = secrets.token_urlsafe(32)
            lab.board_codes[code] = {"user": {"email": user["email"], "name": user.get("name") or ""}, "host": back.hostname,
                                     "path": (back.path or "/") + ("?" + back.query if back.query else ""), "exp": now + 120}
            return self.send(302, "", headers=[("Location", f"https://{back.hostname}/auth/complete?code={code}")])
        if path == "/api/auth/handoff/exchange" and method == "POST":  # the board, server to server: the code for the email, once
            got = lab.board_codes.pop(str((self.body(4096) or {}).get("code") or ""), None)
            host = (self.headers.get("X-Forwarded-Host") or self.headers.get("Host") or "").split(":")[0]
            if not got or got["exp"] < time.time() or got["host"] != host:
                return self.send(400, {"error": "bad or expired code"})
            return self.send(200, {"user": got["user"], "targetPath": got["path"]})
        if path == "/api/account/status" and method == "GET":  # clean signed-in check with no 401 console error (mobile + /lib/)
            if not user:
                return self.send(200, {"signed_in": False})
            is_admin, is_guest, bill = user["role"] == "admin", guests.is_guest(user["email"]), lab.billing
            out = {"signed_in": True, "guest": is_guest, "email": "" if is_guest else user["email"],
                   "name": user["name"] or ("" if is_guest else user["email"]), "picture": user.get("picture") or "",
                   "role": user["role"]}
            if not is_admin and not is_guest:
                plan = bill.plan(user["email"])
                t_used, t_lim = bill.trial_used(user["email"]), bill.trial_limit()
                out["tier"] = "unlimited" if plan.get("status") in LIVE else "free"
                out["trial_remaining"] = max(0, t_lim - t_used)
                out["trial_limit"] = t_lim
            return self.send(200, out)
        if path == "/api/auth/logout" and method == "POST":  # JSON logout so mobile shells stay inside /lib/emwaver/
            return self.send(200, {"ok": True}, headers=[
                ("Set-Cookie", f"{SESSION}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax"),
                ("Set-Cookie", lab.sessions_auth.clear())])
        if path == "/api/account/delete" and method == "POST":  # Apple App Store Guideline 5.1.1(v) in-app account deletion
            if not user:
                return self.send(401, {"error": "sign in first"})
            if guests.is_guest(user["email"]):
                return self.send(400, {"error": "Guest sessions have no account to delete."})
            if user["role"] == "admin":
                return self.send(403, {"error": "Admin accounts cannot be deleted from the app."})
            data = self.body(4096) or {}
            if str(data.get("confirm") or "").strip().upper() != "DELETE":
                return self.send(400, {"error": "Type DELETE to confirm account deletion."})
            email = user["email"]
            who = lab.who(email)
            plan = lab.billing.plan(email)
            sub_id = plan.get("subscription")
            if sub_id and plan.get("status") in LIVE:
                try:
                    lab.billing.stripe("DELETE", f"subscriptions/{sub_id}", {})
                except Exception as err:  # noqa: BLE001
                    print(f"delete account cancel sub {who}: {err}", flush=True)
            if who:
                root = os.path.realpath(lab.users)
                target = os.path.realpath(os.path.join(root, who))
                if target.startswith(root + os.sep) and os.path.isdir(target):
                    shutil.rmtree(target, ignore_errors=True)
                try:
                    os.makedirs(os.path.dirname(lab.billing.path), exist_ok=True)
                    log_path = os.path.join(os.path.dirname(lab.billing.path), "deleted_accounts.jsonl")
                    with open(log_path, "a", encoding="utf-8") as f:
                        f.write(json.dumps({"ts": int(time.time()), "hash": hashlib.sha256(email.lower().encode()).hexdigest()[:16],
                                            "had_sub": bool(sub_id)}) + "\n")
                except OSError:
                    pass
            return self.send(200, {"ok": True}, headers=[
                ("Set-Cookie", f"{SESSION}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax"),
                ("Set-Cookie", lab.sessions_auth.clear())])
        if path == "/logout":  # both doors: the Firebase session, and Access's (its own logout only when it was the door)
            via_access = not lab.sessions_auth.from_headers(self.headers) and lab.token(self.headers)
            return self.send(302, "", headers=[("Location", "/cdn-cgi/access/logout" if via_access else "/"),
                                               ("Set-Cookie", f"{SESSION}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax"),
                                               ("Set-Cookie", lab.sessions_auth.clear())])
        if method in ("GET", "HEAD") and not path.startswith(("/api/", "/app")):
            return self.send(302, "", headers=[("Location", "/")])  # the old static site's paths (device, news, docs…) are retired
        if not user:
            if path.startswith("/app/"):
                found = re.fullmatch(r"/app/([a-z0-9-]+)(/.*)?", path)  # Home first, then sign in (Luís 29179)
                return self.send(302, "", headers=[("Location", "/#app=" + found[1] if found else "/")])
            return self.send(401, {"error": "not signed in", "signed_in": False})
        found = re.fullmatch(r"/app/([a-z0-9-]+)(/.*)?", path)
        if found:
            if found[2] is None:
                return self.send(301, "", headers=[("Location", f"/app/{found[1]}/")])
            return self.static(os.path.join(lab.apps(user["email"]), found[1], "web"), unquote(found[2][1:]))
        if path == "/api/apps":
            # each app says which Library entry it is (its copy, or the app it was published from), so the Apps sheet
            # lists it once (Luís 36217)
            apps, who = lab.listed(lab.apps(user["email"])), lab.who(user["email"])
            src = {(e.get("from") or {}).get("app"): e["slug"] for e in lab.library.entries()
                   if (e.get("from") or {}).get("who") == who}
            for a in apps:
                a["lib"] = a["lib"] or src.get(a["name"], "")
            return self.send(200, {"apps": apps, "templates": lab.listed(TEMPLATES)})
        admin, bill = user["role"] == "admin", lab.billing
        if path == "/api/me":
            if not guests.is_guest(user["email"]):
                try:
                    lab.host.ensure_personal(user["email"])
                except Exception as err:  # noqa: BLE001
                    print(f"me personal agent {user['email']}: {err}", flush=True)
            plan = bill.plan(user["email"])
            t_used, t_lim = bill.trial_used(user["email"]), bill.trial_limit()
            me = {"email": user["email"], "name": user["name"] or user["email"], "picture": user.get("picture") or "",
                  "title": TITLE, "agent": NAME, "signed_in": True, "guest": guests.is_guest(user["email"]),
                  "role": user["role"], "plan": None if admin else {
                      "open": bill.open(user["email"]), "price": bill.price_label(self.headers),
                      "currency": bill.currency_for(self.headers), "status": plan.get("status"),
                      "renews": plan.get("period_end"), "ending": plan.get("cancel_at_period_end", False),
                      "manage": bool(plan.get("customer")),
                      "tier": "unlimited" if plan.get("status") in LIVE else "free",
                      "unlimited": True,
                      "trial_used": t_used, "trial_limit": t_lim, "trial_remaining": max(0, t_lim - t_used),
                      "free_used": min(1.0, round(t_used / max(1, t_lim), 3))}}
            if admin:  # unmetered, menu shows this month's actual OpenRouter spend
                me["spent_usd"] = round(bill.spent(user["email"]), 2)
                me["model"] = lab.models.spec("admins")
                me["console"] = "https://console.emwaver.ai/"
            return self.send(200, me)
        if path.startswith("/api/memory"):  # what their EMWaver knows about them: read it, rewrite About you, forget a note
            home = os.path.join(lab.users, lab.who(user["email"]), "agent")
            if path == "/api/memory" and method == "GET":
                return self.send(200, memory.read(home))
            if path == "/api/memory" and method == "POST":
                memory.save_about(home, (self.body(65536) or {}).get("about", ""))
                return self.send(200, memory.read(home))
            if path == "/api/memory/forget" and method == "POST":
                if not memory.forget(home, str((self.body(4096) or {}).get("file", ""))):
                    return self.send(404, {"error": "no such note"})
                return self.send(200, memory.read(home))
            return self.send(404, {"error": "not found"})
        if path in ("/api/billing/checkout", "/api/billing/portal") and method == "POST":
            if guests.is_guest(user["email"]):
                return self.send(400, {"error": "Sign in first, then upgrade.", "signin": True})
            if admin or not bill.open(user["email"]):
                return self.send(400, {"error": "subscriptions are not open yet" if not admin else "admins do not subscribe"})
            base = os.environ.get("LAB_URL", "https://emwaver.ai").rstrip("/")
            try:
                out = (bill.checkout(user["email"], base, (self.body(4096) or {}).get("ui") == "embedded",
                                     currency=bill.currency_for(self.headers)) if path.endswith("checkout")
                       else {"url": bill.portal(user["email"], base)})
            except (RuntimeError, KeyError, OSError) as err:
                return self.send(502, {"error": str(err)})
            return self.send(200, out)
        if path == "/api/templates/save" and not admin:
            return self.send(403, {"error": "admins only"})
        if method == "POST" and path in ("/api/apps/create", "/api/apps/new", "/api/library/use") and guests.is_guest(user["email"]):
            if len(lab.listed(lab.apps(user["email"]))) >= 1:
                lab.telemetry.record({"kind": "gate", "name": "guest_limit", "page": path}, self.headers, user["email"])
                return self.send(403, {"error": "Sign in free to build a second app — your first app comes along with you.",
                                       "signin": True, "reason": "guest_limit"})
        if method == "POST" and path in ("/api/apps/create", "/api/apps/new", "/api/post", "/api/library/use") and not admin:
            denied = bill.refusal(user["email"])
            if denied:
                code, why = denied
                return self.send(code, {"error": why, "subscribe": code == 402 and user["role"] == "none", "open": bill.open(user["email"])})
        if path in ("/api/apps/rename", "/api/apps/delete", "/api/apps/share") and method == "POST":  # people manage their apps (31082)
            body = self.body(8192) or {}
            name = str(body.get("app", ""))
            folder = os.path.join(lab.apps(user["email"]), name)
            if not APP_NAME.fullmatch(name) or not lab.describe(lab.apps(user["email"]), name):
                return self.send(404, {"error": "no such app"})
            if path.endswith("rename"):
                title = re.sub(r"\s+", " ", str(body.get("title") or "")).strip()[:60]
                if not title:
                    return self.send(400, {"error": "a name, please"})
                try:
                    with open(os.path.join(folder, "app.json"), encoding="utf-8") as f:
                        meta = json.load(f)
                except (OSError, ValueError):
                    meta = {}
                meta["title"] = title
                with open(os.path.join(folder, "app.json"), "w", encoding="utf-8") as f:
                    json.dump(meta, f, indent=2)
                return self.send(200, {"ok": True})
            if path.endswith("delete"):  # kept a while in users/<who>/trash, out of the list and the agent's folder
                trash = os.path.join(lab.users, lab.who(user["email"]), "trash")
                os.makedirs(trash, exist_ok=True)
                shutil.move(folder, os.path.join(trash, f"{name}-{int(time.time())}"))
                return self.send(200, {"ok": True})
            e = lab.library.publish(folder, user["email"], {"who": lab.who(user["email"]), "app": name}, public=False)
            e = lab.library.entry(e["slug"]) or e  # an approved app stays public: its author's refresh goes live, flagged for a look
            e["submitted"] = True
            e["submitted_note"] = str(body.get("note") or "")[:400]
            e["submitted_at"] = int(time.time())
            lab.library.save(e)
            return self.send(200, {"ok": True, "slug": e["slug"], "public": bool(e.get("public"))})
        if path == "/api/apps/create" and method == "POST":  # Build on home: a new app, its entity, the request in its chat
            text = str((self.body() or {}).get("text", "")).strip()
            if not text:
                return self.send(400, {"error": "say what to build"})
            ask = re.sub(r"^(?:Board connected:|Sent from )[^\n]*\n?", "", re.sub(r"^Board connected:[^\n]*\n?", "", text)).strip() or text
            first = ask.split("\n")[0]
            name = lab.free_name(user["email"], first)
            bid = lab.create(user["email"], name, first[:60].rstrip("."), first[:200])
            lab.host.post(bid, user, text)
            if not admin:
                bill.record_message(user["email"])
            lab.visits.record("built", email=user["email"])
            return self.send(200, {"name": name})
        if path == "/api/library/use" and method == "POST":  # a library app copied into this person's apps
            slug = str((self.body(4096) or {}).get("slug", ""))
            entry = lab.library.entry(slug)
            if not entry or not entry.get("public"):
                return self.send(404, {"error": "no such library app"})
            name = lab.free_name(user["email"], slug)
            copy_app(lab.library.app_dir(slug), os.path.join(lab.apps(user["email"]), name))
            try:  # the copy remembers its entry: the Apps sheet then lists it once, under Your apps
                mp = os.path.join(lab.apps(user["email"]), name, "app.json")
                with open(mp, encoding="utf-8") as f:
                    meta = json.load(f)
                meta["library"] = slug
                with open(mp, "w", encoding="utf-8") as f:
                    json.dump(meta, f, indent=2)
            except (OSError, ValueError):
                pass
            bid = lab.create_from(user["email"], name)
            lab.library.used(slug)
            lab.host.post(bid, user, f"I added {entry['title']} from the library. Build its firmware (from "
                             f"{name}/fw/ and its README) so its page can flash it, then tell me what to wire and how to use it.")
            if not admin:
                bill.record_message(user["email"])
            return self.send(200, {"name": name})
        if path == "/api/apps/new" and method == "POST":
            body = self.body(4096) or {}
            name, template = str(body.get("name", "")), str(body.get("template", ""))
            source = lab.describe(TEMPLATES, template)
            if not source:
                return self.send(400, {"error": "no such template"})
            if not APP_NAME.fullmatch(name) or name in ("workspace", "memory"):
                return self.send(400, {"error": "a name is lowercase letters, digits and dashes, up to 40 (not workspace or memory)"})
            if os.path.exists(os.path.join(lab.apps(user["email"]), name)):
                return self.send(400, {"error": f"there is already an app called {name}"})
            bid = lab.create(user["email"], name, None, None, template)
            lab.host.post(bid, user, f"I started this app from the {source['title']} template. Build what "
                             f"it needs (its firmware, from {name}/fw/ and its README) so its page can flash it.")
            if not admin:
                bill.record_message(user["email"])
            return self.send(200, {"name": name})
        app = str(args.get("app") or "")
        if path in ("/api/messages", "/api/post", "/api/turns", "/api/stop") or path.startswith("/api/file/"):
            bid = (lab.host.board(user["email"], PERSONAL, PERSONAL_TITLE) if app == PERSONAL
                   else lab.session(user["email"], app) if APP_NAME.fullmatch(app) else None)
            if not bid:
                return self.send(404, {"error": "no such app"})
        if path == "/api/messages":
            since = int(args.get("since", 0) or 0)
            got = lab.host.messages(bid, since, 25 if since and args.get("wait") else 0)
            return self.send(200, {"messages": [{k: m.get(k) for k in ("id", "author", "kind", "text", "ts", "files", "ask", "reply_to") if m.get(k) is not None} for m in got.get("messages") or []],
                                   "working": got.get("working")})
        if path == "/api/post" and method == "POST":
            body = self.body() or {}
            text = str(body.get("text", "")).strip()
            uploads = [(f.get("name"), base64.b64decode(f.get("b64", ""))) for f in (body.get("files") or [])[:20]]
            if not text and not uploads:
                return self.send(400, {"error": "empty message"})
            mid = lab.host.post(bid, user, text, uploads)
            if not admin:
                bill.record_message(user["email"])
            if app == PERSONAL and body.get("home"):  # asked from Home: the funnel's "built" step, as Build was
                lab.visits.record("built", email=user["email"])
            return self.send(200, {"id": mid})
        if path == "/api/turns":  # the agent's work in this chat: steps, thinking, live output
            try:
                r = lab.host.record(user["email"], bid, int(args.get("since", 0) or 0), app=app)
            except HostError as e:
                return self.send(502, {"error": e.text[:300]})
            return self.send(200, r)
        if path == "/api/stop" and method == "POST":  # Stop: the turn running in this chat, not one elsewhere
            return self.send(200, {"stopped": lab.host.stop(user["email"], bid, app=app)})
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
            try:
                data, ctype, name = lab.file(int(path[10:] or 0), user["email"])
            except (HostError, ValueError, OSError):
                return self.send(404, "not found")
            kind, headers = file_headers(ctype, name, args.get("dl") == "1")
            return self.send(200, data, kind, headers)
        if path == "/api/stream" and method == "GET":  # its last lines, so a reloaded page restores its console (Luís 31054)
            name = re.sub(r"[^\w.-]", "_", args.get("name", "device"))[:60]
            if not lab.describe(lab.apps(user["email"]), name):
                return self.send(404, {"error": "no such app"})
            path_ = os.path.join(lab.apps(user["email"]), name, "workspace", "streams", name + ".log")
            n = max(1, min(int(args.get("tail") or 300) if str(args.get("tail") or "300").isdigit() else 300, 2000))
            try:
                with open(path_, "rb") as f:
                    f.seek(max(0, os.path.getsize(path_) - 256 * 1024))
                    lines = f.read().decode("utf-8", "replace").splitlines(True)[-n:]
            except OSError:
                lines = []
            return self.send(200, {"text": "".join(lines)})
        if path == "/api/download":  # the app's code as a zip: fw/, web/ (with the built firmware), app.json, AGENTS.md (Luís #hertz 59281)
            if guests.is_guest(user["email"]):
                lab.telemetry.record({"kind": "gate", "name": "guest_download", "page": path}, self.headers, user["email"])
                return self.send(403, {"error": "Sign in free to save your project and download the code zip.",
                                       "signin": True, "reason": "guest_download"})
            name = str(args.get("app") or "")
            if not lab.describe(lab.apps(user["email"]), name):
                return self.send(404, {"error": "no such app"})
            return self.send(200, zip_app(os.path.join(lab.apps(user["email"]), name), name), "application/zip",
                             [("Content-Disposition", f'attachment; filename="{name}.zip"')])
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


ZIP_SKIP = {"workspace", ".git", "node_modules", "build", "__pycache__", ".pio"}


def zip_app(folder, name, limit=50 << 20):
    """An app's own files as a zip, under <name>/: its working files (workspace/, streams) and build folders left out,
    and at most `limit` bytes of files read."""
    import io
    import zipfile
    buf, total = io.BytesIO(), 0
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        for root, dirs, files in os.walk(folder):
            dirs[:] = sorted(d for d in dirs if d not in ZIP_SKIP and not os.path.islink(os.path.join(root, d)))
            for f in sorted(files):
                p = os.path.join(root, f)
                if os.path.islink(p) or not os.path.isfile(p):
                    continue
                total += os.path.getsize(p)
                if total > limit:
                    break
                z.write(p, os.path.join(name, os.path.relpath(p, folder)))
    return buf.getvalue()


if __name__ == "__main__":
    Lab(os.path.realpath(os.path.expanduser(os.environ.get("LAB_STATE", "~/.continualmi/lab"))),
        int(os.environ.get("LAB_PORT", "3470"))).serve()
