"""Quick look at a built vehicle: python carview.py name out.png az el [lod] [look x,y,z] [dist] [w] [h] [spp] [hide=groups]"""
import json, sys
import numpy as np
from bl import *
from carkit import MATS

name, out, az, el = sys.argv[1], sys.argv[2], float(sys.argv[3]), float(sys.argv[4])
o = dict(q.split('=') for q in sys.argv[5:])
lod = int(o.get('lod', 0))
look = tuple(float(v) for v in o.get('look', '0,0,.8').split(','))
dist, w, h, spp = float(o.get('dist', 8.5)), int(o.get('w', 1100)), int(o.get('h', 560)), int(o.get('spp', 20))
sc = reset()
a = np.load(f'{OUT}/cars/{name}_raw.npz')
meta = json.load(open(f'{OUT}/cars/{name}.json'))
LOOK = dict(paint=(.62, .63, .62, .35, 0), plastic=(.022, .022, .023, .6, 0), gloss=(.012, .012, .013, .12, 0), rubber=(.015, .015, .015, .7, 0), chrome=(.6, .6, .6, .1, 1), satin=(.45, .45, .44, .4, 1), tyre=(.02, .02, .02, .85, 0),
            alloy=(.38, .38, .39, .32, 1), steel=(.2, .2, .2, .45, 1), disc=(.35, .33, .31, .35, 1), under=(.02, .019, .018, .8, 0), fabric=(.05, .05, .052, .9, 0), trim=(.03, .03, .031, .6, 0), mirror=(.8, .8, .8, .02, 1), plate=(.75, .7, .3, .4, 0),
            redin=(.18, .01, .01, .3, 0), amber=(.8, .25, .02, .3, 0), gap=(.004, .004, .004, .9, 0), led=(.85, .87, .9, .3, 0), liner=(.02, .02, .021, .7, 0), mesh=(.008, .008, .009, .5, 0), bulb=(.55, .6, .65, .03, 1), glass=(.03, .035, .035, .03, 0),
            screen=(.05, .055, .055, .03, 0), lens=(.8, .82, .85, .02, 0), red=(.35, .01, .01, .03, 0), skin2=(.35, .34, .32, .8, 0))
ms = []
for k in MATS:
    m = bpy.data.materials.new(k)
    m.use_nodes = True
    p = m.node_tree.nodes['Principled BSDF']
    r, g, b, ro, me = LOOK.get(k, (.5, .1, .5, .5, 0))
    p.inputs['Base Color'].default_value = (r, g, b, 1)
    p.inputs['Roughness'].default_value = ro
    p.inputs['Metallic'].default_value = me
    if k == 'paint':
        p.inputs['Coat Weight'].default_value = 1
        p.inputs['Coat Roughness'].default_value = .03
    if k in ('glass', 'screen', 'lens', 'red'):
        t = m.node_tree
        mx, tr = t.nodes.new('ShaderNodeMixShader'), t.nodes.new('ShaderNodeBsdfTransparent')
        gl = t.nodes.new('ShaderNodeBsdfGlossy')
        gl.inputs['Roughness'].default_value = .01
        fr = t.nodes.new('ShaderNodeFresnel')
        fr.inputs[0].default_value = 1.5
        tr.inputs[0].default_value = {'glass': (.30, .33, .32, 1), 'screen': (.78, .82, .80, 1), 'lens': (.96, .96, .96, 1), 'red': (.55, .02, .02, 1)}[k]
        t.links.new(fr.outputs[0], mx.inputs[0])
        t.links.new(tr.outputs[0], mx.inputs[1])
        t.links.new(gl.outputs[0], mx.inputs[2])
        t.links.new(mx.outputs[0], t.nodes['Material Output'].inputs[0])
    ms.append(m)


def put(g, mat=None):
    k = f'{g}{lod}'
    if f'{k}_p' not in a.files:
        return
    P, N, T, m = a[f'{k}_p'], a[f'{k}_n'], a[f'{k}_t'], a[f'{k}_m']
    me = bpy.data.meshes.new(g)
    me.from_pydata(P.tolist(), [], T.tolist())
    for q in ms:
        me.materials.append(q)
    me.polygons.foreach_set('material_index', m[T[:, 0]].astype(np.int32))
    me.polygons.foreach_set('use_smooth', np.ones(len(me.polygons), bool))
    if len(me.polygons) == len(T):
        me.normals_split_custom_set(N[T.ravel()].tolist())
    ob = bpy.data.objects.new(g, me)
    if mat is not None:
        ob.matrix_world = mat
    sc.collection.objects.link(ob)


hide = o.get('hide', '').split('+')
for g in ('body', 'glass'):
    if g not in hide:
        put(g)
q = meta['wheel']
for y, st in ((q['front'], 14), (q['rear'], 0)):
    for s in (1, -1):
        if 'wheel' not in hide:
            put('wheel', Matrix.Translation((s * q['x'], y, q['z'])) @ Matrix.Rotation(math.radians(st) + (0 if s > 0 else math.pi), 4, 'Z') @ Matrix.Rotation(.4 * y, 4, 'X'))
bpy.ops.mesh.primitive_plane_add(size=60)
gm = bpy.data.materials.new('ground')
gm.use_nodes = True
gm.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (.36, .30, .22, 1)
gm.node_tree.nodes['Principled BSDF'].inputs['Roughness'].default_value = .95
bpy.context.object.data.materials.append(gm)
wd = bpy.data.worlds.new('w')
sc.world = wd
wd.use_nodes = True
nt = wd.node_tree
tx, co, sp, rmp = nt.nodes.new('ShaderNodeTexCoord'), None, nt.nodes.new('ShaderNodeSeparateXYZ'), nt.nodes.new('ShaderNodeValToRGB')
nt.links.new(tx.outputs['Generated'], sp.inputs[0])
nt.links.new(sp.outputs[2], rmp.inputs[0])
rmp.color_ramp.elements[0].color = (.28, .22, .16, 1)
rmp.color_ramp.elements[0].position = .0
rmp.color_ramp.elements[1].color = (.16, .28, .55, 1)
e = rmp.color_ramp.elements.new(.03)
e.color = (.85, .83, .78, 1)
e = rmp.color_ramp.elements.new(.35)
e.color = (.36, .50, .72, 1)
nt.links.new(rmp.outputs[0], nt.nodes['Background'].inputs[0])
s = bpy.data.lights.new('sun', 'SUN')
s.energy, s.angle = 3.6, .012
so = bpy.data.objects.new('sun', s)
so.rotation_euler = (.8, .25, .7)
sc.collection.objects.link(so)
c = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
sc.collection.objects.link(c)
sc.camera = c
A, E = math.radians(az), math.radians(el)
d = Vector((math.sin(A) * math.cos(E), math.cos(A) * math.cos(E), math.sin(E)))
c.location = Vector(look) + d * dist
c.rotation_euler = (-d).to_track_quat('-Z', 'Y').to_euler()
c.data.lens = float(o.get('lens', 50))
sc.render.resolution_x, sc.render.resolution_y = w, h
sc.cycles.samples = spp
sc.cycles.use_denoising = True
sc.cycles.max_bounces = 6
sc.view_settings.view_transform = 'AgX'
sc.render.filepath = os.path.abspath(out)
bpy.ops.render.render(write_still=True)
