import type { CollisionWorld } from './collision.ts';
import { STEP_UP } from './collision.ts';

/** Getting over walls and onto things: finds a ledge in front of a body and says where the body is on the way. No pictures here, the tests run the same code. */

/** Heights above the feet in metres. */
export const CLIMB = {
  /** Lower things are stepped onto. Up to `vault` one hand on the wall is enough, up to `pull` both arms pull the body up. In the air less is left to reach. */
  low: 0.5, vault: 1.36, pull: 2.25, pullInAir: 1.95,
  /** A top that is deeper than this is climbed onto, not over. */
  over: 0.95,
  /** Nobody lets themselves down farther than this behind the wall. */
  drop: 3.4,
  /** Free space above the top that a body needs to get over it. More than a window has above its sill: nobody climbs through glass. */
  room: { fast: 1.3, quiet: 1.2 },
  /** Seconds: for every way a fixed part and a part for each metre of height. */
  sec: { vault: { fast: [0.42, 0.16], quiet: [1, 0.32] }, pull: { fast: [0.62, 0.26], quiet: [1.5, 0.42] } },
  stamina: { vault: { fast: 9, quiet: 5 }, pull: { fast: 18, quiet: 13 } },
  /** Seconds after one climb before the next one can begin. */
  rest: { fast: 0.45, quiet: 0.3 },
  /** Speed ahead at the end and downwards when the hands let go, metres per second. */
  leave: { least: 2.6, most: 5.2, quiet: 0.9 },
  sinks: { vault: 1.2, pull: 1.4 },
} as const;

/** One climb, worked out when it begins and never changed. Distances are measured along its way over the ground. */
export interface Climb {
  /** Both arms pull the body up, otherwise it is a vault. */
  high: boolean;
  /** Slowly and close to the wall by someone who crouches. */
  quiet: boolean;
  /** Ends on top, not behind it. */
  onto: boolean;
  sec: number;
  /** Feet and height of the eye above them at the beginning. */
  x: number;
  y: number;
  z: number;
  tall: number;
  /** Direction of the way, and of the face of the wall back towards the body. */
  dx: number;
  dz: number;
  nx: number;
  nz: number;
  /** Way to the face of the wall, depth of its top, way to the end. */
  face: number;
  depth: number;
  end: number;
  /** Heights in the world: top of the wall, feet at the end, ground below that place. */
  top: number;
  low: number;
  ground: number;
  /** Speed ahead at the beginning and at the end. */
  v0: number;
  v1: number;
}

type Body = { x: number; y: number; z: number; vx: number; vz: number; tall: number; air: boolean };

/** Highest surface below a point, measured from `from` downwards, or null when there is nothing within `far`. */
function below(coll: CollisionWorld, x: number, from: number, z: number, far: number): number | null {
  const d = coll.raycast(x, from, z, 0, -1, 0, far);
  return d < far ? from - d : null;
}

/**
 * Looks for something to climb in front of a body. dx, dz: unit vector of the way it wants to go. radius, height: of the body where it ends.
 * Returns null when there is nothing, or no room above it or behind it.
 */
export function findClimb(coll: CollisionWorld, c: Body, dx: number, dz: number, quiet: boolean, radius: number, height: number): Climb | null {
  const speed = Math.max(0, c.vx * dx + c.vz * dz);
  const far = radius + (quiet ? 0.42 : 0.5 + speed * 0.12);
  // The nearest face between the knees and the chest.
  let face = far;
  let nx = 0;
  let nz = 0;
  for (const h of [STEP_UP + 0.03, 0.75, 1.02]) {
    const d = coll.raycast(c.x, c.y + h, c.z, dx, 0, dz, far);
    if (d >= face - 1e-4 || Math.abs(coll.ny) > 0.35) continue;
    face = d;
    [nx, nz] = [coll.nx, coll.nz];
  }
  if (face >= far) return null;
  const l = Math.sqrt(nx * nx + nz * nz) || 1;
  nx /= l;
  nz /= l;
  // More or less straight towards it. The way itself turns a little into the wall.
  const square = -(nx * dx + nz * dz);
  if (square < 0.7) return null;
  let wx = dx - nx * 0.9;
  let wz = dz - nz * 0.9;
  const w = Math.sqrt(wx * wx + wz * wz);
  wx /= w;
  wz /= w;
  face = (face * square) / -(nx * wx + nz * wz);

  const most = c.air ? CLIMB.pullInAir : CLIMB.pull;
  const at = (s: number): number | null => below(coll, c.x + wx * s, c.y + most + 0.3, c.z + wz * s, most + 0.3 - CLIMB.low);
  const top = at(face + 0.07);
  if (top === null) return null;
  const h = top - c.y;
  if (h < CLIMB.low || h > most) return null;
  // How deep the top is: up to where the ground falls away behind it.
  let depth = 0.07;
  for (; depth <= CLIMB.over; depth += 0.05) {
    const y = at(face + depth + 0.05);
    if (y === null || y < top - 0.3) break;
    if (y > top + STEP_UP) return null;
  }
  const high = h > CLIMB.vault;
  const kind = high ? 'pull' : 'vault';
  const how = quiet ? 'quiet' : 'fast';
  const onto = depth > CLIMB.over;
  const room = CLIMB.room[how];
  // Free space in front of the wall for the body on its way up, and above the top.
  const mid = onto ? face + radius + 0.04 : face + depth / 2;
  const back = Math.max(0, face - radius);
  if (coll.blocked(c.x + wx * back, top, c.z + wz * back, 0.2, room) || coll.blocked(c.x + wx * mid, top, c.z + wz * mid, 0.22, room)) return null;

  let end = mid;
  let ground = top;
  if (onto) {
    if (coll.blocked(c.x + wx * mid, top, c.z + wz * mid, radius - 0.04, height)) return null;
  } else {
    // A place for the feet behind it. With speed a little farther away.
    const near = face + depth + radius + 0.12;
    let found = false;
    for (const s of quiet ? [near, near + 0.15] : [near + 0.05 * speed, near, near + 0.15]) {
      const x = c.x + wx * s;
      const z = c.z + wz * s;
      const g = coll.ground(x, top - STEP_UP, z);
      if (top - g > CLIMB.drop || coll.blocked(x, g, z, radius - 0.02, height)) continue;
      end = s;
      ground = g;
      found = true;
      break;
    }
    if (!found) return null;
  }
  const [a, b] = CLIMB.sec[kind][how];
  // The hands let go when the feet hang this far below the top. The rest is a fall.
  const low = onto ? top : Math.max(ground, top - (quiet ? 1.75 : 0.9));
  return { high, quiet, onto, sec: a + b * h, x: c.x, y: c.y, z: c.z, tall: c.tall, dx: wx, dz: wz, nx, nz, face, depth: Math.min(depth, CLIMB.over), end, top, low, ground, v0: Math.min(speed, 6.5), v1: onto ? 0.6 : quiet ? CLIMB.leave.quiet : Math.min(CLIMB.leave.most, Math.max(CLIMB.leave.least, speed * 0.92)) };
}

/** Where the body is during a climb. */
export interface Posture {
  /** Way over the ground from the beginning, height of the feet, height of the eye above them. */
  along: number;
  y: number;
  tall: number;
  /** How the head moves with it, radians: up, and over to the left. */
  pitch: number;
  roll: number;
  /** Share of the hands on the ledge: 0 = still at the weapon, 1 = they carry the body. */
  hands: number;
}
export const posture = (): Posture => ({ along: 0, y: 0, tall: 1.66, pitch: 0, roll: 0, hands: 0 });

/** Smooth curve through points without overshoot (monotone cubic). s0, s1: slope at the ends. */
export function curve(t: readonly number[], v: readonly number[], u: number, s0 = 0, s1 = 0): number {
  const n = t.length - 1;
  let i = 0;
  while (i < n - 1 && u > t[i + 1]!) i++;
  const slope = (k: number): number => (v[k + 1]! - v[k]!) / (t[k + 1]! - t[k]!);
  const tangent = (k: number): number => {
    if (k === 0) return s0;
    if (k === n) return s1;
    const a = slope(k - 1);
    const b = slope(k);
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  };
  const h = t[i + 1]! - t[i]!;
  const x = Math.min(1, Math.max(0, (u - t[i]!) / h));
  const x2 = x * x;
  const x3 = x2 * x;
  return (2 * x3 - 3 * x2 + 1) * v[i]! + (x3 - 2 * x2 + x) * h * tangent(i) + (3 * x2 - 2 * x3) * v[i + 1]! + (x3 - x2) * h * tangent(i + 1);
}

/** Posture after a share u of the time of a climb, 0-1. */
export function climbAt(p: Climb, u: number, out: Posture): Posture {
  const back = p.face + p.depth;
  const over = p.onto ? p.end : p.face + p.depth / 2;
  const [s0, s1] = [p.v0 * p.sec, p.v1 * p.sec];
  const last = p.onto ? (p.quiet ? 0.95 : 1.3) : p.quiet ? 1.05 : 1.6;
  // The hands let go above the ground, or the feet come to stand softly.
  const drop = p.low - p.ground > 0.02 ? -CLIMB.sinks[p.high ? 'pull' : 'vault'] * p.sec : 0;
  // With care the body first gets clear of the wall and then sinks behind it. With speed it simply flies on.
  const beside = p.quiet && !p.onto;
  if (p.high) {
    // Down into the knees, up to the ledge, pull, over the top, down on the other side.
    const wall = Math.max(0, p.face - 0.4);
    const t1 = Math.min(0.27, Math.max(0.12, wall / ((0.75 * p.v0 + 1) * p.sec)));
    const eye = p.quiet ? 0.44 : 0.62;
    const t = beside ? 0.64 : 0.8;
    const pull = t - 0.2;
    out.along = beside
      ? curve([0, t1, pull - 0.02, t, 0.8, 1], [0, wall, Math.max(wall, p.face - 0.22), over, back + 0.32, p.end], u, s0, s1)
      : curve([0, t1, pull - 0.02, t, 1], [0, wall, Math.max(wall, p.face - 0.22), over, p.end], u, s0, s1);
    out.y = curve([0, 0.1, 0.25, pull, t, t + 0.05, 1], [p.y, p.y, p.top - 1.76, p.top - 0.75, p.top - 0.06, p.top - 0.06, p.low], u, 0, drop);
    // Who runs up bends the knees first, who sneaks gets up from them.
    out.tall = curve([0, 0.1, 0.25, pull, t, t + 0.05, 1], [p.tall, p.quiet ? p.tall + 0.12 : p.tall - 0.16, 1.6, 1.2, eye + 0.06, eye + 0.06, last], u);
    // The eyes go up to the ledge, then down to the hands that carry the body, then ahead again.
    out.pitch = curve([0, 0.17, 0.5, 0.72, 1], [0, 0.3, -0.34, -0.2, 0], u);
    out.roll = curve([0, 0.3, 0.52, 0.76, 1], [0, 0.02, -0.03, p.quiet ? 0.07 : 0.1, 0], u);
    // They take hold when the ledge is in reach, and are free again when the chest is above it: from there on the weapon can come back.
    out.hands = curve([0, 0.2, t - 0.24, t - 0.08, 1], [0, 1, 1, 0, 0], u);
    return out;
  }
  const eye = p.quiet ? 0.5 : 0.7;
  // Someone who comes running is above the wall later, so that the speed stays the same.
  const t = beside ? 0.5 : Math.min(0.66, Math.max(0.42, over / p.end));
  out.along = beside ? curve([0, t, 0.75, 1], [0, over, back + 0.34, p.end], u, s0, s1) : curve([0, t, 1], [0, over, p.end], u, s0, s1);
  const [t0, t1] = [t - 0.06, t + (beside ? 0.16 : 0.08)];
  out.y = curve([0, 0.08, t0, t1, 1], [p.y, p.y + 0.02, p.top + 0.02, p.top + 0.01, p.low], u, 0, drop);
  out.tall = curve([0, 0.12, t0, t1, 1], [p.tall, Math.max(0.85, p.tall - (p.quiet ? 0.03 : 0.1)), eye, eye, last], u);
  // A look down at the hand on the wall.
  out.pitch = curve([0, 0.26, t + 0.22, 1], [0, p.quiet ? -0.2 : -0.36, -0.04, 0], u);
  out.roll = curve([0, t * 0.9, 1], [0, p.quiet ? 0.05 : 0.09, 0], u);
  out.hands = curve([0, p.quiet ? 0.16 : 0.2, t - 0.08, t + 0.1, 1], [0, 1, 1, 0, 0], u);
  return out;
}

/** Point on the edge that a hand holds. side: metres to the right of the way. */
export function holdOn(p: Climb, side: number, out: { x: number; y: number; z: number }): { x: number; y: number; z: number } {
  // To the right along the wall.
  const rx = p.nz;
  const rz = -p.nx;
  out.x = p.x + p.dx * p.face + rx * side - p.nx * 0.05;
  out.y = p.top;
  out.z = p.z + p.dz * p.face + rz * side - p.nz * 0.05;
  return out;
}
