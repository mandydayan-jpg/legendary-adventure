"""Pictures of a finished weapon with its baked textures: python gunview.py name out.png [parts,...] az el [x y z dist lens]"""
import sys
from gun import *
name, out, parts, az, el = sys.argv[1], sys.argv[2], sys.argv[3], float(sys.argv[4]), float(sys.argv[5])
reset()
d = np.load(f'{OUT}/guns/{name}.npz')
names = [k[:-4] for k in d.files if k.endswith('_idx')]
if parts != 'all':
    names = parts.split(',')
m = bpy.data.materials.new('g')
m.use_nodes = True
t = m.node_tree
b = t.nodes['Principled BSDF']
def im(k, cs):
    i = t.nodes.new('ShaderNodeTexImage')
    i.image = bpy.data.images.load(f'{OUT}/guns/{name}_{k}.png')
    i.image.colorspace_settings.name = cs
    return i.outputs[0]
t.links.new(im('c', 'sRGB'), b.inputs['Base Color'])
s1, s2, c1, nm = (t.nodes.new(k) for k in ('ShaderNodeSeparateColor', 'ShaderNodeSeparateColor', 'ShaderNodeCombineColor', 'ShaderNodeNormalMap'))
t.links.new(im('n', 'Non-Color'), s1.inputs[0])
t.links.new(im('m', 'Non-Color'), s2.inputs[0])
t.links.new(s1.outputs[2], b.inputs['Roughness'])
t.links.new(s2.outputs[0], b.inputs['Metallic'])
t.links.new(s1.outputs[0], c1.inputs[0])
t.links.new(s1.outputs[1], c1.inputs[1])
c1.inputs[2].default_value = 1
t.links.new(c1.outputs[0], nm.inputs['Color'])
t.links.new(nm.outputs[0], b.inputs['Normal'])
obs = []
x = 0
for k in names:
    P, N, U, I = (d[f'{k}_{q}'] for q in ('pos', 'nor', 'uv', 'idx'))
    me = bpy.data.meshes.new(k)
    v = np.stack([P[:, 0], -P[:, 2], P[:, 1]], 1)
    f = I.reshape(-1, 3)
    me.from_pydata(v.tolist(), [], f.tolist())
    u = me.uv_layers.new(name='UVMap')
    q = U[f.reshape(-1)].copy()
    q[:, 1] = 1 - q[:, 1]
    u.uv.foreach_set('vector', q.ravel())
    me.normals_split_custom_set_from_vertices(np.stack([N[:, 0], -N[:, 2], N[:, 1]], 1).tolist())
    me.materials.append(m)
    o = bpy.data.objects.new(k, me)
    bpy.context.scene.collection.objects.link(o)
    if name in ('optics', 'gear') and parts == 'all':
        o.location.y = x - v[:, 1].min()
        x += v[:, 1].max() - v[:, 1].min() + .02
    obs.append(o)
bpy.context.view_layer.update()
a = [float(q) for q in sys.argv[6:]]
if a:
    preview(obs, out, az, el, 1400, 800, 40, look=[q * MM for q in a[:3]], dist=a[3] * MM, lens=a[4])
else:
    preview(obs, out, az, el, 1400, 560, 40)
