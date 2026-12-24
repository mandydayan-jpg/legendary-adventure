"""Gloved hands and sleeves for the first person view. usage: python hands.py [size] [spp], size 0 = preview with the rifle.
Parts live in the space of the weapon they hold: HAND_R at the pistol grip, HAND_L below the handguard. Origin of a hand = its wrist."""
import math, sys
from gun import *
import human as H

PX = 0.1  # decimetres to metres


def bend(J, n, deg):
    """Curl of one finger towards the palm, three joints. n = palm normal."""
    out = {}
    for f, angles in deg.items():
        a = J[f'finger{f}-1.L____head']
        d = H.unit(J[f'finger{f}-3.L____tail'] - a)
        axis = H.unit(np.cross(d, n))
        acc = np.eye(3)
        for j, g in enumerate(angles):
            acc_ = H.rot(axis, math.radians(g))
            out[f'finger{f}-{j + 1}.L'] = acc_
    return out


def hand(P, curl, thumb, spread=()):
    """Posed left hand: vertices of the whole body with the frame of the hand (origin, direction, side to the thumb, palm)."""
    J = H.joints(P)
    W = J['wrist.L____head']
    base = np.mean([J[f'finger{i}-1.L____head'] for i in (2, 3, 4, 5)], 0)
    d = H.unit(base - W)
    s = J['finger2-1.L____head'] - J['finger5-1.L____head']
    s = H.unit(s - d * (s @ d))
    n = np.cross(d, s)
    # Rotations of a chain are given in the rest pose, so each joint turns about the same axis.
    t = bend(J, n, curl)
    for f, g in spread:
        t[f'finger{f}-1.L'] = H.rot(n, math.radians(g)) @ t.get(f'finger{f}-1.L', np.eye(3))
    # The thumb is aimed: one direction per bone in the frame of the hand.
    before = np.eye(3)
    for j, (a, b, c) in enumerate(thumb):
        k = f'finger1-{j + 1}.L'
        now = arc(H.unit(J[f'{k}____tail'] - J[f'{k}____head']), H.unit(d * a + s * b + n * c))
        t[k] = before.T @ now
        before = now
    V, A = H.pose(P, t)
    j2 = H.joints(V)
    # Pads on the back of the fingers: centre, along the finger, away from the palm, length.
    idx = {b['name']: i for i, b in enumerate(H.bones())}
    pads = []
    for f in (2, 3, 4, 5):
        for q, k in ((1, .5), (2, .5)):
            a, b = j2[f'finger{f}-{q}.L____head'], j2[f'finger{f}-{q}.L____tail']
            up = A[idx[f'finger{f}-{q}.L']][:3, :3] @ -n
            along = H.unit(b - a)
            up = H.unit(up - along * (up @ along))
            pads.append((a + (b - a) * k + up * (.085 if q == 1 else .075), along, up, np.linalg.norm(b - a) * (.62 if q == 1 else .5), .125 - .012 * abs(f - 3) - .02 * (q - 1)))
    k = np.mean([j2[f'finger{f}-1.L____head'] for f in (2, 3, 4, 5)], 0)
    pads.append((k - d * .06 - n * .115, s, -n, .66, .17))
    tip = np.mean([j2[f'finger{i}-3.L____tail'] for i in (3, 4)], 0)
    root = np.mean([j2[f'finger{i}-1.L____head'] for i in (3, 4)], 0)
    grip = (tip + root) / 2 * .55 + (W + (root - W) * .62 + n * .26) * .45
    palm = W + (root - W) * .72 + n * .2
    return V, W, d, s, n, grip, palm, pads


def arc(a, b):
    c = np.cross(a, b)
    l = np.linalg.norm(c)
    return np.eye(3) if l < 1e-6 else H.rot(c / l, math.atan2(l, a @ b))


def cut(V, mirror, W, R):
    """Hand and a bit of the wrist as an own mesh in the frame R (columns = where direction, side and palm go)."""
    B = H.bones()
    w = H.weights()
    keep = [i for i, b in enumerate(B) if b['name'].endswith('.L') and (b['name'].startswith(('wrist', 'finger', 'metacarpal')))]
    k = w[:, keep].sum(1)
    J = V
    fv, _, _ = H.faces()
    f = fv[(k[fv] > .02).all(1) & (fv < 13380).all(1)]
    ids, inv = np.unique(f, return_inverse=True)
    f = inv.reshape(-1, 4)
    v = (J[ids] - W) * PX @ R.T
    if mirror:
        v = v * [-1, 1, 1]
        f = f[:, ::-1]
    return v, f


def frame(d, s, n, D, S):
    """Rotation that takes the hand to direction D (wrist to knuckles) with the thumb side towards S."""
    D = H.unit(D)
    S = np.asarray(S, float)
    S = H.unit(S - D * (S @ D))
    N = np.cross(D, S)
    return np.outer(D, d) + np.outer(S, s) + np.outer(N, n)


def to_blender(v):
    return np.stack([v[:, 0], -v[:, 2], v[:, 1]], 1)


def glove(p, v, f, M, thick=.0013):
    me = bpy.data.meshes.new('h')
    me.from_pydata([tuple(q) for q in to_blender(v)], [], [tuple(q) for q in f])
    me.update()
    o = bpy.data.objects.new('h', me)
    bpy.context.scene.collection.objects.link(o)
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    # Outward for an open shell: the palm looks away from the back of the hand, so test against the centre.
    c = sum((q.co for q in bm.verts), Vector()) / len(bm.verts)
    if sum((q.calc_center_median() - c).dot(q.normal) * q.calc_area() for q in bm.faces) < 0:
        bmesh.ops.reverse_faces(bm, faces=bm.faces)
    bm.normal_update()
    for q in bm.verts:
        q.co += q.normal * thick
    for q in bm.faces:
        q.smooth = True
    bm.to_mesh(me)
    bm.free()
    m = o.modifiers.new('s', 'SUBSURF')
    m.levels = 1
    apply_mods(o)
    me = o.data
    mat = np.zeros(len(me.polygons), np.int32)
    return o


def sleeve(p, M, seed, r0=.0325, r1=.055, l=.30, flat=.9):
    """Cloth tube from the wrist (origin) back to the elbow (+z in game axes, -y here) with folds that bunch up at both ends."""
    rng = np.random.default_rng(seed)
    nu, nv = 44, 66
    t = np.linspace(0, 1, nv)
    a = np.linspace(0, 2 * math.pi, nu, endpoint=False)
    T, A = np.meshgrid(t, a, indexing='ij')
    R = r0 + (r1 - r0) * T ** .8 + .006 * np.exp(-((T - .1) / .07) ** 2)
    for _ in range(26):
        # Folds: short ridges that run around the arm at a slant.
        c, at, w, sl, am = rng.uniform(.03, 1), rng.uniform(0, 6.28), rng.uniform(.010, .026), rng.uniform(-.09, .09), rng.uniform(.0012, .0042)
        am *= 1.5 if c < .3 or c > .75 else .8
        da = np.angle(np.exp(1j * (A - at)))
        R += am * np.exp(-((T - c - sl * da) / w) ** 2) * np.exp(-(da / rng.uniform(.7, 1.7)) ** 2)
        R -= am * .55 * np.exp(-((T - c - sl * da - w * 1.8) / w) ** 2) * np.exp(-(da / 1.2) ** 2)
    x, z, y = np.cos(A) * R * flat, np.sin(A) * R, -T * l
    vs = np.stack([x, y, z], -1).reshape(-1, 3)
    fs = []
    for i in range(nv - 1):
        for j in range(nu):
            q = (j + 1) % nu
            fs.append((i * nu + j, i * nu + q, (i + 1) * nu + q, (i + 1) * nu + j))
    me = bpy.data.meshes.new('s')
    me.from_pydata([tuple(q) for q in vs], [], fs)
    for q in me.polygons:
        q.use_smooth = True
    me.materials.append(M['uniform'])
    o = bpy.data.objects.new('s', me)
    bpy.context.scene.collection.objects.link(o)
    bm = bmesh.new()
    bm.from_mesh(me)
    bm.faces.ensure_lookup_table()
    bm.normal_update()
    if bm.faces[0].normal.dot(Vector((x[0, 0], 0, z[0, 0]))) < 0:
        bmesh.ops.reverse_faces(bm, faces=bm.faces)
    bm.to_mesh(me)
    bm.free()
    decimate(o, 2600)
    p.merge(o)
    bpy.data.objects.remove(o)
    # Cuff with a fastening strap.
    m = 1000
    prof = [(r0 - .003, .004), (r0 + .0035, .002), (r0 + .0045, -.004), (r0 + .0048, -.022), (r0 + .0035, -.027), (r0 - .002, -.028)]
    k = p.turn([(r * m, y * m) for r, y in prof], M['uniform'], 40, sx=flat)
    p.bx(-14, 16, -21, -5, r0 * m + 3.4, r0 * m + 6.2, M['uniform'], 1.2, 2)


def build():
    M = mats()
    M['uniform'] = gm('uniform', srgb(0x5a5b3c), 0, .92, .1, srgb(0x7c7b57), .92, grain=.8, dust=.8, weave=1.0)
    M['glove'] = gm('glove', srgb(0x34342a), 0, .82, .25, srgb(0x5b594a), .85, grain=.8, dust=.8, weave=.7)
    M['palm'] = gm('palm', srgb(0x2a2824), 0, .62, .3, srgb(0x4d463b), .7, grain=.9, dust=.8)
    P = H.soldier(muscle=.74, weight=.52, height=.62)
    g = Gun('hands')
    g.meta = {}
    # Right hand on the pistol grip: palm to the left, index finger along the trigger. Built as a left hand and mirrored.
    V, W, d, s, n, grip, palm, pads = hand(P, {2: (22, 30, 16), 3: (58, 72, 40), 4: (62, 74, 42), 5: (64, 72, 40)}, [(.5, .35, .8), (.85, -.05, .55), (.95, -.25, .1)], [(2, 5)])
    R = frame(d, s, n, (.10, .02, -1), (-.10, 1, -.10))
    v, f = cut(V, True, W, R)
    glove_part(g.part('HAND_R'), v, f, M)
    armour(g.part('HAND_R'), pads, W, R, True, M)
    sleeve(g.part('SLEEVE_R'), M, 3)
    g.meta['HAND_R'] = dict(grip=[float(q) for q in (R @ (grip - W)) * PX * [-1, 1, 1]])
    # Left hand below the handguard: palm up, fingers around the right side, thumb along the left one.
    V, W, d, s, n, grip, palm, pads = hand(P, {2: (40, 46, 22), 3: (44, 50, 26), 4: (48, 52, 28), 5: (52, 52, 28)}, [(.25, .75, .5), (.5, .45, .7), (.68, .56, .3)])
    R = frame(d, s, n, (.62, .16, -.76), (-.72, -.10, -.62))
    v, f = cut(V, False, W, R)
    glove_part(g.part('HAND_L'), v, f, M)
    armour(g.part('HAND_L'), pads, W, R, False, M)
    sleeve(g.part('SLEEVE_L'), M, 8)
    g.meta['HAND_L'] = dict(grip=[float(q) for q in (R @ (palm - W)) * PX])
    return g


def armour(p, pads, W, R, mirror, M):
    """Rubber pads on knuckles and fingers, a strap at the wrist."""
    flip = np.array([-1, 1, 1]) if mirror else np.ones(3)
    B = lambda q: Vector((q[0], -q[2], q[1]))
    for c, a, u, l, w in pads:
        c, a, u = (R @ (c - W)) * PX * flip, (R @ a) * flip, (R @ u) * flip
        y, z = B(a).normalized(), B(u).normalized()
        x = y.cross(z).normalized()
        e = Matrix((x, y, z)).transposed().to_euler()
        p.box(B(c), (w * PX, l * PX, .0055), M['rubber'], tuple(e), .0022, 2, (.8, .9), smooth=True)


def glove_part(p, v, f, M):
    o = glove(p, v, f, M)
    me = o.data
    me.materials.clear()
    for k in ('glove', 'palm'):
        me.materials.append(M[k])
    decimate(o, 5200)
    p.merge(o)
    bpy.data.objects.remove(o)


if __name__ == '__main__':
    size, spp = int(sys.argv[1]) if len(sys.argv) > 1 else 0, int(sys.argv[2]) if len(sys.argv) > 2 else 12
    reset()
    g_ = build()
    print(g_.meta)
    if size:
        g_.finish(size, spp)
    else:
        obs_ = []
        for k_, p_ in g_.parts.items():
            o_ = p_.obj(k_)
            autosmooth(o_, 60)
            obs_.append(o_)
        at = dict(R=(0, -.066, .040), L=(0, -.036, -.225))
        for o_ in obs_:
            k_ = o_.name.split('.')[0]
            c_ = g_.meta['HAND_' + k_[-1]]['grip']
            q_ = [at[k_[-1]][i] - c_[i] for i in range(3)]
            o_.location = (q_[0], -q_[2], q_[1])
            if k_.startswith('SLEEVE'):
                o_.rotation_euler = (math.radians(-24), 0, math.radians(14 if k_[-1] == 'R' else -26))
        a_ = np.load(f'{OUT}/guns/m4.npz')
        for k_ in ('body', 'mag', 'iron'):
            q_ = a_[f'{k_}_pos']
            me_ = bpy.data.meshes.new(k_)
            me_.from_pydata([(x, -z, y) for x, y, z in q_], [], a_[f'{k_}_idx'].reshape(-1, 3).tolist())
            o_ = bpy.data.objects.new(k_, me_)
            bpy.context.scene.collection.objects.link(o_)
            obs_.append(o_)
        bpy.context.view_layer.update()
        print({o.name: tris(o) for o in obs_})
        for i_, (az, el) in enumerate(((180, 8), (0, 8), (-60, 25), (235, 30))):
            preview(obs_, f'{OUT}/guns/hands_v{i_}.png', az, el, 1000, 560, 16)
