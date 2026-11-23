"""console.emwaver.ai: the admins' console, laid out like Monte Lua's (People, Agent, Money, Operations). Same process
as the Lab (main.py hands every request whose Host starts with "console." to `route`); the page is ui/console.html and
the rest is a JSON API under /api/console/ plus the model sign-ins under /api/login/ (moved here off the main page,
Luis 27479). Cloudflare Access guards the whole host; admins (LAB_ADMINS) only.
"""

import json
import os
import sqlite3
import re
import shutil
import subprocess
import threading
import time
from urllib.parse import unquote

from host import PERSONAL, PERSONAL_TITLE

LOCK = threading.Lock()
STORAGE = {"at": 0, "data": None}  # du over the lab's state takes a while: cached ten minutes


def price_eur(label):
    found = re.search(r"(\d+(?:[.,]\d+)?)", label or "")
    return float(found[1].replace(",", ".")) if found else 0.0


def people(lab):
    """Everyone with a folder under users/: (who, email)."""
    root = lab.users
    return [(who, lab.email_of(who)) for who in sorted(os.listdir(root)) if os.path.isdir(os.path.join(root, who))]


def last_active(lab, who):
    newest = 0.0
    for sub in ("entities", "apps"):
        base = os.path.join(lab.users, who, sub)
        if not os.path.isdir(base):
            continue
        for name in os.listdir(base):
            for f in ("kernel.db", "kernel.db-wal", "app.json"):
                p = os.path.join(base, name, f)
                if os.path.exists(p):
                    newest = max(newest, os.path.getmtime(p))
    return int(newest) or None


def db_messages(lab, who, name):
    """An app's chat: its board on the kernel host (lab/host.py); before the move, the person's own store read-only."""
    bid = lab.host.board_of(lab.email_of(who), name)
    if bid:
        try:
            rows = [{k: m.get(k) for k in ("id", "author", "kind", "text", "ts", "model")} for m in lab.host.messages(bid).get("messages") or []]
        except Exception:  # noqa: BLE001 - the host down: nothing to show rather than an error page
            rows = []
        for r in rows:
            if r["kind"] == "agent":
                r["author"] = "EMWaver"
        return rows
    for path, where in ((os.path.join(lab.users, who, "entity", "kernel.db"), "app-" + name),
                        (os.path.join(lab.users, who, "entities", name, "kernel.db"), None)):
        if not os.path.isfile(path):
            continue
        db = sqlite3.connect(f"file:{path}?mode=ro", uri=True, timeout=2)
        try:
            db.row_factory = sqlite3.Row
            if where:
                rows = [dict(r) for r in db.execute("SELECT id, author, kind, text, ts, model FROM messages WHERE channel = ? ORDER BY id", (where,))]
                if not rows and not os.path.isfile(os.path.join(lab.users, who, "entities", name, "MIGRATED")) \
                        and os.path.isfile(os.path.join(lab.users, who, "entities", name, "kernel.db")):
                    continue
            else:
                rows = [dict(r) for r in db.execute("SELECT id, author, kind, text, ts, model FROM messages ORDER BY id")]
        finally:
            db.close()
        for r in rows:  # the boards keep the agent's old identities (EMWaver SI, EMWaver Lab); people see its name (Luis 28308, 28494)
            if r["kind"] == "agent" or r["author"] in ("EMWaver SI", "EMWaver Lab"):
                r["author"] = "EMWaver"
        return rows
    return []


def turns(lab, who, name=None):
    """How many turns the person's EMWaver has run (its events log's turn-end lines); for one app, its replies on that
    app's board (the events log does not say which board a turn was for)."""
    if name:
        return sum(1 for m in db_messages(lab, who, name) if m["kind"] == "agent")
    n = 0
    for path in [os.path.join(lab.host.state, "agents", lab.host.agent_name(who), "events.jsonl"),
                 os.path.join(lab.users, who, "entity", "events.jsonl")] + [
            os.path.join(lab.users, who, "entities", e, "events.jsonl") for e in
            (os.listdir(os.path.join(lab.users, who, "entities")) if os.path.isdir(os.path.join(lab.users, who, "entities")) else [])]:
        try:
            with open(path, "rb") as f:
                n += sum(1 for line in f if b'"kind": "turn"' in line and b'"text": "end"' in line)
        except OSError:
            pass
    return n


def app_state(lab, who, email, name):
    """working (a turn on this app's board), idle (the person's EMWaver is up) or asleep."""
    bid = lab.host.board_of(email, name)
    if not bid:
        return "asleep"
    try:
        return "working" if lab.host.messages(bid, 10 ** 12).get("working") else "idle"
    except Exception:  # noqa: BLE001 - the host down
        return "asleep"


def conversations(lab):
    """Every app conversation of every person (Luis 28042, PM Hub's Agents' conversations): one entity per app."""
    out = []
    for who, email in people(lab):
        mine = [{"name": PERSONAL, "title": PERSONAL_TITLE, "updated": 0}] if lab.host.board_of(email, PERSONAL) else []
        for a in mine + lab.listed(lab.apps(email)):
            try:
                ms = db_messages(lab, who, a["name"])
            except sqlite3.Error:
                ms = []
            humans = [m for m in ms if m["kind"] == "human"]
            first = next((m["text"] for m in humans if len(m["text"].split()) > 2), humans[0]["text"] if humans else "")
            latest = next((m["text"] for m in reversed(humans) if len(m["text"].split()) > 2), first)
            last = ms[-1] if ms else None
            role = lab.role(email)
            model = next((m["model"] for m in reversed(ms) if m.get("model")), "")
            if not model and getattr(lab, "models", None):  # the board does not record it: what this role runs on now
                model = (lab.models.spec("admins" if role == "admin" else "subscribers") or "").partition(":")[2]
            state = app_state(lab, who, email, a["name"])
            out.append({"who": who, "email": email, "role": role, "latest": latest[:300], "name": a["name"], "title": a["title"],
                        "board": a.get("board", ""), "icon": a.get("icon", ""), "color": a.get("color", ""),
                        "first": first[:300], "last": {"text": last["text"][:300], "author": last["author"], "kind": last["kind"],
                                                       "ts": last["ts"]} if last else None,
                        "messages": len(ms), "requests": len(humans), "turns": turns(lab, who, a["name"]),
                        "model": model, "status": state, "updated": max(a["updated"], last["ts"] if last else 0)})
    return sorted(out, key=lambda c: -c["updated"])


def users(lab):
    bill, out = lab.billing, []
    for who, email in people(lab):
        person = bill.read(email, "person.json")
        plan = bill.plan(email)
        out.append({"who": who, "email": email, "role": lab.role(email),
                    "since": person.get("since") or int(os.path.getctime(os.path.join(lab.users, who))),
                    "last_active": last_active(lab, who), "apps": len(lab.listed(lab.apps(email))),
                    "plan": {k: plan.get(k) for k in ("status", "customer", "comp")} | {"renews": plan.get("period_end"),
                                                                                  "ending": bool(plan.get("cancel_at_period_end"))}
                    if plan else None,
                    "used_usd": round(bill.spent(email), 4), "cap_usd": bill.cap()})
    return out


def apps(lab):
    out = []
    for who, email in people(lab):
        for a in lab.listed(lab.apps(email)):
            try:
                count = len(db_messages(lab, who, a["name"]))
            except sqlite3.Error:  # one broken entity never hides the others
                count = 0
            out.append({"who": who, "email": email, **a, "messages": count})
    return sorted(out, key=lambda a: -a["updated"])


def agents(lab):
    """Each person's EMWaver (Luís 29697): one row per person, with the app agents it runs today (one kernel entity
    per app), their state, turns, latest activity, the model their role runs on and this month's cost."""
    out, month = [], lab.billing.month()
    for who, email in people(lab):
        role = lab.role(email)
        spec = (lab.models.spec("admins" if role == "admin" else "subscribers") or "").partition(":")[2]
        ents, states = [], []
        for a in lab.listed(lab.apps(email)):
            state = app_state(lab, who, email, a["name"])
            states.append(state)
            ents.append({"name": a["name"], "title": a["title"], "icon": a.get("icon", ""), "color": a.get("color", ""),
                         "state": state, "turns": turns(lab, who, a["name"]), "updated": a["updated"],
                         "memory": len(memory_files(lab, email, a["name"]))})
        try:
            view = lab.host.api("GET", "agents/" + lab.host.agent_name(who), timeout=10)
        except Exception:  # noqa: BLE001 - not on the host (yet), or the host down
            view = None
        busy = bool(view and (view.get("busy") or view.get("board")))
        status = "working" if busy or "working" in states else "idle" if view else "asleep"
        out.append({"who": who, "email": email, "name": (lab.billing.read(email, "person.json").get("name") or ""),
                    "picture": lab.billing.read(email, "person.json").get("picture") or "", "role": role, "status": status,
                    "apps": sorted(ents, key=lambda e: -e["updated"]), "turns": turns(lab, who),
                    "memory": len(person_memory(lab, who)),
                    "last_active": last_active(lab, who), "model": spec,
                    "usd": round((lab.billing.read(email, "usage.json").get(month) or {}).get("usd", 0), 4)})
    return sorted(out, key=lambda r: ({"working": 0, "idle": 1}.get(r["status"], 2), -(r["last_active"] or 0)))


def person_memory(lab, who):
    """The person's EMWaver's own memory: users/<who>/agent/memory/*.md."""
    root = os.path.join(lab.users, who, "agent", "memory")
    return sorted(os.path.relpath(os.path.join(b, f), root) for b, _, fs in os.walk(root) for f in fs if f.endswith(".md"))


def memory_files(lab, email, name):
    """An app agent's memory: memory/*.md in its folder, (path relative to memory/, size, mtime)."""
    root = os.path.join(lab.apps(email), name, "memory")
    out = []
    for base, _, files in os.walk(root):
        for f in files:
            if f.endswith(".md"):
                p = os.path.join(base, f)
                out.append((os.path.relpath(p, root), os.path.getsize(p), int(os.path.getmtime(p))))
    return sorted(out)


def agent_memory(lab, who, name=None):
    """The memory of the person's EMWaver (name None): /me/AGENTS.md and memory/*.md; or one app's own notes (its
    AGENTS.md and the memory/ it kept when it had an agent of its own). Text capped per file."""
    if name:
        folder = os.path.join(lab.apps(lab.email_of(who)), name)
        rels = ["AGENTS.md"] + ["memory/" + r for r, _, _ in memory_files(lab, lab.email_of(who), name)]
    else:
        folder = os.path.join(lab.users, who, "agent")
        rels = ["AGENTS.md"] + ["memory/" + r for r in person_memory(lab, who)]
    files = []
    for rel in rels:
        p = os.path.join(folder, rel)
        try:
            with open(p, encoding="utf-8", errors="replace") as f:
                files.append({"path": rel, "text": f.read(20000), "mtime": int(os.path.getmtime(p))})
        except OSError:
            pass
    return files


def usage(lab):
    rows, months = [], set()
    for who, email in people(lab):
        for month, m in lab.billing.read(email, "usage.json").items():
            months.add(month)
            rows.append({"who": who, "email": email, "month": month, "usd": round(m.get("usd", 0), 4), "calls": m.get("calls", 0),
                         **{k: m.get(k, 0) for k in ("input_tokens", "output_tokens", "cache_read_input_tokens",
                                                     "cache_creation_input_tokens")}})
    return {"months": sorted(months, reverse=True) or [lab.billing.month()], "cap_usd": lab.billing.cap(),
            "rows": sorted(rows, key=lambda r: -r["usd"])}


def builds(lab, days=7):
    """The firmware builds of the last `days` (lab/bin/lab-build's log): how many, how long, how long they waited for a
    slot (Luís 29719: the number that says when one box is no longer enough)."""
    path, since, rows = os.path.join(lab.state, "builds", "log.jsonl"), time.time() - days * 86400, []
    try:
        with open(path, encoding="utf-8") as f:
            for line in f:
                try:
                    r = json.loads(line)
                except ValueError:
                    continue
                if isinstance(r, dict) and (r.get("ts") or 0) >= since:
                    rows.append(r)
    except OSError:
        pass
    q = lambda xs, p: sorted(xs)[min(len(xs) - 1, int(p * len(xs)))] if xs else None  # noqa: E731
    secs, waited = [float(r.get("secs") or 0) for r in rows], [float(r.get("waited") or 0) for r in rows]
    slots = int(os.environ.get("LAB_BUILD_SLOTS") or max(1, (os.cpu_count() or 2) - 1))  # as main.BUILD_SLOTS
    return {"days": days, "count": len(rows), "failed": sum(1 for r in rows if r.get("exit")), "slots": slots,
            "median_s": q(secs, 0.5), "p90_s": q(secs, 0.9), "waited": sum(1 for w in waited if w >= 1),
            "max_wait_s": max(waited) if waited else None}


def stripe_mode(lab):
    c = lab.billing.config()
    return "off" if not lab.billing.configured() else "live" if c.get("live") or str(c.get("stripe_key", "")).startswith("sk_live_") else "test"


def disk(path):
    total, _, free = shutil.disk_usage(path)
    return {"total_gb": round(total / 1e9, 1), "free_gb": round(free / 1e9, 1)}


def du(path):
    try:
        out = subprocess.run(["du", "-sb", path], capture_output=True, text=True, timeout=90).stdout
        return int(out.split()[0]) if out else 0
    except (subprocess.TimeoutExpired, ValueError, IndexError):
        return 0


def storage(lab):
    with LOCK:
        if STORAGE["data"] and time.time() - STORAGE["at"] < 600:
            return STORAGE["data"]
    data = {"disk": disk(lab.state),
            "users": sorted(({"who": who, "email": email, "bytes": du(os.path.join(lab.users, who))} for who, email in people(lab)),
                            key=lambda u: -u["bytes"]),
            "shared": [{"name": n, "bytes": du(os.path.join(lab.state, n))} for n in sorted(os.listdir(lab.state))
                       if n != "users" and os.path.isdir(os.path.join(lab.state, n))]}
    with LOCK:
        STORAGE.update(at=time.time(), data=data)
    return data


def route(h, path, args, method, user):
    """One console request. `h` is the Handler (send, body, static, login), `user` the signed-in person or None."""
    lab = h.lab
    if path.startswith("/ui/"):
        return h.static(lab_ui(), unquote(path[4:]))
    if not user:
        return h.send(401, "Sign in at https://console.emwaver.ai/ (Cloudflare Access).")
    if user["role"] != "admin":
        return h.send(403, {"error": f"{user['email']} is not an EMWaver admin."})
    if path in ("/", "/index.html"):
        return h.static(lab_ui(), "console.html")
    if path.startswith("/api/login/"):
        return h.login(path[11:], method)
    if not path.startswith("/api/console/"):
        return h.send(302, "", headers=[("Location", "/")])
    what, bill, lg = path[13:], lab.billing, lab.logins
    if what == "me":
        return h.send(200, {"email": user["email"], "name": user["name"]})
    if what == "overview":
        rows, month = users(lab), bill.month()
        subs = [u for u in rows if u["role"] == "subscriber"]
        return h.send(200, {"users": len(rows), "subscribers": len(subs), "apps": sum(u["apps"] for u in rows), "month": month,
                            "spend_usd": round(sum((bill.read(e, "usage.json").get(month) or {}).get("usd", 0) for _, e in people(lab)), 4),
                            "mrr_eur": len(subs) * price_eur(bill.config().get("price_label")),
                            "stripe": {"mode": stripe_mode(lab), "price_label": bill.config().get("price_label")},
                            "disk": disk(lab.state), "model": lab.models.spec("admins"), "builds": builds(lab)})
    if what == "users":
        return h.send(200, {"users": users(lab)})
    if what == "users/plan" and method == "POST":  # Plus given by an admin, no Stripe (Luís 31037): plan.json comp
        body = h.body(4096) or {}
        who = str(body.get("who", ""))
        email = lab.email_of(who) if who in os.listdir(lab.users) else None
        if not email:
            return h.send(404, {"error": "no such person"})
        if email in lab.admins:
            return h.send(400, {"error": "admins are unmetered already"})
        with bill.lock:
            plan = bill.plan(email)
            if body.get("plus"):
                if plan.get("status") in ("active", "trialing", "past_due") and not plan.get("comp"):
                    return h.send(400, {"error": "they already pay for Plus"})
                plan.update(email=email, status="active", comp=True, granted_by=user["email"], granted_at=int(time.time()))
            else:
                if not plan.get("comp"):
                    return h.send(400, {"error": "their Plus is a Stripe subscription: cancel it in Stripe"})
                plan.update(status="canceled", comp=False, removed_by=user["email"], removed_at=int(time.time()))
            bill.write(email, "plan.json", plan)
        return h.send(200, {"ok": True, "role": lab.role(email)})
    if what == "apps":
        return h.send(200, {"apps": apps(lab)})
    if what == "chat":
        who, name = args.get("who", ""), args.get("app", "")
        email = lab.email_of(who) if who in os.listdir(lab.users) else None
        if not email or not (name == PERSONAL or lab.describe(lab.apps(email), name)):
            return h.send(404, {"error": "no such app"})
        return h.send(200, {"messages": [{k: m.get(k) for k in ("id", "author", "kind", "text", "ts", "model")} for m in db_messages(lab, who, name)]})
    if what == "conversations":
        return h.send(200, {"conversations": conversations(lab)})
    if what.startswith("library"):  # the app library (Luís 29798): publish, edit, hide, re-sort, refresh, remove
        lib, act = lab.library, what[8:]
        if not act:
            return h.send(200, {"categories": lib.public()["categories"], "entries": lib.entries(False)})
        if method != "POST":
            return h.send(405, {"error": "POST"})
        body = h.body(16384) or {}
        slug = str(body.get("slug", ""))
        if act in ("publish", "refresh"):
            if act == "refresh":
                e = lib.entry(slug)
                if not e:
                    return h.send(404, {"error": "no such entry"})
                who, name = e["from"]["who"], e["from"]["app"]
            else:
                who, name = str(body.get("who", "")), str(body.get("app", ""))
            email = lab.email_of(who) if who in os.listdir(lab.users) else None
            if not email or not lab.describe(lab.apps(email), name):
                return h.send(404, {"error": "that app is gone" if act == "refresh" else "no such app"})
            return h.send(200, {"entry": lib.publish(os.path.join(lab.apps(email), name), user["email"], {"who": who, "app": name})})
        if act == "update":
            e = lib.update(slug, body)
            return h.send(200, {"entry": e}) if e else h.send(404, {"error": "no such entry"})
        if act == "reclassify":
            e = lib.reclassify(slug)
            return h.send(200, {"entry": e}) if e else h.send(404, {"error": "no such entry"})
        if act == "remove":
            return h.send(200, {"ok": True}) if lib.remove(slug) else h.send(404, {"error": "no such entry"})
        return h.send(404, {"error": "not found"})
    if what == "support":  # the admins' board with the Support agent, on the kernel host
        bid = lab.host.admin_board()
        if method == "POST":
            text = str((h.body(65536) or {}).get("text") or "").strip()
            if not text:
                return h.send(400, {"error": "write something first"})
            return h.send(200, {"id": lab.host.post(bid, user, text)})
        since = int(args.get("since") or 0) if str(args.get("since") or "0").isdigit() else 0
        r = lab.host.messages(bid, since=since, wait=min(int(args.get("wait") or 0), 25) if str(args.get("wait") or "0").isdigit() else 0)
        return h.send(200, {"board": bid, "working": r.get("working"),
                            "messages": [{k: m.get(k) for k in ("id", "author", "kind", "text", "ts")} for m in r.get("messages", [])]})
    if what == "agents":
        return h.send(200, {"agents": agents(lab)})
    if what == "agent-memory":
        who, name = args.get("who", ""), args.get("app", "")
        if who not in os.listdir(lab.users) or (name and not lab.describe(lab.apps(lab.email_of(who)), name)):
            return h.send(404, {"error": "no such agent"})
        return h.send(200, {"files": agent_memory(lab, who, name or None)})
    if what == "models":
        cfg, models = lab.models.read(), lab.models
        if method == "POST":
            body = h.body(8192) or {}
            for role in ("admins", "subscribers"):
                if role in body:
                    if not any(o[0] == body[role] for o in main_options(lab)):
                        return h.send(400, {"error": "unknown model"})
                    cfg[role] = body[role]
            for kind, prefix in (("anthropic", "sk-ant-"), ("openrouter", "sk-or-")):
                if kind + "_key" in body:
                    key = str(body[kind + "_key"] or "").strip()
                    if key and not key.startswith(prefix):
                        return h.send(400, {"error": f"that does not look like an {kind.title()} key ({prefix}…)"})
                    cfg[kind + "_key"] = key
            cfg.pop("subscribers_on", None)
            keys_before = {k: lab.models.read().get(k) for k in ("anthropic_key", "openrouter_key")}
            models.write(cfg)
            import threading
            if any(cfg.get(k) != v for k, v in keys_before.items()):  # the host's provider keys: it restarts with them
                import signal
                threading.Timer(1.0, lambda: os.kill(os.getppid(), signal.SIGTERM)).start()
            else:
                threading.Thread(target=lab.host.refresh, daemon=True).start()
            return h.send(200, {"ok": True})
        keys = {k: {"set": bool(cfg.get(k + "_key")), "last4": (cfg.get(k + "_key") or "")[-4:] or None} for k in ("anthropic", "openrouter")}
        return h.send(200, {"claude": lg.who("claude"), "chatgpt": lg.who("chatgpt"),
                            "pending": {k: v for k, v in lg.pending.items() if k in ("kind", "url", "code")},
                            "options": [{"id": i, "label": label, "via": via, "ready": models.ready(i, cfg)} for i, label, via in main_options(lab)],
                            "admins": cfg.get("admins"), "subscribers": cfg.get("subscribers"),
                            "running": {r: models.spec(r, cfg) for r in ("admins", "subscribers")}, "keys": keys})
    if what == "usage":
        return h.send(200, usage(lab))
    if what == "subscriptions":
        rows = [{"who": u["who"], "email": u["email"], **(u["plan"] or {})} for u in users(lab) if u["plan"]]
        account = bill.config().get("account")
        return h.send(200, {"stripe": {"mode": stripe_mode(lab), "price_label": bill.config().get("price_label"), "account": account},
                            "rows": [{**r, "subscription": bill.plan(r["email"]).get("subscription")} for r in rows]})
    if what == "settings":
        c = bill.config()
        if method == "POST":
            cap = (h.body(4096) or {}).get("cap_usd")
            if not isinstance(cap, (int, float)) or not 0 < cap <= 1000:
                return h.send(400, {"error": "the allowance is a number of US dollars between 0 and 1000"})
            if not c:
                return h.send(400, {"error": "billing is off: there is no billing.json"})
            c["cap_usd"] = float(cap)
            path_ = bill.path
            with open(os.open(path_ + ".tmp", os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w", encoding="utf-8") as f:
                json.dump(c, f, indent=2)
            os.replace(path_ + ".tmp", path_)
            return h.send(200, {"ok": True})
        return h.send(200, {"stripe": {"mode": stripe_mode(lab), "price_label": c.get("price_label"), "cap_usd": bill.cap(),
                                       "managed": c.get("managed") is not False},
                            "admins": sorted(lab.admins), "model_default": lg.default})
    if what == "storage":
        return h.send(200, storage(lab))
    if what in ("activity", "economics", "outreach"):  # Luís #hertz 59719: PM Hub's Activity, Monte Lua's Economics and Outreach
        import insights
        raw = str(args.get("days") or "")
        days = max(1, min(int(raw), 3650)) if raw.isdigit() else {"activity": 30, "economics": 30, "outreach": 90}[what]
        if what == "outreach" and method == "POST":
            post, err = insights.edit_post(lab, h.body(16384) or {}, user["email"])
            return h.send(400, {"error": err}) if err else h.send(200, {"post": post})
        return h.send(200, getattr(insights, what)(lab, days))
    if what == "ads":  # the visit funnel by source (lab/visits.py) and what visitors asked for (preview.jsonl)
        from visits import plans
        days = max(1, min(int(args.get("days") or 30), 365)) if str(args.get("days") or "30").isdigit() else 30
        live = [u["email"] for u in users(lab) if (u.get("plan") or {}).get("status") in ("active", "trialing", "past_due")]
        today = lab.preview.day()
        return h.send(200, {**lab.visits.report(days, live, lab.admins), "plans": plans(lab.state),
                            "preview_today": {"count": today["count"], "usd": today["usd"]}})
    return h.send(404, {"error": "not found"})


def main_options(lab):
    return lab.options


def lab_ui():
    return os.path.join(os.path.dirname(os.path.abspath(__file__)), "ui")
