"""Shared Blender helpers of the asset pipeline: mesh building, scanned materials, baking and export.

Runs with the `bpy` package. Source scans are cached outside the repository, see README.md in this folder."""
import bpy, bmesh, math, os, random
import numpy as np
from mathutils import Matrix, Vector, Euler, Quaternion, noise

CACHE = os.environ.get('ASSET_CACHE', os.path.join(os.path.dirname(os.path.abspath(__file__)), '.cache'))
PH = f'{CACHE}/ph'
OUT = f'{CACHE}/out'
os.makedirs(OUT, exist_ok=True)


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    sc.cycles.device = 'CPU'
    sc.cycles.use_denoising = False
    if 'THREADS' in os.environ:
        # Leaves the other cores to whoever works on this computer.
        sc.render.threads_mode = 'FIXED'
        sc.render.threads = int(os.environ['THREADS'])
    return sc


# ---------------------------------------------------------------- materials
_mats = {}


def scan(name, tex, scale=1.0, tint=(1, 1, 1), rough=None, bright=1.0, sat=1.0, bump=1.0, wear=0.0, wear_color=(.35, .33, .3), metal=0.0, axis_scale=None):
    """Material from a scanned surface, box mapped in object space. scale = texture repeats per metre."""
    key = name
    if key in _mats and _mats[key].name in bpy.data.materials:
        return _mats[key]
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    t = m.node_tree
    n = t.nodes
    b = n['Principled BSDF']
    b.inputs['Metallic'].default_value = metal
    if tex:
        co = n.new('ShaderNodeTexCoord')
        mp = n.new('ShaderNodeMapping')
        s = axis_scale or (scale, scale, scale)
        mp.inputs['Scale'].default_value = s
        t.links.new(co.outputs['Object'], mp.inputs['Vector'])

        def img(kind, cs):
            i = n.new('ShaderNodeTexImage')
            i.image = bpy.data.images.load(f'{PH}/tex/{tex}/{kind}.jpg', check_existing=True)
            i.image.colorspace_settings.name = cs
            i.projection = 'BOX'
            i.projection_blend = 0.15
            t.links.new(mp.outputs['Vector'], i.inputs['Vector'])
            return i
        d = img('Diffuse', 'sRGB')
        h = n.new('ShaderNodeHueSaturation')
        h.inputs['Saturation'].default_value = sat
        h.inputs['Value'].default_value = bright
        t.links.new(d.outputs['Color'], h.inputs['Color'])
        mx = n.new('ShaderNodeMix')
        mx.data_type = 'RGBA'
        mx.blend_type = 'MULTIPLY'
        mx.inputs[0].default_value = 1
        mx.inputs[7].default_value = (*tint, 1)
        t.links.new(h.outputs['Color'], mx.inputs[6])
        t.links.new(mx.outputs[2], b.inputs['Base Color'])
        if rough is None:
            r = img('Rough', 'Non-Color')
            t.links.new(r.outputs['Color'], b.inputs['Roughness'])
        else:
            b.inputs['Roughness'].default_value = rough
        # The scan's height drives a bump: box mapped tangent normals would need a tangent frame per side.
        if bump and os.path.exists(f'{PH}/tex/{tex}/Displacement.jpg'):
            hh = img('Displacement', 'Non-Color')
            bp = n.new('ShaderNodeBump')
            bp.inputs['Strength'].default_value = min(1, bump)
            bp.inputs['Distance'].default_value = 0.012 * max(1, bump) / scale
            t.links.new(hh.outputs['Color'], bp.inputs['Height'])
            t.links.new(bp.outputs['Normal'], b.inputs['Normal'])
    else:
        b.inputs['Base Color'].default_value = (*tint, 1)
        b.inputs['Roughness'].default_value = 0.8 if rough is None else rough
    m['wear'] = wear
    m['wear_color'] = wear_color
    _mats[key] = m
    return m


def srgb(h):
    c = [((h >> s) & 255) / 255 for s in (16, 8, 0)]
    return tuple(x / 12.92 if x <= .04045 else ((x + .055) / 1.055) ** 2.4 for x in c)


# ---------------------------------------------------------------- mesh building
class Build:
    """Collects primitives in one bmesh. Z is up, sizes are in metres."""

    def __init__(self):
        self.bm = bmesh.new()
        self.mats = []

    def mi(self, mat):
        if mat not in self.mats:
            self.mats.append(mat)
        return self.mats.index(mat)

    def _done(self, geom, mat, mtx=None, smooth=False):
        fs = {f for v in geom if isinstance(v, bmesh.types.BMVert) for f in v.link_faces} if geom and isinstance(geom[0], bmesh.types.BMVert) else {g for g in geom if isinstance(g, bmesh.types.BMFace)}
        i = self.mi(mat)
        for f in fs:
            f.material_index = i
            f.smooth = smooth
        if mtx is not None:
            vs = {v for f in fs for v in f.verts}
            bmesh.ops.transform(self.bm, matrix=mtx, verts=list(vs))
        return fs

    def box(self, c, s, mat, rot=(0, 0, 0), bevel=0.0, seg=1, top=(1, 1), smooth=False):
        r = bmesh.ops.create_cube(self.bm, size=1)
        vs = r['verts']
        for v in vs:
            k = top if v.co.z > 0 else (1, 1)
            v.co = Vector((v.co.x * s[0] * k[0], v.co.y * s[1] * k[1], v.co.z * s[2]))
        if bevel:
            es = {e for v in vs for e in v.link_edges}
            b = bmesh.ops.bevel(self.bm, geom=list(es), offset=bevel, segments=seg, profile=0.5, affect='EDGES', clamp_overlap=True)
            vs = list({v for f in b['faces'] for v in f.verts} | {v for v in vs if v.is_valid})
        m = Matrix.Translation(Vector(c)) @ Euler(rot).to_matrix().to_4x4()
        return self._done(vs, mat, m, smooth or bevel > 0 and seg > 1)

    def cyl(self, a, b, r0, r1=None, n=12, mat=None, cap=True, smooth=True):
        a, b = Vector(a), Vector(b)
        r1 = r0 if r1 is None else r1
        d = b - a
        r = bmesh.ops.create_cone(self.bm, cap_ends=cap, cap_tris=False, segments=n, radius1=max(r0, 1e-4), radius2=max(r1, 1e-4), depth=d.length)
        m = Matrix.Translation((a + b) / 2) @ d.to_track_quat('Z', 'Y').to_matrix().to_4x4()
        fs = self._done(r['verts'], mat, m, smooth)
        for f in fs:
            if len(f.verts) > 4:
                f.smooth = False
        return fs

    def lathe(self, prof, n, mat, origin=(0, 0, 0), smooth=True, squash=1.0):
        """prof: (radius, z) from bottom to top."""
        bm = self.bm
        rings = []
        for r, z in prof:
            if r < 1e-5:
                rings.append([bm.verts.new((origin[0], origin[1], origin[2] + z))])
            else:
                rings.append([bm.verts.new((origin[0] + math.cos(2 * math.pi * i / n) * r, origin[1] + math.sin(2 * math.pi * i / n) * r * squash, origin[2] + z)) for i in range(n)])
        fs = []
        for p, q in zip(rings, rings[1:]):
            for i in range(n):
                j = (i + 1) % n
                vs = [p[i % len(p)], p[j % len(p)], q[j % len(q)], q[i % len(q)]]
                u = list(dict.fromkeys(vs))
                if len(u) > 2:
                    fs.append(bm.faces.new(u))
        return self._done(fs, mat, None, smooth)

    def tube(self, pts, r, n, mat, smooth=True, cap=False):
        pts = [Vector(p) for p in pts]
        bm = self.bm
        rings = []
        up = Vector((0, 0, 1))
        for i, p in enumerate(pts):
            d = (pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]).normalized()
            x = d.cross(up)
            x = x.normalized() if x.length > 1e-3 else Vector((1, 0, 0))
            y = x.cross(d)
            rr = r[i] if isinstance(r, (list, tuple)) else r
            rings.append([bm.verts.new(p + (x * math.cos(2 * math.pi * k / n) + y * math.sin(2 * math.pi * k / n)) * rr) for k in range(n)])
        fs = []
        for a, b in zip(rings, rings[1:]):
            for k in range(n):
                fs.append(bm.faces.new((a[k], a[(k + 1) % n], b[(k + 1) % n], b[k])))
        if cap:
            fs += [bm.faces.new(rings[0][::-1]), bm.faces.new(rings[-1])]
        return self._done(fs, mat, None, smooth)

    def poly(self, pts, mat, smooth=False):
        f = self.bm.faces.new([self.bm.verts.new(p) for p in pts])
        return self._done([f], mat, None, smooth)

    def prism(self, prof, w, mat, axis='x', c=(0, 0, 0), bevel=0.0, seg=1):
        """Side profile (y, z) extruded symmetrically along x, or along y for profiles given as (x, z)."""
        bm = self.bm
        old = set(bm.faces)
        P = (lambda s, a, b: Vector((s, a, b))) if axis == 'x' else (lambda s, a, b: Vector((a, s, b)))
        A = [bm.verts.new(P(-w / 2, *p) + Vector(c)) for p in prof]
        B = [bm.verts.new(P(w / 2, *p) + Vector(c)) for p in prof]
        n = len(prof)
        fs = [bm.faces.new(A), bm.faces.new(B[::-1])] + [bm.faces.new((A[(i + 1) % n], A[i], B[i], B[(i + 1) % n])) for i in range(n)]
        bmesh.ops.recalc_face_normals(bm, faces=fs)
        if bevel:
            es = {e for f in fs for e in f.edges}
            bmesh.ops.bevel(bm, geom=list(es), offset=bevel, segments=seg, profile=0.5, affect='EDGES', clamp_overlap=True)
            fs = [f for f in bm.faces if f not in old]
        return self._done(fs, mat, None, bevel > 0 and seg > 1)

    def rock(self, c, s, mat, rng, cuts=7, rot=None):
        """Irregular chunk: a box with random corners cut off."""
        bm2 = bmesh.new()
        bmesh.ops.create_cube(bm2, size=1)
        for v in bm2.verts:
            v.co += Vector((rng.uniform(-.14, .14), rng.uniform(-.14, .14), rng.uniform(-.14, .14)))
        for _ in range(cuts):
            d = Vector((rng.gauss(0, 1), rng.gauss(0, 1), rng.gauss(0, 1))).normalized()
            g = bm2.verts[:] + bm2.edges[:] + bm2.faces[:]
            r = bmesh.ops.bisect_plane(bm2, geom=g, plane_co=d * rng.uniform(.38, .62), plane_no=d, clear_outer=True)
            es = [e for e in r['geom_cut'] if isinstance(e, bmesh.types.BMEdge)]
            if es:
                bmesh.ops.holes_fill(bm2, edges=es)
        bmesh.ops.recalc_face_normals(bm2, faces=bm2.faces)
        bmesh.ops.dissolve_limit(bm2, angle_limit=0.09, verts=bm2.verts, edges=bm2.edges)
        m = Matrix.Translation(Vector(c)) @ Euler(rot or (rng.uniform(0, 6.3), rng.uniform(0, 6.3), rng.uniform(0, 6.3))).to_matrix().to_4x4() @ Matrix.Diagonal((*s, 1))
        i = self.mi(mat)
        mp = {}
        for v in bm2.verts:
            mp[v] = self.bm.verts.new(m @ v.co)
        for f in bm2.faces:
            nf = self.bm.faces.new([mp[v] for v in f.verts])
            nf.material_index = i
        bm2.free()

    def obj(self, name='o'):
        me = bpy.data.meshes.new(name)
        self.bm.to_mesh(me)
        self.bm.free()
        for m in self.mats:
            me.materials.append(m)
        o = bpy.data.objects.new(name, me)
        bpy.context.scene.collection.objects.link(o)
        return o


# ---------------------------------------------------------------- object handling
def activate(o):
    bpy.context.view_layer.update()
    for x in bpy.context.view_layer.objects:
        x.select_set(False)
    o.select_set(True)
    bpy.context.view_layer.objects.active = o


def apply_mods(o):
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(o.evaluated_get(dg), preserve_all_data_layers=True, depsgraph=dg)
    o.modifiers.clear()
    o.data = me


def join(obs, name):
    """Bakes world transforms and joins the objects."""
    bpy.context.view_layer.update()
    obs = [o for o in obs if o.type == 'MESH']
    for o in obs:
        if o.modifiers:
            apply_mods(o)
        elif o.data.users > 1:
            o.data = o.data.copy()
        mw = o.matrix_world.copy()
        flip = mw.determinant() < 0
        o.parent = None
        o.data.transform(mw)
        if flip:
            o.data.flip_normals()
        o.matrix_world = Matrix.Identity(4)
    activate(obs[0])
    for o in obs[1:]:
        o.select_set(True)
    if len(obs) > 1:
        bpy.ops.object.join()
    o = bpy.context.view_layer.objects.active
    o.name = name
    return o


def bounds(o):
    v = np.empty(len(o.data.vertices) * 3, np.float32)
    o.data.vertices.foreach_get('co', v)
    v = v.reshape(-1, 3)
    return v.min(0), v.max(0)


def place(o, size=None, keep=False, rot=0.0, floor=True):
    """Turns, scales to size (x, y, z) and stands the object on the origin."""
    if rot:
        o.data.transform(Matrix.Rotation(rot, 4, 'Z'))
    lo, hi = bounds(o)
    c = (lo + hi) / 2
    o.data.transform(Matrix.Translation((-c[0], -c[1], -lo[2] if floor else -c[2])))
    if size:
        d = hi - lo
        k = [s / x if s else 1 for s, x in zip(size, d)]
        if keep:
            f = min(a for a, s in zip(k, size) if s)
            k = [f, f, f]
        o.data.transform(Matrix.Diagonal((*k, 1)))
    return o


def tris(o):
    return sum(len(p.vertices) - 2 for p in o.data.polygons)


def decimate(o, target):
    t = tris(o)
    if t > target:
        m = o.modifiers.new('d', 'DECIMATE')
        m.ratio = target / t
        m.use_collapse_triangulate = True
        apply_mods(o)
    return o


def autosmooth(o, deg=40):
    activate(o)
    bpy.ops.object.shade_smooth_by_angle(angle=math.radians(deg))
    if o.modifiers:
        apply_mods(o)


def import_gltf(path):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    return [o for o in bpy.data.objects if o not in before]


def import_any(path):
    before = set(bpy.data.objects)
    e = path.rsplit('.', 1)[1].lower()
    if e == 'fbx':
        bpy.ops.wm.fbx_import(filepath=path)
    elif e == 'obj':
        bpy.ops.wm.obj_import(filepath=path)
    elif e == 'blend':
        with bpy.data.libraries.load(path) as (a, b):
            b.objects = a.objects
        for o in b.objects:
            if o and o.type == 'MESH' and o.name not in bpy.context.scene.collection.objects:
                bpy.context.scene.collection.objects.link(o)
    else:
        return import_gltf(path)
    return [o for o in bpy.data.objects if o not in before]


# ---------------------------------------------------------------- baking
def _principled(m):
    return next((n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED'), None)


def finish(m, dust=0.5, dirt=0.4, ao=0.75, dust_color=srgb(0xb59d78), height=1.0):
    """Adds contact shade, dust on upward faces, grime near the ground and worn edges. Returns sockets (color, roughness)."""
    t = m.node_tree
    n = t.nodes
    p = _principled(m)

    def src(name):
        s = p.inputs[name]
        return s.links[0].from_socket if s.is_linked else None

    def math_(op, a, b=None, c=None, clamp=True):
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
            if isinstance(v, tuple):
                s.default_value = (*v, 1) if len(v) == 3 else v
            elif isinstance(v, (int, float)):
                s.default_value = v
            else:
                t.links.new(v, s)
        return x.outputs[2]
    col = src('Base Color') or tuple(p.inputs['Base Color'].default_value)
    rough = src('Roughness') or float(p.inputs['Roughness'].default_value)
    geo = n.new('ShaderNodeNewGeometry')
    sep = n.new('ShaderNodeSeparateXYZ')
    t.links.new(geo.outputs['Normal'], sep.inputs[0])
    pos = n.new('ShaderNodeSeparateXYZ')
    t.links.new(geo.outputs['Position'], pos.inputs[0])
    nz = n.new('ShaderNodeTexNoise')
    nz.inputs['Scale'].default_value = 4.0
    nz.inputs['Detail'].default_value = 8.0
    t.links.new(geo.outputs['Position'], nz.inputs['Vector'])
    noise_ = nz.outputs[0]
    w = m.get('wear', 0.0)
    if w:
        bv = n.new('ShaderNodeBevel')
        bv.samples = 6
        bv.inputs['Radius'].default_value = 0.012
        vm = n.new('ShaderNodeVectorMath')
        vm.operation = 'DOT_PRODUCT'
        t.links.new(bv.outputs[0], vm.inputs[0])
        t.links.new(geo.outputs['True Normal'], vm.inputs[1])
        edge = math_('MULTIPLY', math_('SUBTRACT', 1.0, vm.outputs['Value']), 7.0)
        nz2 = n.new('ShaderNodeTexNoise')
        nz2.inputs['Scale'].default_value = 28.0
        nz2.inputs['Detail'].default_value = 6.0
        t.links.new(geo.outputs['Position'], nz2.inputs['Vector'])
        edge = math_('MULTIPLY', edge, math_('MULTIPLY', math_('SUBTRACT', nz2.outputs[0], 0.38), 5.0 * w))
        wc = m.get('wear_color', (.35, .33, .3))
        col = mix(edge, col, tuple(wc))
    if ao:
        a = n.new('ShaderNodeAmbientOcclusion')
        a.samples = 12
        a.inputs['Distance'].default_value = 0.45 * height
        k = math_('ADD', math_('MULTIPLY', a.outputs['AO'], ao), 1 - ao)
        cmb = n.new('ShaderNodeCombineColor')
        for i in range(3):
            t.links.new(k, cmb.inputs[i])
        col = mix(1.0, col, cmb.outputs[0], 'MULTIPLY')
    up = math_('MULTIPLY', math_('SUBTRACT', sep.outputs[2], 0.35), 1.6)
    d = math_('MULTIPLY', up, math_('MULTIPLY', math_('ADD', noise_, 0.12), dust * 1.25))
    low = math_('SUBTRACT', 1.0, math_('DIVIDE', pos.outputs[2], 0.42 * height))
    d2 = math_('MULTIPLY', low, math_('MULTIPLY', noise_, dirt * 1.5))
    d = math_('MULTIPLY', math_('MAXIMUM', d, d2), m.get('dust', 1.0))
    col = mix(d, col, dust_color)
    r2 = math_('ADD', math_('MULTIPLY', d, 0.92), math_('MULTIPLY', math_('SUBTRACT', 1.0, d), rough))
    return col, r2


def smart_uv(o, name='atlas', angle=60, margin=0.012, keep=False):
    me = o.data
    if keep and me.uv_layers:
        src = me.uv_layers.active
        new = me.uv_layers.new(name=name)
        a = np.empty(len(me.loops) * 2, np.float32)
        src.uv.foreach_get('vector', a)
        new.uv.foreach_set('vector', a)
    else:
        new = me.uv_layers.new(name=name)
    if len(me.uv_layers) > 1:
        me.uv_layers[0].active_render = True
    me.uv_layers.active = me.uv_layers[name]
    if not keep:
        activate(o)
        bpy.ops.object.mode_set(mode='EDIT')
        bpy.ops.mesh.select_all(action='SELECT')
        bpy.ops.uv.smart_project(angle_limit=math.radians(angle), island_margin=margin, area_weight=0.0, correct_aspect=True, scale_to_bounds=False)
        bpy.ops.object.mode_set(mode='OBJECT')


def bake(o, size, spp=24, bevel=0.0, **fin):
    """Bakes colour and normal + roughness of all materials into the active UV map. Returns two float arrays."""
    sc = bpy.context.scene
    imgs = {k: bpy.data.images.new(f'{o.name}_{k}', size, size, float_buffer=True, is_data=True) for k in ('color', 'rough', 'normal')}
    nodes = []
    for s in o.material_slots:
        m = s.material
        m = s.material = m.copy()
        t = m.node_tree
        p = _principled(m)
        out = next(x for x in t.nodes if x.type == 'OUTPUT_MATERIAL' and x.is_active_output)
        col, rough = finish(m, **fin)
        if bevel:
            bv = t.nodes.new('ShaderNodeBevel')
            bv.samples = 8
            bv.inputs['Radius'].default_value = bevel
            nm = p.inputs['Normal']
            if nm.is_linked and nm.links[0].from_node.type == 'BUMP':
                t.links.new(bv.outputs[0], nm.links[0].from_node.inputs['Normal'])
            elif not nm.is_linked:
                t.links.new(bv.outputs[0], nm)
        em = t.nodes.new('ShaderNodeEmission')
        tn = t.nodes.new('ShaderNodeTexImage')
        t.nodes.active = tn
        nodes.append((t, p, out, em, tn, col, rough))
    activate(o)
    sc.render.bake.margin = max(4, size // 64)
    sc.render.bake.use_clear = True
    for k in ('color', 'rough', 'normal'):
        for t, p, out, em, tn, col, rough in nodes:
            tn.image = imgs[k]
            t.nodes.active = tn
            if k == 'normal':
                t.links.new(p.outputs[0], out.inputs['Surface'])
            else:
                v = col if k == 'color' else rough
                if isinstance(v, tuple):
                    em.inputs['Color'].default_value = v if len(v) == 4 else (*v, 1)
                elif isinstance(v, float):
                    em.inputs['Color'].default_value = (v, v, v, 1)
                else:
                    t.links.new(v, em.inputs['Color'])
                t.links.new(em.outputs[0], out.inputs['Surface'])
        sc.cycles.samples = spp if k == 'color' else max(8, spp // 3)
        bpy.ops.object.bake(type='NORMAL' if k == 'normal' else 'EMIT')
    res = {}
    for k, im in imgs.items():
        a = np.empty(size * size * 4, np.float32)
        im.pixels.foreach_get(a)
        res[k] = a.reshape(size, size, 4)[::-1, :, :3].copy()
        bpy.data.images.remove(im)
    return res


def encode(res):
    """Linear bake results to 8 bit: sRGB colour and (normal x, normal y, roughness)."""
    c = np.clip(res['color'], 0, 1)
    c = np.where(c <= .0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - .055)
    n = np.clip(res['normal'], 0, 1)
    nr = np.dstack([n[..., 0], n[..., 1], np.clip(res['rough'][..., 0], 0.04, 1)])
    return (c * 255 + .5).astype(np.uint8), (nr * 255 + .5).astype(np.uint8)


# ---------------------------------------------------------------- export
def arrays(o, uv='atlas'):
    """Indexed triangle arrays in game space (Y up, -Z forward): position, normal, uv, index."""
    me = o.data
    me.calc_loop_triangles()
    nt = len(me.loop_triangles)
    li = np.empty(nt * 3, np.int32)
    me.loop_triangles.foreach_get('loops', li)
    vi = np.empty(len(me.loops), np.int32)
    me.loops.foreach_get('vertex_index', vi)
    co = np.empty(len(me.vertices) * 3, np.float32)
    me.vertices.foreach_get('co', co)
    no = np.empty(len(me.loops) * 3, np.float32)
    me.corner_normals.foreach_get('vector', no)
    t = np.zeros(len(me.loops) * 2, np.float32)
    if uv and uv in me.uv_layers:
        me.uv_layers[uv].uv.foreach_get('vector', t)
    p = co.reshape(-1, 3)[vi[li]]
    n = no.reshape(-1, 3)[li]
    t = t.reshape(-1, 2)[li]
    p = np.stack([p[:, 0], p[:, 2], -p[:, 1]], 1)
    n = np.stack([n[:, 0], n[:, 2], -n[:, 1]], 1)
    key = np.concatenate([np.round(p * 4096), np.round(n * 64), np.round(t * 8192)], 1).astype(np.int32)
    _, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True)
    return dict(pos=p[first].astype(np.float32), nor=n[first].astype(np.float32), uv=t[first].astype(np.float32), idx=inv.reshape(-1).astype(np.uint32))
