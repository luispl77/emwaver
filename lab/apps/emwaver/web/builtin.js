// Built-in generic remotes. Not typed from memory: each code is the most common one for that key name across the
// brand's TV remotes in the EMWaver IR database (android/app/src/main/assets/ir/, the catalogue the native apps
// bundled; IrCatalog.swift / IrLibrary.java read it). The count after each key is how many of those remotes carry
// exactly that code under that name; test/ir.test.mjs re-counts them when the catalogue is in the tree.
// Samsung: 28 remotes labelled "TV" under brand Samsung. Philips: 5 under brand Philips.
// LG and Sony are left out: LG is not in the catalogue, and its Sony TV remotes do not agree on any code.

const k = (name, protocol, code, n) => ({ name, protocol, code, n });

export const BUILTIN = [
  {
    id: 'builtin-samsung-tv', name: 'Samsung TV', source: 'EMWaver IR database, brand Samsung, 28 TV remotes',
    keys: [
      k('Power', 'NECx2', 'E0E040BF', 18), k('Mute', 'NECx2', 'E0E0F00F', 19), k('Input', 'NECx2', 'E0E0807F', 3),
      k('Vol +', 'NECx2', 'E0E0E01F', 19), k('Vol −', 'NECx2', 'E0E0D02F', 19),
      k('Ch +', 'NECx2', 'E0E048B7', 14), k('Ch −', 'NECx2', 'E0E008F7', 13),
      k('Menu', 'NECx2', 'E0E058A7', 12), k('Back', 'NECx2', 'E0E0B44B', 7),
      k('Up', 'NECx2', 'E0E006F9', 16), k('Down', 'NECx2', 'E0E08679', 13), k('Left', 'NECx2', 'E0E0A659', 16),
      k('Right', 'NECx2', 'E0E046B9', 14), k('OK', 'NECx2', 'E0E016E9', 15),
      k('1', 'NECx2', 'E0E020DF', 16), k('2', 'NECx2', 'E0E0A05F', 18), k('3', 'NECx2', 'E0E0609F', 16),
      k('4', 'NECx2', 'E0E010EF', 16), k('5', 'NECx2', 'E0E0906F', 16), k('6', 'NECx2', 'E0E050AF', 16),
      k('7', 'NECx2', 'E0E030CF', 18), k('8', 'NECx2', 'E0E0B04F', 18), k('9', 'NECx2', 'E0E0708F', 18),
      k('0', 'NECx2', 'E0E08877', 17),
    ],
  },
  {
    id: 'builtin-philips-tv', name: 'Philips TV (RC6)', source: 'EMWaver IR database, brand Philips, 5 TV remotes',
    keys: [
      k('Power', 'RC6', '000C', 4), k('Mute', 'RC6', '000D', 5), k('Input', 'RC6', '0038', 4),
      k('Vol +', 'RC6', '0010', 5), k('Vol −', 'RC6', '0011', 5), k('Ch +', 'RC6', '0020', 4), k('Ch −', 'RC6', '0021', 4),
      k('Menu', 'RC6', '0054', 4), k('Back', 'RC6', '000A', 3),
      k('Up', 'RC6', '0058', 4), k('Down', 'RC6', '0059', 4), k('Left', 'RC6', '005A', 4), k('Right', 'RC6', '005B', 4),
      k('OK', 'RC6', '005C', 5),
      k('1', 'RC6', '0001', 4), k('2', 'RC6', '0002', 4), k('3', 'RC6', '0003', 4), k('4', 'RC6', '0004', 4),
      k('5', 'RC6', '0005', 4), k('6', 'RC6', '0006', 4), k('7', 'RC6', '0007', 4), k('8', 'RC6', '0008', 4),
      k('9', 'RC6', '0009', 4), k('0', 'RC6', '0000', 4),
    ],
  },
];
