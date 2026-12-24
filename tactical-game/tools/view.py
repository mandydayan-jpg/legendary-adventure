"""Contact render of finished props: python view.py out.png W H az el spp name[:lod[:tile]]..."""
import sys
from bl import *
from PIL import Image


def load(name, lod=0, tile=None):
    d = np.load(f'{OUT}/props/{name}_{lod}.npz')
    p = d['pos']
    v = np.stack([p[:, 0], -p[:, 2], p[:, 1]], 1)
    me = bpy.data.meshes.new(name)
    f = d['idx'].reshape(-1, 3)
    me.from_pydata(v.tolist(), [], f.tolist())
    uv = me.uv_layers.new(name='UVMap')
    uv.uv.foreach_set('vector', d['uv'][f.reshape(-1)].ravel())
    n = d['nor']
    me.normals_split_custom_set_from_vertices(np.stack([n[:, 0], -n[:, 2], n[:, 1]], 1).tolist())
    for t in d['tiles']:
        t = tile or t
        m = bpy.data.materials.new(str(t))
        m.use_nodes = True
        nt = m.node_tree
        b = nt.nodes['Principled BSDF']
        c = nt.nodes.new('ShaderNodeTexImage')
        c.image = bpy.data.images.load(f'{OUT}/tiles/{t}_c.png', check_existing=True)
        nt.links.new(c.outputs[0], b.inputs['Base Color'])
        k = nt.nodes.new('ShaderNodeTexImage')
        k.image = bpy.data.images.load(f'{OUT}/tiles/{t}_n.png', check_existing=True)
        k.image.colorspace_settings.name = 'Non-Color'
        s = nt.nodes.new('ShaderNodeSeparateColor')
        nt.links.new(k.outputs[0], s.inputs[0])
        nt.links.new(s.outputs[2], b.inputs['Roughness'])
        j = nt.nodes.new('ShaderNodeCombineColor')
        nt.links.new(s.outputs[0], j.inputs[0])
        nt.links.new(s.outputs[1], j.inputs[1])
        j.inputs[2].default_value = 1
        nm = nt.nodes.new('ShaderNodeNormalMap')
        nt.links.new(j.outputs[0], nm.inputs['Color'])
        nt.links.new(nm.outputs[0], b.inputs['Normal'])
        me.materials.append(m)
    me.polygons.foreach_set('material_index', d['mat'][f[:, 0]].astype(np.int32))
    o = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(o)
    return o


if __name__ == '__main__':
    out, W, H, az, el, spp, *names = sys.argv[1:]
    sc = reset()
    x = 0
    row = []
    for s in names:
        n, l, tile = (s.split(':') + ['', ''])[:3]
        o = load(n, int(l or 0), tile or None)
        lo, hi = bounds(o)
        r = max(hi[0] - lo[0], hi[1] - lo[1]) * .62
        x += r
        o.location.x = x
        x += r + .15
        row.append(o)
    bpy.context.view_layer.update()
    gm = scan('ground', 'sandy_gravel', .4, bump=.3)
    b = Build()
    b.box((x / 2, 0, -.05), (x + 30, 40, .1), gm)
    b.obj('floor')
    w = bpy.data.worlds.new('w')
    sc.world = w
    w.use_nodes = True
    e = w.node_tree.nodes.new('ShaderNodeTexEnvironment')
    e.image = bpy.data.images.load(f'{PH}/hdri/kloofendal_38d_partly_cloudy_puresky_1k.hdr')
    w.node_tree.links.new(e.outputs[0], w.node_tree.nodes['Background'].inputs[0])
    w.node_tree.nodes['Background'].inputs[1].default_value = .8
    s = bpy.data.lights.new('s', 'SUN')
    s.energy = 3
    s.angle = .01
    s.color = (1, .86, .68)
    so = bpy.data.objects.new('s', s)
    so.rotation_euler = (.75, .15, -.6)
    sc.collection.objects.link(so)
    az, el = math.radians(float(az)), math.radians(float(el))
    d = Vector((math.sin(az) * math.cos(el), -math.cos(az) * math.cos(el), math.sin(el)))
    cam = bpy.data.cameras.new('c')
    cam.type = 'ORTHO'
    cam.ortho_scale = x * 1.02
    co = bpy.data.objects.new('c', cam)
    sc.collection.objects.link(co)
    sc.camera = co
    top = max(bounds(o)[1][2] for o in row)
    co.location = Vector((x / 2, 0, top * .45)) + d * 60
    co.rotation_euler = (-d).to_track_quat('-Z', 'Y').to_euler()
    sc.cycles.samples = int(spp)
    sc.cycles.use_denoising = True
    sc.render.resolution_x, sc.render.resolution_y = int(W), int(H)
    sc.view_settings.view_transform = 'AgX'
    sc.view_settings.look = 'AgX - Medium High Contrast'
    sc.render.filepath = out
    bpy.ops.render.render(write_still=True)
