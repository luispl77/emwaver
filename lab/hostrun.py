"""run.sh's last step (inside its pasta + bwrap sandbox): the kernel's boards host, which boots the Lab as its OS.

- KERNEL_HOST_KEY: $LAB_STATE/host.key (made once, 600); the Lab (the OS, started by the host with the host's env) uses
  it to call /v1/… on 127.0.0.1:$LAB_PORT. The host listens on 0.0.0.0 (pasta forwards the port in) and refuses /v1
  without the key.
- OpenRouter ($LAB_STATE/models.json `openrouter_key`) is the host's sole model provider: OPENROUTER_API_KEY powers
  Muse Ember 1.1 (`openrouter/meta/muse-ember-1.1`), Polis decisions, and web_search (OpenRouter Responses API).
  Changing the key on the console restarts the host (the Lab sends SIGTERM; systemd's Restart=always brings it back).
- Polis runs open on the host (`KERNEL_SHELL_POLIS_BASE=openrouter/meta/muse-ember-1.1`, `EFFORT=high`, `OPEN=1`,
  `KERNEL_MONITOR_TEACH=1`), so agents on `polis` run Muse Ember 1.1 with deployment lessons enabled.
- KERNEL_OS_BOOT=1 with KERNEL_SHELL_WORK=$LAB_STATE/os (writable: the host keeps the OS's log in private/server.log),
  whose shell.json, written here, serves lab/main.py on the host's socket.
"""
import json
import os
import secrets
import sys

LAB = os.path.dirname(os.path.abspath(__file__))
KERNEL_DIR = os.environ.get("KERNEL_DIR") or os.path.join(LAB, "kernel")
state = os.environ["LAB_STATE"]
key_path = os.path.join(state, "host.key")
if not os.path.isfile(key_path):
    with open(os.open(key_path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w") as f:
        f.write(secrets.token_urlsafe(32))
env = dict(os.environ)
env["KERNEL_HOST_KEY"] = open(key_path).read().strip()
try:
    with open(os.path.join(state, "models.json")) as f:
        models = json.load(f)
except (OSError, ValueError):
    models = {}
# Drop any inherited Claude/Anthropic credentials: EMWaver runs strictly on OpenRouter.
env.pop("ANTHROPIC_API_KEY", None)
if models.get("openrouter_key"):
    env["OPENROUTER_API_KEY"] = models["openrouter_key"]
    env["RESPONSES_URL"] = "https://openrouter.ai/api/v1/responses"
    env["RESPONSES_API_KEY"] = models["openrouter_key"]
# OpenRouter app attribution + kernel site USER_AGENT (X-Title: EMWaver)
env["KERNEL_SITE"] = os.path.join(LAB, "site_cfg.py")
env["OPENROUTER_REFERER"], env["OPENROUTER_TITLE"] = "https://emwaver.ai", "EMWaver"
# Model menu + Polis on OpenRouter Muse Ember 1.1
env["KERNEL_MODELS"] = "openrouter/meta/muse-ember-1.1,openrouter/deepseek/deepseek-v4.1-flash-1017"
env["KERNEL_SHELL_POLIS_BASE"] = "openrouter/meta/muse-ember-1.1"
env["KERNEL_SHELL_POLIS_EFFORT"] = "high"
env["KERNEL_SHELL_POLIS_OPEN"] = "1"
env["KERNEL_MONITOR_TEACH"] = "1"

osdir = os.path.join(state, "os")
os.makedirs(os.path.join(osdir, "private"), exist_ok=True)
with open(os.path.join(osdir, "shell.json"), "w") as f:
    json.dump({"serve": ["{python}", os.path.join(LAB, "main.py"), "--socket", "{socket}"]}, f)
env.update({"KERNEL_OS_BOOT": "1", "KERNEL_SHELL_WORK": osdir, "KERNEL_OS_PYTHON": sys.executable, "HOST": "0.0.0.0",
            "LAB_KERNEL_STATE": os.path.join(state, "kernel"),
            "PYTHONPATH": os.path.join(KERNEL_DIR, "kernel")})
os.makedirs(env["LAB_KERNEL_STATE"], exist_ok=True)
os.execve(sys.executable, [sys.executable, "-m", "kernel", env["LAB_KERNEL_STATE"], "--host", os.environ.get("LAB_PORT", "3470")], env)
