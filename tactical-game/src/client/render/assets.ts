import * as THREE from 'three';

export type Num = Int8Array | Uint8Array | Int16Array | Uint16Array | Int32Array | Uint32Array | Float32Array;
export interface Pack<M> {
  meta: M;
  a: Record<string, Num>;
}
const CTOR = { i1: Int8Array, u1: Uint8Array, i2: Int16Array, u2: Uint16Array, i4: Int32Array, u4: Uint32Array, f4: Float32Array } as const;

/** The version for the preview link carries its packs as JSON, see vite.config.ts. */
const TEXT = import.meta.env?.MODE === 'page';
function fromText(buf: ArrayBuffer): ArrayBuffer {
  const lines = JSON.parse(new TextDecoder().decode(buf)) as string[];
  const parts = lines.map((l) => {
    const raw = atob(l);
    const b = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) b[i] = raw.charCodeAt(i);
    return b;
  });
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out.buffer;
}

/** Fetches level files, reports progress by bytes and retries once. */
export class Loader {
  private got = 0;
  private want = 0;
  readonly base: string;
  private readonly onProgress: (share: number, bytes: number) => void;
  constructor(base: string, onProgress: (share: number, bytes: number) => void = () => {}) {
    this.base = base;
    this.onProgress = onProgress;
  }

  /** Announces bytes that will be loaded so that the bar does not jump back. */
  expect(bytes: number): void {
    this.want += bytes;
  }

  async bytes(name: string): Promise<ArrayBuffer> {
    const text = TEXT && name.endsWith('.bin');
    const file = text ? `${name.slice(0, -3)}json` : name;
    for (let attempt = 0; ; attempt++) {
      try {
        const r = await fetch(this.base + file);
        if (!r.ok) throw new Error(`${file}: HTTP ${r.status}`);
        const reader = r.body?.getReader();
        if (!reader) return text ? fromText(await r.arrayBuffer()) : await r.arrayBuffer();
        const parts: Uint8Array[] = [];
        let n = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          parts.push(value);
          n += value.length;
          this.got += text ? value.length * 0.75 : value.length;
          this.onProgress(Math.min(1, this.got / Math.max(this.want, this.got)), this.got);
        }
        const out = new Uint8Array(n);
        let o = 0;
        for (const p of parts) {
          out.set(p, o);
          o += p.length;
        }
        return text ? fromText(out.buffer) : out.buffer;
      } catch (e) {
        if (attempt >= 1) throw e;
        await new Promise((r) => setTimeout(r, 800));
      }
    }
  }

  async pack<M>(name: string): Promise<Pack<M>> {
    let buf = await this.bytes(name);
    const h = new Uint8Array(buf, 0, 2);
    if (h[0] === 0x1f && h[1] === 0x8b) {
      buf = await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
    }
    const magic = new TextDecoder().decode(new Uint8Array(buf, 0, 4));
    if (magic !== 'TGP1') throw new Error(`${name}: unknown format`);
    const hl = new DataView(buf).getUint32(4, true);
    const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, hl))) as Record<string, [keyof typeof CTOR, number, number]> & { meta: M };
    const a: Record<string, Num> = {};
    for (const [k, v] of Object.entries(head)) {
      if (k === 'meta') continue;
      const [t, o, n] = v as [keyof typeof CTOR, number, number];
      a[k] = new CTOR[t](buf, 8 + hl + o, n);
    }
    return { meta: head.meta, a };
  }

  async blobs(name: string): Promise<{ meta: Record<string, number>; files: { name: string; data: Uint8Array }[] }> {
    const buf = await this.bytes(name);
    const hl = new DataView(buf).getUint32(4, true);
    const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, hl))) as { meta: Record<string, number>; files: [string, number, number][] };
    return { meta: head.meta, files: head.files.map(([n, o, l]) => ({ name: n, data: new Uint8Array(buf, 8 + hl + o, l) })) };
  }

  async image(name: string): Promise<ImageBitmap> {
    return decode(new Uint8Array(await this.bytes(name)), name);
  }
}

export function decode(data: Uint8Array, name = '.avif'): Promise<ImageBitmap> {
  const type = name.endsWith('.webp') ? 'image/webp' : name.endsWith('.png') ? 'image/png' : 'image/avif';
  return createImageBitmap(new Blob([data as Uint8Array<ArrayBuffer>], { type }), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
}

export interface TexOpts {
  srgb?: boolean;
  mips?: boolean;
  repeat?: boolean;
  aniso?: number;
}
/** Uploads right away and frees the decoded copy. First image row = v 0. */
export function texture(r: THREE.WebGLRenderer, img: ImageBitmap, o: TexOpts = {}): THREE.Texture {
  const t = new THREE.Texture(img);
  t.flipY = false;
  t.premultiplyAlpha = false;
  t.colorSpace = o.srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.generateMipmaps = o.mips ?? true;
  t.minFilter = (o.mips ?? true) ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = o.repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  t.anisotropy = o.aniso ?? 1;
  t.needsUpdate = true;
  r.initTexture(t);
  t.onUpdate = null;
  return t;
}

/** Empty array texture that is filled one image at a time. */
export function layeredTexture(r: THREE.WebGLRenderer, size: number, layers: number, srgb: boolean, aniso: number): { tex: THREE.DataArrayTexture; put: (img: ImageBitmap, layer: number) => void; finish: () => void } {
  const tex = new THREE.DataArrayTexture(null, size, size, layers);
  tex.format = THREE.RGBAFormat;
  tex.type = THREE.UnsignedByteType;
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = aniso;
  tex.generateMipmaps = true;
  // Only reserves the memory, the images follow one by one.
  tex.source.dataReady = false;
  tex.needsUpdate = true;
  r.initTexture(tex);
  const gl = r.getContext() as WebGL2RenderingContext;
  const handle = (r.properties.get(tex) as { __webglTexture: WebGLTexture }).__webglTexture;
  const bind = (): void => {
    r.state.activeTexture(gl.TEXTURE0);
    r.state.bindTexture(gl.TEXTURE_2D_ARRAY, handle);
  };
  return {
    tex,
    put: (img, layer) => {
      bind();
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, layer, size, size, 1, gl.RGBA, gl.UNSIGNED_BYTE, img);
    },
    finish: () => {
      bind();
      gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
    },
  };
}
