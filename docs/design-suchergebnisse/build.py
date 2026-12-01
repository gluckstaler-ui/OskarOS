# Builds the Suchergebnisse layout objects for FileMaker from the copied originals (layout-before.xml).
# Fields and button steps are taken from the originals unchanged; only bounds and styles are new.
import re, sys
src = open('layout-before.xml', encoding='utf-8').read()
body = src[src.index('<Object '):src.rindex('</Layout>')]

def top_objects(s):
    out, depth, start = [], 0, None
    for m in re.finditer(r'<Object |</Object>', s):
        if m.group() == '<Object ':
            if depth == 0: start = m.start()
            depth += 1
        else:
            depth -= 1
            if depth == 0: out.append(s[start:m.end()])
    return out
objs = top_objects(body)

INK, MUTE, DIM, HAIR, PARCH, PRUS, WHITE, LBL = '#1a1408', '#453620', '#a09078', '#d0c098', '#f7f2e2', '#1b3654', '#ffffff', '#9fb3d6'
SANS, MONO = ('Inter', 'Inter-Regular'), ('Menlo', 'Menlo-Regular')

def rgba(h, a=1):
    h = h.lstrip('#'); r, g, b = (int(h[i:i+2], 16) / 255 * 100 for i in (0, 2, 4))
    return 'rgba(%.4g%%,%.4g%%,%.4g%%,%s)' % (r, g, b, a)
def css(d):
    return '\nself:normal .self&#10;{&#10;' + ''.join('&#09;%s: %s;&#10;' % kv for kv in d.items()) + '}&#10;'
def borders(color=None, a=1, sides='', width=1, radius=None):
    d = {}
    for s in ('top', 'right', 'bottom', 'left'):
        on = s[0] in sides
        if color: d['border-%s-color' % s] = rgba(color, a)
        d['border-%s-style' % s] = 'solid' if on else 'none'
        d['border-%s-width' % s] = '%dpt' % (width if on else 0)
    if radius:
        for corner, r in zip(('top-right', 'bottom-right', 'bottom-left', 'top-left'), radius):
            d['border-%s-radius' % corner] = '%dpt %dpt' % (r, r)
    return d
def text_css(font, size, color, bold=False, align='left', valign=None, extra=None):
    d = dict(extra or {})
    d.update({'font-family': '-fm-font-family(%s,%s)' % font, 'font-weight': 'bold' if bold else 'normal',
              'font-size': '%dpt' % size, 'color': rgba(color), 'direction': '', 'text-align': align})
    if valign: d['-fm-text-vertical-align'] = valign
    return d
def charstyle(font, size, color, bold=False, fid=2):
    return ('<CharacterStyle mask="32695">\n<Font-family codeSet="Roman" fontId="%d" postScript="%s">%s</Font-family>\n'
            '<Font-size>%d</Font-size>\n<Face>%d</Face>\n<Color>%s</Color>\n</CharacterStyle>') % (
            fid if font is SANS else fid + 1, font[1], font[0], size, 256 if bold else 0, color.upper())
def bounds(t, l, b, r):
    return '<Bounds top="%.7f" left="%.7f" bottom="%.7f" right="%.7f"/>' % (t, l, b, r)
def set_bounds(o, t, l, b, r):
    return re.sub(r'<Bounds [^>]*/>', bounds(t, l, b, r), o, count=1)
def set_css(o, d):
    o = re.sub(r'<LocalCSS>.*?</LocalCSS>', lambda m: '<LocalCSS>' + css(d) + '</LocalCSS>', o, count=1, flags=re.S)
    return re.sub(r'<FullCSS>.*?</FullCSS>\n?', '', o, count=1, flags=re.S)
def set_char(o, font, size, color, bold=False):
    o = re.sub(r'<CharacterStyle mask="[^"]*">.*?</CharacterStyle>', lambda m: charstyle(font, size, color, bold), o, flags=re.S)
    return re.sub(r'fontHeight="\d+"', 'fontHeight="%d"' % round(size * 1.25), o, count=1)

key = [100]
def nk():
    key[0] += 1; return key[0]
def rekey(o):
    return re.sub(r'(<Object type="[^"]*" key=")\d+', lambda m: m.group(1) + str(nk()), o)

def rect(t, l, b, r, fill, a=1, **bd):
    d = {'background-color': rgba(fill, a)}; d.update(borders(**bd) if bd else borders())
    return ('<Object type="Rect" key="%d" LabelKey="0" flags="0" rotation="0">\n%s\n<Styles>\n<LocalCSS>%s</LocalCSS>\n'
            '<ThemeName>com.filemaker.theme.classic</ThemeName></Styles>\n<RenderFormat renderType="0"></RenderFormat></Object>\n') % (nk(), bounds(t, l, b, r), css(d))

title_tpl = next(o for o in objs if o.startswith('<Object type="Text"') and '>Suchergebnisse<' in o)
def text(t, l, b, r, s, font, size, color, bold=False, align='left', merge=False):
    o = set_bounds(title_tpl, t, l, b, r)
    o = set_css(o, text_css(font, size, color, bold, align))
    o = set_char(o, font, size, color, bold)
    o = o.replace('<Data>Suchergebnisse</Data>', '<Data>%s</Data>' % s)
    if merge: o = o.replace('<TextObj flags="0">', '<TextObj flags="8">', 1)
    return rekey(o) + '\n'

def field(name):
    return next(o for o in objs if o.startswith('<Object type="Field"') and '<Name>%s</Name>' % name in o)
def fld(name, t, l, b, r, font, size, color, bold=False, align='left'):
    o = set_bounds(field(name), t, l, b, r)
    d = {'background-color': 'rgba(0%,0%,0%,0)'}; d.update(borders())
    o = set_css(o, text_css(font, size, color, bold, align, 'center', d))
    return rekey(set_char(o, font, size, color, bold)) + '\n'

def group_parts(o):
    head = o[:o.index('<Styles>', o.index('<GroupButtonObj'))]          # object + bounds + steps
    kids = top_objects(o[o.index('</Styles>', len(head)) + 9:o.rindex('</GroupButtonObj>')])
    return head, kids
def button(script, label, t, l, b, r):
    o = next(x for x in objs if x.startswith('<Object type="GroupButton"') and script in x[:1200])
    head, kids = group_parts(o)
    kid = next(k for k in kids if k.startswith('<Object type="Text"'))
    old = re.search(r'<Data>(.*?)</Data>', kid, re.S).group(1)
    kid = kid.replace('<Data>%s</Data>' % old, '<Data>%s</Data>' % label)
    kid = set_bounds(kid, 0, 0, b - t, r - l)
    d = {'background-color': rgba(WHITE, 0.08)}; d.update(borders(WHITE, 0.22, 'trbl', 1, (6, 6, 6, 6)))
    d = text_css(SANS, 12, WHITE, False, 'center', 'center', d); d['-fm-fill-effect'] = '0'
    kid = set_char(set_css(kid, d), SANS, 12, WHITE)
    head = re.sub(r'numOfObjs="\d+"', 'numOfObjs="1"', set_bounds(head, t, l, b, r))
    return rekey(head + '<Styles>\n</Styles>\n' + kid + '\n</GroupButtonObj>\n</Object>') + '\n'
def row_button(t, l, b, r, arrow=False):
    o = next(x for x in objs if x.startswith('<Object type="GroupButton"') and 'name="Go to Layout"' in x[:600])
    head, kids = group_parts(o)
    head = re.sub(r'numOfObjs="\d+"', 'numOfObjs="1"', set_bounds(head, t, l, b, r))
    if arrow:
        d = {'background-color': rgba(PARCH)}; d.update(borders(HAIR, 1, 'trbl', 1, (5, 5, 5, 5)))
        kid = set_bounds(title_tpl, 0, 0, b - t, r - l)
        kid = set_css(kid, text_css(SANS, 14, MUTE, False, 'center', 'center', d))
        kid = set_char(kid, SANS, 14, MUTE).replace('<Data>Suchergebnisse</Data>', '<Data>›</Data>')
    else:
        kid = rect(0, 0, b - t, r - l, WHITE, 0)
    return rekey(head + '<Styles>\n</Styles>\n' + kid + '\n</GroupButtonObj>\n</Object>') + '\n'

W = 1418                                # page width Ralph set: 50 cm
H, B, F = 196, 35, 22                   # part heights: header, body, footer
L, R = 16, W - 16                       # panel edges
COL = dict(name=(35, 154), vorname=(203, 118), ort=(335, 130), geb=(479, 104), tel=(597, 124), ther=(735, 153),
           methi=(902, 72), behand=(988, 72), nr=(1074, 56), d1=(1144, 92), d2=(1250, 92), arrow=(1356, 26))
def col(c): return COL[c][0], COL[c][0] + COL[c][1]

def build():
    o = []
    # ---- header part (0..H)
    o.append(rect(0, 0, H, W, PARCH))
    o.append(rect(12, L, 98, R, PRUS, radius=(10, 10, 10, 10)))
    o.append(text(29, 32, 43, 110, 'PATIENTEN', MONO, 10, LBL))
    o.append(text(20, 114, 48, 420, 'Suchergebnisse', SANS, 22, WHITE, bold=True))
    x = 32
    for script, label, w in (('Suchen:Abbrechen', 'Abbrechen', 100), ('Suchen:Patient:Vorbereiten', 'Abfrage ändern', 126),
                             ('Taste:Personalien', 'Personalien', 104), ('Taste:Sortieren_Farbe', 'Nach Farbe sortieren', 154),
                             ('name="Sort Records"', 'Sortieren', 84)):
        o.append(button(script, label, 56, x, 88, x + w)); x += w + 8
    o.append(button('Drucken: Debitoren', 'Debitoren drucken', 56, R - 16 - 148 - 8 - 148, 88, R - 16 - 148 - 8))
    o.append(button('Drucken: Adressettiketten', 'Adressen drucken', 56, R - 16 - 148, 88, R - 16))
    o.append(rect(108, L, H, R, WHITE, color=HAIR, sides='trl', radius=(8, 0, 0, 8)))
    o.append(text(119, 35, 146, 400, '{{FoundCount}} Treffer', SANS, 20, INK, merge=True))
    o.append(text(124, 800, 141, R - 18, 'Klicken Sie einen Namen an, um zu den Personalien zu gelangen.', SANS, 12, MUTE, align='right'))
    o.append(rect(157, L + 1, 158, R - 1, HAIR))
    o.append(rect(158, L + 1, 195, R - 1, PARCH))
    o.append(rect(195, L + 1, 196, R - 1, HAIR))
    for c, label in (('name', 'NAME'), ('vorname', 'VORNAME'), ('ort', 'ORT'), ('geb', 'GEBURTSDATUM'), ('tel', 'TELEFON'), ('ther', 'THERAPEUT')):
        l, r = col(c); o.append(text(170, l, 183, r, label, MONO, 9, DIM))
    for c, label in (('methi', 'METHI&#13;PAUSCH.'), ('behand', 'BEHAND&#13;LAUFEND')):
        l, r = col(c); o.append(text(164, l, 189, r, label, MONO, 9, DIM))
    # ---- body part (H..H+B)
    y = H
    o.append(rect(y, 0, y + B, W, PARCH))
    o.append(rect(y, L, y + B, R, WHITE, color=HAIR, sides='rbl'))
    o.append(row_button(y, L + 1, y + B - 1, R - 1))
    ft, fb = y + 9, y + 26
    for c, name, font, size, color, bold, align in (
            ('name', 'Patienten::Patient:Name', SANS, 12, INK, True, 'left'),
            ('vorname', 'Patienten::Patient:Vorname', SANS, 12, INK, False, 'left'),
            ('ort', 'Patienten::Patient:Ort', SANS, 12, INK, False, 'left'),
            ('geb', 'Patienten::Patient:Geburtsdatum', MONO, 11, MUTE, False, 'left'),
            ('tel', 'Patienten::Patient:Telefon', MONO, 11, MUTE, False, 'left'),
            ('ther', 'Patienten::Hilfsfeld:TherapeutIn', SANS, 12, INK, False, 'left'),
            ('methi', 'Patienten::Patient:Kantonsarzt_Anmeldung', SANS, 12, INK, False, 'left'),
            ('behand', 'Patienten::Patient:Behandlung laufend', SANS, 12, INK, False, 'left'),
            ('nr', 'Patienten::P_Nr', MONO, 11, DIM, False, 'right'),
            ('d1', 'Patienten::Erstellungsdatum', MONO, 11, MUTE, False, 'left'),
            ('d2', 'Verlauf alle::Dat Verlauf', MONO, 11, MUTE, False, 'left')):
        l, r = col(c); o.append(fld(name, ft, l, fb, r, font, size, color, bold, align))
    # the narrow colour field keeps its own style and its place at the right end of the Behand column
    bl, br = col('behand')
    o.append(rekey(set_bounds(field('Patienten::hilfsfeld: farbe_abgabe_medium'), ft, br - 9, fb, br - 2)) + '\n')
    al, ar = col('arrow'); o.append(row_button(y + 4, al, y + 30, ar, arrow=True))
    # ---- footer part
    y = H + B
    o.append(rect(y, 0, y + F, W, PARCH))
    o.append(rect(y, L, y + 8, R, WHITE, color=HAIR, sides='rbl', radius=(0, 8, 8, 0)))
    return o, (0, 0, H + B + F, W)

def wrap(parts, enc):
    return ('<?xml version="1.0" encoding="UTF-8"?>\n<fmxmlsnippet type="LayoutObjectList">\n'
            '<Layout enclosingRectTop ="%.7f" enclosingRectLeft ="%.7f" enclosingRectBottom ="%.7f" enclosingRectRight ="%.7f">\n' % enc
            + ''.join(parts) + '</Layout></fmxmlsnippet>')

if __name__ == '__main__':
    parts, enc = build()
    open('layout-new.xml', 'w', encoding='utf-8').write(wrap(parts, enc))
    # small trial: blue block, title, one button, one field, placed far to the right of everything
    key[0] = 500
    dx = 0
    trial = [rect(300, 40, 386, 700, PRUS, radius=(10, 10, 10, 10)), text(308, 56, 336, 400, 'Suchergebnisse', SANS, 22, WHITE, bold=True),
             text(317, 420, 331, 520, 'PATIENTEN', MONO, 10, LBL), button('Suchen:Abbrechen', 'Abbrechen', 344, 56, 376, 156),
             rect(396, 40, 440, 700, WHITE, color=HAIR, sides='trbl', radius=(8, 8, 8, 8)),
             fld('Patienten::Patient:Name', 410, 56, 427, 210, SANS, 12, INK, True),
             fld('Patienten::Patient:Geburtsdatum', 410, 230, 427, 334, MONO, 11, MUTE),
             text(446, 56, 473, 400, '{{FoundCount}} Treffer', SANS, 20, INK, merge=True)]
    open('layout-trial.xml', 'w', encoding='utf-8').write(wrap(trial, (300, 40, 473, 700)))
    import xml.etree.ElementTree as ET
    for f in ('layout-new.xml', 'layout-trial.xml'):
        root = ET.parse(f).getroot(); print(f, 'objects:', len(root.find('Layout').findall('Object')), 'bytes:', len(open(f, encoding='utf-8').read()))
