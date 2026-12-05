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

### The EMWaver cut (Luís, 2026-12-05)

The same 34 s story, beats and camera with the EMWaver board (STM32F042, in its clear case) instead of the Black Pill. The RC522 stands in the half breadboard by its 8-pin header (row f, columns 13–20; the module lies over the front half and past the front edge, where the cards land); seven male-to-male jumpers go from row i to the board's 2x4 female GPIO header CN1; the board lies on the desk right of the breadboard, and a USB-C cable from the laptop plugs into its edge receptacle (USB2; the case has a cut-out there and a window over CN1).
Wiring (rfid_emw.json `wires`, `pin` = CN1 pin): SDA→3 PB6 (yellow), SCK→5 PA5 (green), MOSI→6 PA7 (blue), MISO→7 PA6 (purple), RST→8 PB7 (white), 3.3V→2 (red), GND→1 (black); IRQ open. CN1's pin 1 is from the pick-and-place pad (14.8, 32.6) mm: odd pins on the row toward the USB end, pins 1/2 the column toward the antenna tab's side.
- `rfid_emw.json`: the timeline (rfid.json's) and the copy: the board named "EMWaver", Home's current lead, "Connect your EMWaver", "Works with the EMWaver board". `screen-rfid.html` takes these optional keys (`lead`, `connect`, `dfuLink`, `works`, `appStatus`, a wire's `board`); without them (rfid.json) it draws the old film unchanged.
- `tex_rfid_emw.py [OUT]`: the bench textures (a real half-size breadboard layout, the RC522, the cards) and runs `tex_link.py OUT` for the board → `.vidwork/blender-rfid-emw/tex/`.
- `scene_rfid_emw.py` (the laptop, cable, lights and camera of scene_rfid.py) execs `rfid_emw_bench.py` (breadboard, RC522, the EMWaver board built like scene_ir.py's Link with CN1's sockets placed from the Gerber, jumpers, cards). Frames on disk are skipped, so a dead run restarts.
- `.vidwork/blender-rfid-emw/dryrun.py`: a top and front view of the bench without Blender (jumper spans and heights, the reader, the case).
```
python3 scripts/media/blender/tex_rfid_emw.py
node scripts/media/blender/screen.mjs frames --config rfid_emw.json --page screen-rfid.html     # -> .vidwork/blender-rfid-emw/screen/
# on the box, in /opt/work/rfe: scene_rfid_emw.py rfid_emw_bench.py rfid_emw.json encode.sh; tex/ screen/
/opt/blender/blender -b -P scene_rfid_emw.py -- --screen screen --tex tex --out out --aspect 16x9 --samples 96 --pct 100
ln -sfn /opt/work/rfe/out /opt/work/out; bash encode.sh 16x9 33.4 emwaver-rfid-emw 31
```
On 2026-12-05 download.blender.org answered 403 to the rented box; `mirror.clarkson.edu/blender/release/` worked (`.vidwork/blender-rfid-emw/setup2.sh`).
The cut is on R2 at `lab/blender-rfid1/` (masters, web cuts and posters). Blink's masters are in `lab/blender1/` too.

## Tesla charge-port film (Luís, 2026-11-08)

24 s at dusk: a white EV's rear-left quarter (no logos) → the left hand plugs the EMWaver board into the phone's USB-C ("EMWaver connected · 433.92 MHz") → the thumb taps "Open charge port", "Sending…" with the meter and a ripple from the board's antenna → the port door swings open and its ring glows blue-white, "Sent ✓" → an over-the-shoulder end beat.
- `tesla.json`: the timeline and copy. `screen-tesla.html` is the phone screen (390x830 CSS): `screen.mjs frames --config tesla.json --page screen-tesla.html` → `.vidwork/blender-tesla/screen/`.
- `tex_tesla.py`: the board's outline and parts from the EasyEDA source → `board.json` and the colour/metal textures (SVG rasterised by `rasterise.mjs`, so it runs here, not in Blender).
- `rig_tesla.py`: pure-Python geometry shared with the local previews: the lofted car, the phone's placement, the board's plug-in path, the metaball hands (simple IK), and the camera shots for both aspects.
- `scene_tesla.py --screen DIR --tex DIR --out DIR [--aspect 9x16] [--still s…]`: renders frame by frame (the state is set in Python, no keyframes), skips frames already on disk, so a run that dies just restarts.
- The encode is `encode.sh <aspect> 23.4 emwaver-tesla 20`; publish with `publish.sh blender-tesla1 emwaver-tesla <dir>`.
The 2026-11-08 run used an RTX 4090 at $0.43/h. It took 1.7 s a frame at 96 samples, so both aspects took about 41 min. The cut is in `lab/blender-tesla1/`.

## Link film (Home, Luís 2026-12-05)

The IR film (`scene_ir.py`, `ir.json`: the remote's Power key learned, then the TV driven from the app) with the EMWaver (the Link board, in its clear case) instead of the old board. Its face plug goes into the phone's port, so the board stands on the phone's bottom edge, perpendicular to the screen, 43 mm out in front of the glass and 0.8 mm past the back. Same timeline, screen frames, app states and TV frames as the IR film. The device is called "EMWaver" (the app already says so, and no caption names it); "link" is only the file and switch name.
- `tex_link.py [OUT]`: the outline from the Gerber zip (36.0 x 49.2 mm with the antenna's tab), the top texture from `IMG_0164.webp` corrected by a homography (`board_color.png`, `board_metal.png`), `board.json` in the film's board frame, `link.json` in mm (parts, glow points, case), and `case.stl` (the 38.6 x 51.85 x 5.1 mm case, a copy). It also writes `.vidwork/blender-link/preview-parts.png` (the texture, a 5 mm grid, the part boxes).
- `link.json` is `ir.json` with `"device": "link"`, `work`, and the Save tap moved up and right (`fx`, `fy`) so the thumb clears the wider case. With it `scene_ir.py` checks that `--tex` holds the Link (`--device ism|link` overrides the config). `rig_ir.use_board` takes the plug's place and the case's plate from `board.json`. With `ir.json` and the old `tex` nothing changes.
- Check with no Blender: `python3 .vidwork/blender-link/dryrun_link.py` (where the plug and the board sit on the phone, the framing of every phone shot, how close the hands and remote come, for both boards).

```
python3 scripts/media/blender/tex_link.py                       # -> .vidwork/blender-link/tex/
# on the box, in /opt/work/link: scene_ir.py rig_ir.py link.json encode.sh; tex/ <- .vidwork/blender-link/tex/;
# screen/ tv/ states.json <- .vidwork/blender-ir/ (the IR film's, unchanged)
/opt/blender/blender -b -P scene_ir.py -- --config link.json --screen screen --tex tex --tv tv --states states.json \
  --out stills --aspect 9x16 --samples 32 --pct 50 --still 8                      # still: stills/still-9x16-08.00.png
for A in 16x9 9x16; do /opt/blender/blender -b -P scene_ir.py -- --config link.json --screen screen --tex tex --tv tv \
  --states states.json --out out --aspect $A --samples 96 --pct 100; done           # resumable
ln -sfn /opt/work/link/out /opt/work/out; for A in 16x9 9x16; do bash encode.sh $A 27.4 emwaver-link 24; done
```
Publish with `publish.sh blender-link1 emwaver-link <dir>`.
