"""EMWaver Lab: one agent on the kernel that builds web UIs and firmware, reaching hardware only through the
browser. Run by run.sh inside bubblewrap. Everything from the environment:

  LAB_STATE   where the lab keeps everything (the agent's folder is $LAB_STATE/app)   default ~/.continualmi/lab
  LAB_PORT    the shell's port on 127.0.0.1; the agent's app backend gets LAB_PORT+1    default 3470
  LAB_URL     the public address                                                       default https://lab.emwaver.ai
"""

import os
import shutil
import sys

LAB = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [os.path.join(LAB, "agent-core"), os.path.join(LAB, "agent-core", "kernel"), LAB]
os.environ.setdefault("AGENT_CORE_LANG", "en")
os.environ.setdefault("AGENT_CORE_MODEL", "claude-sonnet-5-5")
os.environ.setdefault("AGENT_CORE_LOGO", os.path.join(os.path.dirname(LAB), "web", "public", "app-icon.png"))  # the EMWaver mark


def main():
    from kernel.knowledge import load
    from shell.server import PACK, SEED, Runtime
    import labshell

    state = os.path.realpath(os.path.expanduser(os.environ.get("LAB_STATE", "~/.continualmi/lab")))
    port = int(os.environ.get("LAB_PORT", "3470"))
    folder = os.path.join(state, "app")
    if not os.path.isfile(os.path.join(folder, "AGENTS.md")):  # first start: agent-core's seed app, the lab's AGENTS.md
        shutil.copytree(SEED, folder, dirs_exist_ok=True)
        shutil.copy2(os.path.join(LAB, "seed", "AGENTS.md"), os.path.join(folder, "AGENTS.md"))
    if not os.path.isdir(os.path.join(folder, "fw")):  # the first target, as a template
        shutil.copytree(os.path.join(LAB, "seed", "fw"), os.path.join(folder, "fw"))
    runtime = Runtime(folder, "EMWaver Lab", None, port, port + 1, pack=labshell.pack(load(PACK)), state=state, host="0.0.0.0",
                      public_url=os.environ.get("LAB_URL", "https://lab.emwaver.ai"))
    runtime.shell = labshell.Lab(runtime)
    runtime.identity = runtime.shell.identity
    runtime.serve()


if __name__ == "__main__":
    main()
