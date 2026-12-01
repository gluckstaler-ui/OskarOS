#!/usr/bin/env python3
"""Extract structured metadata from every readable OTF/TTF for classification."""
import csv, sys
from pathlib import Path
from fontTools.ttLib import TTFont

ROOT = Path('/sessions/gallant-pensive-hawking/mnt/Fonts')
OUT = Path('/sessions/gallant-pensive-hawking/mnt/outputs/font-meta/all_fonts.csv')

IBM_CLASS = {
    0: 'no-classification', 1: 'oldstyle-serif', 2: 'transitional-serif',
    3: 'modern-serif', 4: 'clarendon-serif', 5: 'slab-serif',
    6: 'reserved-6', 7: 'freeform-serif', 8: 'sans-serif',
    9: 'ornamental', 10: 'script', 11: 'reserved-11', 12: 'symbolic'
}

def clean(v):
    if v is None: return ''
    s = str(v)
    return s.replace('\x00','').replace('\r',' ').replace('\n',' ').replace('\t',' ').strip()

def get_name(name_table, name_id):
    for plat in [(3,1,0x409),(1,0,0),(3,1,0)]:
        rec = name_table.getName(name_id, plat[0], plat[1], plat[2])
        if rec is not None:
            try: return str(rec).strip()
            except: pass
    for rec in name_table.names:
        if rec.nameID == name_id:
            try: return str(rec).strip()
            except: continue
    return ''

def process(path):
    rel = str(path.relative_to(ROOT))
    base = {'path': rel, 'family':'', 'subfamily':'', 'full_name':'',
            'manufacturer':'', 'designer':'', 'vendor_id':'', 'copyright':'',
            'ibm_class':'', 'panose':'', 'weight':0, 'width':0, 'n_glyphs':0,
            'has_arabic':False,'has_cjk':False,'has_cyrillic':False,'error':''}
    try:
        ft = TTFont(str(path), fontNumber=0, lazy=True)
    except Exception as e:
        base['error'] = f'open:{str(e)[:80]}'
        return base
    try:
        name = ft['name']
        os2 = ft['OS/2'] if 'OS/2' in ft else None
        base['family']       = clean(get_name(name, 16) or get_name(name, 1))
        base['subfamily']    = clean(get_name(name, 17) or get_name(name, 2))
        base['full_name']    = clean(get_name(name, 4))
        base['manufacturer'] = clean(get_name(name, 8))
        base['designer']     = clean(get_name(name, 9))
        base['copyright']    = clean(get_name(name, 0))[:200]
        if os2:
            base['vendor_id'] = clean(os2.achVendID)
            sclass = os2.sFamilyClass >> 8
            base['ibm_class'] = IBM_CLASS.get(sclass, f'cls-{sclass}')
            base['weight']    = int(os2.usWeightClass)
            base['width']     = int(os2.usWidthClass)
            if hasattr(os2,'panose'):
                p = os2.panose
                base['panose'] = f'{p.bFamilyType}-{p.bSerifStyle}-{p.bWeight}-{p.bProportion}-{p.bContrast}'
        base['n_glyphs'] = int(ft['maxp'].numGlyphs) if 'maxp' in ft else 0
        try:
            cmap = ft.getBestCmap() or {}
            base['has_arabic']   = any(0x0600 <= c <= 0x06FF for c in cmap)
            base['has_cjk']      = any(0x4E00 <= c <= 0x9FFF for c in cmap)
            base['has_cyrillic'] = any(0x0400 <= c <= 0x04FF for c in cmap)
        except Exception:
            pass
    except Exception as e:
        base['error'] = f'parse:{str(e)[:80]}'
    finally:
        try: ft.close()
        except: pass
    return base

def main():
    paths = []
    for ext in ('*.otf','*.OTF','*.ttf','*.TTF'):
        paths.extend(ROOT.rglob(ext))
    paths = [p for p in paths if p.is_file() and p.stat().st_size > 0]
    print(f"Found {len(paths)} non-zero font files", flush=True)
    fields = list(process(paths[0]).keys()) if paths else []
    OUT.parent.mkdir(parents=True, exist_ok=True)
    with open(OUT,'w',newline='',encoding='utf-8') as f:
        w = csv.DictWriter(f, fieldnames=fields, quoting=csv.QUOTE_ALL,
                           escapechar='\\', extrasaction='ignore')
        w.writeheader()
        for i,p in enumerate(paths):
            try:
                w.writerow(process(p))
            except Exception as e:
                w.writerow({'path':str(p.relative_to(ROOT)),'error':f'write:{e}'})
            if (i+1) % 1000 == 0:
                print(f"  {i+1}/{len(paths)}", flush=True)
    print(f"Wrote {OUT}", flush=True)

if __name__ == '__main__':
    main()
