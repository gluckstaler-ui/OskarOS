# Lay FigCraft's render beside the browser's picture and count what differs.
# usage: python3 -I cmp.py <dir> [y0 y1]
import sys
from PIL import Image, ImageChops, ImageDraw

d = sys.argv[1]
a = Image.open(f'{d}/browser.png').convert('RGB')
b0 = Image.open(f'{d}/figcraft-0.png').convert('RGBA')
b = Image.new('RGB', b0.size, (255, 255, 255)); b.paste(b0, mask=b0.split()[3])
w, h = min(a.width, b.width), min(a.height, b.height)
a, b = a.crop((0, 0, w, h)), b.crop((0, 0, w, h))
diff = ImageChops.difference(a, b).convert('L')
TOL = 24
mask = diff.point(lambda v: 255 if v > TOL else 0)
changed = sum(1 for v in mask.getdata() if v) / (w * h)
# the same after a 2 px tolerance for edges: shrink the mask
from PIL import ImageFilter
solid = mask.filter(ImageFilter.MinFilter(5))
solid_share = sum(1 for v in solid.getdata() if v) / (w * h)
print(f'size {w}x{h}  differing pixels {changed*100:.2f}%  in areas wider than 4 px {solid_share*100:.2f}%')
# rows with solid differences, as bands
rows = [0] * h
px = solid.load()
for y in range(h):
    c = 0
    for x in range(0, w, 2):
        if px[x, y]: c += 1
    rows[y] = c
bands, start = [], None
for y in range(h):
    if rows[y] > 3 and start is None: start = y
    if rows[y] <= 3 and start is not None:
        if y - start > 3: bands.append((start, y, max(rows[start:y]) * 2))
        start = None
if start is not None: bands.append((start, h, max(rows[start:h]) * 2))
print('bands with solid differences (y0, y1, widest px):', bands[:40])
# overlay: red where they differ
ov = Image.blend(a, b, 0.5)
red = Image.new('RGB', (w, h), (235, 0, 0))
ov.paste(red, mask=mask)
y0, y1 = (int(sys.argv[2]), int(sys.argv[3])) if len(sys.argv) > 3 else (0, h)
strip = Image.new('RGB', (w * 3 + 40, y1 - y0), (255, 255, 255))
strip.paste(a.crop((0, y0, w, y1)), (0, 0)); strip.paste(b.crop((0, y0, w, y1)), (w + 20, 0)); strip.paste(ov.crop((0, y0, w, y1)), (2 * w + 40, 0))
strip.save(f'{d}/side-{y0}-{y1}.png')
s = 1500 / strip.width
strip.resize((1500, max(1, int(strip.height * s))), Image.LANCZOS).save(f'{d}/side-small-{y0}-{y1}.png')
