#!/usr/bin/env python3
"""
Rent one GPU on vast.ai for the Blender render, and give it back. Plain REST, no vastai CLI.

  python3 scripts/media/blender/vast.py offers                 # cheapest fitting RTX 4090 / 5090 / 3090 offers
  python3 scripts/media/blender/vast.py create <offer_id>      # rent it (ssh, CUDA image), prints instance id
  python3 scripts/media/blender/vast.py show                   # my instances: id, state, ssh host/port, $/h
  python3 scripts/media/blender/vast.py destroy <instance_id>  # give it back (stops billing)

Key: VAST_API_KEY in ~/.config/emwaver/vast.env. SSH key: ~/.ssh/id_ed25519_vast (registered on first create).
"""
import json, os, sys, subprocess, pathlib
import requests

API = "https://console.vast.ai/api/v0"
ENV = pathlib.Path.home() / ".config/continualmi/vast/vast.env"
SSHKEY = pathlib.Path.home() / ".ssh/id_ed25519_vast"
IMAGE = "nvidia/cuda:12.4.1-runtime-ubuntu22.04"


def key():
    for line in ENV.read_text().splitlines():
        if line.strip().startswith("VAST_API_KEY="):
            return line.split("=", 1)[1].strip().strip('"').strip("'")
    raise SystemExit(f"no VAST_API_KEY in {ENV}")


def call(method, path, **kw):
    r = requests.request(method, API + path, headers={"Authorization": f"Bearer {key()}"}, timeout=60, **kw)
    if r.status_code >= 400:
        raise SystemExit(f"{method} {path}: {r.status_code} {r.text[:400]}")
    return r.json() if r.text else {}


def offers():
    out = []
    for gpu in ("RTX 4090", "RTX 5090", "RTX 3090"):
        q = {"gpu_name": {"eq": gpu}, "num_gpus": {"eq": 1}, "rentable": {"eq": True}, "verified": {"eq": True},
             "reliability2": {"gte": 0.98}, "inet_down": {"gte": 300}, "disk_space": {"gte": 40},
             "cuda_max_good": {"gte": 12.4}, "order": [["dph_total", "asc"]], "type": "on-demand", "limit": 5}
        res = call("GET", "/bundles/", params={"q": json.dumps(q)})
        out += res.get("offers", [])
    for o in sorted(out, key=lambda o: o["dph_total"])[:10]:
        print(f'{o["id"]:>10}  {o["gpu_name"]:<9} ${o["dph_total"]:.3f}/h  rel {o.get("reliability2", 0):.3f}  '
              f'down {o.get("inet_down", 0):.0f} Mb/s  {o.get("geolocation", "")}')


def ensure_ssh_key():
    if not SSHKEY.exists():
        subprocess.run(["ssh-keygen", "-t", "ed25519", "-N", "", "-C", "emwaver-render", "-f", str(SSHKEY)], check=True)
    pub = SSHKEY.with_suffix(".pub").read_text().strip()
    have = call("GET", "/ssh/")
    keys = have if isinstance(have, list) else have.get("ssh_keys", [])
    if not any(pub.split()[1] in (k.get("public_key") or k.get("ssh_key") or "") for k in keys):
        call("POST", "/ssh/", json={"ssh_key": pub})
        print("registered ssh key")
    return pub


def create(offer):
    ensure_ssh_key()
    body = {"client_id": "me", "image": IMAGE, "disk": 40, "runtype": "ssh_direct ssh_proxy",
            "env": {"NVIDIA_DRIVER_CAPABILITIES": "all"}, "label": "emwaver-blender"}
    print(json.dumps(call("PUT", f"/asks/{offer}/", json=body)))


def show():
    for i in call("GET", "/instances/", params={"owner": "me"}).get("instances", []):
        print(f'{i["id"]}  {i.get("actual_status")}  {i.get("gpu_name")}  ssh -p {i.get("ssh_port")} root@{i.get("ssh_host")}  '
              f'direct {i.get("public_ipaddr")}:{(i.get("ports") or {}).get("22/tcp", [{}])[0].get("HostPort") if i.get("ports") else "-"}  '
              f'${i.get("dph_total", 0):.3f}/h  {i.get("label")}')


def destroy(iid):
    print(json.dumps(call("DELETE", f"/instances/{iid}/")))


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    if cmd == "offers":
        offers()
    elif cmd == "create":
        create(sys.argv[2])
    elif cmd == "show":
        show()
    elif cmd == "destroy":
        destroy(sys.argv[2])
    else:
        print(__doc__)
