"""What a person's EMWaver knows about them (Luís #gantt 52134: "each person gets a personal agent"), as the page's
"What EMWaver knows about you" panel shows it: the About-you part of their agent's home AGENTS.md (below the seed's
note to the agent, lab/seed/PERSON.md), which they may rewrite, and the agent's memory notes (home/memory/*.md but
the MEMORY.md index), each of which they may make it forget. The home is users/<who>/agent/ (lab/host.py)."""

import os
import re

SEED = os.path.join(os.path.dirname(os.path.abspath(__file__)), "seed", "PERSON.md")
NAME = re.compile(r"[\w][\w.-]{0,80}\.md")
MAX_ABOUT = 20000


def _seed():
    try:
        with open(SEED, encoding="utf-8") as f:
            return f.read().rstrip() + "\n"
    except OSError:
        return ""


def _front(text):
    """(front matter dict, body) of a memory note."""
    meta = {}
    m = re.match(r"---\n(.*?)\n---\n?", text, re.S)
    if m:
        for line in m.group(1).splitlines():
            k, _, v = line.partition(":")
            if k.strip():
                meta[k.strip()] = v.strip()
        text = text[m.end():]
    return meta, text.strip()


def read(home):
    seed, about = _seed(), ""
    try:
        with open(os.path.join(home, "AGENTS.md"), encoding="utf-8") as f:
            about = f.read()
    except OSError:
        pass
    if seed and about.startswith(seed.rstrip()):
        about = about[len(seed.rstrip()):]
    notes = []
    mem = os.path.join(home, "memory")
    for name in sorted(os.listdir(mem)) if os.path.isdir(mem) else []:
        p = os.path.join(mem, name)
        if name == "MEMORY.md" or not NAME.fullmatch(name) or not os.path.isfile(p):
            continue
        try:
            with open(p, encoding="utf-8") as f:
                meta, body = _front(f.read(60000))
        except OSError:
            continue
        notes.append({"file": name, "title": meta.get("name") or name[:-3].replace("-", " "),
                      "description": meta.get("description", ""), "body": body, "updated": int(os.path.getmtime(p))})
    notes.sort(key=lambda n: -n["updated"])
    return {"about": about.strip(), "notes": notes}


def save_about(home, text):
    text = str(text or "").replace("\r\n", "\n").strip()[:MAX_ABOUT]
    os.makedirs(home, exist_ok=True)
    p = os.path.join(home, "AGENTS.md")
    with open(p + ".tmp", "w", encoding="utf-8") as f:
        f.write(_seed() + ("\n" + text + "\n" if text else ""))
    os.replace(p + ".tmp", p)


def forget(home, name):
    """Delete one memory note and its line in the MEMORY.md index; False when there is no such note."""
    if not NAME.fullmatch(name or "") or name == "MEMORY.md":
        return False
    mem = os.path.join(home, "memory")
    p = os.path.join(mem, name)
    if not os.path.isfile(p):
        return False
    os.remove(p)
    idx = os.path.join(mem, "MEMORY.md")
    try:
        with open(idx, encoding="utf-8") as f:
            lines = f.read().splitlines(True)
        keep = [l for l in lines if f"({name})" not in l]
        if len(keep) != len(lines):
            with open(idx + ".tmp", "w", encoding="utf-8") as f:
                f.writelines(keep)
            os.replace(idx + ".tmp", idx)
    except OSError:
        pass
    return True
