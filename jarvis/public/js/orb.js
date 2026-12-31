/**
 * כדור החלקיקים. מצויר ב-WebGL. בדפדפן בלי WebGL מוצג במקומו עיגול זוהר מ-CSS.
 * open: 0 כדור, 1 טבעת. energy: כמה הכדור "חי" כרגע (דיבור, האזנה).
 */
const SHELL = 6_200;
const CORE = 900;
const DUST = 420;
const POINTS = SHELL + CORE + DUST;

const VERTEX = `
attribute vec3 position;
attribute vec2 kind; // x: מרחק מהמרכז, y: מספר אקראי קבוע
uniform float time, open, energy, ratio;
varying float light;
varying float side;
void main() {
  float turn = time * 0.22;
  vec3 p = vec3(position.x * cos(turn) + position.z * sin(turn), position.y, position.z * cos(turn) - position.x * sin(turn));
  float wave = sin(p.x * 3.1 + time * 0.8 + kind.y * 0.8) * cos(p.y * 2.7 - time * 0.6) + 0.5 * sin(p.z * 6.3 + time * 1.7);
  float core = step(kind.x, 0.5);
  vec3 ball = p * kind.x * (0.78 + wave * (0.014 + 0.07 * energy + 0.05 * core));
  float angle = atan(position.z, position.x) + time * 0.35;
  float radius = 0.84 + position.y * 0.07 + wave * 0.02;
  vec3 ring = vec3(cos(angle) * radius, sin(angle) * radius, position.y * 0.2);
  vec3 q = mix(ball, ring, open * (1.0 - core));
  float depth = q.z * 0.5 + 0.5;
  float rim = pow(clamp(length(q.xy) / (0.79 * kind.x), 0.0, 1.0), 6.0);
  light = mix(0.24 + 0.4 * depth + 0.75 * rim, 0.85, open) + energy * 0.2;
  side = clamp(q.x * 0.62 + 0.5, 0.0, 1.0);
  gl_Position = vec4(q.xy, 0.0, 1.0);
  gl_PointSize = ratio * (1.55 + 1.1 * depth + 0.5 * energy);
}`;

const FRAGMENT = `
precision mediump float;
varying float light;
varying float side;
uniform float alert;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float a = smoothstep(1.0, 0.3, d) * light;
  vec3 cool = mix(vec3(0.16, 0.38, 1.0), vec3(0.16, 0.86, 0.92), side) + 0.35 * light * light;
  vec3 warm = mix(vec3(0.86, 0.46, 0.08), vec3(1.0, 0.80, 0.40), light);
  gl_FragColor = vec4(mix(cool, warm, alert) * a, a);
}`;

function compile(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? 'shader');
  return shader;
}

/** נקודות בפיזור אחיד על כדור: מעטפת, גרעין קטן באמצע, ואבק מסביב. */
function points() {
  const data = new Float32Array(POINTS * 5);
  const golden = Math.PI * (3 - Math.sqrt(5));
  let offset = 0;
  const sphere = (count, radius) => {
    for (let i = 0; i < count; i += 1) {
      const y = 1 - (i / (count - 1)) * 2;
      const wide = Math.sqrt(Math.max(0, 1 - y * y));
      data.set([Math.cos(golden * i) * wide, y, Math.sin(golden * i) * wide, radius(), Math.random()], offset);
      offset += 5;
    }
  };
  sphere(SHELL, () => 1);
  sphere(CORE, () => 0.27);
  sphere(DUST, () => 1.04 + 0.22 * Math.random() ** 2);
  return data;
}

export function createOrb(canvas) {
  const target = { open: 0, energy: 0.1, alert: 0 };
  const now = { ...target };
  let sound = 0; // כמה חזק נשמע עכשיו במיקרופון
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  let gl = null;
  let uniforms = {};
  let frame = 0;
  let last = 0;
  let clock = 0;

  function setup() {
    gl = canvas.getContext('webgl', { alpha: true, antialias: false, premultipliedAlpha: true });
    if (!gl) return false;
    const program = gl.createProgram();
    gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERTEX));
    gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, FRAGMENT));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? 'link');
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, points(), gl.STATIC_DRAW);
    const position = gl.getAttribLocation(program, 'position');
    const kind = gl.getAttribLocation(program, 'kind');
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 3, gl.FLOAT, false, 20, 0);
    gl.enableVertexAttribArray(kind);
    gl.vertexAttribPointer(kind, 2, gl.FLOAT, false, 20, 12);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    uniforms = Object.fromEntries(['time', 'open', 'energy', 'ratio', 'alert'].map((name) => [name, gl.getUniformLocation(program, name)]));
    return true;
  }

  function resize() {
    const ratio = Math.min(devicePixelRatio || 1, 2);
    const size = Math.round(canvas.clientWidth * ratio);
    if (canvas.width !== size) {
      canvas.width = size;
      canvas.height = size;
    }
    gl.viewport(0, 0, size, size);
    gl.uniform1f(uniforms.ratio, ratio * Math.max(0.55, canvas.clientWidth / 460));
  }

  function draw() {
    resize();
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform1f(uniforms.time, clock);
    for (const name of ['open', 'energy', 'alert']) gl.uniform1f(uniforms[name], now[name]);
    gl.drawArrays(gl.POINTS, 0, POINTS);
  }

  function step(at) {
    frame = 0;
    const elapsed = Math.min((at - last) / 1000, 0.1);
    last = at;
    clock += elapsed;
    const follow = 1 - Math.exp(-elapsed * 5);
    const wanted = { ...target, energy: Math.min(1, target.energy + sound) };
    for (const name of Object.keys(now)) now[name] += (wanted[name] - now[name]) * follow;
    draw();
    schedule();
  }

  function schedule() {
    if (frame || document.hidden || calm.matches) return;
    frame = requestAnimationFrame(step);
  }

  function still() {
    Object.assign(now, target);
    draw();
  }

  let ready = false;
  try {
    ready = setup();
  } catch (error) {
    console.warn('הכדור מוצג בלי WebGL:', error.message);
  }
  canvas.parentElement.classList.toggle('plain', !ready);
  if (ready) {
    const refresh = () => (calm.matches ? still() : schedule());
    document.addEventListener('visibilitychange', refresh);
    calm.addEventListener('change', refresh);
    new ResizeObserver(refresh).observe(canvas);
    canvas.addEventListener('webglcontextlost', (event) => {
      event.preventDefault();
      cancelAnimationFrame(frame);
      frame = 0;
      ready = false;
    });
    canvas.addEventListener('webglcontextrestored', () => {
      ready = setup();
      refresh();
    });
    refresh();
  }

  return {
    set(next) {
      Object.assign(target, next);
      if (ready && calm.matches) still();
    },
    /** הכדור מגיב לקול. כך רואים שהמיקרופון באמת שומע. */
    hear(level) {
      sound = level ** 2;
    },
  };
}
