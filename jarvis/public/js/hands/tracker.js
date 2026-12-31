import { clamp } from '../layout.js';
import { SmoothPoint } from './filter.js';
import { anchor, palmSize, readPose } from './pose.js';

/** החלק של תמונת המצלמה שמכסה את כל המסך. השוליים חופשיים, כדי שהיד לא תצטרך לצאת מהתמונה. */
export const ZONE = { left: 0.14, right: 0.86, top: 0.1, bottom: 0.72 };
const LOST_MS = 400;
const CLOSE_MS = 45;
const OPEN_MS = 90;
const MATCH_DISTANCE = 0.32;
const EDGE = 0.01;

const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const outside = ({ x, y }) => x < EDGE || x > 1 - EDGE || y < EDGE || y > 1 - EDGE;

/** המנוע מחזיר לפעמים את אותה יד פעמיים. */
function withoutTwins(detections, aspect) {
  return detections.filter((hand, i) => !detections.slice(0, i).some((other) => gap(hand.at, other.at) < palmSize(hand.points, aspect) * 0.4));
}

/**
 * עוקב אחרי הידיים מתמונה לתמונה: לכל יד יש זהות קבועה, סמן חלק ומצב יציב.
 * מצב חדש נחשב רק אחרי שהוא נמשך, כך שזיהוי שגוי של תמונה אחת לא מפיל כלום.
 */
export class HandTracker {
  #hands = [];
  #nextId = 1;
  #viewport;

  /** @param viewport פונקציה שמחזירה את גודל החלון, {width, height}. */
  constructor(viewport) {
    this.#viewport = viewport;
  }

  /** @returns הידיים שנראות כרגע: {id, x, y, closed, pinched, points, stale, atEdge} */
  update(detections, { time, aspect }) {
    const seen = withoutTwins(detections.map((hand) => ({ ...hand, at: anchor(hand.points) })), aspect);
    this.#hands = this.#hands.filter((hand) => time - hand.seenAt <= LOST_MS);

    // כל זיהוי משויך ליד הקרובה ביותר, מהזוג הקרוב לרחוק.
    const pairs = this.#hands.flatMap((hand) => seen.map((found) => ({ hand, found, far: gap(hand.at, found.at) })));
    const taken = new Set();
    for (const { hand, found, far } of pairs.sort((a, b) => a.far - b.far)) {
      if (far > MATCH_DISTANCE || taken.has(hand) || taken.has(found)) continue;
      taken.add(hand).add(found);
      this.#follow(hand, found, { time, aspect });
      hand.confirmed = true;
    }
    // יד חדשה מתחילה לפעול רק כשהיא נראית גם בתמונה הבאה.
    for (const found of seen) {
      if (taken.has(found)) continue;
      const hand = { id: this.#nextId, closed: false, changingSince: null, smooth: new SmoothPoint(), confirmed: false };
      this.#nextId += 1;
      this.#hands.push(hand);
      this.#follow(hand, found, { time, aspect });
    }
    return this.#hands
      .filter((hand) => hand.confirmed)
      .map(({ id, x, y, closed, pinched, points, seenAt }) => ({ id, x, y, closed, pinched, points, stale: seenAt !== time, atEdge: points.some(outside) }));
  }

  #follow(hand, found, { time, aspect }) {
    const { closed, pinched } = readPose(found, { aspect, closed: hand.closed });
    if (closed === hand.closed) hand.changingSince = null;
    else {
      hand.changingSince ??= time;
      if (time - hand.changingSince >= (closed ? CLOSE_MS : OPEN_MS)) {
        hand.closed = closed;
        hand.changingSince = null;
      }
    }
    const target = hand.smooth.push(this.#toScreen(found.at), time);
    // בזמן שהיד נפתחת הסמן קופא, כדי שהחפץ יישאר בדיוק איפה ששמו אותו.
    const opening = hand.closed && hand.changingSince !== null;
    if (!opening) Object.assign(hand, target);
    Object.assign(hand, { at: found.at, points: found.points, pinched, seenAt: time });
  }

  #toScreen({ x, y }) {
    const { width, height } = this.#viewport();
    // התמונה הפוכה כמו במראה: יד שזזה ימינה מזיזה את הסמן ימינה.
    return {
      x: clamp((1 - x - ZONE.left) / (ZONE.right - ZONE.left), 0, 1) * width,
      y: clamp((y - ZONE.top) / (ZONE.bottom - ZONE.top), 0, 1) * height,
    };
  }

  reset() {
    this.#hands = [];
  }
}
