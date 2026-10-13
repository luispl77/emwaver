# lab/ — EMWaver Lab

A development bench, not a product surface. One agent builds firmware for microcontrollers and the web
pages that drive them. The boards stay plugged into the browser's computer, and the pages the agent builds
reach them over WebUSB, Web Serial and Web Bluetooth. Spec and decisions: `docs/lab.md`.

**The minimal layer (Luís, 2026-10-13, 15618–15620).** The kernel provides the harness and the boards, and
agent-core provides the shell and the boards UI. The lab adds only three things: who may sign in, a sandbox
with the toolchains, and what the agent is told. Flashing, serial consoles and device protocols are code the
agent writes in its own app, never code in the kernel, agent-core or here.

| Path | What |
|---|---|
| `main.py` | entry: the agent-core `Runtime`, with the lab's pack and the `Lab` shell |
| `labshell.py` | sign-in from Cloudflare Access (the JWT verified) over agent-core's password shell; nothing else |
| `knowledge/` | the lab's prompt and its `firmware` skill (toolchain, DfuSe, Black Pill), over agent-core's app-building pack |
| `seed/AGENTS.md` | the agent's first AGENTS.md: the bench, the Black Pill and its wiring |
| `bin/arm-none-eabi-gcc` | points the box's unpacked ARM GCC at its newlib |
| `run.sh` | the sandbox: pasta (own network, no host loopback) + bwrap (read-only system, this repo at `/src/emwaver`) |
| `deploy/emwaver-lab.service` | the systemd user unit on the dev box |
| `agent-core/` | submodule: agent-core's runtime, password shell and app building, with the kernel inside it |

**State** lives in `~/.continualmi/lab`: the agent's folder `app/`, `kernel.db`, its logins and the web stack.
The unit runs straight from this working tree, so a commit here goes live at the next
`systemctl --user restart emwaver-lab`.

**Local check**, which needs no gate:
`curl -H 'X-Watch-Email: luis@continualmi.com' http://127.0.0.1:3470/api/me`
