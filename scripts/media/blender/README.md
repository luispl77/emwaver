# EMWaver Blender film (Luís 28313, 2026-10-29)

A 24 s rendered film for emwaver.ai: a Black Pill is plugged into a laptop running the Lab, "Blink the LED…" is typed,
EMWaver builds and flashes it, the Blink app appears, and the slider speeds up the board's real LED. No camera footage
and no assets: everything is built in code.

- `config.json`: the one timeline and the copy. `screen.html` and `scene.py` both read it, so the LED on the board and the LED in the app match frame for frame (`blink.rule`).
- `screen.html` + `screen.mjs`: the laptop screen as a seek(t) page. `node scripts/media/blender/screen.mjs frames` writes `.vidwork/blender/screen/00001.jpg`… (1920x1200, 720 frames, about 1 min). `stills t…` and `leds` are there for checks.
- `scene.py`: Blender 4.5 LTS headless. It builds the laptop (the screen is an image-sequence texture), the Black Pill, the USB-C cable and plug-in, the lights, and a camera eased between shot keys (16x9 and 9x16 keys).
  `blender -b -P scene.py -- --screen DIR --out DIR [--aspect 9x16] [--still s…] [--samples 96] [--pct 50]`
- `vast.py`: rents and returns the GPU (`offers` / `create <offer>` / `show` / `destroy <id>`), using the key in `~/.config/continualmi/vast/vast.env` and the ssh key `~/.ssh/id_ed25519_vast`. `box-setup.sh` installs Blender on the box. `encode.sh <aspect>` runs there and makes the master mp4 (crf 16), the web mp4 (2/3 size, crf 26) and a poster.
- `publish.sh <prefix>`: uploads the web cuts and posters to media.emwaver.ai/lab/<prefix>/. Use a new prefix for every cut.

The run on 2026-10-29 used an RTX 4090 at $0.43/h. It takes about 1.5 s a frame at 96 samples, so both aspects take about 40 min. The cut is in `blender1/`.
Remember: Blender can't see this box, so Blender work only happens on the rented machine. Never `pkill -f blender` over ssh, because it kills your own ssh command.

## RFID film (Luís 29673, 2026-10-30)

34 s: ask how to wire an RC522 → the wiring table → seven Dupont wires go in on the breadboard as their rows tick → plug in → firmware, flash, wiring check → read card 83173580 → clone it onto the blank → "Cloned ✓".
`rfid.json` is the timeline and copy. The screen is made with `screen.mjs frames --config rfid.json --page screen-rfid.html`; the textures with `python3 tex_rfid.py`; the 3D with `scene_rfid.py --tex DIR` (it execs `rfid_bench.py`); the encode with `encode.sh <aspect> 33.4 emwaver-rfid 31`.
The cut is on R2 at `lab/blender-rfid1/` (masters, web cuts and posters). Blink's masters are in `lab/blender1/` too.

## Tesla charge-port film (Luís, 2026-11-08)

24 s at dusk: a white EV's rear-left quarter (no logos) → the left hand plugs the EMWaver board into the phone's USB-C ("EMWaver connected · 433.92 MHz") → the thumb taps "Open charge port", "Sending…" with the meter and a ripple from the board's antenna → the port door swings open and its ring glows blue-white, "Sent ✓" → an over-the-shoulder end beat.
- `tesla.json`: the timeline and copy. `screen-tesla.html` is the phone screen (390x830 CSS): `screen.mjs frames --config tesla.json --page screen-tesla.html` → `.vidwork/blender-tesla/screen/`.
- `tex_tesla.py`: the board's outline and parts from the EasyEDA source → `board.json` and the colour/metal textures (SVG rasterised by `rasterise.mjs`, so it runs here, not in Blender).
- `rig_tesla.py`: pure-Python geometry shared with the local previews: the lofted car, the phone's placement, the board's plug-in path, the metaball hands (simple IK), and the camera shots for both aspects.
- `scene_tesla.py --screen DIR --tex DIR --out DIR [--aspect 9x16] [--still s…]`: renders frame by frame (the state is set in Python, no keyframes), skips frames already on disk, so a run that dies just restarts.
- The encode is `encode.sh <aspect> 23.4 emwaver-tesla 20`; publish with `publish.sh blender-tesla1 emwaver-tesla <dir>`.
The 2026-11-08 run used an RTX 4090 at $0.43/h. It took 1.7 s a frame at 96 samples, so both aspects took about 41 min. The cut is in `lab/blender-tesla1/`.
