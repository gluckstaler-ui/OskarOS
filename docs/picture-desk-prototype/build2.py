import json
data = open('data2.json').read()
logic = ''.join(open('tpl2/logic%s.js' % x).read() for x in 'ABC').replace('__DATA__', data)
assert '</script' not in logic
tr = lambda n: '<feComponentTransfer><feFuncR type="table" tableValues="{{ r%d }}"></feFuncR><feFuncG type="table" tableValues="{{ g%d }}"></feFuncG><feFuncB type="table" tableValues="{{ b%d }}"></feFuncB></feComponentTransfer><feColorMatrix type="saturate" values="{{ s%d }}"></feColorMatrix>' % (n, n, n, n)
filters = '\n'.join('<filter id="fx%d" color-interpolation-filters="sRGB" x="0" y="0" width="1" height="1">%s</filter>\n<filter id="fd%d" color-interpolation-filters="sRGB" x="0" y="0" width="1" height="1"><feGaussianBlur stdDeviation="{{ n%d }}"></feGaussianBlur><feConvolveMatrix order="3" kernelMatrix="{{ k%d }}" preserveAlpha="true"></feConvolveMatrix>%s</filter>' % (n, tr(n), n, n, n, tr(n)) for n in range(10))
html = ''.join(open('tpl2/main%s.html' % x).read() for x in 'ABC').replace('__FILTERS__', filters)
open('tpl2/template.html', 'w').write(html)
html = html.replace('__LOGIC__', logic)
open('canvas/project/Main.dc.html', 'w').write(html)
idx = {"v": 3, "createdOnFiles": {"v": 1, "at": "2026-12-18T19:20:00Z"}, "title": "Oskar picture desk", "launch": {"view": "focused", "file": "Main.dc.html"}, "pages": [],
       "boards": {"Main.dc.html": {"x": 0, "y": 0, "w": 2560, "h": 1600, "title": "Picture desk: one screen for a picture, at the size of your window", "is_interactive": True, "expand": "fill"}}, "order": ["Main.dc.html"], "notes": {}, "designSystems": []}
json.dump(idx, open('canvas/project/canvas.json', 'w'))
print(len(html) // 1024, 'KB')
