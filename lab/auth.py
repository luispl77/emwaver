"""Sign-in with Firebase, like Monte Lua (Luís 28766/28775): /signin offers Continue with Google (the Firebase popup,
project continualmi, where emwaver.ai is an authorized domain); the page posts the Google ID token to
/api/auth/firebase, which checks it with Google (Identity Toolkit accounts:lookup) and sets the lab's own session
cookie: email, name and picture, signed with an HMAC key kept in $LAB_STATE/session.key, for SESSION_DAYS.

Cloudflare Access's email code (/login) still works beside it, for the console and as the email fallback."""

import base64
import hashlib
import hmac
import json
import os
import re
import time
import urllib.error
import urllib.request

COOKIE = "emw_id"
SESSION_DAYS = 30
# The continualmi Firebase project's web config: public by design (it ships in every Monte Lua page).
FIREBASE = {
    "apiKey": os.environ.get("LAB_FIREBASE_API_KEY", "AIzaSyCbilcl_yK0Qic5XkolZEM8nre3V2xpF_U"),
    "authDomain": os.environ.get("LAB_FIREBASE_AUTH_DOMAIN", "continualmi.firebaseapp.com"),
    "projectId": os.environ.get("LAB_FIREBASE_PROJECT_ID", "continualmi"),
    "appId": os.environ.get("LAB_FIREBASE_APP_ID", "1:986567749871:web:143ef1caa3837814ff6b1a"),
}


def b64(data):
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def unb64(text):
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


class Sessions:
    def __init__(self, state):
        path = os.path.join(state, "session.key")
        if not os.path.isfile(path):
            with open(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "wb") as f:
                f.write(os.urandom(32))
        with open(path, "rb") as f:
            self.key = f.read()

    def mint(self, email, name="", picture=""):
        body = b64(json.dumps({"e": email, "n": name, "p": picture, "x": int(time.time()) + SESSION_DAYS * 86400},
                              separators=(",", ":")).encode())
        return body + "." + b64(hmac.new(self.key, body.encode(), hashlib.sha256).digest())

    def read(self, token):
        """{"email", "name", "picture"} for a valid, unexpired token, else None."""
        body, _, sig = (token or "").partition(".")
        if not body or not sig or not hmac.compare_digest(sig, b64(hmac.new(self.key, body.encode(), hashlib.sha256).digest())):
            return None
        try:
            d = json.loads(unb64(body))
        except ValueError:
            return None
        if d.get("x", 0) < time.time() or not d.get("e"):
            return None
        return {"email": d["e"], "name": d.get("n") or "", "picture": d.get("p") or ""}

    def from_headers(self, headers):
        m = re.search(rf"(?:^|;\s*){COOKIE}=([^;\s]+)", headers.get("Cookie") or "")
        return self.read(m[1]) if m else None

    def cookie(self, token):
        return f"{COOKIE}={token}; Path=/; Max-Age={SESSION_DAYS * 86400}; HttpOnly; Secure; SameSite=Lax"

    @staticmethod
    def clear():
        return f"{COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax"


def verify_firebase(id_token):
    """The Google account behind a Firebase ID token, checked by Google: {"email", "name", "picture"} or None.
    Only a verified email counts."""
    if not id_token or len(id_token) > 8192:
        return None
    req = urllib.request.Request(
        "https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=" + FIREBASE["apiKey"],
        data=json.dumps({"idToken": id_token}).encode(),
        headers={"Content-Type": "application/json", "Referer": "https://emwaver.ai/"})
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            users = json.load(r).get("users") or []
    except (urllib.error.URLError, TimeoutError, ValueError):
        return None
    u = users[0] if users else {}
    email = (u.get("email") or "").strip().lower()
    if not email or not u.get("emailVerified"):
        return None
    return {"email": email, "name": (u.get("displayName") or "").strip()[:80], "picture": (u.get("photoUrl") or "")[:500]}
