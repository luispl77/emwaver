#!/bin/sh
# EMWaver Lab, sandboxed. The shell and everything the agent runs (bash, its app's backend, its attaches,
# firmware builds) share one sandbox, so there is nothing to wrap per tool:
#   pasta   its own network namespace: the internet yes, this machine's loopback no (-T/-U none, --no-map-gw:
#           the kernel Watch and every other local service trust loopback), and $LAB_PORT forwarded in for the gate.
#   bwrap   its own view of the disk: /usr and /etc read-only, this repo read-only at /src/emwaver, the ARM
#           toolchain and arduino-cli read-only (arduino-cli's cores and libraries are in $LAB_STATE/arduino), $LAB_STATE writable, no /home otherwise. One exception: lab/templates is
#           writable, so a saved template lands in this working tree, where it is committed like any change.
# Logins (Claude, ChatGPT) live in $LAB_STATE, inside the sandbox, by decision (Luís, #emwaver-queue 15567).
set -eu
REPO=$(cd "$(dirname "$0")/.." && pwd)
STATE=${LAB_STATE:-$HOME/.continualmi/lab}
PORT=${LAB_PORT:-3470}
ARM=${LAB_ARM:-$HOME/.local/arm-gcc/root}
ARDUINO=${LAB_ARDUINO:-$HOME/.local/arduino}  # arduino-cli; its cores (AVR, ESP32) and libraries live in $STATE/arduino
mkdir -p "$STATE/home"
printf 'nameserver 169.254.0.53\n' > "$STATE/resolv.conf"
exec pasta --config-net --no-map-gw -T none -U none --dns-forward 169.254.0.53 -t "127.0.0.1/$PORT" -u none -q -f -- \
  bwrap --ro-bind /usr /usr --symlink usr/bin /bin --symlink usr/lib /lib --symlink usr/lib64 /lib64 --symlink usr/sbin /sbin \
    --ro-bind /etc /etc --tmpfs /run --dir /run/systemd/resolve --ro-bind "$STATE/resolv.conf" /run/systemd/resolve/stub-resolv.conf \
    --proc /proc --dev /dev --tmpfs /tmp \
    --ro-bind "$REPO" /src/emwaver --bind "$REPO/lab/templates" /src/emwaver/lab/templates --ro-bind "$ARM" "$ARM" --ro-bind "$ARDUINO" "$ARDUINO" --bind "$STATE" "$STATE" \
    --unshare-pid --unshare-ipc --unshare-uts --hostname lab --die-with-parent --chdir "$STATE" \
    --clearenv --setenv HOME "$STATE/home" --setenv LANG C.UTF-8 --setenv LAB_STATE "$STATE" --setenv LAB_PORT "$PORT" \
    --setenv LAB_URL "${LAB_URL:-https://emwaver.ai}" --setenv LAB_ARM "$ARM/usr" --setenv LAB_ARDUINO "$ARDUINO" \
    --setenv ARDUINO_DIRECTORIES_DATA "$STATE/arduino/data" --setenv ARDUINO_DIRECTORIES_USER "$STATE/arduino/user" \
    --setenv ARDUINO_DIRECTORIES_DOWNLOADS "$STATE/arduino/downloads" \
    --setenv ARDUINO_BOARD_MANAGER_ADDITIONAL_URLS https://espressif.github.io/arduino-esp32/package_esp32_index.json,https://arduino.esp8266.com/stable/package_esp8266com_index.json \
    --setenv PATH "/src/emwaver/lab/bin:$ARM/usr/bin:$ARDUINO/bin:/usr/local/bin:/usr/bin:/bin" \
    --setenv PYTHONDONTWRITEBYTECODE 1 --setenv LAB_ACCESS_AUD "${LAB_ACCESS_AUD:-}" --setenv LAB_PEOPLE "${LAB_PEOPLE:-luis@continualmi.com,maarnotto@gmail.com,emwavers@gmail.com}" \
    -- python3 /src/emwaver/lab/hostrun.py
