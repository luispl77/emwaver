"""The console's Activity, Economics and Outreach pages (Luís #hertz 59719), laid out like PM Hub's Admin > Activity and
Monte Lua's Economics and Outreach.

Activity reads every agent's turn journal (kernel/agents/<agent>/events.jsonl, plus the old per-person entity logs):
one turn is the lines from `turn start` to `turn end`, with the board it ran on, what the person wrote, the steps it took,
what it answered and what its model calls cost. A conversation is one person's app (one board). Around them: sign-ups,
sign-ins, apps built and the plans visitors asked for before signing in.

Economics is money in (Stripe's balance transactions: what customers paid, Stripe's fees, what is left) against money
out (the agents' model calls and the visitors' plans, priced at API prices). Outreach is every post made to bring
people (outreach.json in the lab state) and what its tagged link brought, read from the visit funnel.
"""

import json
import os
import re
import threading
import time
import uuid
from collections import defaultdict
from urllib.parse import quote

from host import PERSONAL

LOCK = threading.Lock()
CACHE = {}
DAY = 86400
LIVE = ("active", "trialing", "past_due")


def cached(key, secs, fn):
    with LOCK:
        hit = CACHE.get(key)
        if hit and time.time() - hit[0] < secs:
            return hit[1]
    data = fn()
    with LOCK:
        CACHE[key] = (time.time(), data)
    return data


def day_of(ts):
    return time.strftime("%Y-%m-%d", time.gmtime(ts))


def days_back(n):
    today = int(time.time() // DAY)
    return [day_of((today - i) * DAY) for i in range(n - 1, -1, -1)]


# ---------- the turn journals ----------

def journals(lab):
    """(agent name, owner email or None, path) of every turn journal: the host's agents, then the old entity logs."""
    owner = {lab.host.agent_name(who): email for who, email in _people(lab)}
    out, root = [], os.path.join(lab.host.state, "agents")
    for name in sorted(os.listdir(root)) if os.path.isdir(root) else []:
        out.append((name, owner.get(name), os.path.join(root, name, "events.jsonl")))
    for who, email in _people(lab):
        out.append((lab.host.agent_name(who), email, os.path.join(lab.users, who, "entity", "events.jsonl")))
    return [j for j in out if os.path.isfile(j[2])]


def _people(lab):
    root = lab.users
    found = [(who, lab.email_of(who)) for who in sorted(os.listdir(root)) if os.path.isdir(os.path.join(root, who))]
    return [(w, e) for w, e in found if "@" in (e or "")]  # a probe's folder is not a person


HEAD = re.compile(r"^\[board (\d+) · (.+?)\]\s*\n?", re.S)


def parse_input(text):
    """A board message as the agent got it: (board, slug, asker name, asker email, body)."""
    m = HEAD.match(text or "")
    if not m:
        return None, None, None, None, (text or "").strip()
    parts = [p.strip() for p in m[2].split(" · ")]
    slug = parts[0] if parts else None
    name = email = None
    for p in parts[1:]:
        e = re.search(r"<([^<>@\s]+@[^<>\s]+)>", p)
        if e:
            email, name = e[1], p[:e.start()].strip()
            break
    return int(m[1]), slug, name, email, (text[m.end():] or "").strip()


def step_line(e):
    """One step as a person would read it: its description when the agent wrote one, else the tool and its target."""
    d, tool, text = e.get("data") or {}, e.get("tool") or "", (e.get("text") or "").strip()
    if d.get("description"):
        return str(d["description"])[:160]
    first = text.splitlines()[0] if text else ""
    if tool == "post":
        return "Replied"
    if tool in ("write", "edit", "read"):
        return {"write": "Wrote ", "edit": "Edited ", "read": "Read "}[tool] + os.path.basename(first.split()[0] if first else "")
    if tool == "bash":  # no description: the command without its leading cd
        cmd = re.sub(r"^(\s*cd\s+\S+\s*(&&|;)\s*)+", "", first)
        return "Ran " + (cmd[:90] + ("…" if len(cmd) > 90 else "") if cmd else "a command")
    return (tool + (": " + first[:100] if first else "")) or "step"


def parse_turns(agent, owner, path):
    """Every turn in one journal, oldest first."""
    turns, cur = [], None

    def begin(at, board=None):
        return {"agent": agent, "owner": owner, "start": at, "end": None, "board": board, "slug": None, "asker": None,
                "asker_name": None, "asked": "", "steps": [], "reply": "", "usd": 0.0, "calls": 0, "tokens": 0,
                "model": "", "error": None, "failed": False}

    try:
        f = open(path, encoding="utf-8", errors="replace")
    except OSError:
        return turns
    with f:
        for raw in f:
            try:
                e = json.loads(raw)
            except ValueError:
                continue
            kind, at, d = e.get("kind"), float(e.get("at") or 0), e.get("data") or {}
            if kind == "turn" and e.get("text") == "start":
                if cur:
                    turns.append(cur)
                cur = begin(at, ((d.get("where") or {}).get("board")))
                continue
            if kind in ("input", "steer"):
                if cur is None:
                    cur = begin(at)
                board, slug, name, email, body = parse_input(e.get("text") or "")
                if not cur["asked"]:
                    cur["asked"] = body[:600]
                    cur["asker"], cur["asker_name"] = email, name
                cur["board"] = cur["board"] or board or ((d.get("where") or {}).get("board"))
                cur["slug"] = cur["slug"] or slug
                continue
            if cur is None:
                if kind == "usage":  # a call outside any turn (a compaction, a wake): its own row
                    cur = begin(float(d.get("at") or 0))
                else:
                    continue
            if kind == "step":
                cur["steps"].append({"tool": e.get("tool") or "", "what": step_line(e), "at": at})
            elif kind == "result" and e.get("failed") and cur["steps"]:
                cur["steps"][-1]["failed"] = True
            elif kind == "usage":
                cur["usd"] += float(d.get("usd") or 0)
                cur["calls"] += 1
                cur["tokens"] += sum(int(v or 0) for v in (d.get("tokens") or {}).values())
                cur["model"] = d.get("model") or cur["model"]
                cur.setdefault("spend", []).append((float(d.get("at") or cur["start"] or 0), float(d.get("usd") or 0)))
            elif kind == "post":
                cur["reply"] = (e.get("text") or "")[:800]
            elif kind == "error":
                cur["error"] = (e.get("text") or "")[:300]
                cur["failed"] = True
            elif kind == "turn" and e.get("text") == "end":
                cur["end"] = at
                cur["failed"] = cur["failed"] or bool(e.get("failed"))
                turns.append(cur)
                cur = None
    if cur:
        turns.append(cur)
    return turns


def all_turns(lab):
    def load():
        out = []
        for agent, owner, path in journals(lab):
            out.extend(parse_turns(agent, owner, path))
        for t in out:
            t["start"] = t["start"] or (t["spend"][0][0] if t.get("spend") else 0)
        return sorted(out, key=lambda t: t["start"] or 0)
    return cached("turns", 20, load)


def boards(lab):
    """board id -> (who, email, app name, app title) for every person's apps and their personal board."""
    def load():
        out = {}
        for who, email in _people(lab):
            try:
                found = [(a["name"], a.get("title") or a["name"]) for a in lab.listed(lab.apps(email))] + [(PERSONAL, "EMWaver")]
            except OSError:
                found = []
            for name, title in found:
                try:
                    bid = lab.host.board_of(email, name)
                except Exception:  # noqa: BLE001 - the host down: no names
                    bid = None
                if bid:
                    out[int(bid)] = (who, email, name, title)
        return out
    return cached("boards", 60, load)


def roles(lab):
    """email -> the money group (admin: the team, admins and Plus given free; subscriber: pays through Stripe; free),
    and the set of emails paying through Stripe now."""
    out, paying = {}, set()
    for who, email in _people(lab):
        plan = lab.billing.plan(email) or {}
        if plan.get("status") in LIVE and not plan.get("comp"):
            paying.add(email)
        out[email] = "admin" if lab.role(email) == "admin" or plan.get("comp") and plan.get("status") in LIVE else \
            "subscriber" if email in paying else "free"
    return out, paying


def shown_role(lab, email):
    plan = lab.billing.plan(email) or {}
    return "admin" if lab.role(email) == "admin" else ("plus given" if plan.get("comp") else "subscriber") \
        if plan.get("status") in LIVE else "free"


def preview_rows(lab):
    rows = []
    try:
        with open(os.path.join(lab.state, "preview.jsonl"), encoding="utf-8") as f:
            for raw in f:
                try:
                    rows.append(json.loads(raw))
                except ValueError:
                    pass
    except OSError:
        pass
    return rows


def spend_days(lab, n):
    """Model spend a day over the last n days, split by who it served: admins, subscribers, free users, visitors."""
    since = time.time() - n * DAY
    rows = {d: {"day": d, "admin": 0.0, "subscriber": 0.0, "free": 0.0, "visitors": 0.0, "calls": 0} for d in days_back(n)}
    role, _ = roles(lab)
    for t in all_turns(lab):
        group = role.get(t["owner"] or "", "admin" if t["agent"] == "support" else "free")
        for at, usd in t.get("spend") or []:
            if at >= since and day_of(at) in rows:
                rows[day_of(at)][group] += usd
                rows[day_of(at)]["calls"] += 1
    for p in preview_rows(lab):
        if (p.get("ts") or 0) >= since and day_of(p["ts"]) in rows:
            rows[day_of(p["ts"])]["visitors"] += float(p.get("usd") or 0)
    return [{k: (round(v, 4) if isinstance(v, float) else v) for k, v in r.items()} for r in rows.values()]


# ---------- Activity ----------

def status_of(t, now):
    if t["end"] is None and now - (t["start"] or 0) < 1800:
        return "live"
    return "failed" if t["failed"] else "idle"


def activity(lab, days=30):
    now, since = time.time(), time.time() - days * DAY
    role, paying = roles(lab)
    names = {email: (lab.billing.read(email, "person.json").get("name") or "") for _, email in _people(lab)}
    shown = {email: shown_role(lab, email) for _, email in _people(lab)}
    bmap = boards(lab)
    turns = [t for t in all_turns(lab) if (t["start"] or 0) >= since]

    convs = {}
    for t in turns:
        b = bmap.get(int(t["board"])) if t["board"] else None
        email = (b[1] if b else None) or t["owner"] or t["asker"]
        app, title = (b[2], b[3]) if b else (t["slug"] or "", t["slug"] or ("Support" if t["agent"] == "support" else "—"))
        key = (t["agent"], t["board"] or t["slug"] or "-")
        c = convs.setdefault(key, {"who": b[0] if b else None, "email": email, "name": names.get(email or "", ""),
                                   "role": shown.get(email or "", "admin" if t["agent"] == "support" else "free"),
                                   "agent": "Support" if t["agent"] == "support" else "EMWaver", "app": app, "title": title,
                                   "board": t["board"], "turns": 0, "usd": 0.0, "tokens": 0, "first": t["start"], "last": t["start"],
                                   "asked": "", "status": "idle", "model": "", "failed": 0, "steps": 0})
        c["turns"] += 1
        c["usd"] += t["usd"]
        c["tokens"] += t["tokens"]
        c["steps"] += len(t["steps"])
        c["failed"] += bool(t["failed"])
        c["last"] = max(c["last"] or 0, t["start"] or 0)
        c["model"] = t["model"] or c["model"]
        if t["asked"]:
            c["asked"] = t["asked"][:200]
        c["status"] = status_of(t, now)
        if c["status"] == "live":
            c["since"] = t["start"]
            c["now"] = t["steps"][-1]["what"] if t["steps"] else "Thinking"
    conversations = sorted(convs.values(), key=lambda c: (c["status"] != "live", -(c["last"] or 0)))
    for c in conversations:
        c["usd"] = round(c["usd"], 4)

    people = {}
    for c in conversations:
        if not c["email"]:
            continue
        p = people.setdefault(c["email"], {"email": c["email"], "name": c["name"], "role": c["role"], "paying": c["email"] in paying,
                                           "conversations": 0, "turns": 0, "usd": 0.0, "last": 0})
        p["conversations"] += 1
        p["turns"] += c["turns"]
        p["usd"] = round(p["usd"] + c["usd"], 4)
        p["last"] = max(p["last"], c["last"] or 0)
    for who, email in _people(lab):  # everyone signed up, even with no conversation yet
        people.setdefault(email, {"email": email, "name": names.get(email, ""), "role": shown.get(email), "paying": email in paying,
                                  "conversations": 0, "turns": 0, "usd": 0.0, "last": 0})

    done = []
    for t in turns:
        b = bmap.get(int(t["board"])) if t["board"] else None
        done.append({"kind": "turn", "at": t["start"], "end": t["end"], "email": t["asker"] or (b[1] if b else t["owner"]),
                     "who": b[0] if b else None, "app": b[2] if b else (t["slug"] or ""), "where": (b[3] if b else t["slug"]) or ("Support" if t["agent"] == "support" else ""),
                     "asked": t["asked"][:400], "reply": t["reply"][:600], "steps": t["steps"][-40:], "nsteps": len(t["steps"]),
                     "usd": round(t["usd"], 4), "model": t["model"], "error": t["error"], "status": status_of(t, now)})
    for who, email in _people(lab):
        since_ = lab.billing.read(email, "person.json").get("since")
        if since_ and since_ >= since:
            done.append({"kind": "signup", "at": since_, "email": email, "what": "Signed up"})
        plan = lab.billing.plan(email) or {}
        if plan.get("granted_at") and plan["granted_at"] >= since:
            done.append({"kind": "plan", "at": plan["granted_at"], "email": email, "what": "Plus given by " + str(plan.get("granted_by") or "an admin")})
        if plan.get("removed_at") and plan["removed_at"] >= since:
            done.append({"kind": "plan", "at": plan["removed_at"], "email": email, "what": "Plus removed"})
    for row in visitor_sessions(lab, since):
        done.append(row)
    seen = set()
    for r in lab.visits.lines(since):
        email, step = r.get("email"), r.get("step")
        if step == "signed_in" and email and (email, day_of(r["ts"])) not in seen:
            seen.add((email, day_of(r["ts"])))
            done.append({"kind": "signin", "at": r["ts"], "email": email, "what": "Signed in" + (" on a phone" if r.get("mobile") else "")
                         + (" from " + r["country"] if r.get("country") else "")})
        elif step == "built" and email:
            done.append({"kind": "built", "at": r["ts"], "email": email, "what": "Created an app"})
    for p in preview_rows(lab):
        if (p.get("ts") or 0) >= since:
            done.append({"kind": "visitor", "at": p["ts"], "email": None, "what": "Asked for a plan before signing in",
                         "asked": (p.get("text") or "")[:400], "usd": round(float(p.get("usd") or 0), 6), "error": p.get("error")})
    done.sort(key=lambda r: -(r["at"] or 0))

    daily = spend_days(lab, 30)
    week = now - 7 * DAY
    return {"days": days,
            "tiles": {"spend_usd": round(sum(d["admin"] + d["subscriber"] + d["free"] + d["visitors"] for d in daily), 4),
                      "tokens": sum(c["tokens"] for c in conversations), "calls": sum(d["calls"] for d in daily),
                      "conversations": len(conversations), "active_7d": sum(1 for c in conversations if (c["last"] or 0) >= week),
                      "people": len({c["email"] for c in conversations if c["email"]}), "signed_up": len(_people(lab)),
                      "running": sum(1 for c in conversations if c["status"] == "live")},
            "daily": daily, "conversations": conversations,
            "people": sorted(people.values(), key=lambda p: -(p["last"] or 0)), "done": done[:400]}


VISIT_WORDS = {"landed": "opened the site", "typed": "started typing", "plan": "saw a plan", "signin": "pressed Sign in",
               "signed_in": "signed in"}


def visitor_sessions(lab, since):
    """One Activity row per visitor id and day: what they typed, each click, Connect board, sign-in, in order, with the
    time of each (Luís #hertz 60457). Admins' own visits are left out."""
    groups = {}
    for r in lab.visits.lines(since):
        vid = r.get("vid")
        if not vid or r.get("step") == "built":
            continue
        g = groups.setdefault((vid, day_of(r["ts"])), {"at": r["ts"], "rows": [], "email": None, "country": "", "mobile": False, "src": None})
        g["rows"].append(r)
        g["email"] = g["email"] or r.get("email")
        g["country"] = g["country"] or r.get("country") or ""
        g["mobile"] = g["mobile"] or bool(r.get("mobile"))
        g["src"] = g["src"] or r.get("src")
    out = []
    for (vid, _), g in groups.items():
        if g["email"] in lab.admins:
            continue
        texts = [r["text"] for r in g["rows"] if r.get("step") == "text" and r.get("text")]
        events = []
        for r in g["rows"]:
            s, t = r.get("step"), time.strftime("%H:%M:%S", time.gmtime(r["ts"]))
            if s == "click":
                events.append(f"{t} pressed {r.get('what') or '?'}")
            elif s == "board":
                events.append(f"{t} Connect board: {r.get('board') or '?'}")
            elif s == "text":
                events.append(f"{t} typed the request")
            elif s in VISIT_WORDS:
                events.append(f"{t} {VISIT_WORDS[s]}")
        src = lab.visits.source(g["src"])[0]
        head = " · ".join(x for x in [g["country"], "phone" if g["mobile"] else "computer", "from " + src, "id " + vid[:6]] if x)
        out.append({"kind": "visitor", "at": g["at"], "email": g["email"], "where": "Home",
                    "asked": texts[-1][:400] if texts else "(typed nothing we saw)",
                    "what": head + " — " + "; ".join(events[:60])})
    return out


# ---------- Economics ----------

def stripe_money(lab, since):
    """What came in through Stripe since `since`: one row per balance transaction (charges, refunds, fees), with the
    customer's email where the charge names one. None when billing is off."""
    if not lab.billing.configured():
        return None

    def load():
        rows, after = [], None
        for _ in range(10):
            q = f"balance_transactions?limit=100&created[gte]={int(since)}&expand[]=data.source" + (f"&starting_after={after}" if after else "")
            page = lab.billing.stripe("GET", q)
            for b in page.get("data") or []:
                src = b.get("source") if isinstance(b.get("source"), dict) else {}
                rows.append({"at": b.get("created"), "type": b.get("type"), "currency": b.get("currency"),
                             "gross": (b.get("amount") or 0) / 100, "fee": (b.get("fee") or 0) / 100, "net": (b.get("net") or 0) / 100,
                             "customer": src.get("customer") if isinstance(src.get("customer"), str) else None,
                             "email": (src.get("billing_details") or {}).get("email") or src.get("receipt_email"),
                             "what": b.get("description") or b.get("reporting_category") or b.get("type")})
            if not page.get("has_more") or not page.get("data"):
                break
            after = page["data"][-1]["id"]
        return rows
    return cached(f"stripe:{int(since // 300)}", 300, load)


def economics(lab, days=30):
    now = time.time()
    since = now - days * DAY
    cfg = lab.billing.config() or {}
    rate = float(cfg.get("usd_eur") or 0.86)
    role, paying = roles(lab)
    err, money = None, []
    try:
        money = stripe_money(lab, since) or []
    except Exception as e:  # noqa: BLE001 - Stripe down or the key without the right: the page still shows the costs
        err = str(e)
    by_customer = {}
    for who, email in _people(lab):
        c = (lab.billing.plan(email) or {}).get("customer")
        if c:
            by_customer[c] = email
    daily = {d["day"]: {**d, "in_eur": 0.0, "fees_eur": 0.0} for d in spend_days(lab, days)}
    per = defaultdict(lambda: {"paid_eur": 0.0, "cost_usd": 0.0})
    gross = fees = net = refunds = 0.0
    charges = 0
    for m in money:
        if m["type"] in ("payout", "payout_cancel", "transfer"):
            continue
        gross += m["gross"] if m["gross"] > 0 else 0
        refunds += -m["gross"] if m["gross"] < 0 else 0
        fees += m["fee"]
        net += m["net"]
        charges += m["type"] in ("charge", "payment")
        d = daily.get(day_of(m["at"]))
        if d:
            d["in_eur"] += m["net"]
            d["fees_eur"] += m["fee"]
        email = by_customer.get(m["customer"]) or m["email"]
        if email:
            per[email]["paid_eur"] += m["net"]
    for t in all_turns(lab):
        for at, usd in t.get("spend") or []:
            if at >= since and t["owner"]:
                per[t["owner"]]["cost_usd"] += usd
    cost = {k: round(sum(d[k] for d in daily.values()), 4) for k in ("admin", "subscriber", "free", "visitors")}
    out_usd = cost["subscriber"] + cost["free"] + cost["visitors"]  # what serving people cost; admins' own work apart
    margin = net - out_usd * rate
    people = []
    for email, p in per.items():
        people.append({"email": email, "role": shown_role(lab, email), "paying": email in paying, "paid_eur": round(p["paid_eur"], 2),
                       "cost_usd": round(p["cost_usd"], 4), "margin_eur": round(p["paid_eur"] - (0 if role.get(email) == "admin" else p["cost_usd"] * rate), 2)})
    people.sort(key=lambda p: (-p["paid_eur"], -p["cost_usd"]))
    return {"days": days, "rate": rate, "stripe_error": err, "mode": "live" if cfg.get("live") else ("test" if cfg else "off"),
            "price_label": cfg.get("price_label"), "cap_usd": lab.billing.cap(),
            "summary": {"gross_eur": round(gross, 2), "fees_eur": round(fees, 2), "refunds_eur": round(refunds, 2), "net_eur": round(net, 2),
                        "charges": charges, "paying": len(paying), "cost_usd": cost, "serving_usd": round(out_usd, 4),
                        "margin_eur": round(margin, 2),
                        "per_paying_usd": round(cost["subscriber"] / len(paying), 4) if paying else None,
                        "free_people": sum(1 for r in role.values() if r == "free")},
            "daily": [{k: (round(v, 4) if isinstance(v, float) else v) for k, v in d.items()} for d in daily.values()],
            "people": people, "models": {r: lab.models.spec(r) for r in ("admins", "subscribers")}}


# ---------- Outreach ----------

PLANNED = [  # the launch posts drafted for Luís's OK: planned until he posts them (outreach.json replaces this)
    {"channel": "Reddit", "place": "r/esp32", "tag": "r-esp32"},
    {"channel": "Reddit", "place": "r/arduino", "tag": "r-arduino"},
    {"channel": "Reddit", "place": "r/raspberry_pi_pico", "tag": "r-pico"},
    {"channel": "Hacker News", "place": "Show HN", "tag": "show-hn"},
]
STATUSES = ("planned", "live", "removed", "refused")
FIELDS = ("channel", "place", "title", "url", "tag", "status", "posted_at", "notes")


def source_of(channel):
    return re.sub(r"[^a-z0-9]+", "", (channel or "").lower()) or "post"


def link(post):
    return f"https://emwaver.ai/?utm_source={quote(source_of(post.get('channel')))}&utm_campaign={quote(post.get('tag') or '')}"


def posts_path(lab):
    return os.path.join(lab.state, "outreach.json")


def read_posts(lab):
    try:
        with open(posts_path(lab), encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return [{"id": p["tag"], "status": "planned", "title": "", "url": "", "posted_at": None, "notes": "", **p} for p in PLANNED]


def write_posts(lab, posts):
    tmp = posts_path(lab) + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(posts, f, indent=2)
    os.replace(tmp, posts_path(lab))


def edit_post(lab, body, by):
    """add (no id), update (id + fields) or remove (id + remove: true) one post."""
    with LOCK:
        posts = read_posts(lab)
        pid = str(body.get("id") or "")
        if body.get("remove"):
            left = [p for p in posts if p["id"] != pid]
            if len(left) == len(posts):
                return None, "no such post"
            write_posts(lab, left)
            return {"removed": pid}, None
        clean = {k: (str(body[k]).strip()[:2000] if body[k] is not None else None) for k in FIELDS if k in body}
        if "status" in clean and clean["status"] not in STATUSES:
            return None, "status is one of " + ", ".join(STATUSES)
        if "tag" in clean:
            clean["tag"] = re.sub(r"[^a-z0-9-]+", "-", (clean["tag"] or "").lower()).strip("-")[:60]
        if "posted_at" in clean and clean["posted_at"]:
            try:
                clean["posted_at"] = int(float(clean["posted_at"]))
            except ValueError:
                return None, "posted_at is a unix time"
        if pid:
            for p in posts:
                if p["id"] == pid:
                    if clean.get("status") == "live" and not p.get("posted_at") and "posted_at" not in clean:
                        clean["posted_at"] = int(time.time())
                    p.update(clean, edited_by=by, edited_at=int(time.time()))
                    write_posts(lab, posts)
                    return p, None
            return None, "no such post"
        if not clean.get("channel") or not clean.get("place"):
            return None, "a post needs its channel and where it went"
        tag = clean.get("tag") or re.sub(r"[^a-z0-9]+", "-", (clean["place"] or "").lower()).strip("-")[:40]
        if any(p.get("tag") == tag for p in posts):
            tag = f"{tag}-{len(posts) + 1}"
        post = {"id": uuid.uuid4().hex[:10], "title": "", "url": "", "notes": "", "posted_at": None, "status": "planned",
                **clean, "tag": tag, "added_by": by, "added_at": int(time.time())}
        if post["status"] == "live" and not post["posted_at"]:
            post["posted_at"] = int(time.time())
        posts.append(post)
        write_posts(lab, posts)
        return post, None


def outreach(lab, days=90):
    live = [e for _, e in _people(lab) if (lab.billing.plan(e) or {}).get("status") in LIVE]
    rep = lab.visits.report(days, live, lab.admins)
    keys = ("landed", "signed_in", "built", "subscribed")
    by_tag = defaultdict(lambda: dict.fromkeys(keys, 0))
    for s in rep["sources"]:
        if s.get("campaign"):
            for k in keys:
                by_tag[s["campaign"]][k] += s.get(k, 0)
    posts = []
    for p in read_posts(lab):
        posts.append({**p, "link": link(p), "results": by_tag.get(p.get("tag") or "", dict.fromkeys(keys, 0))})
    posts.sort(key=lambda p: (p["status"] != "live", p["status"] != "planned", -(p.get("posted_at") or 0)))
    channels = defaultdict(lambda: {"posts": 0, "live": 0, **dict.fromkeys(keys, 0)})
    for p in posts:
        c = channels[p.get("channel") or "—"]
        c["posts"] += 1
        c["live"] += p["status"] == "live"
        for k in keys:
            c[k] += p["results"][k]
    return {"days": days, "posts": posts, "channels": [{"channel": k, **v} for k, v in sorted(channels.items())],
            "sources": [{k: s.get(k) for k in ("source", "campaign") + keys} for s in rep["sources"]],
            "total": {k: rep["total"].get(k, 0) for k in keys}, "statuses": STATUSES}
