"""Modelling and baking helpers for weapons. Lengths in millimetres.
Gun space: y forward along the bore, z up, x to the right. The origin lies on the bore above the trigger."""
from bl import *

MM = .001
SAND = srgb(0xb59d78)


# ---------------------------------------------------------------- materials
def gm(name, base, metal=0.0, rough=.5, wear=.5, worn=(.25, .245, .235), wrough=.36, grain=.4, dust=.5, spots=0.0, gscale=2600, weave=0.0):
    """Material as numbers, see bake_gun. metal: 0 paint, polymer and oxide layers, 1 bare metal."""
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    m['g'] = dict(metal=metal, rough=rough, wear=wear, worn=worn, wrough=wrough, grain=grain, dust=dust, spots=spots, gscale=gscale, weave=weave)
    m.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (*base, 1)
    return m


def mats():
    """Finishes shared by all weapons."""
    return dict(
        steel=gm('steel', (.075, .075, .079), .85, .44, .55, grain=.35),
        alu=gm('alu', (.044, .044, .047), .4, .48, .45, (.40, .39, .38), .36, grain=.45),
        poly=gm('poly', (.026, .026, .027), 0, .54, .12, (.045, .045, .046), .5, grain=.9, dust=.7, gscale=1500),
        rubber=gm('rubber', (.018, .018, .018), 0, .78, .05, (.04, .04, .04), .8, grain=.8, dust=.9),
        bright=gm('bright', (.44, .43, .41), 1, .3, .3, (.6, .58, .55), .22, grain=.2, dust=.3),
        dark=gm('dark', (.012, .012, .013), 0, .7, 0, grain=.1, dust=.2),
        brass=gm('brass', (.62, .42, .17), 1, .28, .2, (.74, .55, .27), .2, grain=.15, dust=.15),
        copper=gm('copper', (.52, .25, .13), 1, .3, .2, (.66, .38, .24), .2, grain=.15, dust=.15),
        link=gm('link', (.05, .05, .052), .7, .42, .6, grain=.3, dust=.2),
        olive=gm('olive', srgb(0x4a4c33), 0, .52, .35, (.16, .15, .13), .45, grain=.4, dust=.6),
        cloth=gm('cloth', srgb(0x56573c), 0, .9, .15, srgb(0x8a8763), .92, grain=.6, dust=.9, weave=1.0),
        wood=gm('wood', srgb(0x6e3f22), 0, .48, .5, srgb(0x9a6a40), .6, grain=.5, dust=.5, spots=.3),
        rust=gm('rust', (.105, .085, .072), .6, .62, .7, (.42, .39, .35), .4, grain=1.0, dust=.5, spots=.75),
        white=gm('white', srgb(0xd9d6cc), 0, .5, .2, (.4, .39, .37), .5, grain=.3, dust=.4),
        yellow=gm('yellow', srgb(0xc9a227), 0, .5, .2, (.35, .3, .2), .5, grain=.3, dust=.4),
        red=gm('red', srgb(0xb03a2a), 0, .42, .1, (.4, .2, .15), .5, grain=.2, dust=.2),
        grey=gm('grey', srgb(0x8d918b), 0, .5, .3, (.36, .35, .33), .4, grain=.3, dust=.5),
        gold=gm('gold', srgb(0xb98f3a), .75, .36, .2, (.7, .6, .4), .3, grain=.2, dust=.2),
        tan=gm('tan', srgb(0x9c8259), 0, .62, .3, srgb(0xc0a67c), .7, grain=.6, dust=.7),
        fiber=gm('fiber', srgb(0xd8301c), 0, .25, 0, grain=0, dust=.05),
    )


def nodes(m):
    """Node outputs: colour, (roughness, metal, occlusion) and the normal."""
    t = m.node_tree
    n = t.nodes
    p = _principled_of(m)
    g = m.get('g')
    g = {k: tuple(v) if hasattr(v, 'to_list') else v for k, v in g.items()} if g else dict(metal=0, rough=.5, wear=.3, worn=(.36, .35, .33), wrough=.34, grain=.3, dust=.5, spots=0, gscale=2600, weave=0)

    def math_(op, a, b=None, c=None, clamp=False):
        x = n.new('ShaderNodeMath')
        x.operation = op
        x.use_clamp = clamp
        for i, v in enumerate((a, b, c)):
            if v is None:
                continue
            if isinstance(v, (int, float)):
                x.inputs[i].default_value = v
            else:
                t.links.new(v, x.inputs[i])
        return x.outputs[0]

    def mix(f, a, b, mode='MIX'):
        x = n.new('ShaderNodeMix')
        x.data_type = 'RGBA'
        x.blend_type = mode
        for s, v in ((x.inputs[0], f), (x.inputs[6], a), (x.inputs[7], b)):
            if isinstance(v, (tuple, list)):
                s.default_value = (*v[:3], 1)
            elif isinstance(v, (int, float)):
                s.default_value = v if s.type == 'VALUE' else (v, v, v, 1)
            else:
                t.links.new(v, s)
        return x.outputs[2]

    def noise_(scale, detail=4.0, stretch=None):
        x = n.new('ShaderNodeTexNoise')
        x.inputs['Scale'].default_value = scale
        x.inputs['Detail'].default_value = detail
        v = geo.outputs['Position']
        if stretch:
            q = n.new('ShaderNodeVectorMath')
            q.operation = 'MULTIPLY'
            t.links.new(v, q.inputs[0])
            q.inputs[1].default_value = stretch
            v = q.outputs[0]
        t.links.new(v, x.inputs['Vector'])
        return x.outputs[0]

    def step(v, a, b):
        x = n.new('ShaderNodeMapRange')
        x.interpolation_type = 'SMOOTHSTEP'
        x.inputs[1].default_value = a
        x.inputs[2].default_value = b
        t.links.new(v, x.inputs[0])
        return x.outputs[0]
    geo = n.new('ShaderNodeNewGeometry')

    def src(name):
        s = p.inputs[name]
        return s.links[0].from_socket if s.is_linked else None
    col = src('Base Color') or tuple(p.inputs['Base Color'].default_value)
    rough = src('Roughness') if src('Roughness') is not None else g['rough']
    metal = src('Metallic') if src('Metallic') is not None else g['metal']
    big, fine = noise_(38, 5), noise_(420, 6)
    col = mix(1.0, col, mix(big, (.72, .72, .72), (1.28, 1.27, 1.25)), 'MULTIPLY')
    if g['spots']:
        s = math_('MULTIPLY', step(noise_(95, 8), .5, .66), g['spots'])
        col = mix(s, col, mix(fine, (.09, .035, .015), (.2, .085, .035)))
        rough = math_('ADD', math_('MULTIPLY', s, .25), rough, clamp=True)
        metal = math_('MULTIPLY', metal, math_('SUBTRACT', 1.0, s))
    # Worn edges and fine scratches show the bare material below.
    def edge(radius, k):
        b = n.new('ShaderNodeBevel')
        b.samples = 8
        b.inputs['Radius'].default_value = radius
        d = n.new('ShaderNodeVectorMath')
        d.operation = 'DOT_PRODUCT'
        t.links.new(b.outputs[0], d.inputs[0])
        t.links.new(geo.outputs['Normal'], d.inputs[1])
        return math_('MULTIPLY', math_('SUBTRACT', 1.0, d.outputs['Value']), k, clamp=True)
    ao1 = n.new('ShaderNodeAmbientOcclusion')
    ao1.samples = 12
    ao1.inputs['Distance'].default_value = .007
    ao2 = n.new('ShaderNodeAmbientOcclusion')
    ao2.samples = 16
    ao2.inputs['Distance'].default_value = .05
    cav = math_('SUBTRACT', 1.0, ao1.outputs['AO'])
    if g['wear']:
        e = math_('MULTIPLY', edge(.0011, 5.0), step(ao1.outputs['AO'], .55, .8))
        w = step(math_('ADD', e, math_('MULTIPLY', math_('SUBTRACT', math_('MULTIPLY', math_('ADD', fine, big), .5), .5), 2.2)), .62 - .3 * g['wear'], 1.05 - .3 * g['wear'])
        # Only here and there: a finish that is worn on every edge looks like a drawing.
        w = math_('MULTIPLY', math_('MULTIPLY', w, step(e, .04, .3)), math_('ADD', math_('MULTIPLY', step(noise_(31, 4), .47, .66), .85), .1))
        scr = math_('MULTIPLY', step(noise_(1, 3, (2600, 90, 1500)), .72, .8), .3 * g['wear'])
        w = math_('MAXIMUM', math_('MULTIPLY', w, min(1.0, .35 + g['wear'])), scr)
        col = mix(w, col, g['worn'])
        rough = math_('ADD', math_('MULTIPLY', w, g['wrough']), math_('MULTIPLY', math_('SUBTRACT', 1.0, w), rough))
        wm = 1.0 if g['metal'] > 0 else 0.0
        metal = math_('ADD', math_('MULTIPLY', w, wm), math_('MULTIPLY', math_('SUBTRACT', 1.0, w), metal))
    # Sand dust in corners and a thin film on top.
    sep = n.new('ShaderNodeSeparateXYZ')
    t.links.new(geo.outputs['Normal'], sep.inputs[0])
    d = math_('MULTIPLY', math_('ADD', math_('MULTIPLY', step(cav, .22, .8), .5), math_('MULTIPLY', step(sep.outputs[2], .2, 1), .11)), math_('MULTIPLY', step(math_('ADD', big, math_('MULTIPLY', fine, .5)), .55, 1.0), g['dust']))
    col = mix(d, col, SAND)
    rough = math_('ADD', math_('MULTIPLY', d, .9), math_('MULTIPLY', math_('SUBTRACT', 1.0, d), math_('ADD', rough, math_('MULTIPLY', math_('SUBTRACT', fine, .5), .22))), clamp=True)
    metal = math_('MULTIPLY', metal, math_('SUBTRACT', 1.0, d), clamp=True)
    cmb = n.new('ShaderNodeCombineColor')
    for i, v in enumerate((rough, metal, ao2.outputs['AO'])):
        if isinstance(v, (int, float)):
            cmb.inputs[i].default_value = v
        else:
            t.links.new(v, cmb.inputs[i])
    # Rounded edges and grain in the normal.
    b = n.new('ShaderNodeBevel')
    b.samples = 10
    b.inputs['Radius'].default_value = .00055
    nor = b.outputs[0]
    if p.inputs['Normal'].is_linked:
        def vec(op, a, c=None):
            x = n.new('ShaderNodeVectorMath')
            x.operation = op
            t.links.new(a, x.inputs[0])
            if c is not None:
                t.links.new(c, x.inputs[1])
            return x.outputs[0]
        nor = vec('NORMALIZE', vec('ADD', nor, vec('SUBTRACT', p.inputs['Normal'].links[0].from_socket, geo.outputs['Normal'])))
    if g['grain'] or g['weave']:
        bp = n.new('ShaderNodeBump')
        bp.inputs['Strength'].default_value = 1.0
        bp.inputs['Distance'].default_value = .00016 * max(g['grain'], .3 if g['weave'] else 0)
        h = noise_(g['gscale'], 2)
        if g['weave']:
            for ax in (0, 1):
                wv = n.new('ShaderNodeTexWave')
                wv.wave_type = 'BANDS'
                wv.bands_direction = 'XYZ'[ax + 1]
                wv.inputs['Scale'].default_value = 260
                wv.inputs['Distortion'].default_value = 1.2
                t.links.new(geo.outputs['Position'], wv.inputs['Vector'])
                h = math_('ADD', h, wv.outputs[1])
        t.links.new(h, bp.inputs['Height'])
        t.links.new(nor, bp.inputs['Normal'])
        nor = bp.outputs[0]
    t.links.new(nor, p.inputs['Normal'])
    return col, cmb.outputs[0]


def _principled_of(m):
    return next(n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')


def bake_gun(o, size, spp=24):
    """Colour, (roughness, metal, occlusion) and tangent space normal of the whole object in its active UV map."""
    sc = bpy.context.scene
    imgs = {k: bpy.data.images.new(f'{o.name}_{k}', size, size, float_buffer=True, is_data=True) for k in ('color', 'rma', 'normal')}
    ns = []
    for s in o.material_slots:
        m = s.material = s.material.copy()
        t = m.node_tree
        p = _principled_of(m)
        out = next(x for x in t.nodes if x.type == 'OUTPUT_MATERIAL' and x.is_active_output)
        col, rma = nodes(m)
        em = t.nodes.new('ShaderNodeEmission')
        tn = t.nodes.new('ShaderNodeTexImage')
        ns.append((t, p, out, em, tn, col, rma))
    activate(o)
    sc.render.bake.margin = max(4, size // 128)
    sc.render.bake.use_clear = True
    res = {}
    for k in ('color', 'rma', 'normal'):
        for t, p, out, em, tn, col, rma in ns:
            tn.image = imgs[k]
            t.nodes.active = tn
            if k == 'normal':
                t.links.new(p.outputs[0], out.inputs['Surface'])
            else:
                v = col if k == 'color' else rma
                if isinstance(v, tuple):
                    em.inputs['Color'].default_value = v
                else:
                    t.links.new(v, em.inputs['Color'])
                t.links.new(em.outputs[0], out.inputs['Surface'])
        sc.cycles.samples = {'color': spp, 'rma': spp, 'normal': spp}[k]
        bpy.ops.object.bake(type='NORMAL' if k == 'normal' else 'EMIT')
        a = np.empty(size * size * 4, np.float32)
        imgs[k].pixels.foreach_get(a)
        res[k] = a.reshape(size, size, 4)[::-1, :, :3].copy()
    for im in imgs.values():
        bpy.data.images.remove(im)
    return res


# ---------------------------------------------------------------- modelling
class Part(Build):
    """Build with millimetre helpers. All solids are closed, so that normals can be recalculated."""

    def bx(self, x0, x1, y0, y1, z0, z1, m, bev=0.0, seg=1, rot=(0, 0, 0), top=(1, 1)):
        return self.box(((x0 + x1) / 2 * MM, (y0 + y1) / 2 * MM, (z0 + z1) / 2 * MM), ((x1 - x0) * MM, (y1 - y0) * MM, (z1 - z0) * MM), m, tuple(math.radians(a) for a in rot), bev * MM, seg, top)

    def cy(self, y0, y1, r, m, x=0, z=0, n=24, r1=None):
        return self.cyl((x * MM, y0 * MM, z * MM), (x * MM, y1 * MM, z * MM), r * MM, None if r1 is None else r1 * MM, n, m)

    def cx(self, x0, x1, r, m, y=0, z=0, n=16, r1=None):
        return self.cyl((x0 * MM, y * MM, z * MM), (x1 * MM, y * MM, z * MM), r * MM, None if r1 is None else r1 * MM, n, m)

    def cz(self, z0, z1, r, m, x=0, y=0, n=16, r1=None):
        return self.cyl((x * MM, y * MM, z0 * MM), (x * MM, y * MM, z1 * MM), r * MM, None if r1 is None else r1 * MM, n, m)

    def seg(self, a, b, r, m, n=12, r1=None):
        return self.cyl(tuple(v * MM for v in a), tuple(v * MM for v in b), r * MM, None if r1 is None else r1 * MM, n, m)

    def pr(self, prof, w, m, x=0, bev=0.0, seg=1):
        """Side view polygon (y, z), extruded across the gun."""
        return self.prism([(a * MM, b * MM) for a, b in prof], w * MM, m, 'x', (x * MM, 0, 0), bev * MM, seg)

    def pf(self, prof, y0, y1, m, bev=0.0, seg=1):
        """Front view polygon (x, z), extruded along the gun."""
        return self.prism([(a * MM, b * MM) for a, b in prof], (y1 - y0) * MM, m, 'y', (0, (y0 + y1) / 2 * MM, 0), bev * MM, seg)

    def turn(self, prof, m, n=32, x=0, z=0, sx=1.0, sz=1.0):
        """Closed profile (r, y) turned around a line along the gun, for tubes with an inside."""
        bm = self.bm
        rings = [[bm.verts.new(((x + math.cos(2 * math.pi * i / n) * r * sx) * MM, y * MM, (z + math.sin(2 * math.pi * i / n) * r * sz) * MM)) for i in range(n)] if r > 1e-4 else [bm.verts.new((x * MM, y * MM, z * MM))] for r, y in prof]
        fs = []
        for a, b in zip(rings, rings[1:] + rings[:1]):
            for i in range(n):
                q = [a[i % len(a)], a[(i + 1) % n % len(a)], b[(i + 1) % n % len(b)], b[i % len(b)]]
                u = list(dict.fromkeys(q))
                if len(u) > 2:
                    fs.append(bm.faces.new(u))
        return self._done(fs, m, None, True)

    def frame(self, y0, y1, w, h, r, t, z, m, n=5, x=0, slope=0.0, tb=None, foot=False):
        """Rounded rectangular tube along the gun: inner size w x h, corner radius r, wall t. slope shifts the front face in height."""
        def loop(W, H, R):
            out = []
            for cx_, cz_, a0 in ((W / 2 - R, H / 2 - R, 0), (-W / 2 + R, H / 2 - R, 90), (-W / 2 + R, -H / 2 + R, 180), (W / 2 - R, -H / 2 + R, 270)):
                for i in range(n + 1):
                    a = math.radians(a0 + 90 * i / n)
                    out.append((cx_ + math.cos(a) * R, cz_ + math.sin(a) * R))
            return out
        A = loop(w, h, r)
        B = loop(w + 2 * t, h + 2 * t, r + t * .8)
        if foot:
            B = [(b, c if c > 0 else -h / 2 - (tb or t)) if c <= 0 else (b, c) for b, c in B]
            B = [(math.copysign(w / 2 + t, b) if c < 0 else b, c) for b, c in B]
        bm = self.bm
        V = lambda P, y, s: [bm.verts.new(((x + a) * MM, y * MM, (z + s + c) * MM)) for a, c in P]
        a0, a1, b0, b1 = V(A, y0, 0), V(A, y1, slope), V(B, y0, 0), V(B, y1, slope)
        k = len(A)
        fs = []
        for i in range(k):
            j = (i + 1) % k
            for q in ((b0[i], b0[j], b1[j], b1[i]), (a0[j], a0[i], a1[i], a1[j]), (a0[i], a0[j], b0[j], b0[i]), (b1[i], b1[j], a1[j], a1[i])):
                if len({v.co.to_tuple(7) for v in q}) > 2:
                    fs.append(bm.faces.new(q))
        return self._done(fs, m, None, True)

    def rail(self, y0, y1, z, m, x=0, ang=0.0, w=21.2, skip=()):
        """Accessory rail, its top lies in z. ang turns it around the bore."""
        prof = [(-7.8, -9.0), (7.8, -9.0), (7.8, -5.6), (w / 2, -2.9), (w / 2, -2.3), (8.6, 0), (-8.6, 0), (-w / 2, -2.3), (-w / 2, -2.9), (-7.8, -5.6)]
        base = [(a, min(b, -3.0)) for a, b in prof]
        base = [(-7.8, -9.0), (7.8, -9.0), (7.8, -5.6), (w / 2 - .2, -3.0), (-w / 2 + .2, -3.0), (-7.8, -5.6)]
        R = Matrix.Rotation(math.radians(ang), 4, 'Y')
        T = lambda P: [(R @ Vector((x + a, 0, z + b)))[::2] for a, b in P]
        self.pf(T(base), y0, y1, m)
        y = y0 + 1.5
        i = 0
        while y + 5.2 <= y1:
            if i not in skip:
                self.pf(T([(w / 2 - .2, -3.0), (w / 2, -2.6), (8.6, 0), (-8.6, 0), (-w / 2, -2.6), (-w / 2 + .2, -3.0)]), y, y + 5.2, m)
            y += 10.0
            i += 1

    def screw(self, a, b, r, m, md):
        """Screw head with a slot, from a to b."""
        self.seg(a, b, r, m, 14)
        a, b = Vector(a), Vector(b)
        d = (b - a).normalized()
        s = d.cross(Vector((0, .3, 1))).normalized()
        c = b + d * .02
        self.box(tuple(c * MM), tuple((abs(d[i]) * .06 + abs(s[i]) * r * 1.6 + (1 - abs(d[i]) - abs(s[i])) * .9 if abs(d[i]) + abs(s[i]) < 1 else abs(d[i]) * .06 + abs(s[i]) * r * 1.6) * MM for i in range(3)), md)

    def merge(self, o, mat=None, keep=None):
        """Adds the mesh of an object."""
        me = o.data.copy()
        me.transform(o.matrix_world)
        n = len(self.bm.faces)
        ix = [self.mi(s.material) for s in o.material_slots] if mat is None else [self.mi(mat)]
        self.bm.from_mesh(me)
        self.bm.faces.ensure_lookup_table()
        for f in self.bm.faces[n:]:
            f.material_index = ix[min(f.material_index, len(ix) - 1)]

    def solid(self):
        bmesh.ops.recalc_face_normals(self.bm, faces=self.bm.faces[:])
        return self


class Gun:
    """Named moving parts that share one texture set."""

    def __init__(self, name):
        self.name = name
        self.parts = {}
        self.meta = {}
        # Which parts belong to one thing. Default: all of them.
        self.apart = lambda part: 0

    def part(self, name):
        if name not in self.parts:
            self.parts[name] = Part()
        return self.parts[name]

    def finish(self, size, spp=20, smooth=38, keep_normals=()):
        """Joins, unwraps and bakes all parts, then writes one mesh per part. Things of their own stand apart, so that none darkens another."""
        obs = []
        groups = [self.apart(k) for k in self.parts]
        shift = [groups.index(g) * .9 for g in groups]
        for i, (k, p) in enumerate(self.parts.items()):
            if k not in keep_normals:
                p.solid()
            o = p.obj(k)
            a = o.data.attributes.new('part', 'INT', 'FACE')
            a.data.foreach_set('value', np.full(len(o.data.polygons), i, np.int32))
            o.data.transform(Matrix.Translation((shift[i], 0, 0)))
            obs.append(o)
        names = list(self.parts)
        o = join(obs, self.name)
        autosmooth(o, smooth)
        smart_uv(o, angle=55, margin=.0025)
        res = bake_gun(o, size, spp)
        c = np.clip(res['color'], 0, 1)
        c = np.where(c <= .0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - .055)
        nn, q = np.clip(res['normal'], 0, 1), np.clip(res['rma'], 0, 1)
        os.makedirs(f'{OUT}/guns', exist_ok=True)
        from PIL import Image
        Image.fromarray((c * 255 + .5).astype(np.uint8)).save(f'{OUT}/guns/{self.name}_c.png')
        Image.fromarray((np.dstack([nn[..., 0], nn[..., 1], np.clip(q[..., 0], .04, 1)]) * 255 + .5).astype(np.uint8)).save(f'{OUT}/guns/{self.name}_n.png')
        Image.fromarray((np.dstack([q[..., 1], q[..., 2], q[..., 2] * 0]) * 255 + .5).astype(np.uint8)).save(f'{OUT}/guns/{self.name}_m.png')
        a = arrays_parts(o, names, shift)
        np.savez_compressed(f'{OUT}/guns/{self.name}.npz', **a)
        import json
        json.dump(self.meta, open(f'{OUT}/guns/{self.name}.json', 'w'))
        print(self.name, 'triangles', {k: len(a[f'{k}_idx']) // 3 for k in names}, flush=True)
        return o


def arrays_parts(o, names, shift):
    """Per part: position (metres, game axes), normal, uv, index."""
    me = o.data
    me.calc_loop_triangles()
    nt = len(me.loop_triangles)
    lo = np.empty(nt * 3, np.int32)
    me.loop_triangles.foreach_get('loops', lo)
    pi = np.empty(nt, np.int32)
    me.loop_triangles.foreach_get('polygon_index', pi)
    part = np.empty(len(me.polygons), np.int32)
    me.attributes['part'].data.foreach_get('value', part)
    vi = np.empty(len(me.loops), np.int32)
    me.loops.foreach_get('vertex_index', vi)
    co = np.empty(len(me.vertices) * 3, np.float32)
    me.vertices.foreach_get('co', co)
    co = co.reshape(-1, 3)
    no = np.empty(len(me.loops) * 3, np.float32)
    me.corner_normals.foreach_get('vector', no)
    no = no.reshape(-1, 3)
    uv = np.empty(len(me.loops) * 2, np.float32)
    me.uv_layers['atlas'].uv.foreach_get('vector', uv)
    uv = uv.reshape(-1, 2)
    lo = lo.reshape(-1, 3)
    out = {}
    for i, k in enumerate(names):
        l = lo[part[pi] == i].ravel()
        P, N, U = co[vi[l]] - np.float32([shift[i], 0, 0]), no[l], uv[l]
        key = np.concatenate([np.round(P * 1e6), np.round(N * 500), np.round(U * 65535)], 1).astype(np.int64)
        _, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True)
        P, N, U = P[first], N[first], U[first]
        out[f'{k}_pos'] = np.stack([P[:, 0], P[:, 2], -P[:, 1]], 1)
        out[f'{k}_nor'] = np.stack([N[:, 0], N[:, 2], -N[:, 1]], 1)
        out[f'{k}_uv'] = np.stack([U[:, 0], 1 - U[:, 1]], 1)
        out[f'{k}_idx'] = inv.reshape(-1).astype(np.uint32)
    return out


def preview(obs, out, az, el, w=1400, h=560, spp=24, pad=1.04, look=None, dist=None, lens=50):
    """Studio picture of the finished objects."""
    sc = bpy.context.scene
    wd = bpy.data.worlds.get('studio') or bpy.data.worlds.new('studio')
    sc.world = wd
    wd.use_nodes = True
    bg = wd.node_tree.nodes['Background']
    bg.inputs[0].default_value = (.62, .7, .8, 1)
    bg.inputs[1].default_value = .8
    if 'sun' not in bpy.data.objects:
        s = bpy.data.lights.new('sun', 'SUN')
        s.energy = 5
        s.angle = .02
        so = bpy.data.objects.new('sun', s)
        so.rotation_euler = (.75, .35, .9)
        sc.collection.objects.link(so)
    if 'cam' not in bpy.data.objects:
        co = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
        sc.collection.objects.link(co)
    co = bpy.data.objects['cam']
    sc.camera = co
    P = np.concatenate([np.array([o.matrix_world @ v.co for v in o.data.vertices]) for o in obs])
    lo, hi = P.min(0), P.max(0)
    c = Vector((lo + hi) / 2)
    a, e = math.radians(az), math.radians(el)
    d = Vector((math.cos(a) * math.cos(e), math.sin(a) * math.cos(e), math.sin(e)))
    q = (-d).to_track_quat('-Z', 'Y')
    if look is None:
        co.data.type = 'ORTHO'
        L = np.array([(q.inverted() @ (Vector(p) - c)) for p in P[::7]])
        co.data.ortho_scale = max((L[:, 0].max() - L[:, 0].min()), (L[:, 1].max() - L[:, 1].min()) * w / h) * pad
        co.location = c + d * 5
    else:
        co.data.type = 'PERSP'
        co.data.lens = lens
        co.data.clip_start = .005
        co.location = Vector(look) + d * dist
    co.rotation_euler = q.to_euler()
    sc.render.resolution_x, sc.render.resolution_y = w, h
    sc.render.film_transparent = False
    sc.cycles.samples = spp
    sc.cycles.use_denoising = True
    sc.view_settings.view_transform = 'AgX'
    sc.render.filepath = out
    bpy.ops.render.render(write_still=True)
    sc.cycles.use_denoising = False
