"""Guests (Luís #hertz 61740: "the least friction possible ... type a prompt, open apps, use apps without any sign-ins").

A visitor who presses Build or picks a Library app without an account becomes a guest on the spot: an address of
their own under guest.emwaver.ai, carried in the lab's usual session cookie, with the Free plan's one-time allowance.
They build, chat and flash like anyone signed in; they cannot subscribe until they sign in. Signing in later moves the
guest's apps into the real account, and what the guest used counts against that account's free allowance, so clearing
cookies does not buy a second one there. New guests are capped per network and per day (billing.json `guest_per_ip`,
`guest_per_day`), so free builds cannot be farmed by clearing cookies either.

$LAB_STATE/guests.jsonl holds one line per guest made: {ts, email, net} where net is a keyed hash of the address,
never the address itself."""

import hashlib
import hmac
import json
import os
import secrets
import shutil
import threading
import time

DOMAIN = "guest.emwaver.ai"
PER_IP, PER_DAY = 3, 60  # defaults; billing.json guest_per_ip / guest_per_day override


def is_guest(email):
    return bool(email) and email.endswith("@" + DOMAIN)


class Guests:
    def __init__(self, state, key):
        self.path, self.key, self.lock = os.path.join(state, "guests.jsonl"), key, threading.Lock()

    def _net(self, headers):
        ip = (headers.get("CF-Connecting-IP") or headers.get("X-Forwarded-For") or "").split(",")[0].strip()
        return hmac.new(self.key, ip.encode(), hashlib.sha256).hexdigest()[:16] if ip else ""

    def _today(self):
        since, out = time.time() - 86400, []
        try:
            with open(self.path, encoding="utf-8") as f:
                for line in f:
                    try:
                        d = json.loads(line)
                    except ValueError:
                        continue
                    if d.get("ts", 0) >= since:
                        out.append(d)
        except OSError:
            pass
        return out

    def new(self, headers, per_ip=PER_IP, per_day=PER_DAY):
        """A fresh guest address, or None when this network or today is at its cap."""
        net = self._net(headers)
        with self.lock:
            day = self._today()
            if len(day) >= per_day or (net and sum(1 for d in day if d.get("net") == net) >= per_ip):
                return None
            email = f"guest-{secrets.token_hex(6)}@{DOMAIN}"
            with open(self.path, "a", encoding="utf-8") as f:
                f.write(json.dumps({"ts": int(time.time()), "email": email, "net": net}) + "\n")
        return email


def merge(lab, guest, real):
    """Move a guest's apps into the account they just signed in to, and carry what they used into its free allowance.
    Returns the names the apps got there."""
    if not is_guest(guest) or is_guest(real) or guest == real:
        return []
    src, moved = lab.apps(guest), []
    for name in sorted(os.listdir(src)):
        folder = os.path.join(src, name)
        if not os.path.isdir(folder) or name.startswith("."):
            continue
        to = lab.free_name(real, name)
        try:
            shutil.move(folder, os.path.join(lab.apps(real), to))
            moved.append(to)
        except OSError:
            continue
    bill = lab.billing
    used = bill.lifetime(guest)
    msgs = bill.trial_used(guest)
    if used > 0 or msgs > 0:  # person.json `carried`/`carried_messages`: counts in the free trial, never in a paid plan
        with bill.lock:
            p = bill.read(real, "person.json")
            carried = dict(p.get("carried") or {})
            carried_msgs = dict(p.get("carried_messages") or {})
            if used > 0:
                carried[lab.who(guest)] = round(used, 4)
            if msgs > 0:
                carried_msgs[lab.who(guest)] = int(msgs)
            bill.write(real, "person.json", {**p, "carried": carried, "carried_messages": carried_msgs})
    person = bill.read(guest, "person.json")
    bill.write(guest, "person.json", {**person, "merged_into": real, "merged": int(time.time())})
    return moved
