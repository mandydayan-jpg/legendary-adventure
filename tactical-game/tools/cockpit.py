"""Inside of the vehicles: python cockpit.py pickup -> .cache/out/cars/<name>_in_raw.npz and <name>_in.json
Built on the inner side of the body from cars.py. No make, name or design of a manufacturer is copied.
Groups: body = fixed inside, door = lining of the left front door, sw = steering wheel (own axes, hub at the origin), lever = gear lever."""
import json
import sys
import time
import numpy as np
import shapely
from shapely.geometry import Polygon
from shapely.ops import unary_union
from scipy.interpolate import CubicSpline
import cars
from carkit import *
from cabinkit import *
from carparts import band

# Eye of the driver, middle of the steering wheel, how far its top leans away, radius of the rim and thickness of the grip.
# The eye is that of a man of 1.80 m who leans on the seat back with his feet on the pedals, see seated.py. The seat of the driver stands further forward and lower.
EYE = np.array([-.37, -.024, 1.573])
HUB, LEAN, RIM_R, TUBE = np.array([-.37, .388, 1.208]), 25.0, .186, .0155
SEAT, SEAT_L = (.37, -.150, .848), (-.37, -.037, .823)
# The camera of the driver stands a little behind and above the eye, so that both hands and the mirrors are in the picture. The head turns about the neck.
LOOK, NECK = EYE + [0, -.060, .020], EYE + [0, -.101, -.144]
# Instruments: middle of the opening and half of its size.
BIN = dict(x=-.37, z=1.176, a=.192, b=.088, e=4.2)


class Dash:
    """Surface of the dashboard: x across the car, t along its section from the windscreen over the nose and down."""

    def __init__(self, bow):
        q = np.array([(1.078, 1.172), (1.03, 1.181), (.96, 1.187), (.88, 1.190), (.80, 1.190), (.735, 1.185), (.692, 1.172), (.666, 1.150), (.655, 1.120), (.6545, 1.085), (.661, 1.03), (.677, .96), (.704, .88), (.745, .80), (.800, .735)])
        d = np.append(0, np.cumsum(np.linalg.norm(np.diff(q, axis=0), axis=1)))
        p = CubicSpline(d, q)(np.linspace(0, d[-1], 1201))
        l = np.append(0, np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1)))
        self.f, self.end, self.l, self.p, self.bow = CubicSpline(l[::30], p[::30]), float(l[-1]), l, p, bow
        self.nose = int(np.argmin(np.abs(p[:, 1] - 1.150) + (p[:, 0] > .70) * 9))
        self.tn = float(l[self.nose])

    def ty(self, y):
        """Place on the upper side."""
        i = slice(0, self.nose)
        return float(np.interp(-y, -self.p[i, 0], self.l[i]))

    def tz(self, z):
        """Place on the front."""
        i = slice(self.nose - 30, None)
        return float(np.interp(-z, -self.p[i, 1], self.l[i]))

    def __call__(self, q):
        x, t = q[:, 0], q[:, 1]
        p = self.f(np.clip(t, 0, self.end))
        w = np.abs(x) / .78
        k = 1 - smooth(0, self.tn, t)
        return np.stack([x, p[:, 0] - k * self.bow * x ** 2 + .034 * w ** 3 * (1 - k), p[:, 1] - .010 * w ** 2.4 * smooth(self.tn + .05, 0, t)], 1)


def dashboard(m, D, cab):
    XD = .772
    tz, ty = D.tz, D.ty
    zr = lambda x0, x1, za, zb, r=0.0: Polygon(ring([(x0, tz(za), r), (x1, tz(za), r), (x1, tz(zb), r), (x0, tz(zb), r)], .006))
    put = dict(mirror=False, lods=(0, 1), line=False, flip=True)
    b = BIN
    o = egg(b['a'] * .955, b['b'] * .955, b['e'], 96, b['x'], b['z'])
    lo = o[o[:, 1] < 1.148]
    lo = lo[np.argsort(-lo[:, 0])]
    ax = b['a'] * .955
    opening = Polygon([(b['x'] - ax, ty(.87)), (b['x'] + ax, ty(.87)), (b['x'] + ax, tz(1.1499)), *[(x, tz(z)) for x, z in lo], (b['x'] - ax, tz(1.1499))]).buffer(0)
    # Upper side with the slot for the windscreen and a loudspeaker in the middle.
    slot = Polygon(ring([(-.56, ty(1.006), .008), (.56, ty(1.006), .008), (.56, ty(.984), .008), (-.56, ty(.984), .008)], .006))
    spk = Polygon(rect(.190, .080, .026, 0, ty(.885)))
    top = Polygon(ring([(-XD, .003), (XD, .003), (XD, tz(1.140)), (-XD, tz(1.140))]))
    panel(m, D, top.difference(unary_union([opening, slot, spk])), 'pad', (.055, .035), JOINT, **put)
    panel(m, D, slot, 'grille', (.08, .03), None, drop=.006, uv=lambda q, p: np.stack([q[:, 0] * 1.0, q[:, 1]], 1), **put)
    panel(m, D, spk, 'grille', (.05, .03), JOINT, drop=.0004, uv=lambda q, p: np.stack([q[:, 0], q[:, 1]], 1), **put)
    for x0, x1 in ((-XD + .012, b['x'] - ax - .012), (b['x'] + ax + .012, XD - .012)):
        stitch(m, D, [(x, tz(1.153)) for x in np.linspace(x0, x1, 40)], mirror=False)
    # Trim across the car with the outer vents.
    whole = opening.buffer(.004)
    vents = {.665: Polygon(rect(.142, .047, .013, .665, tz(1.1095))), .079: Polygon(rect(.131, .047, .013, .079, tz(1.1095)))}
    left = lambda g: shapely.transform(g, lambda q: q * [-1, 1])
    side = vents[.665].buffer(-.002)
    panel(m, D, zr(.1645, XD, 1.140, 1.080).difference(side), 'satin', (.05, .03), JOINT, **put)
    panel(m, D, zr(-XD, -.40, 1.140, 1.080).difference(unary_union([left(side), whole])), 'satin', (.05, .03), JOINT, **put)
    vent(m, spot(D, .665, tz(1.1095)), .142, .047, .013, mirror=True, frame_mat='gloss')
    # Middle: vents, warning light button, heating and cooling.
    mid = [vents[.079].buffer(-.002), left(vents[.079].buffer(-.002))]
    panel(m, D, zr(-.158, .158, 1.140, .968).difference(unary_union(mid)), 'gloss', (.05, .03), JOINT, **put)
    vent(m, spot(D, .079, tz(1.1095)), .131, .047, .013, mirror=True)
    panel(m, D, zr(.1580, .1645, 1.140, .800), 'satin', (.05, .03), JOINT, **{**put, 'mirror': True})
    button(m, spot(D, 0, tz(1.1095)), .0215, .0215, .0026, 'hard', 'hazard', .0165)
    for i, row in enumerate((('ac', 'defrost', 'rear', 'recirc'), ('minus', 'fan', 'plus', 'auto'))):
        for j, s in enumerate(row):
            button(m, spot(D, -.0465 + .031 * j, tz(1.0365 - .0215 * i)), .0285, .0185, .0022, 'hard', s, .0145)
    for x in (-.106, .106):
        knob(m, spot(D, x, tz(1.026)), .0225, .019)
    # Shelf and sockets below, then the lower edge.
    shelf = Polygon(rect(.230, tz(.872) - tz(.950), .014, 0, (tz(.872) + tz(.950)) / 2))
    usb = [Polygon(rect(.0150, .0075, .0025, x, tz(.848))) for x in (-.028, .028)]
    panel(m, D, zr(-.158, .158, .968, .800).difference(unary_union([shelf, *usb])), 'hard', (.05, .035), JOINT, **put)
    F = spot(D, 0, (tz(.872) + tz(.950)) / 2)
    tunnel(m, F, rect(.230, tz(.872) - tz(.950), .014), .095, 'hard', .06, 'hard')
    for x in (-.028, .028):
        F = spot(D, x, tz(.848))
        tunnel(m, F, rect(.0150, .0075, .0025), .012, 'satin', .0, lods=(0,))
        icon(m, F @ pose((0, .0125, 0)), 'usb', .010)
    # Passenger side: glove box with its handle.
    glove = zr(.192, .712, 1.052, .812, .024)
    grip = Polygon(rect(.118, .030, .010, .452, tz(1.024)))
    panel(m, D, zr(.1645, XD, 1.080, .790).difference(glove), 'hard', (.06, .04), JOINT, **put)
    panel(m, D, glove.difference(grip), 'hard', (.06, .04), JOINT, drop=-.0012, **put)
    F = spot(D, .452, tz(1.024))
    tunnel(m, F, rect(.118, .030, .010), .016, 'hard', .10)
    box(m, (.108, .0165, .009), .004, 'satin', F @ pose((0, .0045, .0005), rx=-14), (0, 1), k=2)
    # Driver's side: light switch, start button, knee panel.
    col = Polygon(ring([(-.37 - .064, tz(1.0801)), (-.37 + .064, tz(1.0801)), (-.37 + .064, tz(.990), .024), (-.37 - .064, tz(.990), .024)], .006))
    knee = zr(-.712, -.192, .966, .812, .024)
    up = unary_union([zr(-XD, -.1645, 1.080, .790), zr(-.21, -.1645, 1.140, 1.0799)]).buffer(1e-5)
    panel(m, D, up.difference(unary_union([whole, col, knee])), 'hard', (.05, .035), JOINT, **put)
    panel(m, D, knee, 'hard', (.06, .04), JOINT, drop=-.0010, **put)
    F = spot(D, -.668, tz(1.028))
    panel(m, flat(F), Polygon(rect(.088, .058, .012)), 'gloss', (.04, .04), PLATE, mirror=False, drop=-.0022, line=False, lods=(0, 1))
    knob(m, F @ pose((-.012, 0, .002)), .0200, .017, sign='lights')
    for i, s in enumerate(('low', 'parking')):
        icon(m, F @ pose((.027, .012 - .024 * i, .0026)), s, .013)
    F = spot(D, -.203, tz(1.036))
    P, T = lathe([(-.001, .0195), (.0022, .0190), (.0030, .0172), (.0018, .0160)], 40, 'z')
    solid(m, P, facing(P, T, (0, 0, 1)), 'satin', 'body', (0, 1), 40, at=F)
    panel(m, flat(F, lambda x, y: .0022 - 9 * (x * x + y * y)), Polygon(circle(0, 0, .0158, 32)), 'gloss', (.01, .01), None, mirror=False, lods=(0, 1), line=False)
    icon(m, F, 'start', .019, up=.0026)
    # Out to the glass and to the foot of the pillars.
    x = np.linspace(-XD, XD, 21)
    A = D(np.column_stack([x, np.full(21, .004)]))
    B = cab.S(np.column_stack([x, np.full(21, 1.203)])) - [0, .006, .004]
    P, T = loft([A - [0, .001, .001], B], False)
    solid(m, P, facing(P, T, (0, 0, 1.6)), 'gap', 'body', (0, 1), 50)
    A = D(np.column_stack([np.full(12, XD - .001), np.linspace(.004, tz(1.12), 12)]))
    P, T = loft([A - [0, 0, .0015], A + [.045, 0, .004], A + [.085, 0, .012]], False)
    solid(m, P, facing(P, T, (.7, .6, 1.8)), 'hard', 'body', (0, 1), 50, True)
    # Lower edge towards the floor and both ends that are seen when a door is open.
    panel(m, D, Polygon([(-XD, tz(.790)), (XD, tz(.790)), (XD, D.end), (-XD, D.end)]), 'hard', (.10, .04), JOINT, **put)
    s = D(np.column_stack([np.full(40, XD), np.linspace(.004, D.end, 40)]))
    q = np.vstack([s[:, 1:], [(1.06, s[-1, 2] - .02)], [(1.06, s[0, 2] - .035)]])
    panel(m, lambda a: np.column_stack([np.full(len(a), XD), a]), Polygon(q), 'hard', (.08, .08), JOINT, line=False, lods=(0, 1))


def instruments(m):
    """Hood over the instruments, throat and dial plate."""
    b = BIN
    n = 96
    base = egg(b['a'], b['b'], b['e'], n)
    lip = lambda z: .652 - .022 * (z + b['b']) / (2 * b['b'])
    rows = []
    for t in (1, .86, .72, .58, .44, .30, .18, .08, .03):
        e = smooth(0, 1, t)
        z = np.where(base[:, 1] > 0, base[:, 1] * (1 - .98 * e), base[:, 1])
        rows.append(np.column_stack([b['x'] + base[:, 0] * (1 + .08 * e), lip(base[:, 1]) + .006 + t * .27, b['z'] + z]))

    def inset(d, y):
        q = egg(b['a'] - d, b['b'] - d, b['e'], n)
        return np.column_stack([b['x'] + q[:, 0], lip(q[:, 1]) + y, b['z'] + q[:, 1]])
    rows += [inset(.0006, .0030), inset(.0024, .0008), inset(.0050, 0), inset(.0076, .0010), inset(.0092, .0040)]
    P, T = loft(rows, True, (False, False))
    f = np.cross(P[T[:, 1]] - P[T[:, 0]], P[T[:, 2]] - P[T[:, 0]])
    up = (f[:, 2] * np.sign(P[T].mean(1)[:, 2] - b['z']) * (P[T].mean(1)[:, 1] > .70)).sum() > 0
    solid(m, P, T if up else T[:, ::-1], 'pad', 'body', (0, 1), 55)
    # The plate leans back so that it faces the eyes.
    a = np.radians(15)
    plate = lambda q: np.column_stack([b['x'] + q[:, 0], .737 + q[:, 1] * np.sin(a), b['z'] + q[:, 1]])
    end = egg(b['a'] - .024, b['b'] - .023, b['e'], n)
    r = [inset(.0092, .0040), inset(.0125, .020), .5 * inset(.0160, .03) + .5 * plate(end), plate(end)]
    P, T = loft(r, True, (False, False))
    solid(m, P, facing(P, T, (b['x'], .45, 1.2)), 'hard', 'body', (0, 1), 50)
    F = frame((b['x'], .737, b['z']), (0, -np.cos(a), np.sin(a)))
    q = end * [1, 1 / np.cos(a)]
    panel(m, flat(F), Polygon(q), 'cluster', (.08, .08), None, mirror=False, lods=(0, 1), uv=lambda u, p: u, line=False)
    return F


def screen(m):
    """Display on the dashboard, turned a little towards the driver."""
    F = frame((.0, .634, 1.2095), (-.10, -np.cos(np.radians(9)), np.sin(np.radians(9))))
    P, T = rbox((.268, .152, .0125), .0055, 3)
    solid(m, P, T, 'gloss', 'body', (0, 1), 40, at=F)
    box(m, (.262, .146, .020), .008, 'satin', F @ pose((0, 0, -.0065)), (0, 1), k=2)
    decal(m, F, .252, .136, (0, 0, 1, 1), 'display', up=.0066, lods=(0, 1))
    box(m, (.17, .10, .07), .02, 'hard', F @ pose((0, -.03, -.040)), (0, 1), k=2)
    return F


def console(m):
    """Between the seats: gear lever, cup holders, switches and the arm rest."""
    top = CubicSpline([-.36, -.02, .10, .30, .45, .56, .64, .73], [.800, .802, .800, .799, .803, .818, .842, .876])
    half, r = .080, .018

    def fn(q):
        y, v = q[:, 0], q[:, 1]
        x, d = wrap(v, half + .012 * smooth(.45, .72, y), r, .075)
        return np.column_stack([x, y, top(y) - d - .004 * (1 - np.clip(np.abs(v) / half, 0, 1) ** 2) * 0])
    put = dict(mirror=False, lods=(0, 1), line=False, flip=True)
    e = .080 + r * np.pi / 2
    gate = Polygon(rect(.170, .118, .016, .470, 0))
    cups = [Polygon(circle(y, 0, .0385, 40)) for y in (.316, .224)]
    keys = Polygon(rect(.078, .118, .012, .132, 0))
    body = Polygon([(-.36, -e - .31), (.735, -e - .33), (.735, e + .33), (-.36, e + .31)])
    upper = Polygon([(-.36, -.0735), (.735, -.0735), (.735, .0735), (-.36, .0735)])
    panel(m, fn, body.difference(upper), 'hard', (.08, .045), JOINT, **put)
    panel(m, fn, upper.difference(unary_union([gate, keys, *cups])), 'hard', (.05, .03), JOINT, **put)
    panel(m, fn, gate, 'gloss', (.04, .03), JOINT, drop=-.0012, **put)
    panel(m, fn, keys, 'gloss', (.04, .03), JOINT, drop=-.0006, **put)
    up = (0, 1, 0)
    for y in (.316, .224):
        F = spot(fn, y, 0, y=up)
        P, T = lathe([(-.004, .0425), (.0022, .0420), (.0030, .0402), (.0016, .0380), (-.006, .0372)], 44, 'z')
        solid(m, P, facing(P, T, (0, 0, 1)), 'satin', 'body', (0, 1), 40, at=F)
        tunnel(m, F, circle(0, 0, .0372, 32), .068, 'hard', .10, 'rubber', start=-.0055)
        for a in (0, 120, 240):
            w = np.radians(a + 90)
            box(m, (.016, .010, .006), .0025, 'rubber', F @ pose((np.cos(w) * .0355, np.sin(w) * .0355, -.016), rz=a), (0,), k=1)
    G = spot(fn, .470, 0, y=up, up=.0012)
    # Slot, sign strip and the cuff of the lever. It belongs to the fixed part, only the knob moves.
    box(m, (.016, .100, .004), .0015, 'gap', G @ pose((0, 0, -.0005)), (0,), k=1)
    F = spot(fn, .165, 0, y=up)
    S = lambda x, y: spot(fn, y, x, y=up, up=.0006)
    button(m, S(-.036, .150), .030, .026, .003, 'hard', 'brake', .017)
    knob(m, S(.022, .132), .0195, .015)
    for i, (s, a) in enumerate((('2H', 38), ('4H', 0), ('4L', -38))):
        w = np.radians(a + 90)
        icon(m, S(.022, .132) @ pose((np.cos(w) * .0285, np.sin(w) * .0285, 0)), s, .010)
    button(m, S(-.036, .116), .030, .020, .003, 'hard', 'seat', .013)
    for i, s in enumerate(('P', 'R', 'N', 'D')):
        icon(m, G @ pose((-.040, .048 - .032 * i, 0)), s, .0135)
    # Arm rest with a sewn cover.
    A = pose((0, -.165, .868), rx=1.5)
    box(m, (.176, .345, .110), .018, 'hard', A @ pose((0, 0, -.055)), (0, 1), k=2)

    def lid(q):
        x, d1 = wrap(q[:, 0], .070, .024)
        y, d2 = wrap(q[:, 1], .150, .026)
        return move(np.column_stack([x, y, .034 - d1 - d2 + .004 * (1 - (x / .095) ** 2)]), A)
    z = .070 + .024 * np.pi / 2 + .010, .150 + .026 * np.pi / 2 + .010
    lp = Polygon(ring([(-z[0], -z[1], .03), (z[0], -z[1], .03), (z[0], z[1], .03), (-z[0], z[1], .03)]))
    for g, c in ((Polygon([(-9, -9), (-.060, -9), (-.060, 9), (-9, 9)]), 0), (Polygon([(-.060, -9), (.060, -9), (.060, 9), (-.060, 9)]), 1), (Polygon([(9, -9), (9, 9), (.060, 9), (.060, -9)]), 0)):
        panel(m, lid, lp.intersection(g), 'leather', (.022, .03), SEWN, mirror=False, lods=(0, 1), line=False)
    for x in (-.069, .069):
        stitch(m, lid, [(x, y) for y in np.linspace(-.165, .165, 20)], False, mirror=False)
    # Buckles of the belts.
    for s in (-1, 1):
        B = pose((s * .122, -.115, .815), rx=-12, ry=s * 6)
        box(m, (.024, .050, .105), .007, 'hard', B, (0, 1), k=2)
        box(m, (.0165, .0365, .006), .002, 'buckle', B @ pose((0, 0, .0525)), (0,), k=1)
    return G


def lever(m, G):
    """Gear lever: cuff, rod and knob, in its middle place. It turns about a point below the console."""
    m.into = dict(body='lever')
    n = 40
    rows = []
    for t in np.linspace(0, 1, 15):
        q = egg(.030 - .0195 * t ** .8, .046 - .0350 * t ** .8, 2.6, n)
        w = 1 + .05 * np.sin(t * 6 * np.pi) * (1 - t)
        rows.append(np.column_stack([q * w, np.full(n, .002 + .070 * t)]))
    P, T = loft(rows, True, (False, False))
    solid(m, P, outside(P, T), 'leather', 'body', (0, 1), 60, at=G)
    P, T = lathe([(.066, .0125), (.080, .0120), (.081, .0100), (.094, .0085)], 24, 'z')
    solid(m, P, outside(P, T), 'satin', 'body', (0, 1), 40, at=G)

    def shape(P):
        P = P.copy()
        t = np.clip(P[:, 2] / .080 + .5, 0, 1)
        P[:, 0] *= .60 + .40 * smooth(0, .55, t)
        P[:, 1] *= .52 + .48 * smooth(0, .60, t)
        P[:, 1] += .010 * t ** 2 - .004
        return P
    K = G @ pose((0, 0, .128))
    P, T = rbox((.046, .066, .080), .021, 5, shape)
    solid(m, P, T, 'leather', 'body', (0, 1), 70, at=K)
    box(m, (.024, .036, .004), .0018, 'satin', K @ pose((0, .006, .0395)), (0,), k=2)
    box(m, (.006, .017, .024), .0028, 'satin', K @ pose((-.0215, .004, .012)), (0,), k=2)
    m.into = {}


def column(m):
    """Cover of the steering column and the two stalks."""
    rows = []
    for y, z, a, b in ((.500, 1.143, .042, .036), (.512, 1.137, .050, .041), (.530, 1.128, .055, .044), (.575, 1.098, .060, .045), (.625, 1.058, .061, .040), (.700, 1.028, .060, .040)):
        q = egg(a, b, 3.0, 40)
        # Its front end follows the wheel, the other end stays in the dashboard.
        y, z = np.array([y, z]) + (HUB[1:] - [.445, 1.170]) * float(smooth(.700, .500, y))
        rows.append(np.column_stack([HUB[0] + q[:, 0], y + q[:, 1] * .20, z + q[:, 1]]))
    P, T = loft(rows, True, (True, False))
    solid(m, P, facing(P, T, (HUB[0], .45, 1.6)) if False else outside(P, T), 'hard', 'body', (0, 1), 50)
    for s, names in ((-1, ('low', 'left')), (1, ('fan', 'back'))):
        # Far enough behind the rim for the fingers that go round it.
        a = HUB + [s * .046, .082, -.026]
        path = np.array([a, a + [s * .030, -.001, .003], a + [s * .070, -.004, .011], a + [s * .098, -.008, .018], a + [s * .110, -.010, .021]])
        P, T = tapered(path, [.0080, .0062, .0072, .0088, .0066], 14)
        solid(m, P, T, 'hard', 'body', (0, 1), 50)
        F = frame(path[3] + [0, -.0085, .002], (0, -1, .2), (0, 0, 1))
        icon(m, F, names[0], .0085, up=.0004)


def wheel(m):
    """Steering wheel in its own axes: x right, y up in the plane of the rim, z towards the driver. Stored as x, -z, y like the car."""
    m.into = dict(body='sw')
    W = np.eye(4)
    W[:3, :3] = [[1, 0, 0], [0, 0, -1], [0, 1, 0]]
    R, r = RIM_R, TUBE

    def rim(q):
        """u along the rim, v around the grip, 0 on the side towards the hub."""
        a, b = q[:, 0] / R, q[:, 1] / r
        d = R - r * np.cos(b)
        return move(np.column_stack([np.cos(a) * d, np.sin(a) * d, r * np.sin(b)]), W)
    for l, (na, nb) in ((0, (108, 18)), (1, (54, 10))):
        a, b = np.meshgrid(np.arange(na) / na * 2 * np.pi * R, np.arange(nb) / nb * 2 * np.pi * r, indexing='ij')
        rows = rim(np.stack([a.ravel(), b.ravel()], 1)).reshape(na, nb, 3)
        P, T = loft(np.concatenate([rows, rows[:1]]), True, (False, False))
        solid(m, P, outside(P, T), 'leather', 'body', (l,), 60)
    stitch(m, rim, [(u, 0) for u in np.linspace(0, 2 * np.pi * R, 97)], False, width=.0062, mirror=False)
    # Where one piece of leather ends and the next begins.
    for a in (32, 148, 212, 328):
        w = np.radians(a)
        b = np.linspace(0, 2 * np.pi, 19)
        c = np.array([np.cos(w), np.sin(w), 0])
        prof = [(x, r + h) for x, h in ((-.0016, -.0008), (-.0010, .0005), (.0010, .0005), (.0016, -.0008))]
        rows = [np.array([c * (R - h * np.cos(q)) + np.array([-np.sin(w), np.cos(w), 0]) * x + [0, 0, h * np.sin(q)] for q in b[:-1]]) for x, h in prof]
        P, T = loft(rows, True, (False, False))
        solid(m, move(P, W), outside(P, T), 'gap', 'body', (0,), 60)
    # Side spokes with a plate of buttons.
    yc = lambda x: -.012 - .020 * smooth(.06, .17, x)
    hh = lambda x: .038 - .020 * smooth(.06, .165, x)
    zc = lambda x: -.027 + .025 * smooth(.06, .172, x)
    for s in (-1, 1):
        rows = []
        for x in np.linspace(.050, .1745, 12):
            q = egg(hh(x), .0085 - .0018 * smooth(.08, .17, x), 3.4, 28)
            rows.append(np.column_stack([np.full(28, x), yc(x) + q[:, 0], zc(x) + q[:, 1]]) * [s, 1, 1])
        P, T = loft(rows, True, (True, True))
        solid(m, move(P, W), outside(P, T), 'hard', 'body', (0, 1), 45)
        face = lambda q: move(np.column_stack([q[:, 0], q[:, 1], zc(np.abs(q[:, 0])) + .0078]), W)
        x = np.linspace(.088, .150, 9)
        g = np.concatenate([np.stack([x * s, yc(x) - hh(x) * .74], 1), np.stack([x[::-1] * s, yc(x[::-1]) + hh(x[::-1]) * .74], 1)])
        g = Polygon(g).buffer(-.004).buffer(.004)
        panel(m, face, g, 'gloss', (.012, .012), PLATE, mirror=False, drop=-.0016, line=False, lods=(0, 1))
        K = lambda x, y: spot(face, x * s, y, False, .0014)
        for (x, y), n, z in zip(((.101, .001), (.101, -.034), (.124, -.006), (.124, -.034), (.1435, -.0235)), (('plus', 'minus', 'next', 'back', 'ok'), ('cruise', 'horn', 'plus', 'minus', 'ok'))[s > 0], (.0135, .0135, .0125, .0125, .0125)):
            button(m, K(x, y - .002), z * 1.32, z * 1.16, .0016, 'hard', n, z * .80, r=.0012)
    # Lower spoke: two bright legs.
    for s in (-1, 1):
        rows = []
        for t in np.linspace(0, 1, 9):
            q = egg(.0085, .0052, 3, 16)
            rows.append(np.column_stack([s * (.036 - .012 * t) + q[:, 0], np.full(16, -.060 - .1135 * t), -.026 + .024 * smooth(0, 1, t) + q[:, 1]]))
        P, T = loft(rows)
        solid(m, move(P, W), outside(P, T), 'satin', 'body', (0, 1), 50)
    P, T = loft([np.column_stack([egg(.034 - .012 * t, .0030, 4, 20)[:, 0], np.full(20, -.060 - .112 * t), -.029 + .024 * smooth(0, 1, t) + egg(.034, .0030, 4, 20)[:, 1]]) for t in np.linspace(0, 1, 7)])
    solid(m, move(P, W), outside(P, T), 'hard', 'body', (0,), 50)
    # Cover in the middle and the hub behind it.
    out = ring([(-.056, -.080, .032), (.056, -.080, .032), (.083, .026, .032), (.060, .050, .040), (-.060, .050, .040), (-.083, .026, .032)], .004)
    dome = lambda x, y: -.012 + .016 * (1 - np.clip(np.sqrt((x / .096) ** 2 + ((y + .014) / .082) ** 2), 0, 1) ** 2.4)
    panel(m, flat(W, dome), Polygon(out), 'pad', (.014, .014), PLATE, mirror=False, line=False, lods=(0, 1))
    icon(m, W @ pose((0, -.012, .0042)), 'horn', .021)
    c = out.mean(0)
    rows = [np.column_stack([c + (out - c) * k, np.full(len(out), z)]) for k, z in ((.985, -.016), (1.01, -.022), (1.0, -.034), (.80, -.050), (.56, -.058), (.50, -.074))]
    P, T = loft(rows, True, (True, True))
    solid(m, move(P, W), outside(P, T), 'hard', 'body', (0, 1), 50)
    m.into = {}


def pedals(m):
    for x, y, z, w, h, a in ((-.325, .852, .640, .105, .058, 28), (-.205, .868, .622, .052, .150, 24)):
        F = frame((x, y, z), (0, -np.cos(np.radians(a)), np.sin(np.radians(a))))
        box(m, (w, h, .012), .005, 'rubber', F, (0, 1), k=2)
        for k in range(int(h / .013)):
            box(m, (w * .84, .0045, .004), .0014, 'rubber', F @ pose((0, (k + .5) * .013 - h / 2 + .003, .0065)), (0,), k=1)
        solid(m, *tube([(x, y + .010, z), (x, y + .070, z + .10), (x, y + .085, z + .26)], .0085, 8), 'gap', 'body', (0,), 50)
    F = frame((-.555, .885, .600), (0, -np.cos(.5), np.sin(.5)))
    box(m, (.105, .24, .020), .008, 'rubber', F, (0, 1), k=2)


# ---------------------------------------------------------------- doors and linings
def card_on(sk, base=.084, top=1.148):
    """Inner side of a door: y along the car, v up and at the upper edge over it to the glass."""
    r = .020

    def fn(q):
        y, v = q[:, 0], q[:, 1]
        a = np.clip((v - top + r) / r, 0, np.pi / 2)
        z = np.where(v < top - r, v, top - r + r * np.sin(a))
        rest = np.clip(v - top + r - r * np.pi / 2, 0, None)
        d = base + .010 * smooth(1.066, 1.092, z) + .008 * smooth(.80, .73, z) - r * (1 - np.cos(a)) - rest
        P = sk(np.stack([sk.S(y), z], 1))
        P[:, 0] -= d
        return P
    fn.over = top - r + r * np.pi / 2 + base + .010 - r - .016
    return fn


def door_card(m, sk, edge, arm, y_handle, speaker, switches):
    """Lining of a door. edge: outline (y, z) of the door below the window. arm: arm rest from, to."""
    fn = card_on(sk)
    y0, y1 = min(p[0] for p in edge) + .013, max(p[0] for p in edge)
    out = Polygon(edge).buffer(-.013)
    ty = lambda z: [(y0 - .1, z), (y1 + .1, z)]
    zone = lambda a, b: Polygon([ty(a)[0], ty(a)[1], ty(b)[1], ty(b)[0]])
    top = [p for p in edge if p[1] > 1.10]
    f, b = max(p[0] for p in top) - .013, min(p[0] for p in top) + .013
    put = dict(lods=(0, 1), line=False, flip=True)
    upper = unary_union([out.intersection(zone(1.080, 1.140)), Polygon([(b, 1.1399), (f, 1.1399), (f - .012, fn.over), (b, fn.over)])]).buffer(1e-5)
    panel(m, fn, upper, 'pad', (.06, .022), JOINT, **put)
    stitch(m, fn, [(y, 1.094) for y in np.linspace(b + .01, f - .01, 40)])
    ha = Polygon(rect(.128, .046, .018, y_handle, 1.022))
    mid = out.intersection(zone(.958, 1.080))
    soft = mid.intersection(Polygon([(-9, 0), (y_handle + .100, 0), (y_handle + .070, 9), (-9, 9)]))
    panel(m, fn, soft.difference(ha), 'fabric', (.05, .025), SEWN, **put)
    panel(m, fn, mid.difference(soft), 'hard', (.05, .03), JOINT, **put)
    sp = Polygon(circle(speaker[0], speaker[1], speaker[2], 40))
    low = out.intersection(zone(.44, .958))
    panel(m, fn, low.difference(sp), 'hard', (.06, .04), JOINT, **put)
    F = spot(fn, speaker[0], speaker[1])
    panel(m, flat(F, lambda x, y: .004 - .9 * (x * x + y * y)), Polygon(circle(0, 0, speaker[2] - .002, 36)), 'grille', (.03, .03), None, uv=lambda q, p: q, line=False, lods=(0, 1))
    P, T = lathe([(-.004, speaker[2] + .002), (.0035, speaker[2] + .001), (.0045, speaker[2] - .002), (.002, speaker[2] - .005)], 44, 'z')
    solid(m, P, facing(P, T, (0, 0, 1)), 'hard', 'body', (0, 1), 40, True, at=F)
    # Handle in its hollow.
    F = spot(fn, y_handle, 1.022)
    tunnel(m, F, rect(.128, .046, .018), .024, 'hard', .14, mirror=True, start=-.0070)
    prof = ring([(-.004, -.0085, .003), (.004, -.0085, .003), (.004, .0085, .003), (-.004, .0085, .003)], .003)
    s = np.linspace(-1, 1, 11)
    P, T = sweep(np.column_stack([s * .050, 0 * s, -.004 - .012 * np.abs(s) ** 3]), prof[:, ::-1], up=(0, 0, 1), scale=1 - .25 * s ** 4)
    solid(m, P, T, 'chrome', 'body', (0, 1), 45, True, at=F)
    # Arm rest: grows out of the lining, the cover on top is sewn, the front end carries the switches.
    a0, a1 = arm
    rows = []
    for y in np.linspace(a1, a0, 13):
        k = smooth(a1 + .002, a1 - .11, y) * (1 - .35 * smooth(a0 + .05, a0, y))
        q = ring([(-.03, -.080), (.018 + .040 * k, -.058, .020), (.018 + .044 * k, .000, .013), (-.03, .000)], .006)
        c = fn(np.array([[y, .915]]))[0]
        rows.append(np.column_stack([c[0] - q[:, 0], np.full(len(q), y), .915 + q[:, 1]]))
    P, T = loft(rows)
    solid(m, P, outside(P, T), 'hard', 'body', (0, 1), 45, True)

    def deck(q):
        c = fn(np.column_stack([q[:, 0], np.full(len(q), .915)]))
        k = smooth(a1 + .002, a1 - .11, q[:, 0])
        return np.column_stack([c[:, 0] - q[:, 1] * (.45 + .55 * k), q[:, 0], .9152 + .005 * np.sin(np.clip(q[:, 1] / .060, 0, 1) * np.pi)])
    s0, s1 = (a1 - .185, a1 - .035)
    panel(m, deck, Polygon(ring([(a0 + .012, .003, .006), (s0 - .012, .003, .006), (s0 - .012, .058, .012), (a0 + .012, .058, .012)], .004)), 'leather', (.03, .015), SEWN, line=False, lods=(0, 1), drop=-.004, flip=_down(deck))
    panel(m, deck, Polygon(ring([(s0, .006, .006), (s1, .006, .006), (s1, .054, .014), (s0, .054, .014)], .004)), 'gloss', (.03, .015), PLATE, line=False, lods=(0, 1), drop=-.003, flip=_down(deck))
    for side, keys in switches:
        for y, d, n in keys:
            F = spot(deck, y, d, _down(deck), .0040, (0, 1, 0))
            button(m, F, .0170, .0290, .0040, 'hard', n, .0105, side)
    return fn


def _down(fn):
    _, n, _ = lift(fn, np.array([[.3, .03]]))
    return bool(n[0, 2] < 0)


def pocket(m, fn, y0, y1, z=.500, h=.115, d=.048):
    """Open pocket at the foot of a door."""
    y = np.linspace(y0, y1, 15)
    t = np.linspace(-1, 1, 15)
    k = d * (1 - np.abs(t) ** 6)
    c = fn(np.column_stack([y, np.full(15, z + h * .6)]))
    a = lambda out, zz: np.column_stack([c[:, 0] - out, y, np.broadcast_to(zz, 15)])
    top = z + h - .020 * np.exp(-(t / .45) ** 2)
    rows = [a(k * .55, z), a(k * .92, z + .012), a(k, z + .030), a(k * 1.03, top - .004), a(k * 1.03 - .0015, top), a(k * 1.0 - .005, top), a(k * .97 - .006, top - .005), a(k * .5, z + .02)]
    P, T = loft(rows, False)
    s = facing(P, T, (0, (y0 + y1) / 2, z + .4))
    solid(m, P, s, 'hard', 'body', (0, 1), 50, True)


def linings(m, e):
    """Pillars, frames of the windows, roof, back wall and floor."""
    sk, cab = e['sk'], e['cab']
    put = dict(lods=(0, 1), line=False)
    n = len(cab.nodes)
    w = cab.nodes
    dp = .050
    q = Polygon(np.concatenate([np.stack([w, np.zeros(n)], 1), np.stack([w[::-1], np.ones(n)], 1)]))
    panel(m, cab.frame, q, 'pillar', (1.02 / (n - 1), .17), None, flip=not cab._flip(), drop=-dp, coarse=((2.05 / (n - 1), .34), (1, 1)), **put)
    g = np.stack(np.meshgrid(np.linspace(0, 1, 15), np.concatenate([[0, .35, .7], np.linspace(1, 2, 10), [2.3, 2.65, 3]])), -1).reshape(-1, 2)
    panel(m, cab.top, Polygon([(0, 0), (1, 0), (1, 1), (1, 2), (1, 3), (0, 3), (0, 2), (0, 1)]), 'liner', (1 / 14, .125), None, pts=[g], mid=0.0, drop=-dp, coarse=((1 / 6, .25), (.5, .5)), **put)
    # Black sheets halfway to the outer skin. Where three linings meet in a corner nobody looks through to the paint.
    panel(m, cab.frame, q, 'gap', (2.05 / (n - 1), .34), None, flip=not cab._flip(), drop=-dp * .55, **put)
    panel(m, cab.top, Polygon([(0, 0), (1, 0), (1, 3), (0, 3)]), 'gap', (1 / 6, .25), None, pts=[g[::2]], mid=0.0, drop=-dp * .55, **put)
    # Strips from the linings out to the glass in front and behind.
    fl = cab._flip()
    for rows in (([(v, 1.0) for v in w[:cab.seg[0] + 1]], cab.frame, fl), ([(v, 1.0) for v in w[-cab.seg[4] - 1:]], cab.frame, fl), ([(u, 0.0) for u in np.linspace(0, 1, 15)], cab.top, True), ([(u, 3.0) for u in np.linspace(0, 1, 15)], cab.top, True)):
        l, f, fp = rows
        P, nn, _ = lift(f, np.array(l, float))
        nn = -nn if fp else nn
        A, B = P - nn * .0015, P - nn * dp
        V, T = loft([A, B], False)
        solid(m, V, facing(V, T, (0, -.2, 1.45)), 'hard', 'body', (0, 1), 50, True)
    # Frames of the doors from inside, with the edge that runs out to the glass.
    S = lambda p: np.stack([sk.S(p[:, 0]), p[:, 1]], 1)
    outer = np.vstack([e['whole'], [(e['whole'][-1][0], 1.150), (e['whole'][0][0] + .012, 1.150)]])
    whole = Polygon(S(cars._dense(outer, .12)))
    hi = float(sk.S(e['split']))
    for k, (a, b) in dict(front=(-9, hi), rear=(hi, 20)).items():
        h = Polygon(S(cars._dense(ring(e['panes'][k]), .12)))
        m.left = dict(body='door') if k == 'front' else {}
        part = whole.intersection(Polygon([(a, 0), (b, 0), (b, 3), (a, 3)]))
        panel(m, sk, part.difference(h.buffer(-.0012)), 'hard', (.12, .10), None, flip=True, drop=-.038, **put)
        band(m, sk, h, [(.0005, .008, 1), (.0005, .038, 1)], 'hard', hard=False)
        # Its lower lip stands higher than the one outside, the driver looks down on it.
        lip = h.buffer(.001).difference(h.buffer(-.0125 if k == 'front' else -.0170)).union(h.buffer(.001).intersection(Polygon([(-9, 0), (30, 0), (30, 1.2115), (-9, 1.2115)])))
        panel(m, sk, lip, 'rubber', (.12, .05), None, flip=True, drop=-.0085, **put)
        m.left = {}
        # Rubber seal on the edge of the opening, and the lining that ends below it.
        way = unary_union([e['doors'][k == 'rear'], part]).buffer(.005).buffer(-.005)
        d = cars.door_depth(e['belt'])
        for g in polys(way.buffer(-.026)):
            r = cars._ring_at(g, (.035, .030))
            P, nn, _ = lift(sk, r)
            P, T = sweep(P - nn * (d(P[:, 2]) + .013)[:, None], egg(.0095, .0085, 2.3, 10), up=nn, loop=True)
            solid(m, P, T, 'rubber', 'body', (0, 1), 70, True)
        rim = way.difference(way.buffer(-.021)).intersection(Polygon([(-9, 1.12), (30, 1.12), (30, 3), (-9, 3)]))
        panel(m, sk, rim, 'pillar', (.10, .06), None, flip=True, drop=-dp, **put)
    # Printed border of the windscreen from inside.
    clear = unary_union([e['clear'], shapely.transform(e['clear'], lambda q: q * [-1, 1])]).buffer(1e-6).buffer(-.005)
    panel(m, cab.S, unary_union([e['screen'].buffer(.017), shapely.Point(cab.E2[0][0], cab.E2[0][2]).buffer(.016)]).intersection(Polygon([(0, 0), (9, 0), (9, 9), (0, 9)])).difference(clear), 'gloss', (.10, .06), None, mid=0.0, flip=False, drop=-.0070, **put)
    # Black blocks behind the lower corner of the windscreen, where border, pillar and dashboard end, and behind the foot of the pillar lining.
    box(m, (.030, .013, .044), .003, 'gap', pose((.7695, .9695, 1.176)), (0, 1), True, k=1)
    box(m, (.016, .060, .044), .003, 'gap', pose((.807, .742, 1.214)), (0, 1), True, k=1)
    # Pillar between the doors.
    c = (e['split'] - .003)

    def post(q):
        y, d = wrap(q[:, 0], .044, .016, .02)
        z = q[:, 1]
        P = sk(np.stack([sk.S(c + y), z], 1))
        P[:, 0] -= .056 + .042 * smooth(1.30, 1.02, z) - d
        return P
    for za, zb, mat in ((.500, 1.090, 'hard'), (1.090, 1.672, 'pillar')):
        panel(m, post, Polygon([(-.102, za), (.102, za), (.102, zb), (-.102, zb)]), mat, (.02, .08), JOINT, flip=True, **put)
    # Belt with its upper eye, beside the seat back.
    eye = post(np.array([[-.004, 1.455]]))[0]
    F = frame(eye + [-.010, 0, 0], (-1, 0, 0))
    P, T = rbox((.066, .040, .014), .0065, 2)
    solid(m, P, T, 'hard', 'body', (0, 1), 50, True, at=F)
    a = post(np.array([[-.004, .62]]))[0]
    p = np.array([eye + [-.019, 0, .006], eye + [-.020, 0, -.03], eye * .6 + a * .4 + [-.022, 0, 0], a + [-.012, 0, .02]])
    ribbon(m, cars.path3(p, 14), (-1, 0, 0))
    box(m, (.052, .0035, .070), .001, 'satin', pose(tuple(eye * .55 + a * .45 + [-.0215, 0, 0]), rz=90), (0,), True, k=1)
    # Back wall: frame of the rear window, below it cloth.
    zz = np.linspace(1.10, 1.742 - .046, 8)
    xx = np.linspace(.600, 0, 9)[1:]
    bk = Polygon(np.concatenate([[(0, 1.10)], np.stack([cab.xb(zz), zz], 1), np.stack([xx, 1.742 - cab.sag_back(xx)], 1)]))
    panel(m, cab.B, bk.difference(e['window']), 'pillar', (.12, .10), None, mid=0.0, flip=True, drop=-dp, **put)
    win = shapely.transform(e['window'], lambda q: q)
    # Printed border of the rear window from inside.
    both = unary_union([win, shapely.transform(win, lambda q: q * [-1, 1])]).buffer(1e-6)
    half = Polygon([(0, 0), (9, 0), (9, 9), (0, 9)])
    panel(m, cab.B, both.buffer(.008).difference(both.buffer(-.030)).intersection(half), 'gap', (.10, .10), None, mid=0.0, flip=True, drop=-.0095, **put)
    r = np.asarray(win.exterior.coords)[:-1]
    r = cars._dense(r, .12)
    P, nn, _ = lift(cab.B, r)
    V, T = loft([P - nn * .008, P - nn * dp], True, (False, False))
    keep = ~((np.abs(V[T][:, :, 0]) < 1e-6).all(1))
    solid(m, V, facing(V, T[keep], (.3, -1.0, 1.45)), 'pillar', 'body', (0, 1), 50, True)
    q = lambda a: np.column_stack([a[:, 0], np.full(len(a), -.990), a[:, 1]])
    panel(m, q, Polygon([(0, .50), (.86, .50), (.86, 1.16), (0, 1.16)]), 'carpet', (.2, .2), None, mid=0.0, flip=False if lift(q, np.array([[.1, .8]]))[1][0, 1] > 0 else True, **put)
    P, T = loft([[(-.86, -.990, 1.16), (.86, -.990, 1.16)], [(-.86, -1.05, 1.165), (.86, -1.05, 1.165)]], False)
    solid(m, P, facing(P, T, (0, -1, 3)), 'hard', 'body', (0, 1), 50)
    # Floor, tread plates, toe board and the sides of the foot room.
    x = np.linspace(-.80, .80, 9)
    rows = [np.column_stack([x, np.full(9, y), np.full(9, z)]) for y, z in ((-1.0, .505), (-.4, .505), (.2, .505), (.70, .505), (.79, .522), (.88, .590), (.985, .720), (1.015, .80), (1.02, 1.12))]
    P, T = loft(rows, False)
    solid(m, P, facing(P, T, (0, .2, 2)), 'carpet', 'body', (0, 1), 50)
    y = np.linspace(.86, -.94, 13)
    s = sk(np.stack([sk.S(y), np.full(13, .52)], 1))[:, 0]
    a = lambda d, z: np.column_stack([s - d, y, np.full(13, z)])
    P, T = loft([a(.180, .506), a(.172, .530), a(.160, .536), a(.082, .536), a(.074, .530), a(.072, .470)], False)
    solid(m, P, facing(P, T, (0, 0, 2)), 'hard', 'body', (0, 1), 40, True)
    for k in range(4):
        P, T = sweep(np.column_stack([s[1:5] - .098 - k * .013, y[1:5], np.full(4, .5365)]), [(-.0032, 0), (-.002, .0016), (.002, .0016), (.0032, 0)])
        solid(m, P, T, 'rubber', 'body', (0,), 40, True)
    panel(m, lambda a: np.column_stack([np.full(len(a), .776), a]), Polygon([(.792, .505), (1.03, .505), (1.03, 1.14), (.792, 1.14)]), 'carpet', (.1, .1), None, flip=True, **put)
    # Foot of the front pillar: closes the way from the foot room to the door.
    z = np.linspace(.505, 1.14, 9)
    c = card_on(sk)(np.column_stack([np.full(9, .795), z]))[:, 0] - .005
    P, T = loft([np.column_stack([np.full(9, .775), np.full(9, .792), z]), np.column_stack([np.maximum(c, .778), np.full(9, .797), z])], False)
    solid(m, P, facing(P, T, (.6, -1.0, .9)), 'hard', 'body', (0, 1), 50, True)
    # Rubber mats.
    for x, y, w, l in ((.37, .45, .43, .56), (.37, -.55, .40, .36)):
        def bend(P):
            P = P.copy()
            P[:, 2] += np.interp(P[:, 1] + y, [.70, .79, .88], [0, .017, .085]) * (y > 0)
            return P
        from carparts import _fine
        P, T = _fine((w, l, .012), .005, bend, 9)
        p = move(P, pose((x, y, .513)))
        a, nn, t = autosmooth(p, T, 40)
        m.add('body', (0, 1), a, nn, t, 'mat', 1.0, a[:, :2], True)


def overhead(m, e):
    """Sun visors, lamps, grab handles and the inside mirror. Returns the plane of the mirror."""
    cab = e['cab']
    roof = lambda x, y: float(cab.roof(np.array([x]), np.array([y]))[0])

    def soft(P):
        P = P.copy()
        P[:, 2] += .008 * (1 - (P[:, 0] / .19) ** 2)
        return P
    for l in (0, 1):
        P, T = rbox((.360, .150, .015), .0072, 3 - l * 2, soft)
        solid(m, P, T, 'liner', 'body', (l,), 60, True, at=pose((.335, .318, 1.7165), rx=-13, ry=3))
    solid(m, *tube([(.12, .386, 1.708), (.53, .386, 1.690)], .0048, 8), 'hard', 'body', (0,), 50, True)
    for x in (.12, .52):
        box(m, (.022, .026, .022), .006, 'hard', pose((x, .388, 1.712 - .040 * (x - .12))), (0,), True, k=2)
    A = pose((0, .180, roof(0, .18) - .046), rx=-3)
    box(m, (.215, .165, .032), .014, 'liner', A, (0, 1), k=3)
    D = A @ pose(rx=180)
    for s in (-1, 1):
        L = D @ pose((s * .055, .010, .0162))
        panel(m, flat(L), Polygon(rect(.062, .036, .010)), 'lamp', (.05, .05), PLATE, mirror=False, drop=-.0012, line=False, lods=(0, 1))
        button(m, D @ pose((s * .055, -.032, .0158)), .026, .013, .002, 'hard', 'lamp', .009)
    # Handles above the doors, none for the driver.
    for y, right in ((.14, True), (-.55, False)):
        q = [np.array([.612 - .012 * k, y + s, 1.668 - .020 * k]) for s, k in ((.095, 0), (.082, .9), (.05, 1.25), (0, 1.35), (-.05, 1.25), (-.082, .9), (-.095, 0))]
        P, T = tapered(cars.path3(q, 18), np.full(18, .0088), 10)
        solid(m, P, T, 'pillar', 'body', (0, 1), 60, False if right else True)
    # Inside mirror: stands so that the driver looks through the middle of the rear window.
    M = np.array([0, .432, 1.618])
    back = np.array([0, -1.03, 1.455])
    nn = unit(unit(LOOK - M) + unit(back - M))
    F = frame(M, nn)
    o = Polygon(ring([(-.122, -.026, .022), (.122, -.026, .022), (.126, .030, .030), (-.126, .030, .030)], .004))
    P, T = loft([np.column_stack([np.asarray(o.exterior.coords)[:-1] * k, np.full(len(o.exterior.coords) - 1, z)]) for k, z in ((.970, -.0030), (.985, .0010), (1.02, -.0015), (1.03, -.006), (.99, -.016), (.84, -.026), (.45, -.031))], True, (False, True))
    solid(m, P, outside(P, T), 'hard', 'body', (0, 1), 55, at=F)
    panel(m, flat(F), o.buffer(-.0015), 'mirror', (.05, .05), None, mirror=False, line=False, lods=(0, 1), uv=lambda q, p: q)
    p, n, _ = lift(cab.S, np.array([[.0, 1.692]]))
    n = n[0] * (-1 if n[0][1] > 0 else 1)
    solid(m, *tube([M - nn * .024 + [0, 0, .004], M - nn * .055 + [0, .01, .018], p[0] + n * .020], .0068, 10), 'hard', 'body', (0, 1), 50)
    box(m, (.118, .105, .034), .013, 'hard', frame(p[0] + n * .016, n, (0, 0, 1)), (0, 1), k=3)
    return F


# ================================================================ pickup
def pickup():
    outer, meta = cars.pickup()
    e = outer.env
    sk = e['sk']
    m = Mesh(CM)
    D = Dash(.165)
    dashboard(m, D, e['cab'])
    dial = instruments(m)
    show = screen(m)
    gate = console(m)
    lever(m, gate)
    column(m)
    wheel(m)
    pedals(m)
    seat(m, SEAT, mirror=False)
    seat(m, SEAT_L, mirror=False)
    for x in (-.455, 0, .455):
        seat(m, (x, -.800, .850), .452, 13, .50, .46, mirror=False, base=False, step=.036)
    box(m, (1.36, .40, .28), .03, 'hard', pose((0, -.60, .645)), (0, 1), k=2)
    linings(m, e)
    glass = overhead(m, e)
    # Doors.
    dl = [(.808, 1.166), (.846, 1.02), (.868, .82), (.862, .58), (.853, .4525), (-.100, .452), (-.100, 1.166)]
    m.left = dict(body='door')
    fn = door_card(m, sk, dl, (-.075, .520), .470, (.640, .640, .078), (('L', ((.452, .022, 'window'), (.452, .043, 'window'), (.415, .022, 'window'), (.415, .043, 'window'), (.374, .032, 'lock'))), (False, ((.430, .032, 'window'),))))
    pocket(m, fn, -.060, .520)
    m.left = {}
    dr = [(-.100, 1.166), (-.100, .452), (-.945, .60), (-.957, .72), (-.955, .92), (-.948, 1.04), (-.937, 1.166)]
    door_card(m, sk, dr, (-.800, -.240), -.262, (-.40, .640, .060), ((True, ((-.320, .032, 'window'),)),))
    G = np.eye(4)
    car = lambda F: [round(float(v), 5) for v in F[:3, :4].ravel()]
    info = dict(name='pickup', eye=EYE.tolist(), look=LOOK.tolist(), neck=NECK.tolist(), hub=HUB.tolist(), lean=LEAN, rim=RIM_R, tube=TUBE, cluster=car(dial), display=car(show), gate=car(gate), mirror=car(glass), pivot=(gate @ pose((0, 0, -.055)))[:3, 3].round(5).tolist(), icons=ICONS, mats=CMATS)
    m.outer = outer
    return m, info


def finish(name):
    t = time.time()
    m, info = globals()[name]()
    assert not m.into and not m.left
    print(name, 'inside', round(time.time() - t, 1), 's', flush=True)
    a = {}
    for (g, l) in sorted(m.parts):
        q = m.get(g, l)
        # Corners of a cushion where the surface has no direction of its own take the one of their faces.
        flat_ = np.linalg.norm(q['n'], axis=1) < .5
        if flat_.any():
            f = np.cross(q['p'][q['t'][:, 1]] - q['p'][q['t'][:, 0]], q['p'][q['t'][:, 2]] - q['p'][q['t'][:, 0]])
            s = np.zeros_like(q['n'])
            for k in range(3):
                np.add.at(s, q['t'][:, k], f)
            s[np.linalg.norm(s, axis=1) < 1e-12] = (0, 0, 1)
            q['n'][flat_] = (s / np.linalg.norm(s, axis=1, keepdims=True))[flat_]
        a[f'{g}{l}'] = q
        print(f'  {g}{l}: {len(q["p"])} vertices, {len(q["t"])} triangles', flush=True)
    np.savez_compressed(f'{cars.OUT}/{name}_in_raw.npz', **{f'{k}_{j}': v for k, q in a.items() for j, v in q.items()})
    json.dump(info, open(f'{cars.OUT}/{name}_in.json', 'w'))
    q = a['body0']
    c = np.bincount(q['m'][q['t'][:, 0]], minlength=len(CMATS))
    print('  by material', {k: int(v) for k, v in zip(CMATS, c) if v > 800}, flush=True)


if __name__ == '__main__':
    for n in sys.argv[1:]:
        finish(n)
