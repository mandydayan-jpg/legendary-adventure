"""Heads of the fighters: the head of the body model in several shapes, fitted on the one body that all of them share.
Different people, no likeness of anybody. usage: python faces.py"""
import numpy as np
import human as H
from body import SKIN, Body
from rig import game, person

T = f'{H.DATA}textures/'
both = lambda **k: {f'{a}/{s}-{n.replace("_", "-")}': x for (a, n), x in ((tuple(q.split('__')), x) for q, x in k.items()) for s in 'lr'}
one = lambda **k: {q.replace('__', '/').replace('_', '-'): x for q, x in k.items()}

# What all of them share: heavier brow ridge and jaw, stronger neck, thinner lips, eyes less wide open than those of the model.
MAN = {**one(forehead__forehead_nubian_incr=.12, eyebrows__eyebrows_trans_down=.18, eyebrows__eyebrows_trans_forward=.20, eyebrows__eyebrows_angle_down=.08, chin__chin_width_incr=.22, chin__chin_bones_incr=.30, chin__chin_height_incr=.05,
              head__head_fat_decr=.25, neck__neck_scale_horiz_incr=.35, neck__neck_scale_depth_incr=.25, mouth__mouth_upperlip_volume_decr=.35, mouth__mouth_lowerlip_volume_decr=.25, mouth__mouth_upperlip_height_decr=.20,
              mouth__mouth_cupidsbow_decr=.25, mouth__mouth_scale_horiz_incr=.10, nose__nose_width1_incr=.15, nose__nose_volume_incr=.10),
       **both(eyes__eye_height2_decr=.18, eyes__eye_height3_decr=.10, eyes__eye_push1_in=.12, cheek__cheek_volume_decr=.12)}

# race mix, share of old age, shapes on top of the common ones, beard: length of the stubble 0–1
FACES = {
    'A': dict(race=(('caucasian', .85), ('african', .15)), old=.18, skin='skin_young_caucasian_male2', eyes='brown', brow='eyebrow001', tone=(.97, .91, .85), beard=.45,
              shape={**one(head__head_oval=.35, head__head_rectangular=.15, chin__chin_prominent_incr=.25, nose__nose_hump_incr=.45, nose__nose_scale_vert_incr=.25, nose__nose_width2_decr=.15, forehead__forehead_scale_vert_incr=.10),
                     **both(cheek__cheek_bones_incr=.35, cheek__cheek_inner_decr=.25)}),
    'B': dict(race=(('caucasian', .9), ('asian', .1)), old=.30, skin='skin_middleage_caucasian_male', eyes='brown', brow='eyebrow010', tone=(.90, .82, .74), beard=.75,
              shape={**one(head__head_round=.15, head__head_square=.10, head__head_scale_horiz_incr=.10, chin__chin_width_incr=.15, chin__chin_jaw_drop_incr=.15, nose__nose_scale_horiz_incr=.25, nose__nose_volume_incr=.25, nose__nose_curve_convex=.25, neck__neck_scale_horiz_incr=.2),
                     **both(cheek__cheek_volume_incr=.20, eyes__eye_bag_incr=.35, eyes__eye_eyefold_angle_down=.3)}),
    'C': dict(race=(('caucasian', .75), ('african', .25)), old=.20, skin='skin_young_caucasian_male', eyes='brownlight', brow='eyebrow010', tone=(.80, .70, .59), beard=1.0,
              shape={**one(head__head_oval=.30, head__head_scale_vert_incr=.12, chin__chin_height_incr=.15, nose__nose_greek_incr=.35, nose__nose_scale_vert_incr=.3, nose__nose_point_down=.2, forehead__forehead_temple_decr=.2, mouth__mouth_laugh_lines_in=.3),
                     **both(cheek__cheek_bones_incr=.35, cheek__cheek_volume_decr=.25, cheek__cheek_inner_decr=.15)}),
    'D': dict(race=(('caucasian', .8), ('african', .2)), old=.38, skin='skin_middleage_caucasian_male', eyes='brown', brow='eyebrow012', tone=(.74, .63, .52), beard=.85,
              shape={**one(head__head_round=.35, chin__chin_prognathism_incr=.08, chin__chin_width_incr=.10, nose__nose_width3_incr=.30, nose__nose_hump_incr=.35, nose__nose_scale_depth_incr=.2),
                     **both(cheek__cheek_inner_decr=.25, eyes__eye_bag_incr=.45, eyes__eye_height2_decr=.15)}),
}


def head(body, spec):
    """Vertices of the whole body with this head on the neck of the shared body, metres in the axes of the game."""
    w = {k: MAN.get(k, 0) + spec['shape'].get(k, 0) for k in {**MAN, **spec['shape']}}
    old = spec['old']
    base = H.soldier(muscle=.74, weight=.52, height=.5)
    # The macro shapes change the body as well, only their part above the collar is kept.
    age = {f'macrodetails/{r}-male-old': k * old for r, k in spec['race']}
    q = H.soldier(muscle=.74, weight=.52, height=.5, race=tuple((r, k * (1 - old)) for r, k in spec['race']), extra={**w, **age})
    d = game(q - base)
    P = body.P.copy()
    k = np.clip((P[:, 1] - 1.53) / .07, 0, 1)
    k = k * k * (3 - 2 * k)
    # The middle of the neck at the collar stays where it is.
    m = (np.abs(P[:, 1] - 1.60) < .012) & (np.arange(len(P)) < SKIN)
    shift = d[m].mean(0)
    P += (d - shift) * k[:, None]
    return P


def proxy(P, body, name):
    """Eyes, brows and hair follow the changed head."""
    raw = (P - [0, body.drop, 0]) * [-10, 10, -10]
    c = H.fit(raw, name)
    return game(c['v']) + [0, body.drop, 0], c['faces'], c['uv'][c['fuv']] * [1, -1] + [0, 1], c


if __name__ == '__main__':
    import sys
    from PIL import Image
    sys.path.insert(0, '/tmp/claude-0/s/222343704503/scratchpad/body')
    from look import sheet, view
    b = Body()
    fv, fu, uv = H.faces()
    keep = (fv < SKIN).all(1) & (b.P[fv][:, :, 1].min(1) > 1.44) & (np.abs(b.P[fv][:, :, 0]).max(1) < .16)
    fv, fu = fv[keep], fu[keep]
    ims = []
    for n, s in FACES.items():
        P = head(b, s)
        im = np.asarray(Image.open(T + s['skin'] + '.jpg').convert('RGB')) / 255.
        ids = np.unique(fv)
        col = np.zeros((len(P), 3))
        t = uv[fu.ravel()]
        c = im[np.clip(((1 - t[:, 1]) * 2048).astype(int), 0, 2047), np.clip((t[:, 0] * 2048).astype(int), 0, 2047)]
        col[fv.ravel()] = c ** 2.2 * np.array(s['tone'])
        parts = [(P, fv, col)]
        ev, ef, eu, _ = proxy(P, b, 'eyes_low-poly')
        parts.append((ev, ef, (.6, .58, .55)))
        try:
            bv, bf, bu, _ = proxy(P, b, 'eyebrows_' + s['brow'])
            parts.append((bv, bf, (.05, .035, .025)))
        except KeyError as e:
            print(e)
        for a in (0, -40, -90):
            ims.append(view(parts, yaw=a, pitch=0, at=(0, 1.665, -.03), height=.36, size=(330, 400)))
        print(n, 'top', P[ids, 1].max().round(3), 'chin', P[ids][np.abs(P[ids][:, 0]) < .02][:, 2].min().round(3))
    sheet(ims, '/tmp/claude-0/s/222343704503/scratchpad/body/faces.jpg', 6)
