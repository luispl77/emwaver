"""The visit funnel (Luís 27680 item 7), first-party and cookie-free: the page keeps a random visitor id in
localStorage and posts each step once per visit to /api/visit; the server adds who is signed in. The console's Ads page
reads it back as a funnel by source.

Steps, in funnel order:
  landed      the page loaded (once per browser session)
  typed       they started typing what they want
  plan        they got EMWaver's plan before sign-in (lab/preview.py)
  signin      they pressed sign in / sign in and build
  signed_in   the page loaded signed in (links the visitor id to an email)
  built       an app was created (server-side, by email)
  subscribed  their plan is live now (read from users/<who>/plan.json when the report is made, not logged)

And what each visitor did, outside the funnel (Luís #hertz 60457: "i need to know all of that"):
  click       a button or link they pressed: {"what": its id, label or text}
  text        what they typed in the request box, sent when they press sign in or leave: {"text": ...}
  board       Connect board: {"board": the board it found, or why it failed}

Attribution is the visit's source as the page saw it: utm_source / utm_medium / utm_campaign / utm_content, Reddit's
click id (rdt_cid), else the referrer's host, else "direct". The first source a visitor id came with is the one it
keeps (first touch), so a person who comes back by typing the address still counts for the ad that brought them.

$LAB_STATE/visits.jsonl, one line per step: {ts, vid, step, src, country, mobile, email?}. No IP is stored."""

import json
import os
import re
import threading
import time
from collections import defaultdict

STEPS = ["landed", "typed", "plan", "signin", "signed_in", "built", "subscribed"]
EVENTS = {"click", "text", "board"}
CLIENT = {"landed", "typed", "plan", "signin", "signed_in"} | EVENTS
DETAIL = {"what": 80, "text": 1000, "board": 120}  # the fields an event may carry, and their longest
SRC_KEYS = ("utm_source", "utm_medium", "utm_campaign", "utm_content", "rdt_cid", "ref")
PER_HOUR = 200  # lines one visitor id may add in an hour: a page sends a handful

TEL_KINDS = {"error", "rejection", "board", "dfu", "tab", "action", "perf", "native", "gate"}
TEL_PER_HOUR = 300
_SCRUB_RE = [
    (re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}"), "[email]"),
    (re.compile(r"(?i)(bearer\s+)[A-Za-z0-9._~+/=-]{8,}"), r"\1[redacted]"),
    (re.compile(r"(?i)([?&](?:code|token|key|secret|sig|signature|auth)=)[^&\s#]{4,}"), r"\1[redacted]"),
    (re.compile(r"\b(?:sk|rk|pk|whsec)_(?:live|test)_[A-Za-z0-9]{10,}"), "[key]"),
]


def app_of(ua):
    """Identify EMWaver client surface and version from User-Agent."""
    ua = ua or ""
    for prefix, name in (("EMWaverAndroidApp/", "android"), ("EMWaverApp/", "ios"), ("EMWaverDesktop/", "desktop")):
        m = re.search(re.escape(prefix) + r"([0-9A-Za-z._-]{1,24})", ua)
        if m:
            return name, m.group(1)
    return "web", ""


def scrub(val, limit=500):
    s = str(val if val is not None else "")
    for pat, rep in _SCRUB_RE:
        s = pat.sub(rep, s)
    return s.strip()[:limit]


class Visits:
    CLIENT = CLIENT  # the steps the page may post

    def __init__(self, state):
        self.path, self.lock, self.recent = os.path.join(state, "visits.jsonl"), threading.Lock(), {}

    def record(self, step, vid=None, src=None, headers=None, email=None, detail=None):
        if (step not in STEPS and step not in EVENTS) or (vid is not None and not re.fullmatch(r"[a-z0-9]{8,40}", vid or "")):
            return False
        now = time.time()
        with self.lock:
            if vid:
                times = [t for t in self.recent.get(vid, []) if now - t < 3600]
                if len(times) >= PER_HOUR:
                    return False
                self.recent[vid] = times + [now]
            src = {k: str(v)[:120] for k, v in (src or {}).items() if k in SRC_KEYS and v}
            ua = (headers.get("User-Agent") or "") if headers else ""
            line = {"ts": int(now), "step": step, **({"vid": vid} if vid else {}), **({"src": src} if src else {}),
                    **({"email": email} if email else {})}
            for k, n in DETAIL.items():
                v = (detail or {}).get(k)
                if step in EVENTS and isinstance(v, str) and v.strip():
                    line[k] = v.strip()[:n]
            page = (detail or {}).get("page")
            if isinstance(page, str) and page.startswith("/"):
                line["page"] = page.strip()[:120]
            if headers:
                line["country"] = (headers.get("CF-IPCountry") or "")[:2]
                line["mobile"] = bool(re.search(r"Mobi|Android|iPhone|iPad", ua))
                app, ver = app_of(ua)
                if app != "web":
                    line["app"] = app
                    if ver:
                        line["app_ver"] = ver
            with open(self.path, "a", encoding="utf-8") as f:
                f.write(json.dumps(line) + "\n")
        return True

    def lines(self, since):
        try:
            with open(self.path, encoding="utf-8") as f:
                for raw in f:
                    try:
                        row = json.loads(raw)
                    except ValueError:
                        continue
                    if row.get("ts", 0) >= since:
                        yield row
        except OSError:
            return

    @staticmethod
    def source(src):
        """(source, campaign) for a visit's src: the ad's utm tags, Reddit's click id, the referrer, or direct."""
        src = src or {}
        s = src.get("utm_source") or ("reddit" if src.get("rdt_cid") else "") or src.get("ref") or "direct"
        return s.lower(), src.get("utm_campaign") or ""

    def mobile_testers(self, app="android", since=0):
        """Distinct visitor ids that opened the given store app since `since`."""
        vids = set()
        for r in self.lines(since):
            if r.get("app") == app and r.get("vid"):
                vids.add(r["vid"])
        return len(vids)

    def report(self, days, live_emails=(), admins=()):
        """The funnel over the last `days`: totals, by source/campaign, and visitors a day. A visitor id counts once
        per step; `built` lines (by email) and live plans (`live_emails`) count for every visitor id that signed in
        with that email. Admins' own visits are left out."""
        since = time.time() - days * 86400
        first_src, steps, email_of, day_of = {}, defaultdict(set), {}, {}
        built_emails, country, mobile = set(), {}, {}
        for r in self.lines(since):
            vid, step, email = r.get("vid"), r.get("step"), r.get("email")
            if step == "built" and email:
                built_emails.add(email)
                continue
            if not vid or step not in STEPS:
                continue
            if vid not in first_src:
                first_src[vid], day_of[vid] = r.get("src") or {}, time.strftime("%Y-%m-%d", time.gmtime(r["ts"]))
                country[vid], mobile[vid] = r.get("country") or "", bool(r.get("mobile"))
            elif not first_src[vid] and r.get("src"):
                first_src[vid] = r["src"]
            steps[vid].add(step)
            if email:
                email_of[vid] = email
        admins = set(admins)
        vids = [v for v in first_src if email_of.get(v) not in admins]
        for v in vids:
            e = email_of.get(v)
            if e and e in built_emails:
                steps[v].add("built")
            if e and e in set(live_emails):
                steps[v].add("subscribed")
            if steps[v] & set(STEPS[1:]) and "landed" not in steps[v]:
                steps[v].add("landed")  # a visit that began before the window: it still landed

        def funnel(group):
            return {s: sum(1 for v in group if s in steps[v]) for s in STEPS}

        by = defaultdict(list)
        for v in vids:
            by[self.source(first_src[v])].append(v)
        days_ = defaultdict(lambda: {"landed": 0, "plan": 0, "signed_in": 0})
        for v in vids:
            d = days_[day_of[v]]
            for s in d:
                d[s] += s in steps[v]
        return {"days": days, "steps": STEPS, "total": funnel(vids),
                "mobile": sum(1 for v in vids if mobile[v]),
                "countries": sorted(((c or "?", n) for c, n in _count(country[v] for v in vids).items()), key=lambda x: -x[1])[:8],
                "sources": sorted(({"source": s, "campaign": c, **funnel(g)} for (s, c), g in by.items()),
                                  key=lambda r: -r["landed"]),
                "daily": [{"day": d, **v} for d, v in sorted(days_.items())]}


def _count(items):
    out = defaultdict(int)
    for i in items:
        out[i] += 1
    return out


def plans(state, limit=50):
    """The latest plan requests (lab/preview.py's preview.jsonl), newest first: what visitors ask for."""
    rows = []
    try:
        with open(os.path.join(state, "preview.jsonl"), encoding="utf-8") as f:
            for raw in f:
                try:
                    rows.append(json.loads(raw))
                except ValueError:
                    pass
    except OSError:
        pass
    return [{k: r.get(k) for k in ("ts", "text", "usd", "secs", "error")} for r in rows[-limit:]][::-1]


class Telemetry:
    """First-party, cookie-free event and error log shared by web, /lib/ apps, iOS, Android and Desktop.
    Writes $LAB_STATE/telemetry.jsonl (no IP stored; secrets/emails scrubbed from messages and stacks)."""

    def __init__(self, state):
        self.path, self.lock, self.recent = os.path.join(state, "telemetry.jsonl"), threading.Lock(), {}

    def record(self, body, headers=None, email=None):
        if not isinstance(body, dict):
            return False
        kind = str(body.get("kind") or "")
        name = str(body.get("name") or "")
        if kind not in TEL_KINDS or not re.fullmatch(r"[a-z0-9_.:-]{1,64}", name):
            return False
        vid = body.get("vid")
        if vid is not None and vid != "" and not re.fullmatch(r"[a-z0-9]{8,40}", str(vid)):
            return False
        ua = (headers.get("User-Agent") or "") if headers else ""
        app, app_ver = app_of(ua)
        if body.get("app") in ("web", "ios", "android", "desktop") and app == "web":
            app = body["app"]
        if body.get("app_ver") and not app_ver:
            app_ver = re.sub(r"[^0-9A-Za-z._-]", "", str(body["app_ver"]))[:24]
        now = time.time()
        bucket = str(vid) if vid else f"native:{app}:{headers.get('CF-IPCountry', '') if headers else ''}"
        with self.lock:
            times = [t for t in self.recent.get(bucket, []) if now - t < 3600]
            if len(times) >= TEL_PER_HOUR:
                return False
            self.recent[bucket] = times + [now]
            line = {
                "ts": int(now),
                "app": app,
                **({"app_ver": app_ver} if app_ver else {}),
                "kind": kind,
                "name": name,
                **({"vid": str(vid)} if vid else {}),
                **({"email": email} if email else {}),
            }
            page = body.get("page")
            if isinstance(page, str) and page.startswith("/"):
                line["page"] = scrub(page.split("?", 1)[0], 120)
            msg = body.get("msg")
            if msg:
                line["msg"] = scrub(msg, 500)
            stack = body.get("stack")
            if stack:
                line["stack"] = scrub(stack, 1500)
            meta = body.get("meta")
            if isinstance(meta, dict):
                clean = {}
                for k, v in list(meta.items())[:12]:
                    ks = re.sub(r"[^a-zA-Z0-9_.-]", "", str(k))[:32]
                    if not ks:
                        continue
                    if isinstance(v, (bool, int, float)):
                        clean[ks] = v
                    elif v is not None:
                        clean[ks] = scrub(v, 160)
                if clean:
                    line["meta"] = clean
            if headers:
                line["country"] = (headers.get("CF-IPCountry") or "")[:2]
                line["mobile"] = bool(re.search(r"Mobi|Android|iPhone|iPad", ua))
            with open(self.path, "a", encoding="utf-8") as f:
                f.write(json.dumps(line) + "\n")
        return True

    def lines(self, since):
        try:
            with open(self.path, encoding="utf-8") as f:
                for raw in f:
                    try:
                        row = json.loads(raw)
                    except ValueError:
                        continue
                    if row.get("ts", 0) >= since:
                        yield row
        except OSError:
            return

    def summary(self, days=7):
        since = time.time() - days * 86400
        by_app, by_ver, by_kind, by_name = defaultdict(int), defaultdict(int), defaultdict(int), defaultdict(int)
        err_groups, recent_errs, hw = defaultdict(lambda: {"count": 0, "last_ts": 0}), [], defaultdict(int)
        vids_by_app = defaultdict(set)
        total = 0
        for r in self.lines(since):
            total += 1
            app, ver, kind, name = r.get("app") or "web", r.get("app_ver") or "", r.get("kind") or "", r.get("name") or ""
            by_app[app] += 1
            if ver:
                by_ver[f"{app}/{ver}"] += 1
            by_kind[kind] += 1
            by_name[name] += 1
            if r.get("vid"):
                vids_by_app[app].add(r["vid"])
            if name in ("midi_connect", "midi_fail", "midi_silent", "midi_disconnect", "dfu_start", "dfu_ok", "dfu_fail"):
                hw[name] += 1
            if kind in ("error", "rejection") or name.endswith("_fail") or name == "midi_silent":
                msg = (r.get("msg") or "")[:180]
                gk = (app, name, msg)
                g = err_groups[gk]
                g["count"] += 1
                g["last_ts"] = max(g["last_ts"], r.get("ts", 0))
                recent_errs.append({k: r.get(k) for k in ("ts", "app", "app_ver", "kind", "name", "page", "msg", "meta", "country") if k in r})
        top_errors = sorted(
            ({"app": a, "name": n, "msg": m, "count": g["count"], "last_ts": g["last_ts"]} for (a, n, m), g in err_groups.items()),
            key=lambda x: (-x["count"], -x["last_ts"]),
        )[:30]
        return {
            "days": days,
            "total": total,
            "by_app": dict(sorted(by_app.items(), key=lambda x: -x[1])),
            "unique_vids_by_app": {k: len(v) for k, v in sorted(vids_by_app.items())},
            "by_ver": dict(sorted(by_ver.items(), key=lambda x: -x[1])),
            "by_kind": dict(sorted(by_kind.items(), key=lambda x: -x[1])),
            "by_name": dict(sorted(by_name.items(), key=lambda x: -x[1])[:30]),
            "hardware": dict(hw),
            "top_errors": top_errors,
            "recent_errors": recent_errs[-50:][::-1],
        }
