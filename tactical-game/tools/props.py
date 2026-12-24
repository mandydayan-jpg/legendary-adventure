"""Scanned props: loads a source model, scales it to the size used by the simulation, reduces it to two levels of detail
and stores mesh + texture tile. usage: python props.py [name...]"""
import re, sys
from bl import *
from PIL import Image

# name: source, object filter, target size (x, depth, height) or None, turn (quarter turns), triangles (near, far), tile size
SCAN = {
    'car': ('covered_car', '', (1.8, 4.3, 1.42), 0, (4200, 700), 1024),
    'barrier_a': ('concrete_road_barrier', '', (1.75, .7, .95), 0, (620, 90), 512),
    'barrier_b': ('concrete_road_barrier_02', '', (1.75, .5, 1.05), 0, (620, 90), 512),
    'barrel_a': ('Barrel_01', '', (.6, .6, .9), 0, (620, 100), 512),
    'barrel_b': ('Barrel_02', '', (.58, .58, .9), 0, (620, 100), 512),
    'barrel_c': ('barrel_03', '', (.62, .62, .9), 0, (620, 100), 512),
    'tire': ('old_tyre', '', (.62, .17, .62), 0, (560, 120), 512),
    'crate_a': ('wooden_crate_02', '', (.55, 1.12, .5), 0, (700, 80), 512),
    'crate_b': ('wooden_military_crate', '', (1.12, .5, .44), 0, (900, 80), 512),
    'crate_c': ('old_military_crate', r'(crate|latch\w*|handle\w*|lid)_?a\d*$|_a_', (1.0, .52, .34), 0, (700, 80), 512),
    'crate_d': ('wooden_crate_01', '', (.92, .5, .42), 0, (700, 80), 512),
    'bin': ('metal_trash_can', r'^(?!.*rust)', (.6, .56, .92), 0, (800, 120), 256),
    'bin_rust': ('metal_trash_can', 'rust', (.6, .56, .92), 0, (800, 120), 256),
    'trashbag': ('trashbag', '', (.55, .48, .56), 0, (420, 80), 256),
    'box': ('cardboard_box_01', '', (.42, .55, .36), 0, (260, 60), 256),
    'cement': ('cement_bag', '', (.46, .7, .18), 0, (260, 60), 256),
    'ac': ('exterior_aircon_unit', r'^exterior_aircon_unit$', (.86, .38, .92), 0, (900, 120), 512),
    'ac_rust': ('exterior_aircon_unit', 'rusted', (.86, .38, .92), 0, (900, 120), 512),
    'utility_a': ('utility_box_02', '', (.95, .48, 1.15), 0, (900, 120), 512),
    'utility_b': ('utility_box_01', '', (.55, .48, 1.15), 0, (900, 120), 512),
    'powerbox': ('power_box_01', '_box|_door', (.35, .1, .5), 0, (420, 60), 256),
    'generator': ('portable_generator', '', (.9, .62, .64), 1, (2600, 260), 512),
    'sofa': ('sofa_02', '', (1.8, .84, .74), 0, (1100, 160), 512),
    'shelf': ('steel_frame_shelves_01', '', (1.1, .5, 2.1), 0, (1700, 220), 512),
    'bed': ('old_bed_frame', '', (.95, 2.0, .95), 0, (2400, 260), 512),
    'table': ('wooden_table_02', '', (1.2, .75, .8), 0, (196, 60), 512),
    'tv': ('television_02', '', (.46, .42, .42), 0, (700, 80), 256),
    'chair': ('plastic_monobloc_chair_01', '', None, 0, (900, 140), 256),
    'gas': ('small_lpg_tank', '', None, 0, (700, 90), 256),
    'jerrycan': ('metal_jerrycan_green', '', None, 0, (600, 80), 256),
    'plastic_crate': ('plastic_crate_02', '', None, 0, (700, 80), 256),
    'tub': ('plastic_container', '', None, 0, (500, 80), 256),
    'shop_a': ('rollershutter_window_01', r'graffiti', (2.4, .3, 2.3), 0, (700, 90), 512),
    'shop_b': ('rollershutter_window_01', r'^(?!.*graffiti)', (2.4, .3, 2.3), 0, (700, 90), 512),
    'shop_c': ('rollershutter_door', r'graffiti', (1.12, .3, 2.35), 0, (560, 80), 512),
    'shop_d': ('rollershutter_door', r'^(?!.*graffiti)', (1.12, .3, 2.35), 0, (560, 80), 512),
    'gate': ('large_iron_gate', '', (2.95, .1, 2.2), 0, (3200, 400), 512),
    'ammobox': ('ammo_box', '', None, 0, (420, 60), 256),
    'radio': ('vintage_radio_transceiver', '', None, 0, (2200, 200), 256),
    'light': ('mounted_fluorescent_lights', r'_a$', None, 0, (200, 40), 128),
    'manhole': ('water_manhole_cover', '', (.72, .72, .05), 0, (500, 60), 256),
    'branches': ('dry_branches_medium_01', '', None, 0, (900, 160), 256),
    'compressor': ('old_military_compressor', '', None, 0, (4200, 500), 512),
    'junction': ('modular_electric_cables', 'cable_box', None, 0, (900, 100), 128),
    'boulder': ('boulder_01', '', (2.4, 1.9, 1.35), 0, (900, 130), 512),
}


def tile_of(mat, size):
    """Colour (with the scan's occlusion) and normal + roughness images of one glTF material."""
    os.makedirs(f'{OUT}/tiles', exist_ok=True)
    name = re.sub(r'\.\d+$', '', mat.name)
    path = f'{OUT}/tiles/{name}'
    if not os.path.exists(path + '_c.png'):
        nt = mat.node_tree
        p = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')

        def find(sock):
            todo, seen = [sock], set()
            while todo:
                s = todo.pop()
                for l in s.links:
                    n = l.from_node
                    if n in seen:
                        continue
                    seen.add(n)
                    if n.type == 'TEX_IMAGE':
                        return bpy.path.abspath(n.image.filepath)
                    todo += [i for i in n.inputs if i.is_linked]
            return None
        c = find(p.inputs['Base Color'])
        arm = find(p.inputs['Roughness'])
        nm = find(p.inputs['Normal'])
        rs = (size, size)
        ci = np.asarray(Image.open(c).convert('RGB').resize(rs, Image.LANCZOS), np.float32) / 255
        ai = np.asarray(Image.open(arm).convert('RGB').resize(rs, Image.LANCZOS), np.float32) / 255 if arm else np.dstack([np.ones(rs), np.full(rs, .7), np.zeros(rs)])
        ni = np.asarray(Image.open(nm).convert('RGB').resize(rs, Image.LANCZOS), np.float32) / 255 if nm else np.dstack([np.full(rs, .5), np.full(rs, .5), np.ones(rs)])
        ao = np.clip(ai[..., :1], 0, 1) if os.path.basename(arm or '').find('_arm') > 0 else 1.0
        ci = np.clip(ci ** 2.2 * (ao * .65 + .35), 0, 1) ** (1 / 2.2)
        nr = np.dstack([ni[..., 0], ni[..., 1], np.clip(ai[..., 1], .06, 1)])
        Image.fromarray((ci * 255 + .5).astype(np.uint8)).save(path + '_c.png')
        Image.fromarray((nr * 255 + .5).astype(np.uint8)).save(path + '_n.png')
    return name


def export(o, name, lod, tiles):
    """tiles: one tile name per material slot."""
    me = o.data
    d = arrays_t(o)
    d['tiles'] = np.array(tiles)
    os.makedirs(f'{OUT}/props', exist_ok=True)
    np.savez(f'{OUT}/props/{name}_{lod}.npz', **d)
    return len(d['idx']) // 3


def arrays_t(o):
    """Like bl.arrays, with the material index of each vertex."""
    me = o.data
    me.calc_loop_triangles()
    nt = len(me.loop_triangles)
    li = np.empty(nt * 3, np.int32)
    me.loop_triangles.foreach_get('loops', li)
    mi = np.empty(nt, np.int32)
    me.loop_triangles.foreach_get('material_index', mi)
    vi = np.empty(len(me.loops), np.int32)
    me.loops.foreach_get('vertex_index', vi)
    co = np.empty(len(me.vertices) * 3, np.float32)
    me.vertices.foreach_get('co', co)
    no = np.empty(len(me.loops) * 3, np.float32)
    me.corner_normals.foreach_get('vector', no)
    t = np.zeros(len(me.loops) * 2, np.float32)
    if me.uv_layers:
        (me.uv_layers.get('atlas') or me.uv_layers.active).uv.foreach_get('vector', t)
    p, n, t, m = co.reshape(-1, 3)[vi[li]], no.reshape(-1, 3)[li], t.reshape(-1, 2)[li], np.repeat(mi, 3)
    p = np.stack([p[:, 0], p[:, 2], -p[:, 1]], 1)
    n = np.stack([n[:, 0], n[:, 2], -n[:, 1]], 1)
    key = np.concatenate([np.round(p * 2048), np.round(n * 24), np.round(t * 2048), m[:, None]], 1).astype(np.int32)
    _, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True)
    return dict(pos=p[first], nor=n[first], uv=t[first], mat=m[first].astype(np.uint8), idx=inv.reshape(-1).astype(np.uint32))


def scan_prop(name):
    src, flt, size, turn, budget, tile = SCAN[name]
    reset()
    obs = import_gltf(f'{PH}/model/{src}/{src}.gltf')
    bpy.context.view_layer.update()
    keep = [o for o in obs if o.type == 'MESH' and re.search(flt, o.name.strip())]
    for o in obs:
        if o not in keep and o.type == 'MESH':
            bpy.data.objects.remove(o)
    o = join(keep, name)
    place(o, size, rot=turn * math.pi / 2)
    tiles = [tile_of(s.material, tile) for s in o.material_slots]
    # Merge doubled vertices so that decimation keeps the surface closed.
    bm = bmesh.new()
    bm.from_mesh(o.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4)
    bm.to_mesh(o.data)
    bm.free()
    n0 = tris(o)
    far = o.copy()
    far.data = o.data.copy()
    bpy.context.scene.collection.objects.link(far)
    out = []
    for lod, (x, t) in enumerate(((o, budget[0]), (far, budget[1]))):
        decimate(x, t)
        autosmooth(x, 50)
        out.append(export(x, name, lod, tiles))
    lo, hi = bounds(o)
    print('PROP', name, 'src', n0, '->', out, 'size', (hi - lo).round(2), tiles)


if __name__ == '__main__':
    for n in sys.argv[1:] or SCAN:
        try:
            scan_prop(n)
        except Exception as e:
            print('PROP', n, 'FAILED', repr(e))
