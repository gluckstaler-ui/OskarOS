# Data for the real-size prototype: full-size pictures, places, hit masks, every preset with its text and use count.
import json
m = json.load(open('assets/manifest.json')); pj = json.load(open('assets/product.json'))
U = {k: '/_blob/' + v for k, v in json.load(open('urls3.json')).items()}
L = {l['name']: l for l in m['layers']}
masks = {}
def lay(id, name, key, **kw):
    l = L[key]; e = dict(id=id, name=name, x0=l['x'], y0=l['y'], w0=l['w'], h0=l['h'], dx=0, dy=0, s=1, rot=0, fx=False, fy=False, v='base', lifted=True, hidden=False, locked=False, op=100, blend='Normal', dev=None)
    if 'mask' in l: masks[id] = l['mask']; e['mask'] = id
    e.update(kw); return e
layers = [lay('bg', 'Background', 'Background', isBg=True, z=-240), lay('blackcat', 'Black cat', 'Black cat', lifted=False, z=110), lay('falcon', 'Falcon', 'Falcon', lifted=False, z=-40),
          lay('camel', 'Camel', 'Camel', z=-110), lay('sofa', 'Sofa he sits on', 'Sofa he sits on', z=0, group='sofa'), lay('cat', 'Sleeping cat', 'Sleeping cat', z=22, group='sofa'),
          lay('man', 'Man', 'Man', z=55), lay('logo', 'Logo', 'Logo', z=190, locked=True)]
src = dict(bg=dict(base=U['bg'], blue=U['bBg']), blackcat=dict(base=U['blackcat'], blue=U['bBlackcat']), falcon=dict(base=U['falcon'], blue=U['bFalcon'], wings=U['wings']),
           camel=dict(base=U['camel'], blue=U['bCamel'], blue2=U['camelBlue']), sofa=dict(base=U['sofa'], blue=U['bSofa']), cat=dict(base=U['cat'], blue=U['bCat']),
           man=dict(base=U['man'], blue=U['bMan'], fitted=U['manFit']), logo=dict(base=U['logo'], blue=U['bLogo']))
w = m['wings'][0]; masks['wings'] = w['mask']; f = m['manFitted']; masks['manFitted'] = f['mask']
masks['hDallah'] = pj['hDallah']; masks['pRaw'] = pj['pRaw']; masks['pFit'] = pj['pFit']
geo = {'camel.blue2': [61, 780, 1832, 1544], 'falcon.wings': [w['x'], w['y'], w['w'], w['h']], 'man.fitted': [f['x'], f['y'], f['w'], f['h']]}
things = [['dallah', 'Dallah', '', [0.477, 0.693, 0.545, 0.856]], ['tray', 'Tray', '', [0.461, 0.816, 0.562, 0.888]], ['book', 'Book', '', [0.346, 0.862, 0.478, 0.966]],
 ['perch', 'Perch', '', [0.554, 0.655, 0.61, 0.824]], ['table', 'Coffee table', '', [0.303, 0.757, 0.693, 0.999]], ['rsofa', 'Right sofa', '', [0.755, 0.77, 1, 1]],
 ['carpet', 'Carpet', '', [0.679, 0.862, 0.786, 0.999]], ['wheel', 'Ferris wheel', '', [0.832, 0.321, 0.907, 0.464]], ['tower', 'Tower', '', [0.722, 0.267, 0.737, 0.346]],
 ['coaster', 'Roller coaster', 'line', [0.269, 0.128, 0.993, 0.706]], ['cliff', 'Cliff', 'area', [0, 0.116, 0.762, 0.804]], ['sky', 'Sky', 'area', [0.237, 0.001, 1, 0.262]]]
parts = {'camel': [['blanket', 'Blanket', [0.044, 0.287, 0.161, 0.563]]], 'man': [['clothes', 'Clothes', [0.193, 0.53, 0.403, 0.991]]]}
seen = {}; rthings = []
for o in m['room']['objects']:
    n = seen.get(o['label'], 0) + 1; seen[o['label']] = n
    rthings.append([o['label'].lower().replace(' ', '') + str(n), o['label'], o.get('kind', ''), [round(v, 3) for v in o['box']]])
product = dict(W=pj['W'], H=pj['H'], heroBg=U['bgNoDallah'], cut=U['dallahCut'], stage=U['stage'], fitted=U['dallahFit'], thumb=U['productThumb'], heroDallah=pj['heroDallah'], raw=pj['raw'], fit=pj['fit'], secs=pj['secs'])
used = json.load(open('used.json')); extra = json.load(open('extra.json'))
presets = []
for p in json.load(open('presets.json')):
    u = used.get(p['tab'] + ':' + p['label'], [0, '', ''])
    presets.append([p['tab'], p['group'], p['label'], p['text'], p['badge'], u[0]])
data = dict(urls=U, masks=masks, geo=geo, product=product, hist=json.load(open('assets3/hist.json')),
  hero=dict(W=5440, H=3060, layers=layers, src=src, things=things, parts=parts),
  room=dict(W=2336, H=1752, states=[U['room0'], U['room1'], U['room2'], U['room3']], things=rthings),
  presets=presets, grids=extra['grids'], video=extra['video'])
json.dump(data, open('data2.json', 'w'), separators=(',', ':'), ensure_ascii=False)
print(len(open('data2.json').read()) // 1024, 'KB', len(presets), 'presets', sum(1 for p in presets if p[5]), 'ever used')
