#!/bin/bash
# Fidelity test, levels one and two: run-l2.sh <name> <url> <fontsdir> <width> <level> <outroot>
# Level 1: FigCraft draws every box at its measured place. Level 2: containers become auto layout
# and FigCraft's own layout places the boxes (figcraft_layout::layout_page), then draws.
cd "$(dirname "$0")" || exit 1
name="$1"; url="$2"; fonts="$3"; width="${4:-1440}"; level="${5:-2}"; root="${6:-fid}"
out="$root/$name-w$width-l$level"; mkdir -p "$out"
echo "== $name @ $width level $level"
node walk.cjs "$url" "$out" "$width" "$level" 2>&1 | tail -1 | cut -c1-900
if [ "$level" = "1" ]; then bin=spike-canvas; else bin=level2; fi
./spike-canvas/target/release/$bin "$out/page.json" "$out/figcraft" "fixtures/$fonts" "$out/images" 2>&1 | grep -v '^font\|warn:' | tail -14
python3 -I cmp.py "$out" 2>&1 | grep -v -i 'deprec\|getdata' | head -1
