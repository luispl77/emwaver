"""The app library (Luís 29798): apps an admin publishes for everyone, each with a category chosen automatically.

$LAB_STATE/library/<slug>/entry.json   title, description, board, icon, color, category (+ who chose it), tags, public,
                                       featured, from {who, app}, published, updated, uses
$LAB_STATE/library/<slug>/app/         a copy of the app (app.json, web/, fw/), no build output or vendor trees

Public: the list of public entries and each one's web/ (served at /lib/<slug>/, a live preview). Signed in: "use" copies an
entry into the person's own apps, where their EMWaver picks it up. The console publishes, edits, hides and removes.
The category comes from one model call (the subscribers' model, the cheap one) with a keyword fallback, so it is never
left empty; an admin's choice on the console wins and is kept on refresh.

CLI (on the box, as dev): python3 lab/library.py publish <who> <app>   (keyword categories only; no model call)
                          python3 lab/library.py list
"""
import json
import os
import re
import shutil
import sys
import threading
import time

CATEGORIES = [
    ("rfid-nfc", "RFID & NFC", "rfid nfc rc522 pn532 mifare card tag uid 13.56 clone"),
    ("radio", "Radio", "433 315 868 915 sub-ghz cc1101 lora nrf24 radio rf ook fsk receiver transmitter"),
    ("infrared", "Infrared", "infrared ir remote nec rc5 tv receiver ir led"),
    ("lights", "LEDs & Lights", "led blink ws2812 neopixel rgb light pwm dimmer strip"),
    ("sensors", "Sensors", "sensor temperature humidity dht bme280 imu accelerometer gyro distance ultrasonic light adc pressure"),
    ("motors", "Motors & Motion", "motor servo stepper fan relay pwm speed motion actuator"),
    ("displays", "Displays", "display oled lcd ssd1306 tft screen e-paper segment matrix"),
    ("audio", "Sound", "audio sound buzzer speaker tone music microphone i2s"),
    ("connectivity", "Connectivity", "wifi wi-fi bluetooth ble usb serial uart mqtt http web server can bus i2c spi"),
    ("tools", "Tools", "logic analyzer oscilloscope debugger tester probe meter scanner bootloader flasher console"),
    ("games", "Fun & Games", "game toy play dice reaction score fun"),
]
IDS = [c[0] for c in CATEGORIES]
SKIP = shutil.ignore_patterns("memory", "workspace", "build", "vendor", "node_modules", ".git", "*.bin", "*.elf", "*.map",
                              "*.hex", "*.o", "*.d", "__pycache__")
# the page's own folder keeps what it runs on: its firmware images (web/fw) and vendored code (web/vendor), so a
# Library app flashes as published and a copy flashes before its agent has built anything (stable starters, 36243)
SKIP_WEB = shutil.ignore_patterns("memory", "workspace", "build", "node_modules", ".git", "*.elf", "*.map", "*.o", "*.d",
                                  "__pycache__")


def copy_app(src, dst):
    def ignore(d, names):
        rel = os.path.relpath(d, src).split(os.sep)
        return SKIP_WEB(d, names) if rel[0] == "web" else SKIP(d, names)
    shutil.copytree(src, dst, ignore=ignore)


SLUG = re.compile(r"[a-z0-9][a-z0-9-]{0,39}")
PUBLIC_FIELDS = ("slug", "title", "description", "board", "icon", "color", "category", "tags", "featured", "published",
                 "updated", "uses", "author")
PROMPT = """You sort microcontroller apps into a library. Each app is firmware for a board plus a web page that drives it.
Pick the ONE category that fits best, and up to 4 short lowercase tags (parts, protocols, boards).
Categories (id: label):
{cats}
Answer with JSON only, like {{"category": "rfid-nfc", "tags": ["rc522", "mifare", "black pill"]}}."""


def by_keywords(text):
    """The fallback (and the CLI's) category: the most keyword hits; 'tools' when nothing matches."""
    words = " " + re.sub(r"[^a-z0-9.+-]+", " ", text.lower()) + " "
    best, score = "tools", 0
    for cid, _, keys in CATEGORIES:
        n = sum(words.count(" " + k + " ") * (2 if " " in k else 1) for k in keys.split())
        if n > score:
            best, score = cid, n
    return best


class Library:
    def __init__(self, state, models=None):
        self.root, self.models, self.lock = os.path.join(state, "library"), models, threading.Lock()
        os.makedirs(self.root, exist_ok=True)

    # ---------- reading
    def entry(self, slug):
        if not SLUG.fullmatch(slug or ""):
            return None
        try:
            with open(os.path.join(self.root, slug, "entry.json"), encoding="utf-8") as f:
                return json.load(f)
        except (OSError, ValueError):
            return None

    def entries(self, public_only=True):
        out = [e for s in sorted(os.listdir(self.root)) for e in [self.entry(s)] if e and (e.get("public") or not public_only)]
        return sorted(out, key=lambda e: (not e.get("pinned"), not e.get("featured"), -(e.get("uses") or 0), e.get("title", "").lower()))

    author_of = staticmethod(lambda e: None)  # set by the Lab: an entry's maker as {name, picture} (Luís 31082)

    def view(self, e):
        out = {k: e.get(k) for k in PUBLIC_FIELDS}
        out["author"] = e.get("author") or self.author_of(e)
        out["pic"] = os.path.isfile(os.path.join(self.app_dir(e["slug"]), "web", "icon.svg"))  # its own icon artwork
        return out

    def public(self):
        return {"categories": [{"id": i, "label": l} for i, l, _ in CATEGORIES],
                "apps": [self.view(e) for e in self.entries(True)]}

    def detail(self, slug):
        """One public entry as its store page shows it: the entry, its README (fw/README.md, else README.md) and its files."""
        e = self.entry(slug)
        if not e or not e.get("public"):
            return None
        app = os.path.join(self.root, slug, "app")
        readme = ""
        fw = os.path.join(app, "fw")
        subs = sorted(f"fw/{d}/README.md" for d in os.listdir(fw) if os.path.isdir(os.path.join(fw, d))) if os.path.isdir(fw) else []
        for name in ["fw/README.md", "README.md"] + subs:  # the sketch's own README (fw/<sketch>/README.md) too
            try:
                with open(os.path.join(app, name), encoding="utf-8") as f:
                    readme = f.read()[:6000]
                break
            except OSError:
                pass
        files = []
        for d, _, fs in os.walk(app):
            for f in sorted(fs):
                rel = os.path.relpath(os.path.join(d, f), app)
                if rel not in ("AGENTS.md", "app.json") and not rel.startswith(("web/vendor", "fw/vendor", ".")) and len(files) < 60:
                    files.append(rel)
        return {**self.view(e), "readme": readme, "files": sorted(files), "has_page": os.path.isfile(os.path.join(app, "web", "index.html"))}

    def web(self, slug):
        """The folder /lib/<slug>/ serves; None unless the entry is public."""
        e = self.entry(slug)
        return os.path.join(self.root, slug, "app", "web") if e and e.get("public") else None

    def app_dir(self, slug):
        return os.path.join(self.root, slug, "app")

    # ---------- writing
    def save(self, e):
        e["updated"] = int(time.time())
        path = os.path.join(self.root, e["slug"], "entry.json")
        with open(path + ".tmp", "w", encoding="utf-8") as f:
            json.dump(e, f, indent=2, ensure_ascii=False)
        os.replace(path + ".tmp", path)
        return e

    def classify(self, meta, readme=""):
        """(category, tags, by): one model call, else keywords."""
        text = "\n".join(str(meta.get(k) or "") for k in ("title", "description", "board")) + "\n" + readme[:1500]
        if self.models is not None:
            try:
                from kernel.harness.models import message, text_of
                # the cheap DeepSeek on the OpenRouter key when it is set up, else whatever subscribers run on
                cheap = "openrouter:deepseek/deepseek-v4.1-flash-1017"
                spec = cheap if self.models.ready(cheap) else (self.models.spec("subscribers") or "")
                if spec:
                    model = self.models.build(spec)
                    model.max_out = 200
                    model.tags = {"X-User": "library", "X-Feature": "library_category"}  # OpenRouter's Logs: who and what for
                    cats = "\n".join(f"{i}: {l}" for i, l, _ in CATEGORIES)
                    out = text_of(model.complete(PROMPT.format(cats=cats), [message("user", text)], []))
                    got = json.loads(re.search(r"\{.*\}", out, re.S).group(0))
                    if got.get("category") in IDS:
                        tags = [str(t).lower()[:24] for t in (got.get("tags") or []) if str(t).strip()][:4]
                        return got["category"], tags, "model"
            except Exception as err:  # noqa: BLE001 - keywords instead; the console shows who chose
                print(f"library: classify by model failed: {err}", flush=True)
        return by_keywords(text), [], "keywords"

    def publish(self, src, by, origin, slug=None, public=True):
        """Copy the app folder `src` into the library (new, or refreshing the entry that came from the same app)."""
        with open(os.path.join(src, "app.json"), encoding="utf-8") as f:
            meta = json.load(f)
        with self.lock:
            old = next((e for e in self.entries(False) if e.get("from") == origin), None)
            if old:
                slug = old["slug"]
            elif not slug:
                base = re.sub(r"-\d+$", "", origin.get("app") or "app")[:36] or "app"
                slug, n = base, 2
                while os.path.exists(os.path.join(self.root, slug)):
                    slug, n = f"{base}-{n}", n + 1
            folder = os.path.join(self.root, slug)
            os.makedirs(folder, exist_ok=True)
            tmp = os.path.join(folder, "app.new")
            shutil.rmtree(tmp, ignore_errors=True)
            copy_app(src, tmp)
            shutil.rmtree(os.path.join(folder, "app"), ignore_errors=True)
            os.replace(tmp, os.path.join(folder, "app"))
        readme = ""
        for name in ("fw/README.md", "README.md"):
            try:
                with open(os.path.join(src, name), encoding="utf-8") as f:
                    readme = f.read()
                break
            except OSError:
                pass
        e = dict(old or {})
        e.update({"slug": slug, "title": str(meta.get("title") or slug), "description": str(meta.get("description") or ""),
                  "board": str(meta.get("board") or ""), "icon": str(meta.get("icon") or "")[:24],
                  "color": str(meta.get("color") or "")[:16], "from": origin})
        if not old or old.get("category_by") != "admin":
            e["category"], e["tags"], e["category_by"] = self.classify(meta, readme)
        e.setdefault("public", public)
        e.setdefault("featured", False)
        e.setdefault("uses", 0)
        e.setdefault("published", int(time.time()))
        e["published_by"] = by
        return self.save(e)

    def update(self, slug, fields):
        e = self.entry(slug)
        if not e:
            return None
        for k in ("public", "featured", "pinned"):  # pinned: first in the Library (the EMWaver device app, 34903)
            if k in fields:
                e[k] = bool(fields[k])
        if "public" in fields or fields.get("reviewed"):  # an admin's call on it ends a person's submission
            e.pop("submitted", None)
        for k, n in (("title", 80), ("description", 400), ("board", 120)):
            if k in fields and str(fields[k]).strip():
                e[k] = str(fields[k]).strip()[:n]
        if "author" in fields:
            a = fields["author"]
            e["author"] = {"name": str(a.get("name") or "")[:60], "picture": ""} if isinstance(a, dict) and a.get("name") else None
        if fields.get("category") in IDS:
            e["category"], e["category_by"] = fields["category"], "admin"
        if isinstance(fields.get("tags"), list):
            e["tags"] = [str(t).lower().strip()[:24] for t in fields["tags"] if str(t).strip()][:6]
        return self.save(e)

    def reclassify(self, slug):
        e = self.entry(slug)
        if not e:
            return None
        readme = ""
        try:
            with open(os.path.join(self.app_dir(slug), "fw", "README.md"), encoding="utf-8") as f:
                readme = f.read()
        except OSError:
            pass
        e["category"], e["tags"], e["category_by"] = self.classify(e, readme)
        return self.save(e)

    def remove(self, slug):
        if not self.entry(slug):
            return False
        shutil.rmtree(os.path.join(self.root, slug))
        return True

    def used(self, slug):
        with self.lock:
            e = self.entry(slug)
            if e:
                e["uses"] = (e.get("uses") or 0) + 1
                self.save(e)


if __name__ == "__main__":
    state = os.environ.get("LAB_STATE") or os.path.expanduser("~/.continualmi/lab")
    lib = Library(state)
    if sys.argv[1:2] == ["publish"] and len(sys.argv) == 4:
        who, app = sys.argv[2], sys.argv[3]
        print(json.dumps(lib.publish(os.path.join(state, "users", who, "apps", app), "cli", {"who": who, "app": app}), indent=1))
    elif sys.argv[1:2] == ["list"]:
        for e in lib.entries(False):
            print(e["slug"], e.get("category"), e.get("category_by"), "public" if e.get("public") else "hidden", e.get("title"))
    else:
        print(__doc__)
