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
# lab/kernel is the private-kernel repository at a release tag; the kernel itself is its kernel/ directory.
sys.path.insert(0, os.path.join(LAB, "kernel", "kernel"))

from kernel.boards.session import Session  # noqa: E402
from kernel.harness.knowledge import Knowledge, load  # noqa: E402
from kernel.harness.login import Logins  # noqa: E402
from kernel.harness.models import Chat, Claude, ModelError  # noqa: E402

import console  # noqa: E402  (lab/console.py: console.emwaver.ai)
from preview import Preview  # noqa: E402  (lab/preview.py: the plan a visitor sees before signing in)
from visits import Visits  # noqa: E402  (lab/visits.py: the visit funnel the console's Ads page reads)
from library import Library  # noqa: E402  (lab/library.py: the public app library, Luís 29798)
import auth  # noqa: E402  (lab/auth.py: Firebase sign-in, the lab's own session cookie)

NAME = "EMWaver"  # the agent, as people and the agent itself see it (Luís 28308: "EMWaver", formerly "EMWaver SI")
ENTITY = "EMWaver SI"  # its identity on the boards: kept, so existing chats keep their read cursor and authorship
TITLE = "EMWaver"
PLACEHOLDER = ("<!doctype html><meta charset=utf-8><title>Building</title><body style=\"background:#0a0f16;color:#8a96a8;"
               "font:15px system-ui;display:grid;place-items:center;height:100vh;margin:0\">EMWaver is building this app.</body>")
SESSION = "emw_session"  # the verified Access JWT, re-set by /login on path / so every route sees it
TEAM = os.environ.get("LAB_ACCESS_TEAM", "continualmi.cloudflareaccess.com")
AUD = os.environ.get("LAB_ACCESS_AUD", "")
ADMINS = {e.strip().lower() for e in (os.environ.get("LAB_ADMINS") or os.environ.get("LAB_PEOPLE")
                                      or "luis@continualmi.com,maarnotto@gmail.com,emwavers@gmail.com").split(",") if e.strip()}
MODEL = os.environ.get("LAB_MODEL", "claude-sonnet-5-5")  # the agent's model; subscribers never see its name
JAIL = os.path.join(LAB, "jail.sh")
# A subscriber's allowance is measured in what their tokens would cost on the API, though they run on our own
# subscription logins: USD per million tokens (input, output) by family; a cache write is 1.25x input, a read 0.1x.
# billing.json "prices": {"sonnet": [3, 15]} overrides one; "cap_usd" is the month's allowance.
PRICES = {"opus": (5, 25), "sonnet": (3, 15), "haiku": (1, 5), "gpt": (1.25, 10), "deepseek": (0.15, 0.6)}
# What the console offers as the agent's model, per role (Luis 27696/27697: switched there, never on emwaver.ai).
# login:<id> runs on the Claude/ChatGPT logins signed in on the console, anthropic:<id> on the Anthropic API key,
# openrouter:<id> on the OpenRouter key.
OPTIONS = [("openrouter:deepseek/deepseek-v4.1-flash-1017", "DeepSeek V4.1 Flash 1017", "OpenRouter"),
           ("login:claude-sonnet-5-5", "Claude Sonnet 5.5", "our Claude login"),
           ("login:claude-opus-5-5", "Claude Opus 5.5", "our Claude login"),
           ("login:gpt-5.5", "GPT-5.5", "our ChatGPT login"),
           ("anthropic:claude-sonnet-5-5", "Claude Sonnet 5.5", "Anthropic API key"),
           ("anthropic:claude-opus-5-5", "Claude Opus 5.5", "Anthropic API key")]
OPENROUTER = "https://openrouter.ai/api/v1"
LIVE = ("active", "trialing", "past_due")  # past_due: Stripe is still retrying the card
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
    """The Lab subscription (docs/lab.md, "Subscription"): Stripe Checkout in subscription mode on Luis's personal
    account, its webhook, the customer portal, and each subscriber's use against a monthly allowance. Off while
    $LAB_STATE/billing.json is missing; scripts/stripe/setup-lab.mjs writes it. Selling waits on docs/store.md's gates.
    A person's subscription is users/<who>/plan.json (from the webhook), their spend users/<who>/usage.json."""

    def __init__(self, state, users):
        self.path, self.users, self.lock = os.path.join(state, "billing.json"), users, threading.Lock()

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

    # The Free plan (Luís 29754): everyone signed in gets a one-time allowance to try it, measured like Plus's (API
    # list prices); billing.json "free_usd" sets it. It never renews: what is left is free_usd minus all their use ever.
    def free_cap(self):
        return float(self.config().get("free_usd") or 1.0)

    def lifetime(self, email):
        return float(sum((m or {}).get("usd", 0) for m in self.read(email, "usage.json").values()))

    def plan(self, email):
        return self.read(email, "plan.json")

    def refusal(self, email):
        """Why this person cannot use the model now; None when they can."""
        plan = self.plan(email)
        if plan.get("status") not in LIVE:
            if self.lifetime(email) < self.free_cap():
                return None
            return "You have used your free EMWaver allowance. Upgrade to Plus to keep building."
        if self.spent(email) >= self.cap():
            renews = time.strftime("%-d %B", time.gmtime(plan["period_end"])) if plan.get("period_end") else "next month"
            return f"You have used this month's EMWaver allowance. It renews on {renews}."
        return None

    def charge(self, email, model, usage):
        family = next((f for f in PRICES if f in model), "sonnet")
        cin, cout = (self.config().get("prices") or {}).get(family) or PRICES[family]
        usd = (usage.get("input_tokens", 0) * cin + usage.get("cache_creation_input_tokens", 0) * cin * 1.25
               + usage.get("cache_read_input_tokens", 0) * cin * 0.1 + usage.get("output_tokens", 0) * cout) / 1e6
        with self.lock:
            book = self.read(email, "usage.json")
            month = book.setdefault(self.month(), {"usd": 0.0, "calls": 0})
            month["usd"], month["calls"] = round(month["usd"] + usd, 6), month["calls"] + 1
            for k, v in usage.items():
                month[k] = month.get(k, 0) + v
            self.write(email, "usage.json", book)

    def checkout(self, email, base, embedded=False):
        """A Checkout Session for the plan: {"url"} for Stripe's hosted page, or with `embedded` (and a publishable key in
        billing.json) {"clientSecret", "publishableKey"} for the form mounted in the page's plan modal, like Monte Lua."""
        c, plan = self.config(), self.plan(email)
        embedded = embedded and bool(c.get("publishable_key"))
        session = self.stripe("POST", "checkout/sessions", {
            "mode": "subscription", "line_items": [{"price": c["price"], "quantity": 1}],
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


class Tap:
    """A model response, read as it is, with the usage its stream reports handed to `charge` when it ends."""

    def __init__(self, r, charge):
        self.r, self.charge, self.pending, self.usage, self.done = r, charge, b"", {}, False

    def __getattr__(self, name):
        return getattr(self.r, name)

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.finish()
        return self.r.__exit__(*exc)

    def read1(self, n=-1):
        chunk = self.r.read1(n)
        *lines, self.pending = (self.pending + chunk).split(b"\n")
        for line in lines:
            if line.startswith(b"data:") and b'"usage"' in line:
                try:
                    event = json.loads(line[5:])
                except ValueError:
                    continue
                u = ((event.get("message") or {}).get("usage") if event.get("type") == "message_start"
                     else event.get("usage") or (event.get("response") or {}).get("usage"))  # Claude, or ChatGPT's last event
                if isinstance(u, dict) and "prompt_tokens" in u:  # chat completions (OpenRouter): cache hits inside prompt
                    cached = (u.get("prompt_tokens_details") or {}).get("cached_tokens") or 0
                    u = {"input_tokens": (u.get("prompt_tokens") or 0) - cached, "cache_read_input_tokens": cached,
                         "output_tokens": u.get("completion_tokens") or 0}
                if isinstance((u or {}).get("input_tokens_details"), dict):  # ChatGPT counts its cache hits inside input
                    cached = u["input_tokens_details"].get("cached_tokens") or 0
                    u = {"input_tokens": u.get("input_tokens", 0) - cached, "cache_read_input_tokens": cached,
                         "output_tokens": u.get("output_tokens", 0)}
                for k in ("input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens", "output_tokens"):
                    if isinstance((u or {}).get(k), int):
                        self.usage[k] = u[k] if k != "output_tokens" else max(self.usage.get(k, 0), u[k])
        return chunk

    def finish(self):
        if not self.done and self.usage:
            self.done = True
            self.charge(self.usage)


def metered(model, billing, email, gate=True):
    """`model` (one of the shared logins' models) for one person: refused when they are past their plan's allowance
    (Free: one-time; Plus: monthly), and each response's tokens priced into their month. Admins are metered with
    gate=False: never refused, but their use is counted so the account menu can show it (Luís 29754)."""
    if model is None:
        return None
    send = model.open

    def open_(url, body, headers):
        why = gate and billing.refusal(email)
        if why:
            raise ModelError(why)
        model.current = Tap(send(url, body, headers), lambda usage: billing.charge(email, model.name, usage))
        return model.current
    model.open = open_
    return model


class ModelsConfig:
    """The console's Models page: which model admins and subscribers run on (OPTIONS specs) and the API keys behind
    them. $LAB_STATE/models.json, owner-only. The Claude/ChatGPT logins themselves are the kernel's Logins."""

    def __init__(self, state, logins):
        self.path, self.logins = os.path.join(state, "models.json"), logins

    def read(self):
        try:
            with open(self.path, encoding="utf-8") as f:
                cfg = json.load(f)
        except (OSError, ValueError):
            cfg = {}
        if "subscribers" not in cfg and cfg.get("subscribers_on") == "api":  # the first console's switch
            cfg["subscribers"] = "anthropic:" + MODEL
        return cfg

    def write(self, cfg):
        with open(os.open(self.path + ".tmp", os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w", encoding="utf-8") as f:
            json.dump(cfg, f, indent=2)
        os.replace(self.path + ".tmp", self.path)

    def ready(self, spec, cfg=None):
        cfg = self.read() if cfg is None else cfg
        kind, _, mid = (spec or "").partition(":")
        if kind == "login":
            return mid in self.logins.available()
        return bool(kind in ("anthropic", "openrouter") and cfg.get(kind + "_key") and any(o[0] == spec for o in OPTIONS))

    def spec(self, role, cfg=None):
        """The model `role` ("admins" or "subscribers") runs on: the console's choice when it can run, else the
        logins' chosen model; None when nothing can run."""
        cfg = self.read() if cfg is None else cfg
        chosen = cfg.get(role) or ("openrouter:deepseek/deepseek-v4.1-flash-1017" if role == "subscribers" else None)
        if chosen and self.ready(chosen, cfg):
            return chosen
        return "login:" + self.logins.chosen() if self.logins.available() else None

    def build(self, spec, name=None):
        kind, _, mid = (spec or "").partition(":")
        cfg = self.read()
        if kind == "login":
            return self.logins.model(name if name in self.logins.available() else mid)
        if kind == "anthropic":
            return Claude(name or mid, api_key=cfg["anthropic_key"], cc_version="0")
        if kind == "openrouter":
            return Chat(mid, OPENROUTER, cfg["openrouter_key"], {"HTTP-Referer": "https://emwaver.ai", "X-Title": "EMWaver"})
        return None


class Route:
    """What the kernel asks a `logins` for, for one person's app: model() before each turn, claude_model() for a
    subagent. Admins run on the console's admin model; subscribers on the subscriber model, metered against the
    monthly allowance (Luis 20258, 27696)."""

    def __init__(self, models, billing, email, admin):
        self.models, self.billing, self.email, self.admin = models, billing, email, admin

    def wrap(self, model):
        return metered(model, self.billing, self.email, gate=not self.admin)

    def model(self, name=None):
        return self.wrap(self.models.build(self.models.spec("admins" if self.admin else "subscribers")))

    def claude_model(self, name):
        spec = self.models.spec("admins" if self.admin else "subscribers") or ""
        kind = spec.partition(":")[0]
        if kind == "login":
            return self.wrap(self.models.logins.claude_model(name))
        if kind == "anthropic":
            return self.wrap(self.models.build(spec, name))
        return None  # OpenRouter: a subagent runs on the agent's own model


class Card(Knowledge):
    """The kernel's prompt has one region a shell fills, <agents_md>: here the lab's card (knowledge/prompt.md), the
    same for the whole conversation. What changes (the person's AGENTS.md in /me, the list of their apps) goes in the
    kernel's [home] message, which it adds again at a turn's start when it changed: a system prompt that changes
    between two calls of a turn invalidates the model's signed thinking (Anthropic 400 "bound to a different
    conversation", 2026-10-31, when an app.json title changed mid-turn)."""

    def __init__(self, folder, name, pack, lab, email, home):
        self.card = pack["prompt.md"].replace("{name}", name)
        self.lab, self.email = lab, email
        super().__init__(folder, name, pack, home=home)

    @property
    def agents_md(self):
        return self.card.strip()

    @agents_md.setter
    def agents_md(self, value):
        pass  # Knowledge.__init__ sets it empty; the card above is what this region holds

    def home_body(self):
        try:
            with open(os.path.join(self.home_dir, "AGENTS.md"), encoding="utf-8") as f:
                own = f.read().strip()
        except OSError:
            own = ""
        apps = self.lab.listed(self.folder)
        listing = "\n".join(f"- {a['name']}/ — {a['title']}" + (f": {a['description']}" if a.get("description") else "")
                             + (f" (runs on {a['board']})" if a.get("board") else "") for a in apps) or "(none yet)"
        return (super().home_body() + (f"\n\nYour AGENTS.md (in /me; keep it true):\n\n{own}" if own else "")
                + f"\n\nTheir apps (each a folder here and a board titled with its name), as of this turn's start:\n{listing}")


class Lab:
    """One kernel entity per app, per person (Luis 20215, 20218): users/<who>/apps/<name>/ is that entity's folder
    (AGENTS.md, memory/, web/, fw/, workspace/) and users/<who>/entities/<name>/ its kernel state (kernel.db,
    attaches). The app's chat is its owner's board in that entity. The model logins are shared by all of them."""

    def __init__(self, state, port):
        self.state, self.port = state, port
        self.users = os.path.join(state, "users")
        os.makedirs(self.users, exist_ok=True)
        self.logins = Logins(state, default=MODEL)
        self.billing = Billing(state, self.users)
        self.models, self.admins, self.options = ModelsConfig(state, self.logins), ADMINS, OPTIONS
        self.pack = load(os.path.join(LAB, "knowledge"))
        self.preview = Preview(state, self.models, NAME)
        self.visits = Visits(state)
        self.library = Library(state, self.models)
        self.sessions_auth = auth.Sessions(state)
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

    def agent(self, email):
        """The person's EMWaver: one kernel entity per person (Luis 29697/29699), started on first use. Its working folder
        is users/<who>/apps/ (every app a folder in it), its home (/me: memory/, AGENTS.md about the person) is
        users/<who>/agent/, its state users/<who>/entity/. Each app is a board of its own in it (app_board)."""
        with self.lock:
            who = self.who(email)
            if who in self.sessions:
                return self.sessions[who]
            folder = self.apps(email)
            home = os.path.join(self.users, who, "agent")
            os.makedirs(os.path.join(home, "memory"), exist_ok=True)
            if not os.path.isfile(os.path.join(home, "AGENTS.md")):
                shutil.copy2(os.path.join(LAB, "seed", "PERSON.md"), os.path.join(home, "AGENTS.md"))
            state = os.path.join(self.users, who, "entity")
            os.makedirs(state, exist_ok=True)
            admin = email in ADMINS
            box, jail = self.box(who, folder, home, admin), {}
            if box is None:  # the kernel's sandbox could not be built here: jail.sh, the lab's own bwrap, is the fallback
                jail = {"EMW_APP": os.path.realpath(folder), "EMW_ME": os.path.realpath(home),
                        "EMW_HOME": os.path.join(self.users, who, "home"), "EMW_ROLE": "admin" if admin else "subscriber",
                        **{k: os.environ[k] for k in ("LAB_STATE", "LAB_ARM", "LAB_ARDUINO", "LAB_URL") if k in os.environ}}
            s = Session(folder, ENTITY, Card(folder, NAME, self.pack, lab=self, email=email, home=home), None, state,
                        env=jail or None, launcher=[] if box else [JAIL, "-c"], box=box,
                        logins=Route(self.models, self.billing, email, admin),
                        readable=["/src/emwaver"] if admin else [TEMPLATES])
            s.kernel.tools.home = home  # the prompt's /me (memory/, AGENTS.md) for read/edit/write
            s.final_post = True  # a turn that posted nothing answers on its app's board with its last words
            s.boards.person(email, role="operator")
            self.migrate(s, email)
            s.start()
            self.sessions[who] = s
            return s

    def box(self, who, folder, home, admin):
        """The person's firmware box (Luís 29712: the kernel's sandbox isolates each person's builds): every bash,
        attach and subagent command of their EMWaver runs in a bwrap the kernel builds from this policy, and the file
        tools see exactly its mounts. Inside: the lab's / read-only with /home, /tmp, /run (and /src for subscribers)
        empty; their apps folder and homes writable, /me their agent home; the ARM toolchain and arduino-cli read-only;
        admins also the repository and the shared arduino-cli folder. Not another person's apps, not $LAB_STATE's
        logins, keys or billing. The network is the lab's (run.sh's pasta: the internet, not this machine).
        None when the kernel refuses the box here (no bwrap): the caller falls back to jail.sh."""
        from kernel.harness.sandbox import Sandbox, SandboxUnavailable
        state = os.environ.get("LAB_STATE") or self.state
        arm = (os.environ.get("LAB_ARM") or "").removesuffix("/usr")
        arduino = os.environ.get("LAB_ARDUINO") or ""
        homedir = os.path.join(self.users, who, "home")
        os.makedirs(homedir, exist_ok=True)
        auser, adl = ((f"{state}/arduino/user", f"{state}/arduino/downloads") if admin
                      else (f"{homedir}/Arduino", f"{homedir}/.arduino-downloads"))
        mounts = [{"source": p, "ro": True} for p in (arm, arduino) if p]
        if admin:  # the repository is named too, so the file tools (which see only mounts) read it as bash does
            mounts += [{"source": "/src/emwaver", "ro": True}, {"source": f"{state}/arduino"}]
        else:
            mounts += [{"source": f"{state}/arduino/data", "ro": True},
                       {"source": os.path.join(LAB, "templates"), "target": "/src/emwaver/lab/templates", "ro": True},
                       {"source": os.path.join(LAB, "bin"), "target": "/src/emwaver/lab/bin", "ro": True}]
        mounts += [{"source": homedir}, {"source": os.path.realpath(folder)}, {"source": os.path.realpath(home), "target": "/me"}]
        policy = {
            "root": "/", "net": "on", "cgroup": False, "hostname": "app", "home": homedir, "mounts": mounts,
            "tmpfs": ["/tmp", "/run", "/home", "/srv", "/mnt", "/data", "/app"] + ([] if admin else ["/src"]),
            "path": f"/src/emwaver/lab/bin:{arm}/usr/bin:{arduino}/bin:/usr/local/bin:/usr/bin:/bin",
            "env": {"LANG": "C.UTF-8", "TERM": "dumb", "PYTHONDONTWRITEBYTECODE": "1", "LAB_URL": os.environ.get("LAB_URL", ""),
                    "LAB_ARM": os.environ.get("LAB_ARM", ""), "ARDUINO_DIRECTORIES_DATA": f"{state}/arduino/data",
                    "ARDUINO_DIRECTORIES_USER": auser, "ARDUINO_DIRECTORIES_DOWNLOADS": adl,
                    "ARDUINO_BOARD_MANAGER_ADDITIONAL_URLS": "https://espressif.github.io/arduino-esp32/package_esp32_index.json,https://arduino.esp8266.com/stable/package_esp8266com_index.json"}}
        try:
            box = Sandbox(policy, os.path.realpath(folder))
            box.check()
            return box
        except SandboxUnavailable as err:
            print(f"{who}: kernel sandbox unavailable, using jail.sh: {err}", flush=True)
            return None

    def session(self, email, name):
        """The entity that runs the person's app `name` (their one EMWaver), or None when they have no such app."""
        if not self.describe(self.apps(email), name):
            return None
        folder = os.path.join(self.apps(email), name)
        if not os.path.isfile(os.path.join(folder, "AGENTS.md")):
            shutil.copy2(os.path.join(LAB, "seed", "AGENTS.md"), os.path.join(folder, "AGENTS.md"))
        return self.agent(email)

    def app_board(self, sess, email, name):
        """The app's board in the person's entity (channel app-<name>, titled with the app's name, so the agent's envelope
        says which app a message is about), made on first use."""
        b = sess.boards
        with b.lock:
            rows = b.q("SELECT id FROM channels WHERE name = ?", "app-" + name)
            if rows:
                return rows[0]["id"]
            bid = b.save({"title": name, "people": [email], "agents": [ENTITY]})["id"]
            b.ex("UPDATE channels SET name = ? WHERE id = ?", "app-" + name, bid)
        b.changed()
        return bid

    def migrate(self, sess, email):
        """From one entity per app (until 2026-10-30) to one per person: each app's old chat (users/<who>/entities/<app>/
        kernel.db, the person's own board there) is imported onto the app's board here, once; the old state is left in
        place with a MIGRATED mark. Messages with no text (an attachment alone) are not carried."""
        import sqlite3
        old = os.path.join(self.users, self.who(email), "entities")
        if not os.path.isdir(old):
            return
        for name in sorted(os.listdir(old)):
            db_path, mark = os.path.join(old, name, "kernel.db"), os.path.join(old, name, "MIGRATED")
            if not os.path.isfile(db_path) or os.path.exists(mark) or not self.describe(self.apps(email), name):
                continue
            db = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True, timeout=5)
            try:
                rows = db.execute("SELECT kind, text, ts FROM messages WHERE kind IN ('human', 'agent') ORDER BY id").fetchall()
            finally:
                db.close()
            msgs = [{"kind": k, "text": t, "ts": ts, **({"email": email} if k == "human" else {"author": ENTITY})}
                    for k, t, ts in rows if (t or "").strip() and ts]
            bid = self.app_board(sess, email, name)
            for i in range(0, len(msgs), 1000):
                sess.boards.import_messages(bid, msgs[i:i + 1000])  # imported rows never wake anyone (waiting() skips import_key)
            with open(mark, "w", encoding="utf-8") as f:
                f.write(f"imported {len(msgs)} messages onto board {bid} of {self.who(email)}/entity at {int(time.time())}\n")
            print(f"migrated {self.who(email)}/{name}: {len(msgs)} messages", flush=True)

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
                "color": str(meta.get("color") or "")[:16], "updated": int(newest)}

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
        for who in sorted(os.listdir(self.users)):  # every person's entity runs, so its attaches and pending turns resume
            if self.listed(os.path.join(self.users, who, "apps")):
                try:
                    self.agent(self.email_of(who))
                except Exception as err:  # noqa: BLE001 - one person's broken state never keeps the lab down
                    print(f"{who}: could not start: {err}", flush=True)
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
        if (self.headers.get("Host") or "").split(":")[0].startswith("console."):
            return console.route(self, path, args, method, user)
        # Public: the page itself (it asks what to build before anyone signs in) and the templates.
        if path == "/" or path.startswith("/ui/"):
            return self.static(UI, unquote(path[4:]) if path.startswith("/ui/") else "index.html")
        if path.rstrip("/") in ("/pricing", "/terms", "/privacy"):  # the Lab's own text pages (the old static site's are retired)
            return self.static(os.path.join(UI, "pages"), path.strip("/") + ".html")
        if path == "/api/apps" and not user:
            return self.send(200, {"apps": [], "templates": lab.listed(TEMPLATES)})
        if path == "/api/library":  # public: the app library (Luís 29798)
            return self.send(200, lab.library.public())
        lib = re.fullmatch(r"/lib/([a-z0-9][a-z0-9-]{0,39})(/.*)?", path)
        if lib:  # public: a library app's own page, a live preview
            if not lib[2]:
                return self.send(302, "", headers=[("Location", path + "/")])
            web = lab.library.web(lib[1])
            return self.static(web, unquote(lib[2][1:])) if web else self.send(404, "not found")
        if path == "/api/plans":  # public: whether the subscription is open, and its price
            return self.send(200, {"open": lab.billing.open(), "price": lab.billing.config().get("price_label") if lab.billing.open() else None})
        if path == "/api/preview" and method == "POST":  # public: a visitor's plan before sign-in, rate-limited (preview.py)
            b = self.body(1 << 16) or {}
            out = lab.preview.answer(self.headers, b.get("text"), b.get("board"))
            return self.send(200 if "plan" in out else 429 if out["error"] in ("limit", "busy") else 400 if out["error"] == "empty" else 503, out)
        if path == "/api/visit" and method == "POST":  # public: one funnel step from the page (visits.py)
            b = self.body(4096) or {}
            step = str(b.get("step", ""))
            ok = step in lab.visits.CLIENT and lab.visits.record(step, str(b.get("vid", "")), b.get("src") if isinstance(b.get("src"), dict) else None,
                                          self.headers, user["email"] if user else None)
            return self.send(204 if ok else 400, "")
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
            return self.send(302, "", headers=[("Location", back), ("Set-Cookie", f"{SESSION}={token}; Path=/; Max-Age="
                                                                f"{max(0, int(payload.get('exp', 0) - time.time()))}; HttpOnly; Secure; SameSite=Lax")])
        if path == "/signin":  # the sign-in page (Luís 28775, Monte Lua's pattern): Google through Firebase, email code below
            return self.static(UI, "signin.html")
        if path == "/api/auth/config":
            return self.send(200, {"firebase": auth.FIREBASE})
        if path == "/api/auth/firebase" and method == "POST":
            who = auth.verify_firebase(str((self.body(16384) or {}).get("idToken", "")))
            if not who:
                return self.send(401, {"error": "Google did not confirm that sign-in. Try again."})
            token = lab.sessions_auth.mint(who["email"], who["name"], who["picture"])
            return self.send(200, {"ok": True, "email": who["email"]}, headers=[("Set-Cookie", lab.sessions_auth.cookie(token))])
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
            return self.send(200, {"apps": lab.listed(lab.apps(user["email"])), "templates": lab.listed(TEMPLATES)})
        admin, bill = user["role"] == "admin", lab.billing
        if path == "/api/me":
            lg, plan = lab.logins, bill.plan(user["email"])
            me = {"email": user["email"], "name": user["name"] or user["email"], "picture": user.get("picture") or "",
                  "title": TITLE, "agent": NAME, "signed_in": True,
                  "role": user["role"], "plan": None if admin else {
                      "open": bill.open(user["email"]), "price": bill.config().get("price_label"), "status": plan.get("status"),
                      "renews": plan.get("period_end"), "ending": plan.get("cancel_at_period_end", False),
                      "used": min(1.0, round(bill.spent(user["email"]) / bill.cap(), 3)), "manage": bool(plan.get("customer")),
                      "tier": "plus" if plan.get("status") in LIVE else "free",
                      "free_used": min(1.0, round(bill.lifetime(user["email"]) / bill.free_cap(), 3))}}
            if admin:  # unmetered, but the menu shows this month's use at API prices
                me["spent_usd"] = round(bill.spent(user["email"]), 2)
                me["used"] = round(bill.spent(user["email"]) / bill.cap(), 3)  # against a Plus month, for the bar
            if admin:  # the model setup is the console's (console.emwaver.ai); the page only warns when there is none
                me.update({"model": lab.models.spec("admins"), "console": "https://console.emwaver.ai/"})
            return self.send(200, me)
        if path in ("/api/billing/checkout", "/api/billing/portal") and method == "POST":
            if admin or not bill.open(user["email"]):
                return self.send(400, {"error": "subscriptions are not open yet" if not admin else "admins do not subscribe"})
            base = os.environ.get("LAB_URL", "https://emwaver.ai").rstrip("/")
            try:
                out = (bill.checkout(user["email"], base, (self.body(4096) or {}).get("ui") == "embedded") if path.endswith("checkout")
                       else {"url": bill.portal(user["email"], base)})
            except (RuntimeError, KeyError, OSError) as err:
                return self.send(502, {"error": str(err)})
            return self.send(200, out)
        if path == "/api/templates/save" and not admin:
            return self.send(403, {"error": "admins only"})
        if method == "POST" and path in ("/api/apps/create", "/api/apps/new", "/api/post", "/api/library/use") and not admin:
            why = bill.refusal(user["email"])
            if why:
                return self.send(402, {"error": why, "subscribe": user["role"] == "none", "open": bill.open(user["email"])})
        if path == "/api/apps/create" and method == "POST":  # Build on home: a new app, its entity, the request in its chat
            text = str((self.body() or {}).get("text", "")).strip()
            if not text:
                return self.send(400, {"error": "say what to build"})
            ask = re.sub(r"^(?:Board connected:|Sent from )[^\n]*\n?", "", re.sub(r"^Board connected:[^\n]*\n?", "", text)).strip() or text
            first = ask.split("\n")[0]
            name = lab.free_name(user["email"], first)
            sess = lab.create(user["email"], name, first[:60].rstrip("."), first[:200])
            bid = lab.app_board(sess, user["email"], name)
            sess.boards.post(bid, user["name"], "human", text)
            sess.wake(bid)
            lab.visits.record("built", email=user["email"])
            return self.send(200, {"name": name})
        if path == "/api/library/use" and method == "POST":  # a library app copied into this person's apps
            slug = str((self.body(4096) or {}).get("slug", ""))
            entry = lab.library.entry(slug)
            if not entry or not entry.get("public"):
                return self.send(404, {"error": "no such library app"})
            name = lab.free_name(user["email"], slug)
            shutil.copytree(lab.library.app_dir(slug), os.path.join(lab.apps(user["email"]), name), ignore=SKIP)
            sess = lab.create_from(user["email"], name)
            lab.library.used(slug)
            bid = lab.app_board(sess, user["email"], name)
            sess.boards.post(bid, user["name"], "human", f"I added {entry['title']} from the library. Build its firmware (from "
                             f"{name}/fw/ and its README) so its page can flash it, then tell me what to wire and how to use it.")
            sess.wake(bid)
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
            sess = lab.create(user["email"], name, None, None, template)
            bid = lab.app_board(sess, user["email"], name)
            sess.boards.post(bid, user["name"], "human", f"I started this app from the {source['title']} template. Build what "
                             f"it needs (its firmware, from {name}/fw/ and its README) so its page can flash it.")
            sess.wake(bid)
            return self.send(200, {"name": name})
        app = str(args.get("app") or "")
        sess = lab.session(user["email"], app) if APP_NAME.fullmatch(app) else None
        if path in ("/api/messages", "/api/post") or path.startswith("/api/file/"):
            if not sess:
                return self.send(404, {"error": "no such app"})
            boards = sess.boards
            person = boards.person(user["email"], role="operator")
            bid = lab.app_board(sess, user["email"], app)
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
