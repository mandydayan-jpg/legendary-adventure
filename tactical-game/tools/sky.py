"""Turns photographed skies (Poly Haven, CC0) into small HDR panoramas without their sun.
Upper hemisphere only; stored value = (radiance * scale / 8) ^ (1 / 2.4). Writes public/assets/level/sky_<n>.avif and skies.json."""
import json, os
import numpy as np
from PIL import Image
from scipy import ndimage as nd
from bl import bpy, PH
from geo import HERE

DST = f'{HERE}/../public/assets/level'
SKIES = ['qwantani_morning', 'qwantani_mid_morning', 'qwantani_noon', 'qwantani_afternoon', 'qwantani_late_afternoon', 'qwantani_sunset', 'qwantani_dusk_2', 'qwantani_night', 'kloofendal_overcast', 'kloofendal_28d_misty', 'kloofendal_38d_partly_cloudy']
OUTW, OUTH = 2048, 512
TOP = 8.0


def main():
    meta = []
    sheet = []
    for s in SKIES:
        im = bpy.data.images.load(f'{PH}/hdri/{s}_puresky_4k.hdr')
        W, H = im.size
        a = np.empty(W * H * 4, np.float32)
        im.pixels.foreach_get(a)
        a = a.reshape(H, W, 4)[..., :3][H // 2:]          # row 0 = horizon
        bpy.data.images.remove(im)
        h = H // 2
        el = (np.arange(h) + .5) / h * np.pi / 2
        lum = a @ np.array([.2126, .7152, .0722])
        ws = np.cos(el)[:, None] * np.sin(el)[:, None]
        irr = (a * ws[..., None]).sum((0, 1)) / ws.sum() / W * 1.0
        irr = (a * ws[..., None]).sum((0, 1)) / (ws.sum() * W)  # radiance of a uniform sky with the same irradiance
        b = nd.uniform_filter(lum, 9)
        y, x = np.unravel_index(b.argmax(), b.shape)
        sun_el, sun_u = float(np.degrees(el[y])), (x + .5) / W
        peak = float(lum.max())
        # Take the sun out: everything brighter than the glow around it is replaced by that glow.
        med = float(np.median(lum))
        cap = min(max(np.percentile(lum, 98.5) * 1.6, med * 4), peak)
        k = np.minimum(1, cap / np.maximum(lum, 1e-6))
        flat = a * k[..., None]
        hot = nd.binary_dilation(lum > cap, iterations=14)
        if hot.any() and peak > cap * 3:
            soft = np.stack([nd.gaussian_filter(np.where(hot, 0, flat[..., c]), 40, mode=('nearest', 'wrap')) / np.maximum(nd.gaussian_filter((~hot).astype(np.float32), 40, mode=('nearest', 'wrap')), 1e-3) for c in range(3)], -1)
            m = nd.gaussian_filter(hot.astype(np.float32), 9, mode=('nearest', 'wrap'))[..., None]
            flat = flat * (1 - m) + soft * m
        irr2 = (flat * ws[..., None]).sum((0, 1)) / (ws.sum() * W)
        scale = 1.0 / float(irr2 @ [.2126, .7152, .0722])
        q = flat * scale
        r = np.stack([np.asarray(Image.fromarray(q[..., c]).resize((OUTW, OUTH), Image.BOX)) for c in range(3)], -1)
        e = np.clip(r / TOP, 0, 1) ** (1 / 2.4)
        Image.fromarray((e[::-1] * 255 + .5).astype(np.uint8)).save(f'{DST}/sky_{len(meta)}.avif', quality=80, subsampling='4:4:4', speed=4)
        # Mean colours for the diffuse sky light.
        zen = q[int(h * .6):].mean((0, 1))
        hor = q[int(h * .02):int(h * .2)].mean((0, 1))
        meta.append(dict(name=s, sunEl=round(sun_el, 1), sunU=round(sun_u, 4), peak=round(peak / med, 1), light=round(1 / scale, 4), irr=[round(float(v), 3) for v in irr2 * scale], zenith=[round(float(v), 3) for v in zen], horizon=[round(float(v), 3) for v in hor]))
        print(meta[-1], os.path.getsize(f'{DST}/sky_{len(meta) - 1}.avif') // 1024, 'KB', flush=True)
        sheet.append(Image.fromarray((np.clip(r / (r + .8), 0, 1)[::-1] ** (1 / 2.2) * 255).astype(np.uint8)).resize((1024, 256)))
    json.dump(meta, open(f'{HERE}/../src/client/render/skies.json', 'w'), indent=1)
    W = Image.new('RGB', (2048, 256 * ((len(sheet) + 1) // 2)))
    for i, q in enumerate(sheet):
        W.paste(q, (1024 * (i % 2), 256 * (i // 2)))
    W.save(f'{HERE}/.cache/out/skies.png')


main()
