#!/bin/sh
# Every command an app's agent runs (its bash, its attaches, its subagents' bash) goes through this. main.py hands it to
# the kernel as the session's launcher, [jail.sh, -c], so this script receives `-c <command>` and only PATH and the
# session's env (EMW_*, LAB_*). It runs the command in a box of its own, inside the lab's sandbox (run.sh):
#   - one person's apps folder writable, their agent home (/me) and their home; nothing else of $LAB_STATE: not the other
#     people, not the model logins (claude.json) and not billing.json.
#   - its own pid namespace, so /proc does not show the lab's process or its environment.
#   - the toolchains read-only. Admins also get the EMWaver repository at /src/emwaver and the shared arduino-cli
#     folder writable; subscribers get only the templates, and their own arduino-cli libraries in their home.
# The box is chosen by EMW_APP, EMW_HOME and EMW_ROLE, which main.py puts in the session's environment.
set -eu
[ "${1:-}" = "-c" ] && [ $# -eq 2 ] || { echo "jail: expected -c <command>" >&2; exit 2; }
CMD=$2
APP=${EMW_APP:?} HOMEDIR=${EMW_HOME:?} ROLE=${EMW_ROLE:-subscriber}
ME=${EMW_ME:-$APP}  # the agent's home (memory/, AGENTS.md): one entity per person, its apps under $APP (Luis 29699)
ARM=${LAB_ARM%/usr} ARDUINO=${LAB_ARDUINO:?} STATE=${LAB_STATE:?}
mkdir -p "$HOMEDIR" "$ME"
if [ "$ROLE" = admin ]; then
  SRC="--ro-bind /src/emwaver /src/emwaver"
  ARD="--bind $STATE/arduino $STATE/arduino"
  AUSER=$STATE/arduino/user ADL=$STATE/arduino/downloads
else
  SRC="--ro-bind /src/emwaver/lab/templates /src/emwaver/lab/templates --ro-bind /src/emwaver/lab/bin /src/emwaver/lab/bin"
  ARD="--ro-bind $STATE/arduino/data $STATE/arduino/data"
  AUSER=$HOMEDIR/Arduino ADL=$HOMEDIR/.arduino-downloads
fi
# shellcheck disable=SC2086 # SRC and ARD are word lists; none of their paths has a space
exec bwrap --ro-bind /usr /usr --symlink usr/bin /bin --symlink usr/lib /lib --symlink usr/lib64 /lib64 --symlink usr/sbin /sbin \
  --ro-bind /etc /etc --ro-bind /run/systemd/resolve /run/systemd/resolve --proc /proc --dev /dev --tmpfs /tmp \
  --ro-bind "$ARM" "$ARM" --ro-bind "$ARDUINO" "$ARDUINO" $SRC $ARD \
  --bind "$HOMEDIR" "$HOMEDIR" --bind "$APP" "$APP" --bind "$ME" "$ME" --symlink "$ME" /me \
  --unshare-pid --unshare-ipc --unshare-uts --hostname app --die-with-parent --chdir "$APP" \
  --clearenv --setenv HOME "$HOMEDIR" --setenv LANG C.UTF-8 --setenv TERM dumb --setenv LAB_URL "${LAB_URL:-}" \
  --setenv LAB_ARM "$LAB_ARM" --setenv PYTHONDONTWRITEBYTECODE 1 \
  --setenv ARDUINO_DIRECTORIES_DATA "$STATE/arduino/data" --setenv ARDUINO_DIRECTORIES_USER "$AUSER" \
  --setenv ARDUINO_DIRECTORIES_DOWNLOADS "$ADL" \
  --setenv ARDUINO_BOARD_MANAGER_ADDITIONAL_URLS https://espressif.github.io/arduino-esp32/package_esp32_index.json,https://arduino.esp8266.com/stable/package_esp8266com_index.json \
  --setenv PATH "/src/emwaver/lab/bin:$ARM/usr/bin:$ARDUINO/bin:/usr/local/bin:/usr/bin:/bin" \
  -- bash -c "$CMD"
