# IR protocols

The protocol vocabulary the Remotes screen has to render, and where each set of
timings came from. **Nothing here is written from memory.** Every timing is
quoted from IrpTransmogrifier's protocol database (`IrpProtocols.xml`, version
1.2.14, the same file `ir-service/` loads today), and the three names that are
not in it were resolved against the data and the evidence is recorded below.

A key in this product is `{protocol, code}` — the real frame, as captured. There
is no protocol/device/subdevice/function decomposition; that was an IRDB
abstraction and it is gone. Rendering is therefore always the same shape: emit
the leader, shift the frame's bits out **MSB-first** with the protocol's bit
timings, emit the trailer.

## The vocabulary

362,546 codes across 17 names. NEC alone is 80%.

| protocol | codes | % | width | carrier | unit µs | source |
| --- | ---: | ---: | --- | --- | ---: | --- |
| NEC | 289,705 | 79.91 | 32 | 38.4k | 564 | IRP `NEC` |
| REC80 | 16,224 | 4.48 | 48 / 32 | 37k | 432 | Kaseikyo — see below |
| NECx2 | 15,164 | 4.18 | 32 | 38.4k | 564 | IRP `NECx2` |
| NEC2 | 6,659 | 1.84 | 32 | 38.4k | 564 | IRP `NEC2` |
| NECx1 | 5,704 | 1.57 | 32 | 38.4k | 564 | IRP `NECx1` |
| RC6 | 5,073 | 1.40 | 16 | 36k | 444 | IRP `RC6` |
| SONY20 | 4,900 | 1.35 | 20 | 40k | 600 | IRP `Sony20` |
| SONY15 | 4,499 | 1.24 | 15 | 40k | 600 | IRP `Sony15` |
| Pioneer | 3,891 | 1.07 | 32 | 40k | 564 | IRP `Pioneer` |
| JVC | 2,639 | 0.73 | 16 | 37.9k | 527 | IRP `JVC` |
| Sharp | 2,418 | 0.67 | 15 | 38k | 264 | IRP `Sharp` |
| Samsung36 | 1,871 | 0.52 | 36 | 37.9k | 560 | IRP `Samsung36` |
| Proton | 1,733 | 0.48 | 16 | 38.5k | 500 | IRP `Proton` |
| RCC2026 | 1,060 | 0.29 | 44 | — | — | **unidentified** |
| Denon | 973 | 0.27 | 15 | 38k | 264 | IRP `Denon` |
| RC5 | 24 | 0.01 | 14 | 36k | 889 | IRP `RC5` |
| Medion | 9 | 0.00 | 32 | 38.4k | 564 | NEC — see below |

## The IRP notation, as quoted

```
NEC        {38.4k,564}<1,-1|1,-3>(16,-8,D:8,S:8,F:8,~F:8,1,^108m)
NEC2       {38.4k,564}<1,-1|1,-3>(16,-8,D:8,S:8,F:8,~F:8,1,^108m)*
NECx1      {38.4k,564}<1,-1|1,-3>(8,-8,D:8,S:8,F:8,~F:8,1,^108m,(8,-8,~D:1,1,^108m)*)
NECx2      {38.4k,564}<1,-1|1,-3>(8,-8,D:8,S:8,F:8,~F:8,1,^108m)*
Pioneer    {40k,564}<1,-1|1,-3>(16,-8,D:8,S:8,F:8,~F:8,1,^108m)*
Proton     {38.5k,500}<1,-1|1,-3>(16,-8,D:8,1,-8,F:8,1,^63m)*
JVC        {37.9k,527,33%}<1,-1|1,-3>(16,-8,D:8,F:8,1,^59.08m,(D:8,F:8,1,^46.42m)*)
Samsung36  {37.9k,560,33%}<1,-1|1,-3>(4500u,-4500u,D:8,S:8,1,-9,E:4,F:8,~F:8,1,^108m)*
Sony15     {40k,600}<1,-1|2,-1>(4,-1,F:7,D:8,^45m)*
Sony20     {40k,600}<1,-1|2,-1>(4,-1,F:7,D:5,S:8,^45m)*
RC5        {36k,msb,889}<1,-1|-1,1>((1,~F:1:6,T:1,D:5,F:6,^114m)*,T=1-T)
RC6        {36k,444,msb}<-1,1|1,-1>((6,-2,1:1,0:3,<-2,2|2,-2>(T:1),D:8,F:8,^107m)*,T=1-T)
Sharp      {38k,264}<1,-3|1,-7>(D:5,F:8,1:2,1,^67m, …)
Denon      {38k,264}<1,-3|1,-7>(D:5,F:8,0:2,1,^67m, …)
Kaseikyo   {37k,432}<1,-1|1,-3>(8,-4,M:8,N:8,X:4,D:4,S:8,F:8,E:4,C:4,1,-173)*
Panasonic  {37k,432}<1,-1|1,-3>(8,-4,2:8,32:8,D:8,S:8,F:8,(D^S^F):8,1,-173)*
```

Read as: `{carrier, unit}`, then `<zero|one>` as the bit encoding in units, then
the frame — leader, fields, trailer, and `^Nm` the total frame period.

The NEC family differ only in leader and repeat behaviour, not in the bit
encoding: NEC/NEC2/Pioneer lead with `16,-8`, the NECx pair with `8,-8`. For a
single press they all render the same way apart from that leader, which is why
one encoder with a leader parameter covers five of the seven biggest protocols.

## REC80 is Kaseikyo, and here is the proof

`REC80` is not in the IRP database and is not `RECS80` (which is 11 bits at
158 µs — our REC80 codes are 48 and 32 bits wide, so it cannot be that).

The 48-bit codes are Kaseikyo, and the evidence is arithmetic rather than
resemblance:

1. The dominant prefix is `4004` (11,100 of 13,357). Panasonic's IRP frame opens
   `2:8,32:8` — 0x02, 0x20 — sent LSB-first. Read back MSB-first, as this
   database stores frames, 0x2002 is exactly `4004`.
2. Reversing the bits of each byte and applying Panasonic's own checksum, the
   `(D^S^F):8` field, **12,059 of 13,357 codes verify**. A checksum does not pass
   on 90% of a corpus by accident.
3. The other prefixes — `2A4C` (930), `C2CA` (691), `555A` (526), `28C6` (110) —
   are other vendor codes in the same multi-vendor Kaseikyo family, which is why
   they fail a Panasonic-specific checksum while sharing its framing. The general
   Kaseikyo form has its own `X:4`/`E:4`/`C:4` check, so the true pass rate is
   higher than 90%.

**The 2,865 32-bit REC80 codes are a different matter and should not ship as
working.** They carry the same vendor prefixes, so they are the same family, but
Kaseikyo is a 48-bit frame — a 32-bit one is a truncated capture. None of them
are structurally valid NEC either (0 of 2,865 pass `~addr`/`~cmd`), so they are
not simply mislabelled. Treat them as unsupported until someone can test one
against real hardware.

## Medion is NEC

Nine codes, all structurally valid NEC frames — `00FFA25D`, `00FF10EF`,
`00FFC23D` and so on, each with `byte1 == ~byte0` and `byte3 == ~byte2`, address
zero. Render them as NEC.

## RCC2026 is unidentified

1,060 codes, all 44 bits, all beginning `CE018F`. Not in the IRP database under
that or any near name. 0.29% of the corpus. Leave it unsupported and visibly so,
rather than emitting a guess — a remote that transmits the wrong waveform is
worse than one that says it cannot.

## Coverage

Implementing the 14 IRP-sourced protocols plus Kaseikyo and Medion-as-NEC covers
**98.9%** of all codes. The remainder is RCC2026 (0.29%) and the truncated 32-bit
REC80 (0.79%).

## Holding the two implementations together

The renderer exists twice, in Swift and in Java, for the same reason `Timings`
does — and carries the same risk of drifting apart. It is held to a shared
fixture the way `Timings` is held to `docs/timings-vectors.json`: the Java is the
reference, the vectors are generated from it, and both languages must reproduce
them exactly.
