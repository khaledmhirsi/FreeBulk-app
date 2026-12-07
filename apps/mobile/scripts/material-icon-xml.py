#!/usr/bin/env python3
"""
Writes Android vector drawables for Material Symbols, for icons inside Jetpack Compose controls
(src/ui/ComposeIcon.android.tsx). The outlines come from the font expo-symbols already draws with,
so a Compose icon matches the same symbol drawn by src/ui/Icon.tsx.

  python3 apps/mobile/scripts/material-icon-xml.py add arrow_drop_down

Needs fontTools (pip install fonttools). Run from the repo root.
"""
import glob
import json
import sys

from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont

FONT = glob.glob('node_modules/.pnpm/@expo-google-fonts+material-symbols@*/node_modules/@expo-google-fonts/material-symbols/400Regular/*.ttf')[0]
NAMES = 'apps/mobile/node_modules/expo-symbols/build/android/symbols.json'
OUT = 'apps/mobile/assets/icons'

font = TTFont(FONT)
em = font['head'].unitsPerEm
glyphs = font.getGlyphSet()
cmap = font.getBestCmap()
codepoints = json.load(open(NAMES))

for name in sys.argv[1:]:
    pen = SVGPathPen(glyphs, ntos=lambda v: ('%.1f' % v).rstrip('0').rstrip('.'))
    # Font outlines have y up from the baseline; a drawable has y down from the top.
    glyphs[cmap[codepoints[name]]].draw(TransformPen(pen, (1, 0, 0, -1, 0, em)))
    with open(f'{OUT}/{name}.xml', 'w') as out:
        out.write(
            '<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="24dp" android:height="24dp"'
            f' android:viewportWidth="{em}" android:viewportHeight="{em}">\n'
            f'  <path android:fillColor="#FF000000" android:pathData="{pen.getCommands()}"/>\n'
            '</vector>\n'
        )
    print(f'{OUT}/{name}.xml')
