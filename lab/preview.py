"""The plan before sign-in (Luís 27680 item 6; Monte Lua's ad lesson: a wall before any answer loses the ad's
visitors). A visitor who is not signed in types what they want and gets EMWaver's short plan for it: one answer from
the subscribers' API model, no tools, no folder, nothing built. Building still needs an account.

Limits, because anyone can call it: per visitor (Cloudflare's client IP, hashed) PER_HOUR and PER_DAY answers, and
for everyone together DAY_USD of model cost and DAY_COUNT answers a day. It never runs on a Claude/ChatGPT login
(consumer terms): with no API model configured it says so and the page falls back to sign-in.

$LAB_STATE/preview.json keeps the day's totals; preview.jsonl one line per answer (time, hashed visitor, what they
asked, tokens, cost), for the console's funnel."""

import hashlib
import json
import os
import threading
import time

PER_HOUR, PER_DAY = 4, 10
DAY_USD, DAY_COUNT = 1.0, 400
MAX_IN, MAX_OUT = 1200, 900

SYSTEM = """You are {name}, the agent of EMWaver Lab (emwaver.ai). In the Lab a person describes the electronics they \
want, plugs a microcontroller board into their computer, and you write the firmware and a web page that drives it, \
compile the firmware on EMWaver's servers and flash the board from their browser (WebUSB / Web Serial, Chrome or Edge \
on a computer). Boards: Arduino (AVR, e.g. Uno, Nano), ESP32, and STM32 (e.g. the Black Pill F411).

A visitor who has not signed in yet has written what they want to build. Answer with a short plan for it, nothing \
else, in Markdown with no heading, under 130 words:
- one opening sentence saying what you would build;
- 3 to 5 bullets: the board that fits (or theirs, if they named or connected one), the parts and wiring it needs, \
what the firmware does, what the web page shows and lets them do;
- one last line, in the visitor's language: "Sign in and I'll write it, build it and flash it from your browser."

Rules: no code. Be concrete and honest: you cannot see or touch their hardware, so name parts they must have. If it \
needs something the Lab cannot do (no USB connection to a computer, a phone instead of a computer for flashing, mains \
wiring), say so plainly. If it is not about electronics, or would break the law or harm someone (cards, radios or \
devices they do not own, jamming), say briefly what you can help with instead. Reply in the visitor's language."""


class Preview:
    def __init__(self, state, models, name):
        self.path, self.log = os.path.join(state, "preview.json"), os.path.join(state, "preview.jsonl")
        self.models, self.name = models, name
        self.lock, self.hits = threading.Lock(), {}  # visitor hash -> answer times (this process; a restart forgives)
        self.salt = hashlib.sha256((state + "emwaver-preview").encode()).hexdigest()[:16]

    def visitor(self, headers):
        ip = headers.get("CF-Connecting-IP") or (headers.get("X-Forwarded-For") or "").split(",")[0].strip() or "local"
        return hashlib.sha256((self.salt + ip).encode()).hexdigest()[:16]

    def day(self):
        today = time.strftime("%Y-%m-%d", time.gmtime())
        try:
            with open(self.path, encoding="utf-8") as f:
                d = json.load(f)
        except (OSError, ValueError):
            d = {}
        return d if d.get("day") == today else {"day": today, "count": 0, "usd": 0.0}

    def model(self):
        spec = self.models.spec("subscribers") or ""
        if spec.partition(":")[0] not in ("openrouter", "anthropic"):
            return None, spec
        model = self.models.build(spec)
        if model is not None:
            model.tags = {"X-User": "visitor", "X-Feature": "visitor_plan"}  # OpenRouter's Logs: who and what for
        return model, spec

    def refusal(self, who):
        """Why this visitor gets no answer now, or None. Called under the lock."""
        now = time.time()
        times = [t for t in self.hits.get(who, []) if now - t < 86400]
        self.hits[who] = times
        if len([t for t in times if now - t < 3600]) >= PER_HOUR or len(times) >= PER_DAY:
            return "limit"
        d = self.day()
        if d["count"] >= DAY_COUNT or d["usd"] >= DAY_USD:
            return "busy"
        return None

    def answer(self, headers, text, board=""):
        """{"plan": markdown} or {"error": "limit" | "busy" | "empty" | "unavailable"}."""
        from kernel.harness.models import message, text_of  # the kernel is on sys.path once main.py has run

        text, board = (text or "").strip()[:MAX_IN], (board or "").strip()[:200]
        if not text and not board:
            return {"error": "empty"}
        who = self.visitor(headers)
        with self.lock:
            why = self.refusal(who)
            if why:
                return {"error": why}
            self.hits[who].append(time.time())
        model, spec = self.model()
        if model is None:
            return {"error": "unavailable"}
        model.max_out = MAX_OUT
        asked = "\n".join(x for x in (board, text) if x)
        began = time.time()
        try:
            out = model.complete(SYSTEM.format(name=self.name), [message("user", asked)], [])
            plan = text_of(out)
        except Exception as err:  # noqa: BLE001 - a visitor sees "try again", the log keeps why
            self.record(who, asked, spec, None, began, str(err)[:300])
            return {"error": "unavailable"}
        last = getattr(model, "last", None) or {}
        self.record(who, asked, spec, last, began, None if plan else "empty answer")
        return {"plan": plan} if plan else {"error": "unavailable"}

    def record(self, who, asked, spec, last, began, error):
        usd = float((last or {}).get("cost") or 0) or self.estimate(last)
        with self.lock:
            d = self.day()
            d["count"] += 1
            d["usd"] = round(d["usd"] + usd, 6)
            with open(self.path + ".tmp", "w", encoding="utf-8") as f:
                json.dump(d, f)
            os.replace(self.path + ".tmp", self.path)
            with open(self.log, "a", encoding="utf-8") as f:
                f.write(json.dumps({"ts": int(began), "visitor": who, "text": asked[:500], "model": spec,
                                    "in": (last or {}).get("input_tokens"), "out": (last or {}).get("output_tokens"),
                                    "usd": round(usd, 6), "secs": round(time.time() - began, 1),
                                    **({"error": error} if error else {})}) + "\n")

    @staticmethod
    def estimate(last):
        """BYOK on OpenRouter reports cost 0: price the tokens at a deliberately high flash-model rate instead
        ($0.5 in, $2 out per million), so the daily cap holds on the safe side."""
        if not last:
            return 0.0
        return ((last.get("input_tokens") or 0) * 0.5 + (last.get("output_tokens") or 0) * 2.0) / 1e6
