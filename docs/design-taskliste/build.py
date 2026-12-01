# Builds the Taskliste layout objects (FileMaker clipboard XML, «class XML2») from the Claude Design
# "Aufgaben Kanban.html" Taskliste view. Layout: Apotheke file, layout "Debug" -> renamed Taskliste, theme Klassisch,
# width 1450 pt, parts Header 0..83, Body 83..121. No database fields are added: every derived value is a
# layout calculation (text object <<ƒ:formula>>) and the status bar is conditional formatting.
# House fonts: Helvetica Neue + Menlo (Ralph 2026-11-20).
import re
from xml.sax.saxutils import escape

W = 1450
HDR, BODY = 83, 38            # header part height, body part height
B0 = HDR                      # body top

INK, MU, DIM, LD, LINE, CARD = '#1a1408', '#453620', '#7a6a52', '#d0c098', '#806a3a', '#f7f2e2'
GRN, ORG, ORGT, RED, BLU, WHITE = '#1f880e', '#e88814', '#a85400', '#c41e0e', '#1f5c99', '#ffffff'

SANS = ('Helvetica Neue', 'HelveticaNeue')
SANS_MED = ('Helvetica Neue Medium', 'HelveticaNeue-Medium')
SANS_LIGHT = ('Helvetica Neue Light', 'HelveticaNeue-Light')
SANS_BOLD = ('Helvetica Neue', 'HelveticaNeue-Bold')
MONO = ('Menlo', 'Menlo-Regular')
MONO_BOLD = ('Menlo', 'Menlo-Bold')

key = [1000]
def nk():
    key[0] += 1
    return key[0]

def rgba(h, a=1):
    h = h.lstrip('#'); r, g, b = (int(h[i:i + 2], 16) / 255 * 100 for i in (0, 2, 4))
    return 'rgba(%.4g%%,%.4g%%,%.4g%%,%s)' % (r, g, b, a)

def css_block(sel, d):
    return 'self:%s .self&#10;{&#10;' % sel + ''.join('&#09;%s: %s;&#10;' % kv for kv in d.items()) + '}&#10;'

def bounds(t, l, b, r):
    return '<Bounds top="%.7f" left="%.7f" bottom="%.7f" right="%.7f"/>' % (t, l, b, r)

def borders(color=LD, sides='', width=1):
    d = {}
    for s in ('top', 'right', 'bottom', 'left'):
        on = s[0] in sides
        d['border-%s-color' % s] = rgba(color)
        d['border-%s-style' % s] = 'solid' if on else 'none'
        d['border-%s-width' % s] = '%dpt' % (width if on else 0)
    return d

def font_css(font, size, color, bold=False, align='left', valign='top'):
    return {'font-family': '-fm-font-family(%s,%s)' % font, 'font-weight': 'bold' if bold else 'normal',
            'font-size': '%gpt' % size, 'color': rgba(color), 'direction': '', 'text-align': align,
            '-fm-text-vertical-align': valign}

def charstyle(font, size, color, bold=False):
    return ('<CharacterStyle mask="32695">\n<Font-family codeSet="Roman" fontId="0" postScript="%s">%s</Font-family>\n'
            '<Font-size>%d</Font-size>\n<Face>%d</Face>\n<Color>%s</Color>\n</CharacterStyle>') % (
            font[1], font[0], round(size), 256 if bold else 0, color.upper())

EXT = ('<NumFormat flags="0" charStyle="0" negativeStyle="0" currencySymbol="" thousandsSep="0" decimalPoint="0" negativeColor="#0" decimalDigits="0" trueString="" falseString=""/>\n'
       '<DateFormat format="0" charStyle="0" monthStyle="0" dayStyle="0" separator="0">\n' + '<DateElement>0</DateElement>\n' * 4 +
       ''.join('<DateElementSep index="%d"></DateElementSep>\n' % i for i in range(5)) + '</DateFormat>\n'
       '<TimeFormat flags="0" charStyle="0" hourStyle="0" minsecStyle="0" separator="0" amString="" pmString="" ampmString=""/>\n')

def cond_xml(items):
    """items: list of (formula, css dict) -> <ConditionalFormatting>"""
    if not items:
        return ''
    out = '<ConditionalFormatting>\n'
    for i, (f, d) in enumerate(items):
        fl = 1 | (2 if 'color' in d else 0) | (4 if 'background-color' in d else 0)   # 1 on, 2 text colour, 4 fill
        out += ('<Item id="%d" flags="%d">\n<Condition op="0">\n<Calculation><![CDATA[%s]]></Calculation><RangeBegin></RangeBegin>\n'
                '<RangeEnd></RangeEnd>\n</Condition>\n<Format>\n<Styles>\n<LocalCSS>\n%s</LocalCSS>\n</Styles>\n</Format>\n</Item>\n') % (
                i, fl, f, css_block('normal', d))
    return out + '</ConditionalFormatting>\n'

def text(t, l, b, r, runs, align='left', valign='top', fill=None, bd=None, flags=0, cond=None, hover=None, objflags=0, date7=False):
    """runs: [(string, font, size, color, bold)] ; first run sets the object style"""
    s0, f0, z0, c0, b0 = runs[0]
    d = {}
    if fill:
        d['background-color'] = rgba(*fill) if isinstance(fill, tuple) else rgba(fill)
    d.update(bd if bd is not None else borders())
    d.update(font_css(f0, z0, c0, b0, align, valign))
    local = css_block('normal', d) + (css_block('hover', hover) if hover else '')
    full = ''.join(x[0] for x in runs)
    cvec = ''.join('<Style>\n<Data>%s</Data>\n%s\n</Style>\n' % (escape(x[0]), charstyle(x[1], x[2], x[3], x[4])) for x in runs)
    return ('<Object type="Text" key="%d" LabelKey="0" flags="%d" rotation="0">\n%s%s\n<TextObj flags="%d">\n'
            '<ExtendedAttributes fontHeight="%d" graphicFormat="0">\n%s%s\n</ExtendedAttributes>\n'
            '<Styles>\n<LocalCSS>\n%s</LocalCSS>\n<ThemeName>com.filemaker.theme.classic</ThemeName></Styles>\n'
            '<CharacterStyleVector>\n%s</CharacterStyleVector>\n<ParagraphStyleVector>\n<Style>\n<Data>%s</Data>\n'
            '<ParagraphStyle mask="0">\n</ParagraphStyle>\n</Style>\n</ParagraphStyleVector>\n</TextObj>\n</Object>\n') % (
            nk(), objflags, cond_xml(cond or []), bounds(t, l, b, r), flags, round(z0 * 1.25), FIELD_EXT if date7 else EXT, charstyle(f0, z0, c0, b0),
            local, cvec, escape(full))

def calc(t, l, b, r, formula, font, size, color, bold=False, align='left', valign='top', cond=None):
    return text(t, l, b, r, [('<<ƒ:%s>>' % formula, font, size, color, bold)], align, valign, flags=168, cond=cond)

def merge(t, l, b, r, field, font, size, color, bold=False, align='left'):
    return text(t, l, b, r, [('<<%s>>' % field, font, size, color, bold)], align, flags=8)

FIELD_IDS = {'Erstellungsdatum': 2, 'Fälligkeitsdatum_original': 4, 'Fälligkeitsdatum': 5, 'M_Nr': 6, 'M_Nr_assigned_by': 7,
             'P_Nr': 8, 'Erledigungsdatum': 10, 'Task': 12, 'Task_Status': 13, 'card_type': 14, 'Source_Line': 15}
FIELD_EXT = ('<NumFormat flags="1" charStyle="0" negativeStyle="0" currencySymbol="DM" thousandsSep="46" decimalPoint="44" negativeColor="#FF000000" decimalDigits="2" trueString="Ja" falseString="Nein"/>\n'
             '<DateFormat format="7" charStyle="0" monthStyle="1" dayStyle="1" separator="46">\n<DateElement>3</DateElement>\n<DateElement>1</DateElement>\n'
             '<DateElement>6</DateElement>\n<DateElement>8</DateElement>\n<DateElementSep index="0"></DateElementSep>\n<DateElementSep index="1">, </DateElementSep>\n'
             '<DateElementSep index="2">. </DateElementSep>\n<DateElementSep index="3"> </DateElementSep>\n<DateElementSep index="4"></DateElementSep>\n</DateFormat>\n'
             '<TimeFormat flags="159" charStyle="0" hourStyle="0" minsecStyle="1" separator="58" amString="" pmString="" ampmString=""/>\n')

def field(t, l, b, r, name, font, size, color, bold=False, align='left', cond=None, upper=False):
    d = {'background-color': 'rgba(0%,0%,0%,0)'}
    d.update(borders())
    d.update(font_css(font, size, color, bold, align, 'center'))
    if upper:
        d['text-transform'] = 'uppercase'
    table, fname = name.split('::')
    ddr = ('<DDRInfo>\n<Field name="%s" id="%d" repetition="1" maxRepetition="1" table="%s"/>\n</DDRInfo>\n' % (escape(fname), FIELD_IDS[fname], table)
           if table == 'Apotheke' else '')
    return ('<Object type="Field" key="%d" LabelKey="0" flags="0" rotation="0">\n%s%s\n'
            '<FieldObj numOfReps="1" flags="32" inputMode="0" keyboardType="0" displayType="0" quickFind="1" pictFormat="5">\n'
            '<Name>%s</Name>\n<ExtendedAttributes fontHeight="%d" graphicFormat="5">\n%s%s\n</ExtendedAttributes>\n'
            '<Styles>\n<LocalCSS>\n%s</LocalCSS>\n<ThemeName>com.filemaker.theme.classic</ThemeName></Styles>\n%s</FieldObj>\n</Object>\n') % (
            nk(), cond_xml(cond or []), bounds(t, l, b, r), escape(name), round(size * 1.25), FIELD_EXT, charstyle(font, size, color, bold),
            css_block('normal', d), ddr)

def rect(t, l, b, r, fill, cond=None):
    d = {'background-color': rgba(fill)}; d.update(borders())
    return ('<Object type="Rect" key="%d" LabelKey="0" flags="0" rotation="0">\n%s%s\n<Styles>\n<LocalCSS>\n%s</LocalCSS>\n'
            '<ThemeName>com.filemaker.theme.classic</ThemeName></Styles>\n<RenderFormat renderType="0"></RenderFormat></Object>\n') % (
            nk(), cond_xml(cond or []), bounds(t, l, b, r), css_block('normal', d))

def button(t, l, b, r, step, label_obj):
    return ('<Object type="GroupButton" key="%d" LabelKey="0" flags="0" rotation="0">\n%s\n<GroupButtonObj numOfObjs="1">\n%s\n'
            '<Styles>\n</Styles>\n%s</GroupButtonObj>\n</Object>\n') % (nk(), bounds(t, l, b, r), step, label_obj)

def perform(script_id, script_name, param=None):
    p = '<Calculation><![CDATA[%s]]></Calculation>' % param if param is not None else ''
    return ('<Step enable="True" id="1" name="Perform Script"><DisableStepCollapsed state="False"></DisableStepCollapsed>'
            '<CurrentScript value="Pause"></CurrentScript>%s<Script id="%d" name="%s"></Script></Step>') % (p, script_id, escape(script_name))

# ---------------------------------------------------------------- formulas (all on Apotheke context)
def fmt_date(expr):
    return ('Let ( d = %s ; If ( IsEmpty ( d ) ; "—" ; Right ( "0" & Day ( d ) ; 2 ) & "." & Right ( "0" & Month ( d ) ; 2 ) '
            '& "." & Year ( d ) ) )') % expr
def rgb(h):
    h = h.lstrip('#'); return 'RGB ( %d ; %d ; %d )' % tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))

OPEN = 'IsEmpty ( Apotheke::Erledigungsdatum )'
F_STATUS = ('Let ( [ f = Apotheke::Fälligkeitsdatum ; h = Get ( CurrentDate ) ] ; Case ( not %s ; TextColor ( "ERLEDIGT" ; %s ) ; '
            'not IsEmpty ( f ) and f < h ; TextColor ( "ÜBERFÄLLIG" ; %s ) ; f = h ; TextColor ( "FÄLLIG" ; %s ) ; TextColor ( "GEPLANT" ; %s ) ) )') % (
            OPEN, rgb(BLU), rgb(RED), rgb(ORGT), rgb(GRN))
F_TYP = 'Upper ( Apotheke::card_type )'
F_PATIENT = 'If ( IsEmpty ( Apotheke::P_Nr ) ; "Praxis Bernoulli" ; Patienten::Patient:Name & " " & Patienten::Patient:Vorname )'
def f_kuerzel(expr):
    return 'Let ( k = %s ; If ( k = $$ICH ; TextStyleAdd ( TextColor ( k ; %s ) ; Bold ) ; k ) )' % (expr, rgb(INK))
F_VON = f_kuerzel('ExecuteSQL ( "SELECT \\"Kürzel\\" FROM \\"Mitarbeiter\\" WHERE \\"M_Nr\\" = ?" ; "" ; "" ; Apotheke::M_Nr_assigned_by )')
F_AN = f_kuerzel('Mitarbeiter::Kürzel')
F_ERST = fmt_date('Apotheke::Erstellungsdatum')
F_URSPR = ('If ( Apotheke::Fälligkeitsdatum_original = Apotheke::Fälligkeitsdatum ; TextColor ( %s ; %s ) ; %s )') % (
           fmt_date('Apotheke::Fälligkeitsdatum_original'), rgb(DIM), fmt_date('Apotheke::Fälligkeitsdatum_original'))
F_FAELLIG = ('Let ( [ f = Apotheke::Fälligkeitsdatum ; h = Get ( CurrentDate ) ] ; If ( %s and not IsEmpty ( f ) and f < h ; '
             'TextColor ( %s & " +" & ( h - f ) & "T" ; %s ) ; %s ) )') % (OPEN, fmt_date('f'), rgb(RED), fmt_date('f'))
F_ERL = 'If ( %s ; TextColor ( "—" ; %s ) ; TextColor ( %s ; %s ) )' % (OPEN, rgb(DIM), fmt_date('Apotheke::Erledigungsdatum'), rgb(BLU))
F_HEUTE = ('Let ( d = Get ( CurrentDate ) ; Middle ( "SOMODIMIDOFRSA" ; DayOfWeek ( d ) * 2 - 1 ; 2 ) & " " & '
           'Right ( "0" & Day ( d ) ; 2 ) & "." & Right ( "0" & Month ( d ) ; 2 ) & "." & Year ( d ) )')

# columns: (x, width)
COL = dict(status=(24, 88), typ=(126, 68), aufgabe=(208, 330), patient=(552, 170), von=(736, 26), an=(776, 26),
           erst=(816, 80), urspr=(910, 80), faellig=(1004, 110), erl=(1128, 80), quelle=(1222, 204))
def col(c):
    x, w = COL[c]; return x, x + w

def build(ich_script, menu_script=(1, 'Taste: Menü')):
    o = []
    # ---------------- top bar 0..48, rule 48..49
    nav = [('HAUPTMENÜ', 120, perform(*menu_script)), ('KANBAN', 96, None), ('SORTIEREN', 116, None)]
    x = 0
    for label, w, step in nav:
        bd = borders(LD, 'r')
        lab = text(0, 0, 48, w, [(label, MONO, 10, INK, False)], 'center', 'center', fill=WHITE, bd=bd,
                   hover={'background-color': rgba(CARD)}, objflags=16777216)
        lab = re.sub(r'<Bounds [^>]*/>', bounds(0, 0, 48, w), lab, count=1)
        if step:
            o.append(button(0, x, 48, x + w, step, lab))
        else:
            o.append(re.sub(r'<Bounds [^>]*/>', bounds(0, x, 48, x + w), lab.replace('flags="16777216"', 'flags="0"'), count=1))
        x += w
    o.append(text(14, x + 18, 34, x + 18 + 300, [('Task-Management: ', SANS_LIGHT, 16, INK, False), ('Taskliste', SANS_BOLD, 16, INK, True)],
                  valign='center'))
    # "Ich bin" + segmented RO GO AO MI, centred on the page
    seg_w, segs = 34, ['RO', 'GO', 'AO', 'MI']
    total = 44 + 10 + seg_w * len(segs) + 2
    gx = (W - total) // 2
    o.append(text(18, gx, 30, gx + 44, [('ICH BIN', MONO, 9, DIM, False)], 'left', 'center'))
    sx = gx + 54
    o.append(rect(10, sx, 40, sx + seg_w * len(segs) + 2, LD))            # outer 1pt border
    for i, k in enumerate(segs):
        l = sx + 1 + i * seg_w
        lab = text(0, 0, 28, seg_w - (1 if i else 0), [(k, MONO, 10, MU, False)], 'center', 'center', fill=WHITE, bd=borders(),
                   hover={'background-color': rgba(CARD)}, objflags=16777216,
                   cond=[('$$ICH = "%s"' % k, {'background-color': rgba(INK), 'color': rgba(WHITE)})])
        o.append(button(11, l + (1 if i else 0), 39, l + seg_w, perform(ich_script[0], ich_script[1], '"%s"' % k), lab))
    o.append(text(15, W - 24 - 220, 33, W - 24, [('{{CurrentDate}}', MONO, 14, DIM, False)], 'right', 'center', flags=8, date7=True))
    o.append(rect(48, 0, 49, W, INK))
    # ---------------- column header row 49..83
    o.append(rect(49, 0, 82, W, CARD))
    o.append(rect(82, 0, 83, W, LINE))
    for c, label in (('status', 'STATUS'), ('typ', 'TYP'), ('aufgabe', 'AUFGABE'), ('patient', 'PATIENT'), ('von', 'VON'),
                     ('an', 'AN'), ('erst', 'ERSTELLT'), ('urspr', 'URSPR. FÄLLIG'), ('faellig', 'FÄLLIG'), ('erl', 'ERLEDIGT'),
                     ('quelle', 'QUELLE')):
        l, r = col(c)
        o.append(text(60, l, 72, r + (20 if c in ('von', 'an') else 0), [(label, MONO, 9, DIM, False)]))
    # ---------------- body row: editable fields, colour by conditional formatting only
    y = B0
    DONE = 'Apotheke::Task_Status = "erledigt"'
    LATE = 'Apotheke::Task_Status ≠ "erledigt" and not IsEmpty ( Apotheke::Fälligkeitsdatum ) and Apotheke::Fälligkeitsdatum < Get ( CurrentDate )'
    TODAY = 'Apotheke::Task_Status ≠ "erledigt" and Apotheke::Fälligkeitsdatum = Get ( CurrentDate )'
    bar = [(DONE, {'background-color': rgba(BLU)}), (LATE, {'background-color': rgba(RED)}), (TODAY, {'background-color': rgba(ORG)})]
    o.append(text(y, 0, y + BODY - 1, 3, [(' ', MONO, 10, GRN, False)], fill=GRN, cond=bar))
    o.append(rect(y + BODY - 1, 0, y + BODY, W, LD))
    t, b = y + 9, y + 28
    st = [(DONE, {'color': rgba(BLU)}), (LATE, {'color': rgba(RED)}), (TODAY, {'color': rgba(ORGT)})]
    me = lambda f: [(f, {'color': rgba(INK), 'font-weight': 'bold'})]
    l, r = col('status');  o.append(field(t, l, b, r, 'Apotheke::Task_Status', MONO_BOLD, 10, GRN, True, cond=st, upper=True))
    l, r = col('typ');     o.append(field(t, l, b, r, 'Apotheke::card_type', MONO, 10, MU, upper=True))
    l, r = col('aufgabe'); o.append(field(t, l, b, r, 'Apotheke::Task', SANS_MED, 13, INK))
    l, r = col('patient'); o.append(field(t, l, b, r, 'Apotheke::P_Nr', MONO, 12, MU))   # Ralph: only P_Nr, no related fields
    l, r = col('von');     o.append(field(t, l, b, r + 8, 'Apotheke::M_Nr_assigned_by', MONO, 11, MU,
                                          cond=me('ExecuteSQL ( "SELECT \\"Kürzel\\" FROM \\"Mitarbeiter\\" WHERE \\"M_Nr\\" = ?" ; "" ; "" ; Self ) = $$ICH')))
    l, r = col('an');      o.append(field(t, l, b, r + 8, 'Apotheke::M_Nr', MONO, 11, MU,
                                          cond=me('ExecuteSQL ( "SELECT \\"Kürzel\\" FROM \\"Mitarbeiter\\" WHERE \\"M_Nr\\" = ?" ; "" ; "" ; Self ) = $$ICH')))
    l, r = col('erst');    o.append(field(t, l, b, r, 'Apotheke::Erstellungsdatum', MONO, 12, MU))
    l, r = col('urspr');   o.append(field(t, l, b, r, 'Apotheke::Fälligkeitsdatum_original', MONO, 12, MU,
                                          cond=[('Self = Apotheke::Fälligkeitsdatum', {'color': rgba(DIM)})]))
    l, r = col('faellig'); o.append(field(t, l, b, r, 'Apotheke::Fälligkeitsdatum', MONO, 12, MU, cond=[(LATE, {'color': rgba(RED)})]))
    l, r = col('erl');     o.append(field(t, l, b, r, 'Apotheke::Erledigungsdatum', MONO, 12, BLU))
    l, r = col('quelle');  o.append(field(t, l, b, r, 'Apotheke::Source_Line', SANS, 12, DIM))
    return o, (0, 0, HDR + BODY, W)

def wrap(parts, enc):
    return ('<?xml version="1.0" encoding="UTF-8"?>\n<fmxmlsnippet type="LayoutObjectList">\n'
            '<Layout enclosingRectTop ="%.7f" enclosingRectLeft ="%.7f" enclosingRectBottom ="%.7f" enclosingRectRight ="%.7f">\n' % enc
            + ''.join(parts) + '</Layout></fmxmlsnippet>')

if __name__ == '__main__':
    import sys, xml.etree.ElementTree as ET
    ich = (int(sys.argv[1]), 'Taskliste: Ich bin') if len(sys.argv) > 1 else (0, 'Taskliste: Ich bin')
    parts, enc = build(ich)
    open('taskliste-new.xml', 'w', encoding='utf-8').write(wrap(parts, enc))
    root = ET.parse('taskliste-new.xml').getroot()
    print('objects:', len(root.find('Layout').findall('Object')))
