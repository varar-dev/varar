"""Varar Stave: a parametric display font. python3 build.py -> VararStave-Bold.{ttf,woff2}

Construction: flared chisel strokes, mitred points, diamond bowls, slanted inner bars.
Letters and digits are skeletons: lines, and how each line ends (see "skeletons" below). Their
outlines are computed. Lowercase maps to the capitals. Main knobs: WAIST and FLARE. See README.md.
"""
from math import asin, atan2, cos, hypot, sin, sqrt
from pathlib import Path
from typing import NamedTuple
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

# ---- outlines of single strokes ----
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

def tip(p, q):
    """A stroke that is free at p and bends at q: flared at p, and squared off at q, so that its
    level cut never shows beside the bend."""
    (x0, y0), (x1, y1) = p, q
    d = hypot(x0 - x1, y0 - y1)
    ux, uy = (x0 - x1) / d * 3000, (y0 - y1) / d * 3000   # from q back towards p
    side = Polygon([(x1 - uy, y1 + ux), (x1 + uy, y1 - ux), (x1 + uy + ux, y1 - ux + uy), (x1 - uy + ux, y1 + ux + uy)])
    return L(p, q, 1, 0).intersection(side)

def P(*pts, a=0, b=0):
    """Polyline with sharp mitred corners; a/b flare its free ends."""
    pts = list(pts); parts = []
    def inset(p, q):
        return (p[0] + (q[0] - p[0]) * .45, p[1] + (q[1] - p[1]) * .45)
    first, last = pts[0], pts[-1]
    core = pts[:]
    if a:
        parts.append(tip(first, pts[1])); core[0] = inset(first, pts[1])
    if b:
        parts.append(tip(last, pts[-2])); core[-1] = inset(last, pts[-2])
    parts.append(LineString(core).buffer(WAIST / 2, cap_style=2, join_style=2, mitre_limit=6))
    return unary_union(parts)

def aim(a, c, side, over=40):
    """Where to end an unflared stroke from a so that its edge runs exactly through the corner c,
    and on a little into the stave there. side: +1 if c is left of the direction of travel, else -1."""
    vx, vy = c[0] - a[0], c[1] - a[1]
    d = hypot(vx, vy)
    ang = atan2(vy, vx) - side * asin(WAIST / 2 / d)
    r = sqrt(d * d - (WAIST / 2) ** 2) + over
    return (a[0] + r * cos(ang), a[1] + r * sin(ang))

def strip(e1, c1, e2, c2):
    """Unflared stroke between two flared ends e1 and e2: one edge runs through the corner c1, the
    other through c2. Kept to the box that e1 and e2 span; the ends it joins cover the rest."""
    vx, vy = c2[0] - c1[0], c2[1] - c1[1]
    d = hypot(vx, vy)
    mid = ((c1[0] + c2[0]) / 2, (c1[1] + c2[1]) / 2)
    for s in (1, -1):
        ang = atan2(vy, vx) + s * asin(WAIST / d)
        ux, uy = cos(ang), sin(ang)
        side = lambda p, o: ux * (p[1] - o[1]) - uy * (p[0] - o[0])
        if side(e1, c1) * side(mid, c1) > 0 and side(e2, c2) * side(mid, c2) > 0:
            break
    else:
        raise ValueError(f'no stroke fits between {e1} and {e2}')
    far = 3000
    band = Polygon([(c1[0] - far * ux, c1[1] - far * uy), (c1[0] + far * ux, c1[1] + far * uy),
                    (c2[0] + far * ux, c2[1] + far * uy), (c2[0] - far * ux, c2[1] - far * uy)])
    return band.intersection(box(min(e1[0], e2[0]), min(e1[1], e2[1]), max(e1[0], e2[0]), max(e1[1], e2[1])))

# ---- skeletons ----
# A glyph is a few lines. A line is its points plus how it ends, one letter for each end:
#
#   f  free: the stroke flares and is cut level (plumb, if the stroke is shallow)
#   p  plain: no flare. For an end that another stroke hides, or that meets its twin in a point
#   i  into: the point is the flared end of another line; the stroke's edge runs into its corner
#   e  elbow: a bar leaving the end of a stave. Their outer edges meet in one corner
#
# Points in between are sharp bends. Everything else is worked out by `outline`.
X = FLARE / 2            # centre of a left stave
BAR = FLARE / 2          # a bar this far inside cap height / baseline touches the line with its flared ends
BARTOP, BARBOT = H - BAR, BAR

class Line(NamedTuple):
    pts: tuple
    ends: str = 'ff'
    clip: object = None    # keep only what is inside this shape
    reach: float = None    # elbow: how far the bar runs past the stave's centre, if not to its outer edge

class Ring(NamedTuple):
    pts: tuple

def line(*pts, ends='ff', clip=None, reach=None):
    return Line(tuple(pts), ends, clip, reach)

def stave(x, y0=0, y1=H, ends='ff'):
    return line((x, y0), (x, y1), ends=ends)

def ring(*pts):
    """Closed line: a bowl. Every point is a sharp bend."""
    return Ring(tuple(pts))

def diamond(cx, cy, rx, ry):
    return ring((cx - rx, cy), (cx, cy + ry), (cx + rx, cy), (cx, cy - ry))

def near(p, q):
    return abs(p[0] - q[0]) < 1e-6 and abs(p[1] - q[1]) < 1e-6

def end_at(lines, me, p):
    """The end of another line at p, as (is it flared, does that line run up and down there,
    the next point on that line)."""
    for o in lines:
        if o is me or isinstance(o, Ring):
            continue
        for i, j, k in ((0, 1, 0), (-1, -2, 1)):
            if near(o.pts[i], p):
                n = o.pts[j]
                return o.ends[k] == 'f', abs(n[1] - p[1]) > abs(n[0] - p[0]), n
    raise ValueError(f'no line ends at {p}')

def corner(lines, me, e, toward):
    """The corner of the flared end at e that lies nearest toward."""
    flared, upright, _ = end_at(lines, me, e)
    if not flared:
        raise ValueError(f'the end at {e} is not flared, so it has no corner to run into')
    if upright:
        return (e[0] + (BAR if toward[0] > e[0] else -BAR), e[1])
    return (e[0], e[1] + (BAR if toward[1] > e[1] else -BAR))

def into(lines, me, e, a):
    """The point to draw to, so that the stroke from a runs into the corner of the flared end at e."""
    c = corner(lines, me, e, a)
    cross = (c[0] - a[0]) * (e[1] - a[1]) - (c[1] - a[1]) * (e[0] - a[0])
    return aim(a, c, -1 if cross > 0 else 1)

def beyond(lines, me, e, a):
    """Where a stroke that comes from a and runs into the flared end at e must not show, near e:
    past the end's face, and past its centre line."""
    n = end_at(lines, me, e)[2]
    d = hypot(e[0] - n[0], e[1] - n[1])
    ux, uy = (e[0] - n[0]) / d * 250, (e[1] - n[1]) / d * 250   # out through the face
    vx, vy = (-uy, ux) if (a[0] - e[0]) * -uy + (a[1] - e[1]) * ux < 0 else (uy, -ux)   # away from a
    past = Polygon([(e[0] - uy, e[1] + ux), (e[0] + uy, e[1] - ux), (e[0] + uy + ux, e[1] - ux + uy), (e[0] - uy + ux, e[1] + ux + uy)])
    far = Polygon([(e[0] - ux, e[1] - uy), (e[0] + ux, e[1] + uy), (e[0] + ux + vx, e[1] + uy + vy), (e[0] - ux + vx, e[1] - uy + vy)])
    return past.union(far)

def stroke(ln, lines):
    """Outline of one line that is no elbow."""
    if isinstance(ln, Ring):
        o = Polygon(ln.pts)
        j = dict(join_style=2, mitre_limit=8)
        return o.buffer(WAIST / 2, **j).difference(o.buffer(-WAIST / 2, **j))
    pts, (a, b) = list(ln.pts), ln.ends
    if len(pts) == 2 and a == b == 'i':
        s = strip(pts[0], corner(lines, ln, pts[0], pts[1]), pts[1], corner(lines, ln, pts[1], pts[0]))
    elif len(pts) == 2 and 'i' not in ln.ends:
        s = L(pts[0], pts[1], a == 'f', b == 'f')
    else:
        if a == 'i':
            pts[0] = into(lines, ln, ln.pts[0], ln.pts[1])
        if b == 'i':
            pts[-1] = into(lines, ln, ln.pts[-1], ln.pts[-2])
        s = P(*pts, a=a == 'f', b=b == 'f')
        for end, e, nxt in ((a, ln.pts[0], ln.pts[1]), (b, ln.pts[-1], ln.pts[-2])):
            if end == 'i':
                s = s.difference(beyond(lines, ln, e, nxt))
    return s if ln.clip is None else s.intersection(ln.clip)

def elbow(ln, lines, body):
    """A bar that leaves the end of a stave, as (bar, dip). The bar starts at the stave's outer edge,
    flared, and keeps inside the body there. The dip is the sliver between the bar's concave outer
    edge and cap height / baseline: cut from the glyph, it ends the stave on the bar's curve."""
    (x, y), (x1, y1) = ln.pts
    if ln.ends[0] != 'e' or y != y1 or y not in (BARTOP, BARBOT):
        raise ValueError(f'an elbow starts a level bar at BARTOP or BARBOT, not {ln.pts}')
    top = y == BARTOP
    flared = end_at(lines, ln, (x, H if top else 0))[0]
    right = x1 > x
    reach = ln.reach if ln.reach is not None else BAR if flared else WAIST / 2   # to the stave's outer edge
    x0 = x - reach if right else x + reach
    bar = L((x0, y), (x1, y), 1, ln.ends[1] == 'f')
    ahead = box(x, 0, 3000, H) if right else box(-3000, 0, x, H)
    lo, hi = min(x0, x1), max(x0, x1)
    dip = (box(lo, y, hi, H) if top else box(lo, 0, hi, y)).difference(bar)
    return bar.intersection(body.union(ahead)), dip

def is_elbow(ln):
    return isinstance(ln, Line) and 'e' in ln.ends

def strokes(lines):
    """The outline of each line that is no elbow, in order: a glyph pulled apart."""
    return [U(stroke(ln, lines)) for ln in lines if not is_elbow(ln)]

def outline(lines):
    """The outline of a skeleton."""
    body = unary_union([stroke(ln, lines) for ln in lines if not is_elbow(ln)])
    bars = [elbow(ln, lines, body) for ln in lines if is_elbow(ln)]
    return U(body, *[b for b, _ in bars]).difference(unary_union([d for _, d in bars]))

SKEL = {}   # name -> lines
def glyph(name, *lines, l=SB, r=SB):
    SKEL[name] = lines
    g(name, outline(lines), l, r)

# ---- letters ----
glyph('A', line((55, 0), (215, H), ends='fp'), line((375, 0), (215, H), ends='fp'),
      line((0, 285), (430, 125), ends='pp', clip=Polygon([(40, 0), (215, H), (390, 0)])), l=DIAG, r=DIAG)
glyph('B', stave(X), line((X, H), (318, 525), (X, 372), ends='ip'), line((X, 372), (336, 195), (X, 0), ends='pi'), r=OPEN - 6)
glyph('C', line((318, H), (64, 350), (318, 0)), l=18, r=OPEN - 6)
glyph('D', stave(X), line((X, H), (330, 470), (330, 230), (X, 0), ends='ii'), r=30)
def Ebars(x, r, m, **top):
    """Bottom, middle and top bar of an E whose stave is centred at x."""
    return [line((x, BARBOT), (x + r, BARBOT), ends='ef'), line((x, 325), (x + m, 415), ends='pf'),
            line((x, BARTOP), (x + r, BARTOP), ends='ef', **top)]
glyph('E', stave(X), *Ebars(X, 275, 235), r=OPEN)
glyph('F', stave(X), *Ebars(X, 275, 230)[1:], r=OPEN - 8)
glyph('G', line((318, H), (64, 350), (302, 0), ends='fi'), line((302, 0), (302, 405), ends='fp'),
      line((310, 357), (192, 357), ends='pf'), l=18)
glyph('H', stave(X), stave(345), line((X, 400), (345, 300), ends='pp'))
glyph('I', stave(X))
glyph('J', line((235, H), (235, 260), (50, 0)), l=OPEN - 6)
glyph('K', stave(X), line((85, 325), (325, H), ends='pf'), line((130, 420), (338, 0), ends='pf'), r=DIAG)
glyph('L', stave(X), line((X, BARBOT), (322, BARBOT), ends='ef'), r=OPEN - 8)
glyph('M', stave(X), stave(455), line((X, H), (257, 330), (455, H), ends='ii'))
glyph('N', stave(X), stave(365), line((X, H), (365, 0), ends='ii'))
O = diamond(205, 350, 150, 350)
glyph('O', O, l=18, r=18)
glyph('P', stave(X), line((X, H), (330, 490), (X, 300), ends='ip'), r=OPEN - 14)
glyph('Q', O, line((225, 215), (365, 0), ends='pf'), l=18, r=14)
glyph('R', stave(X), line((X, H), (330, 505), (X, 335), ends='ip'), line((165, 385), (338, 0), ends='pf'), r=DIAG)
glyph('S', line((62, BARTOP), (330, BARTOP), ends='ef'), line((62, H), (62, 452), (318, 262), (318, 0), ends='pp'),
      line((318, BARBOT), (40, BARBOT), ends='ef'), l=28, r=30)
glyph('T', stave(185, 0, BARTOP, ends='fp'), line((0, BARTOP), (370, BARTOP)), l=12, r=12)
glyph('U', line((X, H), (X, 210), (202, 38), (345, 210), (345, H)))
glyph('V', line((55, H), (210, 0), ends='fp'), line((365, H), (210, 0), ends='fp'), l=DIAG, r=DIAG)
glyph('W', line((55, H), (165, 0), ends='fp'), line((280, 560), (165, 0), ends='pp'), line((280, 560), (395, 0), ends='pp'),
      line((505, H), (395, 0), ends='fp'), l=DIAG, r=DIAG)
glyph('X', line((60, 0), (340, H)), line((340, 0), (60, H)), l=DIAG, r=DIAG)
glyph('Y', line((55, H), (205, 300), ends='fp'), line((355, H), (205, 300), ends='fp'), stave(205, 0, 330, ends='fp'), l=DIAG, r=DIAG)
glyph('Z', line((0, BARTOP), (345, BARTOP)), line((0, BARBOT), (345, BARBOT)),
      line((345, BARTOP), (0, BARBOT), ends='ii'), l=OPEN, r=OPEN)

# AE, Oslash, Aring and accents
ax = 300
glyph('AE', line((55, 0), (ax + 5, H), ends='fp'), stave(ax, ends='fp'),
      line((60, 215), (ax, 215), ends='pp', clip=Polygon([(55, 0), (ax, H), (ax, 0)])),
      *Ebars(ax, 270, 230, reach=WAIST * hypot(1, (ax - 50) / H) / 2 - 5),   # the top bar starts at the diagonal's apex
      l=DIAG, r=OPEN)
g('Oslash', U(G['O'][0], D(45, -45, 365, H + 45, 50), lo=-45, hi=H + 45), 12, 12)
def ring_(cx):
    return dia(cx, 822, 96).difference(dia(cx, 822, 40))
def dots(cx):
    return unary_union([dia(cx - 88, 800, 62), dia(cx + 88, 800, 62)])
g('Aring', G['A'][0].union(ring_(215)), DIAG, DIAG)
g('Adieresis', G['A'][0].union(dots(215)), DIAG, DIAG)
g('Odieresis', G['O'][0].union(dots(205)), 18, 18)
g('Udieresis', G['U'][0].union(dots(202)))
g('Eacute', G['E'][0].union(D(165, 745, 240, 875, 78)), SB, OPEN)

# ---- digits (tabular) ----
F, FA = 360, 420
f = M * F / 2
def centred(name, shape):
    x0, _, x1, _ = shape.bounds
    p = (FA - (x1 - x0)) / 2
    g(name, shape, p, p)
def digit(name, *lines):
    SKEL[name] = lines
    centred(name, outline(lines))
digit('zero', ring((180, 20), (54, 200), (54, 500), (180, 680), (306, 500), (306, 200)))
digit('one', stave(230), line((235, 640), (60, 500), ends='pf'))
digit('two', line((35, 545), (175, 645), (308, 505), (25, BARBOT), ends='fi'), line((25, BARBOT), (345, BARBOT)))
digit('three', line((25, BARTOP), (376, BARTOP)), line((376, BARTOP), (140, 410), (312, 235), (30, 25), ends='ip'))
digit('four', line((235, H), (62, 215), ends='fp'), line((15, 215), (365, 215), ends='pf'), stave(262, 0, 420))
digit('five', line((68, BARTOP), (325, BARTOP), ends='ef'), line((68, H), (68, 415), (312, 245), (30, 25), ends='pp'))
digit('six', diamond(182, 215, 126, 178), line((58, 215), (262, H), ends='pf'))
digit('seven', line((10, BARTOP), (345, BARTOP)), line((345, BARTOP), (110, 0), ends='if'))
digit('eight', diamond(180, 535, 106, 140), diamond(180, 200, 126, 165))
centred('nine', rotate(G['six'][0], 180, origin=(180, H / 2)))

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
