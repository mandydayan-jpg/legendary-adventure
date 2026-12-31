/**
 * החלקת תנועה (One Euro filter): כשהיד כמעט לא זזה הרעד נעלם,
 * וכשהיא זזה מהר התנועה עוברת כמעט בלי עיכוב.
 * המאמר: https://gery.casiez.net/1euro/
 */
const smoothing = (cutoff, seconds) => {
  const rate = 2 * Math.PI * cutoff * seconds;
  return rate / (rate + 1);
};

export class SmoothPoint {
  #settings;
  #last = null;

  constructor({ minCutoff = 1.1, beta = 0.012, speedCutoff = 1 } = {}) {
    this.#settings = { minCutoff, beta, speedCutoff };
  }

  /** x ו-y בפיקסלים, time במילישניות. */
  push({ x, y }, time) {
    const last = this.#last;
    if (!last) {
      this.#last = { x, y, time, speedX: 0, speedY: 0 };
      return { x, y };
    }
    const seconds = Math.max(time - last.time, 1) / 1000;
    const { minCutoff, beta, speedCutoff } = this.#settings;
    const follow = smoothing(speedCutoff, seconds);
    const speedX = last.speedX + ((x - last.x) / seconds - last.speedX) * follow;
    const speedY = last.speedY + ((y - last.y) / seconds - last.speedY) * follow;
    const amount = smoothing(minCutoff + beta * Math.hypot(speedX, speedY), seconds);
    this.#last = { x: last.x + (x - last.x) * amount, y: last.y + (y - last.y) * amount, time, speedX, speedY };
    return { x: this.#last.x, y: this.#last.y };
  }
}
