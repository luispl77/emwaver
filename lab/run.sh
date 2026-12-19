#!/bin/sh
# EMWaver Lab, sandboxed. The shell and everything the agent runs (bash, its app's backend, its attaches,
# firmware builds) share one sandbox, so there is nothing to wrap per tool:
#   pasta   its own network namespace: the internet yes, this machine's loopback no (-T/-U none, --no-map-gw),
#           and $LAB_PORT forwarded in for the reverse proxy.
#   bwrap   its own view of the disk: /usr and /etc read-only, this repo read-only at /src/emwaver, the private
#           agent runtime ($KERNEL_DIR) read-only at /src/kernel, the ARM toolchain and arduino-cli read-only,
#           $LAB_STATE writable, no /home otherwise. One exception: lab/templates is writable, so a saved
#           template lands in this working tree.
# Model keys ($LAB_STATE/models.json: OpenRouter) live in $LAB_STATE, inside the sandbox.
set -eu
REPO=$(cd "$(dirname "$0")/.." && pwd)
KERNEL=${KERNEL_DIR:-$REPO/lab/kernel}
STATE=${LAB_STATE:-$HOME/.continualmi/lab}
PORT=${LAB_PORT:-3470}
ARM=${LAB_ARM:-$HOME/.local/arm-gcc/root}
ARDUINO=${LAB_ARDUINO:-$HOME/.local/arduino}
if [ ! -d "$KERNEL/kernel" ]; then
  echo "error: agent runtime not found at KERNEL_DIR=$KERNEL" >&2
  exit 1
fi
mkdir -p "$STATE/home"
printf 'nameserver 169.254.0.53\n' > "$STATE/resolv.conf"
exec pasta --config-net --no-map-gw -T none -U none --dns-forward 169.254.0.53 -t "127.0.0.1/$PORT" -u none -q -f -- \
  bwrap --ro-bind /usr /usr --symlink usr/bin /bin --symlink usr/lib /lib --symlink usr/lib64 /lib64 --symlink usr/sbin /sbin \
    --ro-bind /etc /etc --tmpfs /run --dir /run/systemd/resolve --ro-bind "$STATE/resolv.conf" /run/systemd/resolve/stub-resolv.conf \
    --proc /proc --dev /dev --tmpfs /tmp \
    --ro-bind "$REPO" /src/emwaver --ro-bind "$KERNEL" /src/kernel --bind "$REPO/lab/templates" /src/emwaver/lab/templates \
    --ro-bind "$ARM" "$ARM" --ro-bind "$ARDUINO" "$ARDUINO" --bind "$STATE" "$STATE" \
    --unshare-pid --unshare-ipc --unshare-uts --hostname lab --die-with-parent --chdir "$STATE" \
    --clearenv --setenv HOME "$STATE/home" --setenv LANG C.UTF-8 --setenv LAB_STATE "$STATE" --setenv LAB_PORT "$PORT" \
    --setenv KERNEL_DIR /src/kernel \
    --setenv LAB_URL "${LAB_URL:-https://emwaver.ai}" --setenv LAB_ARM "$ARM/usr" --setenv LAB_ARDUINO "$ARDUINO" \
    --setenv ARDUINO_DIRECTORIES_DATA "$STATE/arduino/data" --setenv ARDUINO_DIRECTORIES_USER "$STATE/arduino/user" \
    --setenv ARDUINO_DIRECTORIES_DOWNLOADS "$STATE/arduino/downloads" \
    --setenv ARDUINO_BOARD_MANAGER_ADDITIONAL_URLS https://espressif.github.io/arduino-esp32/package_esp32_index.json,https://arduino.esp8266.com/stable/package_esp8266com_index.json \
    --setenv PATH "/src/emwaver/lab/bin:$ARM/usr/bin:$ARDUINO/bin:/usr/local/bin:/usr/bin:/bin" \
    --setenv PYTHONDONTWRITEBYTECODE 1 --setenv LAB_ACCESS_TEAM "${LAB_ACCESS_TEAM:-}" --setenv LAB_ACCESS_AUD "${LAB_ACCESS_AUD:-}" \
    --setenv LAB_ADMINS "${LAB_ADMINS:-${LAB_PEOPLE:-}}" \
    -- python3 /src/emwaver/lab/hostrun.py
