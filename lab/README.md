# lab/ — EMWaver Lab

A development bench, not a product surface. One agent on the kernel builds firmware for microcontrollers
and the web pages that drive them. The boards stay plugged into the browser's computer, and the page
reaches them over WebUSB and Web Serial. Spec and decisions: `docs/lab.md`.

| Path | What |
|---|---|
| `main.py` | entry: the agent-core `Runtime`, with the lab's pack and the `Lab` shell |
| `labshell.py` | the shell: gate identity, `fw_build`, the `device_*` tools, the `/lab/*` routes |
| `page/bridge.js` | the device bridge, on every page: the agent's requests over WebUSB (STM32 DfuSe) and Web Serial, plus the Devices dock |
| `knowledge/` | the lab's prompt and its `firmware` skill, over agent-core's app-building pack |
| `seed/` | the first AGENTS.md and the `fw/blackpill/target.json` template |
| `bin/arm-none-eabi-gcc` | points the box's unpacked ARM GCC at its newlib |
| `run.sh` | the sandbox: pasta (own network, no host loopback) + bwrap (read-only system, this repo at `/src/emwaver`) |
| `deploy/emwaver-lab.service` | the systemd user unit on the dev box |
| `agent-core/` | submodule: agent-core's runtime, password shell and app building, with the kernel inside it |

**State** lives in `~/.continualmi/lab`: the agent's folder `app/`, `kernel.db`, its logins and the web stack.
The unit runs straight from this working tree, so a commit here goes live at the next
`systemctl --user restart emwaver-lab`.

**Local check**, which needs no gate:
`curl -H 'X-Watch-Email: luis@continualmi.com' http://127.0.0.1:3470/api/me`
