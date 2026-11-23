"""The Lab as an OS on the kernel (Luís 30592/30602/30613, 2026-10-31; the Cbrettos shape).

systemd runs run.sh → hostrun.py → the kernel's boards host (`python -m kernel $LAB_STATE/kernel --host 3470`). The host
boots this Lab as its OS (`os.boot`, lab/shell.json "serve": main.py on the host's Unix socket) and proxies every
request that is not /v1/… to it. Every person's EMWaver (`emwaver-<who>`) and Support (`support`) are agents on the
host, on one boards store: an EMWaver asks Support with the kernel's own post `to: "Support"` and Support's answer wakes
it — the kernel's agent-to-agent, nothing in between. The Lab registers the agents (PUT /v1/agents/<name>), makes each
app's board (POST /v1/boards), posts people's messages with their `who`, reads boards back, and prices the agents'
model calls into users/<who>/usage.json from their journals (the allowance and the account bar stay as they were).
"""

import hashlib
import json
import os
import sqlite3
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

SUPPORT = "support"
# The person's own chat with their EMWaver, about no one app (Luís #gantt 52134: "each person gets a personal agent"):
# kept in boards.json under this key (never an app name: APP_NAME starts with a letter or digit), titled as below.
PERSONAL, PERSONAL_TITLE = "_me", "Personal chat"


class HostError(RuntimeError):
    def __init__(self, status, text):
        super().__init__(f"host {status}: {text}")
        self.status = status


class Host:
    def __init__(self, lab, lab_dir):
        self.lab, self.lab_dir = lab, lab_dir
        self.url = os.environ.get("LAB_HOST_URL", f"http://127.0.0.1:{os.environ.get('LAB_PORT', '3470')}")
        self.key = os.environ.get("KERNEL_HOST_KEY", "")
        self.state = os.environ.get("LAB_KERNEL_STATE") or os.path.join(lab.state, "kernel")
        self.lock = threading.RLock()
        self.known = {}  # agent name -> the spec fingerprint last PUT

    # -- the API

    def api(self, method, path, body=None, raw=None, timeout=90, query=None):
        url = self.url + "/v1/" + path + ("?" + urllib.parse.urlencode(query) if query else "")
        data = raw if raw is not None else (json.dumps(body).encode() if body is not None else None)
        headers = {"Authorization": "Bearer " + self.key} if self.key else {}
        if body is not None:
            headers["Content-Type"] = "application/json"
        req = urllib.request.Request(url, data, headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r:
                ctype, out = r.headers.get("Content-Type", ""), r.read()
                return json.loads(out or b"{}") if "json" in ctype else (out, ctype)
        except urllib.error.HTTPError as err:
            text = err.read().decode(errors="replace")[:500]
            raise HostError(err.code, text) from None

    # -- names

    @staticmethod
    def agent_name(who):
        return ("emwaver-" + who)[:60]

    def who_of(self, agent):
        return agent[len("emwaver-"):] if agent.startswith("emwaver-") else None

    # -- specs

    def skills(self):
        """The Lab's skills (lab/knowledge/skills) and the ones Support wrote ($LAB_STATE/skills), as entity skills; the
        version is the SKILL.md's hash, so an edited skill is installed again."""
        out = []
        for root, source in ((os.path.join(self.lab_dir, "knowledge", "skills"), "lab"), (os.path.join(self.lab.state, "skills"), "support")):
            for n in sorted(os.listdir(root)) if os.path.isdir(root) else []:
                f = os.path.join(root, n, "SKILL.md")
                if os.path.isfile(f):
                    with open(f, "rb") as fh:
                        out.append({"name": n, "path": os.path.join(root, n), "version": hashlib.sha1(fh.read()).hexdigest()[:12], "source": source})
        return out

    def model_spec(self, role):
        """The console's choice for a role as a host model string: anthropic:<id> -> claude/<id> (ANTHROPIC_API_KEY),
        openrouter:<id> -> openrouter/<id>, login:claude-<id> -> claude/claude-<id> on the Claude subscription (the
        token claude_login_loop keeps in the host's ~/.claude; hostrun leaves ANTHROPIC_API_KEY out then, Luís #hertz 58838)."""
        spec = self.lab.models.read().get(role) or ("openrouter:deepseek/deepseek-v4.1-flash-1017" if role == "subscribers" else "anthropic:claude-sonnet-5-5")
        kind, _, mid = spec.partition(":")
        if kind == "login" and mid.startswith("claude-"):
            return "claude/" + mid
        return {"anthropic": "claude/", "openrouter": "openrouter/"}.get(kind, "claude/") + (mid if kind in ("anthropic", "openrouter") else "claude-sonnet-5-5")

    def person_spec(self, email):
        lab, who = self.lab, self.lab.who(email)
        admin = email in lab.admins
        folder, home = lab.apps(email), os.path.join(lab.users, who, "agent")
        os.makedirs(os.path.join(home, "memory"), exist_ok=True)
        if not os.path.isfile(os.path.join(home, "AGENTS.md")):
            import shutil
            shutil.copy2(os.path.join(self.lab_dir, "seed", "PERSON.md"), os.path.join(home, "AGENTS.md"))
        return {"folder": folder, "prompt": lab.pack["prompt.md"].replace("{name}", "EMWaver"),
                "model": self.model_spec("admins" if admin else "subscribers"), "final_post": True, "display": "EMWaver", **self.web(),
                "talks_to": [SUPPORT], "kernel_skills": [],
                "entity": {"name": "EMWaver", "home": home, "memory": True, "skills": self.skills()},
                "sandbox": {"policy": lab.policy(who, folder, home, admin)},
                "tags": {"who": who, "X-User": who, "X-Feature": "agent"}}  # X-User/X-Feature: OpenRouter's user and trace

    def web(self):
        """web_search for the agent (Luís 31051: datasheets, pinouts, schematics from everywhere), through OpenRouter's
        Responses API (hostrun.py sets RESPONSES_URL/KEY): ~$0.05-0.10 a search, billed as the agent's usage."""
        return {"web": {"models": ["responses/openai/gpt-5-mini"]}} if self.lab.models.read().get("openrouter_key") else {}

    def support_spec(self):
        lab = self.lab
        root = os.path.join(lab.state, "support")
        folder, home = os.path.join(root, "work"), os.path.join(root, "agent")
        for d in (folder, os.path.join(home, "memory")):
            os.makedirs(d, exist_ok=True)
        return {"folder": folder, "prompt": lab.pack["support.md"].replace("{state}", lab.state),
                "model": self.model_spec("admins"), "display": "Support", "kernel_skills": [], **self.web(),
                "entity": {"name": "EMWaver Support", "home": home, "memory": True, "skills": self.skills()},
                "sandbox": {"policy": lab.policy("support", folder, home, True, support=True)},
                "tags": {"X-User": "support", "X-Feature": "support"}}

    def put(self, name, spec):
        """PUT the agent when its spec changed (or the host does not have it); a busy agent keeps its spec for now."""
        mark = hashlib.sha1(json.dumps(spec, sort_keys=True).encode()).hexdigest()
        with self.lock:
            if self.known.get(name) == mark:
                return
            try:
                self.api("PUT", "agents/" + name, spec)
            except HostError as err:
                if err.status == 409:  # in a turn: skills_loop tries again
                    self.known[name] = None
                    return
                raise
            self.known[name] = mark

    def ensure(self, email):
        """The person's EMWaver on the host (registered or brought up to date), and Support for it to talk to."""
        self.ensure_support()
        name = self.agent_name(self.lab.who(email))
        self.put(name, self.person_spec(email))
        return name

    def ensure_support(self):
        if SUPPORT not in self.known:
            self.put(SUPPORT, self.support_spec())
        self.admin_board()

    def refresh(self):
        """Every registered agent's spec again (a new model on the console, a new skill): PUT where it changed."""
        self.put(SUPPORT, self.support_spec())
        for who in sorted(os.listdir(self.lab.users)):
            if self.lab.listed(os.path.join(self.lab.users, who, "apps")):
                try:
                    self.ensure(self.lab.email_of(who))
                except Exception as err:  # noqa: BLE001 - one person's spec never stops the rest
                    print(f"host: {who}: {err}", flush=True)

    # -- boards

    def _map(self, email):
        p = os.path.join(self.lab.users, self.lab.who(email), "boards.json")
        try:
            with open(p, encoding="utf-8") as f:
                return p, json.load(f)
        except (OSError, ValueError):
            return p, {}

    def board(self, email, app, title=None):
        """The app's board on the host (titled with the app's name, or `title`; the person and their EMWaver), made on
        first use. The person's own chat with their EMWaver, about no one app, is the board kept under PERSONAL."""
        with self.lock:
            p, m = self._map(email)
            if app in m:
                return m[app]
            agent = self.ensure(email)
            bid = self.api("POST", "boards", {"title": title or app, "people": [email], "agents": [agent]})["id"]
            m[app] = bid
            with open(p + ".tmp", "w", encoding="utf-8") as f:
                json.dump(m, f)
            os.replace(p + ".tmp", p)
            return bid

    def board_of(self, email, app):
        return self._map(email)[1].get(app)

    def admin_board(self):
        p = os.path.join(self.lab.state, "support", "admin-board")
        try:
            return int(open(p).read())
        except (OSError, ValueError):
            pass
        bid = self.api("POST", "boards", {"title": "Support · admins", "people": sorted(self.lab.admins), "agents": [SUPPORT]})["id"]
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p, "w") as f:
            f.write(str(bid))
        return bid

    def post(self, bid, user, text, uploads=()):
        files = []
        for name, data in uploads:
            files.append(self.api("PUT", f"boards/{bid}/files", raw=data, query={"name": name or "file", "email": user["email"]})["id"])
        return self.api("POST", f"boards/{bid}/messages", {"who": {"email": user["email"], "name": user.get("name") or user["email"]},
                                                          "text": text, "files": files})["id"]

    def messages(self, bid, since=0, wait=0):
        return self.api("GET", f"boards/{bid}/messages", query={"since": since, **({"wait": wait} if wait else {})}, timeout=wait + 30)

    ITEM_KEYS = ("kind", "text", "at", "name", "argsText", "resultText", "status", "isError", "interim", "id")

    def record(self, email, bid, since=0):
        """What the person's EMWaver did in that app's chat (its turns there, the host's record of board `bid`, thread 0):
        each item cut to what the page draws; a tool's output to its last 4 KB."""
        r = self.api("GET", f"agents/{self.agent_name(self.lab.who(email))}/record", query={"board": bid, "thread": 0})
        items = []
        for i in r.get("items") or []:
            if i.get("kind") not in ("user", "input", "assistant", "thinking", "tool", "note", "error"):
                continue
            i = {k: i[k] for k in self.ITEM_KEYS if k in i}
            if i["kind"] == "input":  # a board message the agent woke to (its "[board … · #N]" header): the page's "user"
                i["kind"] = "user"
            if i["kind"] == "tool":  # no command, output or file content leaves the box (agent-ui kit, Luís #hertz 59201)
                a = i.get("argsText")
                try:
                    a = json.loads(a) if isinstance(a, str) else (a or {})
                except ValueError:
                    a = {}
                a = a if isinstance(a, dict) else {}
                path = a.get("path") or a.get("file_path") or a.get("file") or ""
                keep = {"description": a.get("description"), "path": os.path.basename(str(path).rstrip("/")) if path else None,
                        "query": a.get("query"), "url": a.get("url")}
                i["argsText"] = json.dumps({k: v for k, v in keep.items() if isinstance(v, str) and v}, ensure_ascii=False)
                i.pop("resultText", None)
            items.append(i)
        live = r.get("live") or ""
        # the kernel's working line ({state, words, since?, ...} or null) and the answer being written ({text} or null),
        # passed through for the page (agent-ui kit); an older host without them gives null and the page draws as before
        line = r.get("line") if isinstance(r.get("line"), dict) else None
        posting = r.get("posting") if isinstance(r.get("posting"), dict) else None
        posting = {"text": str(posting.get("text") or "")} if posting else None
        # busy in another conversation: the host's record says only this thread's state, so ask the agent where it runs
        # (DOORS.md §6: record busy false + agent busy on another board/thread); only when nothing runs here
        elsewhere = False
        if r.get("status") != "running" and not r.get("busy"):
            try:
                a = self.api("GET", f"agents/{self.agent_name(self.lab.who(email))}") or {}
                elsewhere = bool(a.get("busy")) and (str(a.get("board")) != str(bid) or int(a.get("thread") or 0) != 0)
            except Exception:
                elsewhere = False
        # `since` and `total` count the items the page gets (the kinds above), so the page's next `since` lines up
        return {"status": r.get("status"), "busy": bool(r.get("busy")), "total": len(items), "items": items[max(0, int(since)):],
                "live": "", "error": r.get("error") or "",
                "line": line, "posting": posting, "elsewhere": elsewhere}

    def stop(self, email, bid):
        """Stop the person's EMWaver when its turn runs on board `bid`; False when it is not working there."""
        name = self.agent_name(self.lab.who(email))
        working = (self.messages(bid) or {}).get("working")
        if not working:
            return False
        self.api("POST", f"agents/{name}/stop", {})
        return True

    def file(self, fid, email):
        return self.api("GET", f"files/{fid}", query={"email": email})

    # -- one-time move from the Lab's own per-person stores (until 2026-10-31)

    def migrate(self):
        """Each person's app boards in users/<who>/entity/kernel.db onto host boards, once (users/<who>/entity/HOSTED)."""
        for who in sorted(os.listdir(self.lab.users)):
            db_path = os.path.join(self.lab.users, who, "entity", "kernel.db")
            mark = os.path.join(self.lab.users, who, "entity", "HOSTED")
            if not os.path.isfile(db_path) or os.path.exists(mark):
                continue
            email = self.lab.email_of(who)
            agent = self.ensure(email)
            db = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True, timeout=5)
            try:
                chans = [r[0] for r in db.execute("SELECT name FROM channels WHERE name LIKE 'app-%'")]
                n = 0
                for ch in chans:
                    app = ch[4:]
                    if not self.lab.describe(self.lab.apps(email), app):
                        continue
                    rows = db.execute("SELECT kind, text, ts FROM messages WHERE channel = ? AND kind IN ('human', 'agent') ORDER BY id", (ch,)).fetchall()
                    msgs = [{"kind": k, "text": t, "ts": ts, **({"email": email} if k == "human" else {"author": agent})}
                            for k, t, ts in rows if (t or "").strip() and ts]
                    bid = self.board(email, app)
                    for i in range(0, len(msgs), 1000):
                        self.api("POST", f"boards/{bid}/import", {"messages": msgs[i:i + 1000]})
                    n += len(msgs)
            finally:
                db.close()
            with open(mark, "w") as f:
                f.write(f"{n} messages onto the kernel host at {int(time.time())}\n")
            print(f"hosted {who}: {n} messages", flush=True)

    def claude_login_loop(self):
        """While a role runs on the Claude subscription (login:claude-…), keep the login renewed (the console's Logins,
        $LAB_STATE/claude.json) and its access token in ~/.claude/.credentials.json, which the host's agents read before
        every request. Only the access token is written there: the refresh token stays with Logins, the one renewer."""
        path = os.path.expanduser("~/.claude/.credentials.json")
        while True:
            try:
                cfg = self.lab.models.read()
                if any(str(cfg.get(r) or "").startswith("login:claude-") for r in ("admins", "subscribers")):
                    login = self.lab.logins.claude()
                    body = {"claudeAiOauth": {"accessToken": login["access"], "expiresAt": int(login["expires"] * 1000)}}
                    try:
                        with open(path) as f:
                            same = json.load(f) == body
                    except (OSError, ValueError):
                        same = False
                    if not same:
                        os.makedirs(os.path.dirname(path), exist_ok=True)
                        with open(os.open(path + ".tmp", os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w") as f:
                            json.dump(body, f)
                        os.replace(path + ".tmp", path)
                        print(f"claude login: token written, {int(login['expires'] - time.time())} s left", flush=True)
            except Exception as err:  # noqa: BLE001 - a failed renewal is retried; the agents keep the token they have
                print(f"claude login: {err}", flush=True)
            time.sleep(120)

    def skills_loop(self):
        """A skill Support wrote (or edited) is installed into every agent within a minute (a busy one at its next PUT)."""
        last = None
        while True:
            try:
                now = json.dumps([(k["name"], k["version"]) for k in self.skills()])
                if (last is not None and now != last) or any(m is None for m in self.known.values()):
                    self.refresh()
                last = now
            except Exception as err:  # noqa: BLE001
                print(f"host skills: {err}", flush=True)
            time.sleep(30)

    # -- spend: the agents' model calls priced into usage.json (the allowance, the account bar, the console)

    def meter_loop(self):
        path = os.path.join(self.lab.state, "host-meter.json")
        try:
            with open(path) as f:
                seen = json.load(f)
        except (OSError, ValueError):
            seen = {}
        while True:
            try:
                changed = False
                root = os.path.join(self.state, "agents")
                for name in sorted(os.listdir(root)) if os.path.isdir(root) else []:
                    who = self.who_of(name)
                    if not who and name != SUPPORT:
                        continue
                    email = self.lab.email_of(who) if who else self.lab.support_payer()
                    ev = os.path.join(root, name, "events.jsonl")
                    if not os.path.isfile(ev):
                        continue
                    size, at = os.path.getsize(ev), int(seen.get(name, -1))
                    if at < 0:  # first sight: from now on
                        seen[name], changed = size, True
                        continue
                    if size < at:
                        at = 0
                    if size == at:
                        continue
                    with open(ev, "rb") as f:
                        f.seek(at)
                        chunk = f.read(size - at)
                    end = chunk.rfind(b"\n") + 1
                    for line in chunk[:end].splitlines():
                        if b'"kind": "usage"' not in line and b'"kind":"usage"' not in line:
                            continue
                        try:
                            d = json.loads(line).get("data") or {}
                        except ValueError:
                            continue
                        t = d.get("tokens") or {}
                        self.lab.billing.charge(email, str(d.get("model") or ""), {
                            "input_tokens": int(t.get("input") or 0), "output_tokens": int(t.get("output") or 0),
                            "cache_read_input_tokens": int(t.get("cache_read") or 0),
                            "cache_creation_input_tokens": int(t.get("cache_write") or 0) + int(t.get("cache_write_1h") or 0)})
                    seen[name], changed = at + end, True
                if changed:
                    with open(path + ".tmp", "w") as f:
                        json.dump(seen, f)
                    os.replace(path + ".tmp", path)
            except Exception as err:  # noqa: BLE001 - the meter keeps going
                print(f"host meter: {err}", flush=True)
            time.sleep(5)
