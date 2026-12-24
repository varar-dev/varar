"""Varar Stave: a parametric display font. python3 build.py -> VararStave-Bold.{ttf,woff2}

Construction: flared chisel strokes, mitred points, diamond bowls, slanted inner bars.
Lowercase maps to the capitals. Main knobs: WAIST and FLARE. See README.md.
"""
from math import hypot
from pathlib import Path
from shutil import copyfile

from shapely.geometry import LineString, Polygon, box
from shapely.geometry.polygon import orient
from shapely.ops import unary_union
from shapely.affinity import translate, scale, rotate
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.feaLib.builder import addOpenTypeFeaturesFromString

# ---- parameters ----
H = 700      # cap height
W = 92       # stave width (punctuation)
T = 88       # stroke thickness (punctuation)
WAIST = 95   # stroke thickness at its middle
FLARE = 126  # stroke thickness at a free end
M = 0.5      # branch slope
Q = 0.3      # shallow slope, for the bars of T, Z, 2, 5, 7
SB = 46      # sidebearing beside a stave
h = T * hypot(1, M) / 2   # half the vertical height of a branch
TOP, BOT = H - h, h       # branch centrelines touching cap height / baseline


# ---- strokes ----
def S(x, y0=0, y1=H):
    """Vertical stave, x = left edge."""
    return box(x, y0, x + W, y1)

def B(*p):
    """Branch polyline: ends and joins cut vertically."""
    out = []
    for (x0, y0), (x1, y1) in zip(p, p[1:]):
        k = T * hypot(1, (y1 - y0) / (x1 - x0)) / 2
        out.append(Polygon([(x0, y0 - k), (x1, y1 - k), (x1, y1 + k), (x0, y0 + k)]))
    return unary_union(out)

def D(x0, y0, x1, y1, t=T):
    """Steep diagonal: ends cut horizontally."""
    k = t * hypot(1, (x1 - x0) / (y1 - y0)) / 2
    return Polygon([(x0 - k, y0), (x0 + k, y0), (x1 + k, y1), (x1 - k, y1)])

def flush(right, y1, left, y0):
    """Falling diagonal whose outer edges end exactly at right (top) and left (bottom)."""
    k = T / 2
    for _ in range(8):
        k = T * hypot(1, (right - left - 2 * k) / (y1 - y0)) / 2
    return D(left + k, y0, right - k, y1)

def U(*s, lo=0, hi=H):
    return unary_union(s).intersection(box(-500, lo, 2000, hi))

def roof(w, y=None):
    y = TOP if y is None else y
    return B((0, y - M * w / 2), (w / 2, y), (w, y - M * w / 2))

def keel(w, y=None):
    y = BOT if y is None else y
    return B((0, y + M * w / 2), (w / 2, y), (w, y + M * w / 2))

def hexa(w, y0=0, y1=H):
    e = M * w / 2
    return unary_union([roof(w, y1 - h), keel(w, y0 + h),
                        S(0, y0 + h + e, y1 - h - e), S(w - W, y0 + h + e, y1 - h - e)])

def dia(cx, cy, r):
    return Polygon([(cx - r, cy), (cx, cy + r), (cx + r, cy), (cx, cy - r)])


G = {}   # name -> (shape, left bearing, right bearing)
def g(name, shape, l=SB, r=SB):
    G[name] = (shape, l, r)

OPEN, DIAG = 22, 10

def L(p, q, a=1, b=1):
    """Flared stroke p->q; a/b switch the flare on at each end. Steep strokes are cut level."""
    (x0, y0), (x1, y1) = p, q
    dx, dy = x1 - x0, y1 - y0
    steep = abs(dy) > .9 * abs(dx)
    c = hypot(1, dx / dy if steep else dy / dx) / 2
    one, two = [], []
    for i in range(25):
        t = i / 24
        flare = (a * max(0, 1 - 2 * t) ** 2 + b * max(0, 2 * t - 1) ** 2)
        k = (WAIST + (FLARE - WAIST) * flare) * c
        x, y = x0 + dx * t, y0 + dy * t
        one.append((x - k, y) if steep else (x, y - k))
        two.append((x + k, y) if steep else (x, y + k))
    return Polygon(one + two[::-1])

def P(*pts, a=0, b=0):
    """Polyline with sharp mitred corners; a/b flare its free ends."""
    pts = list(pts); parts = []
    def inset(p, q):
        return (p[0] + (q[0] - p[0]) * .45, p[1] + (q[1] - p[1]) * .45)
    first, last = pts[0], pts[-1]
    core = pts[:]
    if a:
        parts.append(L(first, pts[1], 1, 0)); core[0] = inset(first, pts[1])
    if b:
        parts.append(L(last, pts[-2], 1, 0)); core[-1] = inset(last, pts[-2])
    parts.append(LineString(core).buffer(WAIST / 2, cap_style=2, join_style=2, mitre_limit=6))
    return unary_union(parts)

def ringd(cx, cy, rx, ry):
    """Diamond bowl."""
    o = Polygon([(cx - rx, cy), (cx, cy + ry), (cx + rx, cy), (cx, cy - ry)])
    j = dict(join_style=2, mitre_limit=8)
    return o.buffer(WAIST / 2, **j).difference(o.buffer(-WAIST / 2, **j))

def V_(x, y0=0, y1=H, a=1, b=1):
    return L((x, y0), (x, y1), a, b)

X = FLARE / 2            # centre of a left stave
EDGE = WAIST / 2 + 6     # centre of a bar at cap height / baseline
HI, LO = H - EDGE, EDGE

# ---- letters ----
def Ashape():
    outer = Polygon([(40, 0), (215, H), (390, 0)])
    return U(L((55, 0), (215, H), 1, 0), L((375, 0), (215, H), 1, 0),
             P((0, 285), (430, 125)).intersection(outer))
g('A', Ashape(), DIAG, DIAG)
g('B', U(V_(X), P((X, HI + 37), (318, 525), (X, 372)), P((X, 372), (336, 195), (X, LO - 37))), SB, OPEN - 6)
g('C', U(P((318, H), (64, 350), (318, 0), a=1, b=1)), 18, OPEN - 6)
g('D', U(V_(X), P((X, HI + 34), (330, 470), (330, 230), (X, LO - 34))), SB, 30)
def Ebar(x, r=335, m=295):
    return [L((x, LO), (x + r, LO), 0, 1), L((x, 325), (x + m, 415), 0, 1), L((x, HI), (x + r, HI), 0, 1)]
g('E', U(V_(X), *Ebar(X, 275, 235)), SB, OPEN)
g('F', U(V_(X), *Ebar(X, 275, 230)[1:]), SB, OPEN - 8)
g('G', U(P((318, H), (64, 350), (300, 25), a=1), L((302, 0), (302, 405), 1, 0), L((310, 357), (192, 357), 0, 1)), 18, SB)
g('H', U(V_(X), V_(345), P((X, 400), (345, 300))))
g('I', V_(X))
g('J', U(P((235, H), (235, 175), (25, 25), a=1, b=0)), OPEN - 6, SB)
g('K', U(V_(X), L((85, 325), (325, H), 0, 1), L((130, 420), (338, 0), 0, 1)), SB, DIAG)
g('L', U(V_(X), L((X, LO), (322, LO), 0, 1)), SB, OPEN - 8)
g('M', U(V_(X), V_(455), P((X, H - 20), (257, 330), (455, H - 20))))
g('N', U(V_(X), V_(365), L((X + 5, H), (360, 0), 0, 0)))
def Oshape(rx=150):
    return U(L((205, H), (205 - rx, 350), 0, 0), L((205 - rx, 350), (205, 0), 0, 0),
             L((205, H), (205 + rx, 350), 0, 0), L((205 + rx, 350), (205, 0), 0, 0))
g('O', Oshape(), 18, 18)
g('P', U(V_(X), P((X, HI + 37), (330, 490), (X, 300))), SB, OPEN - 14)
g('Q', U(Oshape(), L((225, 215), (365, 0), 0, 1)), 18, 14)
g('R', U(V_(X), P((X, HI + 37), (330, 505), (X, 335)), L((165, 385), (338, 0), 0, 1)), SB, DIAG)
g('S', U(P((330, HI), (62, HI), (62, 452), (318, 262), (318, LO), (40, LO), a=1, b=1)), 28, 30)
g('T', U(V_(185, b=0), L((0, HI), (370, HI))), 12, 12)
g('U', U(P((X, H), (X, 210), (202, 38), (345, 210), (345, H), a=1, b=1)), SB, SB)
g('V', U(L((55, H), (210, 0), 1, 0), L((365, H), (210, 0), 1, 0)), DIAG, DIAG)
g('W', U(L((55, H), (165, 0), 1, 0), L((280, 560), (165, 0), 0, 0), L((280, 560), (395, 0), 0, 0),
         L((505, H), (395, 0), 1, 0)), DIAG, DIAG)
g('X', U(L((60, 0), (340, H)), L((340, 0), (60, H))), DIAG, DIAG)
g('Y', U(L((55, H), (205, 300), 1, 0), L((355, H), (205, 300), 1, 0), V_(205, 0, 330, 1, 0)), DIAG, DIAG)
g('Z', U(L((0, HI), (345, HI), 1, 0), L((0, LO), (345, LO), 0, 1), flush(345, H - 20, 0, 20)), OPEN, OPEN)

# AE, Oslash, Aring and accents
ax = 300
g('AE', U(L((55, 0), (ax + 5, H), 1, 0), V_(ax, 0, H, 1, 0), *Ebar(ax, 270, 230),
          P((60, 215), (ax, 215)).intersection(Polygon([(55, 0), (ax, H), (ax, 0)]))), DIAG, OPEN)
g('Oslash', U(Oshape(), D(45, -45, 365, H + 45, 50), lo=-45, hi=H + 45), 12, 12)
def ring_(cx):
    return dia(cx, 822, 96).difference(dia(cx, 822, 40))
def dots(cx):
    return unary_union([dia(cx - 88, 800, 62), dia(cx + 88, 800, 62)])
g('Aring', Ashape().union(ring_(215)), DIAG, DIAG)
g('Adieresis', Ashape().union(dots(215)), DIAG, DIAG)
g('Odieresis', G['O'][0].union(dots(205)), 18, 18)
g('Udieresis', G['U'][0].union(dots(202)))
g('Eacute', G['E'][0].union(D(165, 745, 240, 875, 78)), SB, OPEN)

# ---- digits (tabular) ----
F, FA = 360, 420
f = M * F / 2
def dg(name, shape):
    x0, _, x1, _ = shape.bounds
    p = (FA - (x1 - x0)) / 2
    g(name, shape, p, p)
dg('zero', U(LineString([(180, 20), (54, 200), (54, 500), (180, 680), (306, 500), (306, 200), (180, 20)])
             .buffer(1).union(Polygon([(180, 20), (54, 200), (54, 500), (180, 680), (306, 500), (306, 200)]))
             .buffer(WAIST / 2 - 1, join_style=2, mitre_limit=6)
             .difference(Polygon([(180, 20), (54, 200), (54, 500), (180, 680), (306, 500), (306, 200)])
                         .buffer(-WAIST / 2, join_style=2, mitre_limit=6))))
dg('one', U(V_(230), L((235, 640), (60, 500), 0, 1)))
dg('two', U(P((35, 545), (175, 645), (308, 505), (75, 60), a=1), L((25, LO), (345, LO), 0, 1)))
dg('three', U(P((25, HI), (290, HI), (140, 410), (312, 235), (30, 25), a=1, b=0)))
dg('four', U(L((235, H), (62, 215), 1, 0), L((15, 215), (365, 215), 0, 1), V_(262, 0, 420)))
dg('five', U(P((325, HI), (68, HI), (68, 415), (312, 245), (30, 25), a=1, b=0)))
six = U(ringd(182, 215, 126, 178), L((58, 215), (262, H), 0, 1))
dg('six', six)
dg('seven', U(L((10, HI), (345, HI), 1, 0), L((292, H - 30), (110, 0), 0, 1)))
dg('eight', U(ringd(180, 535, 106, 140), ringd(180, 200, 126, 165)))
dg('nine', rotate(six, 180, origin=(180, H / 2)))

# ---- punctuation ----
dot = dia(76, 76, 76)
comma = unary_union([dot, D(88, 60, 30, -110, 72)])
g('period', dot, 24, 24)
g('comma', comma, 24, 24)
g('colon', dot.union(translate(dot, 0, 330)), 28, 28)
g('semicolon', comma.union(translate(dot, 0, 330)), 28, 28)
g('exclam', dot.union(Polygon([(20, H), (132, H), (112, 215), (40, 215)])), 34, 34)
g('question', U(roof(F), S(F - W, 420, TOP - f), flush(F, 430, 124, 215)).union(translate(dot, 105, 0)), 20, 24)
g('hyphen', B((0, 320), (220, 320 + Q * 220)), 30, 30)
g('endash', B((0, 290), (400, 290 + Q * 400)), 30, 30)
g('emdash', B((0, 260), (620, 260 + Q * 620)), 30, 30)
g('slash', D(50, -60, 300, 760), 10, 10)
g('parenleft', unary_union([S(0, 118, 582), B((0, 180), (190, -10)), B((0, 520), (190, 710))]), 40, 16)
g('parenright', scale(G['parenleft'][0], -1, 1, origin=(95, 0)), 16, 40)
tick = Polygon([(0, H), (100, H), (72, 470), (28, 470)])
g('quotesingle', tick, 28, 28)
g('quotedbl', tick.union(translate(tick, 140)), 28, 28)
rq = D(75, H, 35, 500, 80)
lq = rotate(rq, 180)
g('quoteright', rq, 24, 24); g('quoteleft', lq, 24, 24)
g('quotedblright', rq.union(translate(rq, 135)), 24, 24)
g('quotedblleft', lq.union(translate(lq, 135)), 24, 24)
g('plus', unary_union([S(124, 160, 540), B((0, 350 - Q * 180), (360, 350 + Q * 180))]), 34, 34)
g('ampersand', U(B((40, 574), (180, TOP), (320, 574)), S(40, 470, 574), S(208, 455, 574),
                 D(95, 510, 392, 0), D(262, 500, 52, 205), S(0, 156, 235),
                 B((0, 156), (200, BOT), (430, BOT + 115))), 30, 16)
g('at', hexa(560).union(
    dia(280, 350, 120).difference(dia(280, 350, 45))), SB, SB)
g('numbersign', U(D(110, 0, 190, H, 84), D(290, 0, 370, H, 84), B((0, 170), (480, 290)), B((0, 410), (480, 530))), 20, 20)
g('arrowright', unary_union([B((250, 570), (470, 350), (250, 130)), B((0, 350), (430, 350.01))]), 34, 34)

UNI = {'AE': 'Æ', 'Oslash': 'Ø', 'Aring': 'Å', 'Adieresis': 'Ä', 'Odieresis': 'Ö', 'Udieresis': 'Ü', 'Eacute': 'É',
       'period': '.', 'comma': ',', 'colon': ':', 'semicolon': ';', 'exclam': '!', 'question': '?', 'hyphen': '-',
       'endash': '–', 'emdash': '—', 'slash': '/', 'parenleft': '(', 'parenright': ')', 'quotesingle': "'",
       'quotedbl': '"', 'quoteright': '’', 'quoteleft': '‘', 'quotedblright': '”', 'quotedblleft': '“', 'plus': '+',
       'ampersand': '&', 'at': '@', 'numbersign': '#', 'arrowright': '→'}
UNI.update({n: str(i) for i, n in enumerate('zero one two three four five six seven eight nine'.split())})
UNI.update({c: c for c in 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'})

FEA = """
languagesystem DFLT dflt; languagesystem latn dflt;
@A=[A Aring Adieresis]; @O=[O Q C G Oslash Odieresis]; @V=[V Y]; @P=[period comma];
feature kern {
  pos @A @V -74; pos @V [@A AE] -74; pos @A T -64; pos T [@A AE] -64;
  pos @A @O -12; pos @O @A -12; pos @V @O -20; pos @O @V -20;
  pos R @V -34; pos R T -14; pos [P F] [@A AE] -66; pos L @V -84; pos L T -70;
  pos [T V Y] @P -90; pos [P F] @P -100; pos K @O -24; pos @A @A 8; pos [R K] [@A AE] 6;
} kern;
"""

def pen_glyph(shape, dx):
    pen = TTGlyphPen(None)
    shape = shape.buffer(0).simplify(0.12)
    for p in ([shape] if shape.geom_type == 'Polygon' else shape.geoms):
        if p.area < 60:
            continue
        p = orient(p, -1)   # TrueType: outer contours clockwise
        for ring_ in [p.exterior, *p.interiors]:
            if Polygon(ring_).area < 60:
                continue
            pts = [(round(x + dx), round(y)) for x, y in ring_.coords[:-1]]
            pen.moveTo(pts[0])
            for q in pts[1:]:
                pen.lineTo(q)
            pen.closePath()
    return pen.glyph()

def build(out=str(Path(__file__).parent / 'VararStave-Bold')):
    order = ['.notdef', 'space'] + list(G)
    glyphs, metrics = {}, {}
    nd = box(50, 0, 400, H).difference(box(110, 60, 340, H - 60))
    for n, (s, l, r) in {'.notdef': (nd, 50, 50), **G}.items():
        x0, _, x1, _ = s.bounds
        glyphs[n] = pen_glyph(s, l - x0)
        metrics[n] = (round(x1 - x0 + l + r), round(l))
    glyphs['space'] = TTGlyphPen(None).glyph(); metrics['space'] = (210, 0)
    cmap = {32: 'space', 160: 'space'}
    for n, c in UNI.items():
        cmap[ord(c)] = n
        if len(c.lower()) == 1:
            cmap[ord(c.lower())] = n
    fb = FontBuilder(1000, isTTF=True)
    fb.setupGlyphOrder(order); fb.setupCharacterMap(cmap); fb.setupGlyf(glyphs)
    fb.setupHorizontalMetrics(metrics)
    fb.setupHorizontalHeader(ascent=930, descent=-170)
    fb.setupNameTable({'familyName': 'Varar Stave', 'styleName': 'Bold', 'uniqueFontIdentifier': 'VararStave-Bold-0.2',
                       'fullName': 'Varar Stave Bold', 'psName': 'VararStave-Bold', 'version': 'Version 0.200'})
    fb.setupOS2(sTypoAscender=930, sTypoDescender=-170, sTypoLineGap=0, usWinAscent=930, usWinDescent=170,
                version=4, sCapHeight=H, sxHeight=H, usWeightClass=700, fsSelection=0x20 | 0x80, fsType=0)
    fb.setupPost(); fb.font['head'].macStyle = 1
    addOpenTypeFeaturesFromString(fb.font, FEA)
    # Fixed timestamps, so an unchanged source rebuilds to identical files.
    fb.font.recalcTimestamp = False
    fb.font['head'].created = fb.font['head'].modified = 3880915200  # 2026-12-24, in seconds since 1904
    fb.save(out + '.ttf')
    fb.font.flavor = 'woff2'; fb.font.save(out + '.woff2')
    print(len(order), 'glyphs')

if __name__ == '__main__':
    build()
    here = Path(__file__).resolve().parent
    site = here.parent / 'typescript/packages/website/public/fonts'
    copyfile(here / 'VararStave-Bold.woff2', site / 'VararStave-Bold.woff2')
