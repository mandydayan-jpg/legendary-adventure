"""Light bake of the level with Cycles, split so that the client can move the sun and switch the lamps on:
channel 0 = uniform sky with all bounces, 1-4 = light bounced from the sun at four hours of the day, 5 = lamps. Direct sun is not baked.
Targets: lightmap of the large surfaces, vertices of loose geometry, light cubes for every placed part and a grid of cubes for everything that moves.
usage: [THREADS=3] python bake.py [samples] [pixels per metre] [channels] [name]
channels: digits, '' only lays out the lightmap. name: only measures the light cubes of parts whose name begins like this again."""
import json, sys, time
import numpy as np
from bl import bpy, OUT, reset
from geo import LAYERS
import scene as S

SPP = int(sys.argv[1]) if len(sys.argv) > 1 else 64
DENS = float(sys.argv[2]) if len(sys.argv) > 2 else 11.5
CHANNELS = [int(c) for c in sys.argv[3]] if len(sys.argv) > 3 else [0, 1, 2, 3, 4, 5]
ONLY = sys.argv[4] if len(sys.argv) > 4 else ''
PAD = S.PAD
T0 = time.time()


def log(*a):
    print(f'[{time.time() - T0:6.1f}]', *a, flush=True)


def mesh(name, pos, idx, nor, col, uv=None, alpha_uv=None):
    # Blender crashes on triangles that use a vertex twice and on doubled triangles.
    idx = idx[(idx[:, 0] != idx[:, 1]) & (idx[:, 1] != idx[:, 2]) & (idx[:, 0] != idx[:, 2])]
    idx = idx[np.sort(np.unique(np.sort(idx, 1), axis=0, return_index=True)[1])]
    me = bpy.data.meshes.new(name)
    nv, nt = len(pos), len(idx)
    me.vertices.add(nv)
    me.vertices.foreach_set('co', np.stack([pos[:, 0], -pos[:, 2], pos[:, 1]], 1).astype(np.float32).ravel())
    me.loops.add(nt * 3)
    me.loops.foreach_set('vertex_index', idx.astype(np.int32).ravel())
    me.polygons.add(nt)
    me.polygons.foreach_set('loop_start', np.arange(0, nt * 3, 3, dtype=np.int32))
    me.update(calc_edges=True)
    if me.validate():
        raise SystemExit(f'{name}: mesh was not valid')
    me.polygons.foreach_set('use_smooth', np.ones(nt, bool))
    n = np.stack([nor[:, 0], -nor[:, 2], nor[:, 1]], 1).astype(np.float32)
    me.normals_split_custom_set_from_vertices(n.tolist())
    a = me.color_attributes.new('alb', 'FLOAT_COLOR', 'POINT')
    a.data.foreach_set('color', np.concatenate([col, np.ones((nv, 1))], 1).astype(np.float32).ravel())
    for nm, q in (('lm', uv), ('card', alpha_uv)):
        if q is not None:
            u = me.uv_layers.new(name=nm)
            u.uv.foreach_set('vector', q[idx.ravel()].astype(np.float32).ravel())
    o = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(o)
    return o


def diffuse(name, card=False):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    t = m.node_tree
    t.nodes.clear()
    o = t.nodes.new('ShaderNodeOutputMaterial')
    d = t.nodes.new('ShaderNodeBsdfDiffuse')
    a = t.nodes.new('ShaderNodeAttribute')
    a.attribute_name = 'alb'
    t.links.new(a.outputs['Color'], d.inputs[0])
    s = d.outputs[0]
    if card:
        u = t.nodes.new('ShaderNodeUVMap')
        u.uv_map = 'card'
        i = t.nodes.new('ShaderNodeTexImage')
        i.image = bpy.data.images.load(f'{OUT}/foliage_c.png')
        t.links.new(u.outputs[0], i.inputs[0])
        x = t.nodes.new('ShaderNodeMixShader')
        tr = t.nodes.new('ShaderNodeBsdfTransparent')
        t.links.new(i.outputs['Alpha'], x.inputs[0])
        t.links.new(tr.outputs[0], x.inputs[1])
        t.links.new(s, x.inputs[2])
        s = x.outputs[0]
    t.links.new(s, o.inputs['Surface'])
    return m


def albedo(lay, lay2, blend, tint):
    avg = np.array([l['avg'] for l in LAYERS] + [[.27, .235, .18]] * (256 - len(LAYERS)), np.float32)
    w = np.clip((blend - .35) / .3, 0, 1)[:, None]
    return np.clip(avg[lay] * tint * (1 - w) + avg[lay2] * w, 0, .85)


def bake_image(o, w, h, direct, indirect, spp):
    im = bpy.data.images.new('b', w, h, float_buffer=True, is_data=True)
    for m in o.data.materials:
        n = m.node_tree.nodes.new('ShaderNodeTexImage')
        n.image = im
        m.node_tree.nodes.active = n
    r = run(o, 'IMAGE_TEXTURES', direct, indirect, spp)
    a = np.empty(w * h * 4, np.float32)
    im.pixels.foreach_get(a)
    for m in o.data.materials:
        m.node_tree.nodes.remove(m.node_tree.nodes.active)
    bpy.data.images.remove(im)
    return a.reshape(h, w, 4)[..., :3].copy()


def run(o, target, direct, indirect, spp):
    sc = bpy.context.scene
    for x in bpy.context.view_layer.objects:
        x.select_set(False)
    o.select_set(True)
    bpy.context.view_layer.objects.active = o
    sc.cycles.samples = spp
    b = sc.render.bake
    b.margin = PAD
    b.target = target
    f = set()
    if direct:
        f.add('DIRECT')
    if indirect:
        f.add('INDIRECT')
    bpy.ops.object.bake(type='DIFFUSE', pass_filter=f, target=target, margin=PAD, use_clear=True)


def bake_verts(o, direct, indirect, spp):
    me = o.data
    if 'bk' not in me.color_attributes:
        me.color_attributes.new('bk', 'FLOAT_COLOR', 'POINT')
    me.color_attributes.active_color = me.color_attributes['bk']
    run(o, 'VERTEX_COLORS', direct, indirect, spp)
    a = np.empty(len(me.vertices) * 4, np.float32)
    me.color_attributes['bk'].data.foreach_get('color', a)
    return a.reshape(-1, 4)[:, :3].copy()


DIRS = np.array([[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]], float)


def cubes(C):
    """Six tiny triangles around every point."""
    tp, tn = [], []
    for d in DIRS:
        a = np.roll(np.abs(d), 1)
        b = np.cross(d, a)
        t = [d * .03 + a * .02, d * .03 - a * .01 + b * .017, d * .03 - a * .01 - b * .017]
        if np.cross(t[1] - t[0], t[2] - t[0]) @ d < 0:
            t = [t[0], t[2], t[1]]
        tp.append(t)
        tn.append([d] * 3)
    tp, tn = np.array(tp).reshape(-1, 3), np.array(tn).reshape(-1, 3)
    P = (C[:, None] + tp[None]).reshape(-1, 3)
    return P, np.arange(len(P)).reshape(-1, 3), np.tile(tn, (len(C), 1))


def main():
    sc = reset()
    sc.cycles.max_bounces = 5
    sc.cycles.diffuse_bounces = 5
    sc.cycles.transparent_max_bounces = 6
    sc.cycles.sample_clamp_indirect = 6
    sc.cycles.use_adaptive_sampling = False
    c = np.load(f'{OUT}/city.npz')
    names = [str(n) for n in c['names']]
    tiles = S.tile_layout()
    json.dump(tiles, open(f'{OUT}/tiles.json', 'w'))
    lib = S.library(names, tiles)
    inst = c['inst'][S.order(c['inst'])]
    near = S.expand(inst, names, lib, False)
    log('expanded', {k: (len(v['pos']), len(v['idx'])) for k, v in near.items()})
    reg, R, gr = c['reg'], c['regions'], int(c['ground'])
    xy, dens, H = S.pack_regions(R, gr, DENS)
    W = 4096
    log('lightmap', W, H, 'fill', round(float((R[:, 0] * R[:, 1] * dens ** 2).sum() / W / H), 2))
    has = reg >= 0
    lm = np.zeros((len(reg), 2), np.float32)
    lm[has] = (c['lm'][has] * dens[reg[has]][:, None] + xy[reg[has]] + PAD + .5) / [W, H]
    tri = c['idx']
    tl = has[tri[:, 0]]

    def sub(sel):
        used, inv = np.unique(tri[sel], return_inverse=True)
        return used, inv.reshape(-1, 3)
    ul, il = sub(tl)
    uv_, iv_ = sub(~tl)
    alb = albedo(c['lay'], c['lay2'], c['blend'], c['tint'])
    md, mc = diffuse('d'), diffuse('c', True)
    ol = mesh('lm', c['pos'][ul], il, c['nor'][ul], alb[ul], uv=lm[ul])
    oe = mesh('loose', c['pos'][uv_], iv_, c['nor'][uv_], alb[uv_])
    k = len(near[0]['pos'])
    ov = mesh('parts', np.concatenate([near[0]['pos'], near[1]['pos']]), np.concatenate([near[0]['idx'], near[1]['idx'] + k]), np.concatenate([near[0]['nor'], near[1]['nor']]),
              np.concatenate([albedo(near[0]['lay'], near[0]['lay2'], near[0]['blend'], near[0]['tint']), np.clip(near[1]['tint'] * .3, 0, .8)]))
    of = mesh('leaves', near[2]['pos'], near[2]['idx'], near[2]['nor'], near[2]['tint'] * [.13, .15, .07], alpha_uv=near[2]['uv'])
    # Awnings and laundry shade what stands below them, so the cubes see those and none of the other parts.
    cover = [i for i, q in enumerate(inst) if names[int(q[0])].startswith(('awning', 'stall', 'laundry'))]
    cv = S.expand(inst[cover], names, lib, True)
    oc = mesh('cover', cv[0]['pos'], cv[0]['idx'], cv[0]['nor'], albedo(cv[0]['lay'], cv[0]['lay2'], cv[0]['blend'], cv[0]['tint']))
    # Sand around the village, so that the outer walls get light from below.
    q, e = S.HALF, 700.0
    ring = np.array([(x, 0, z) for x0, z0, x1, z1 in ((-e, -e, e, -q), (-e, q, e, e), (-e, -q, -q, q), (q, -q, e, q)) for x, z in ((x0, z1), (x1, z1), (x1, z0), (x0, z0))], np.float32)
    ow = mesh('outside', ring, np.array([t for k_ in range(0, 16, 4) for t in ((k_, k_ + 1, k_ + 2), (k_, k_ + 2, k_ + 3))]), np.tile([0, 1, 0], (16, 1)), np.tile([.42, .345, .245], (16, 1)))
    for o in (ol, oe, ov, oc, ow):
        o.data.materials.append(md)
    of.data.materials.append(mc)
    first, count, grid, pts = S.part_cubes(inst, names, lib, json.load(open(f'{OUT}/map.json')))
    n = 80
    ys = [.9, 3.6, 7.6, 13]
    G = np.stack(np.meshgrid((np.arange(n) + .5) * 2 * S.HALF / n - S.HALF, ys, (np.arange(n) + .5) * 2 * S.HALF / n - S.HALF, indexing='ij'), -1).reshape(-1, 3)
    every = np.concatenate([pts, G])
    pick = np.arange(len(every))
    if ONLY:
        pick = np.concatenate([np.arange(first[k], first[k] + int(np.prod(count[k]))) for k, i in enumerate(inst) if names[int(i[0])].startswith(ONLY)])
    PP, PI, PN = cubes(every[pick])
    op = mesh('cubes', PP, PI, PN, np.full((len(PP), 3), .3))
    op.data.materials.append(md)
    for a in ('visible_diffuse', 'visible_glossy', 'visible_shadow', 'visible_transmission'):
        setattr(op, a, False)
    log('scene ready', sum(len(o.data.polygons) for o in (ol, ov, of, oe)), 'triangles', len(pts), 'part cubes', len(G), 'grid cubes')
    w = bpy.data.worlds.new('w')
    sc.world = w
    w.use_nodes = True
    bg = w.node_tree.nodes['Background']
    bg.inputs[0].default_value = (1, 1, 1, 1)
    from mathutils import Vector
    s = bpy.data.lights.new('sun', 'SUN')
    s.energy = float(np.pi)
    s.angle = .012
    so = bpy.data.objects.new('sun', s)
    sc.collection.objects.link(so)
    lob = []
    for q in S.lamps(inst, names):
        l = bpy.data.lights.new('l', 'POINT')
        l.energy = 34 * float(q[3])
        l.shadow_soft_size = .09
        o = bpy.data.objects.new('l', l)
        o.location = (q[0], -q[2], q[1])
        sc.collection.objects.link(o)
        lob.append(o)
    log(len(lob), 'lamps')
    lum = np.array([.2126, .7152, .0722])
    np.savez(f'{OUT}/bake_meta.npz', xy=xy, dens=dens, W=W, H=H, lm=lm, pad=PAD, used=uv_, first=first, count=count, grid=grid, points=len(pts), pts=pts.astype(np.float32), ys=np.array(ys), n=n)
    for ch in CHANNELS:
        bg.inputs[1].default_value = 1.0 if ch == 0 else 0.0
        so.hide_render = not 1 <= ch <= 4
        for o in lob:
            o.hide_render = ch != 5
        if 1 <= ch <= 4:
            d = S.sun_dir(S.KEYS[ch - 1])
            so.rotation_euler = Vector((d[0], -d[2], d[1])).to_track_quat('Z', 'Y').to_euler()
        direct = ch in (0, 5)
        spp = SPP if ch else max(4, SPP * 3 // 4)
        if ONLY:
            ov.hide_render = True
            oc.hide_render = False
            q = (bake_verts(op, direct, True, spp * 8) @ lum).reshape(-1, 6, 3).mean(2)
            with np.load(f'{OUT}/light_{ch}.npz') as old:
                a, b, all_ = old['lm'], old['loose'], old['cubes'].copy()
            log(f'channel {ch}: {len(pick)} cubes, mean', all_[pick].mean().round(4), '->', q.mean().round(4))
            all_[pick] = q
            np.savez(f'{OUT}/light_{ch}.npz', lm=a, loose=b, cubes=all_)
            continue
        ov.hide_render = False
        oc.hide_render = True
        a = bake_image(ol, W, H, direct, True, spp) @ lum
        log(f'channel {ch}: lightmap, mean', a.mean().round(4), 'top', np.percentile(a, 99.5).round(3))
        b = bake_verts(oe, direct, True, spp) @ lum
        ov.hide_render = True
        oc.hide_render = False
        q = (bake_verts(op, direct, True, spp * 2) @ lum).reshape(-1, 6, 3).mean(2)
        np.savez(f'{OUT}/light_{ch}.npz', lm=a.astype(np.float16), loose=b.astype(np.float16), cubes=q.astype(np.float16))
        log(f'channel {ch}: done, cubes mean', q.mean().round(4))


if __name__ == '__main__':
    main()
