#!/bin/bash
# usage: run-fid.sh <name> <url> <fontsdir> [width]
cd "$(dirname "$0")" || exit 1
name="$1"; url="$2"; fonts="$3"; width="${4:-1440}"
mkdir -p "fid/$name"
echo "== $name @ $width"
node walk.cjs "$url" "fid/$name" "$width" 2>&1 | tail -1 | cut -c1-700
./spike-canvas/target/release/spike-canvas "fid/$name/page.json" "fid/$name/figcraft" "fid/$fonts" "fid/$name/images" 2>&1 | grep -v '^font' | tail -8
python3 -I cmp.py "fid/$name" 2>&1 | grep -v -i 'deprec\|getdata' | tail -2 | cut -c1-500
