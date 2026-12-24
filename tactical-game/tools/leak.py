"""Check of a cabin: rays from the eye of the driver that meet a surface from its wrong side.
python leak.py [x,y,z of the eye] [rays] [--all], after cars.py pickup and cockpit.py pickup."""
import sys, json, math, os
HERE=os.path.dirname(os.path.abspath(__file__))
import numpy as np, bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from carkit import MATS, GLASS
from cabinkit import CMATS
D=HERE+'/.cache/out/cars/'
a=np.load(D+'pickup_raw.npz'); b=np.load(D+'pickup_in_raw.npz'); info=json.load(open(D+'pickup_in.json'))
E=np.array([float(v) for v in sys.argv[1].split(',')]) if len(sys.argv)>1 else np.array(info['eye'])
n=int(sys.argv[2]) if len(sys.argv)>2 else 60000
V,F,S,o=[],[],[],0
def put(z,k,names,tag,M=None):
    global o
    p,t,m=z[f'{k}0_p'],z[f'{k}0_t'],z[f'{k}0_m']
    if M is not None: p=p@M[:3,:3].T+M[:3,3]
    V.append(p); F.append(t+o); o+=len(p); S.extend([(tag,names[i]) for i in m[t[:,0]]])
put(a,'body',MATS,'outer'); put(a,'door',MATS,'outer door')
put(b,'body',CMATS,'in'); put(b,'door',CMATS,'in door')
c,s=math.cos(math.radians(-info['lean'])),math.sin(math.radians(-info['lean']))
H=np.eye(4); H[:3,:3]=[[1,0,0],[0,c,-s],[0,s,c]]; H[:3,3]=info['hub']
put(b,'sw',CMATS,'wheel',H); put(b,'lever',CMATS,'lever')
V,F=np.concatenate(V),np.concatenate(F)
fn=np.cross(V[F[:,1]]-V[F[:,0]],V[F[:,2]]-V[F[:,0]])
tree=BVHTree.FromPolygons(V.tolist(),F.tolist())
i=np.arange(n)+.5; z=1-2*i/n; r=np.sqrt(1-z*z); t=i*2.399963
d=np.stack([r*np.cos(t),r*np.sin(t),z],1)
from collections import defaultdict
bad=defaultdict(list); hit=0
for k in range(n):
    q=tree.ray_cast(Vector(E),Vector(d[k]),6)
    if q[2] is None: continue
    hit+=1
    if fn[q[2]]@d[k]>0: bad[S[q[2]]].append(np.array(q[0]))
print('rays',n,'hits',hit,'from behind',sum(map(len,bad.values())))
for k,v in sorted(bad.items(),key=lambda x:-len(x[1])):
    v=np.array(v)
    # clusters on a coarse grid
    g=defaultdict(int)
    for p in np.round(v*5)/5: g[tuple(p.round(1))]+=1
    print(k,len(v),'at',sorted(g.items(),key=lambda x:-x[1])[:6])
if '--all' in sys.argv:
    # Every place, for groups whose name is given after --all or for all of them.
    w=sys.argv[sys.argv.index('--all')+1:]
    for k,v in bad.items():
        if not w or k[0] in w:
            print(k,' '.join('(%.2f %.2f %.3f)'%tuple(p) for p in sorted(v,key=lambda p:tuple(np.round(p,1)))[:40]))
