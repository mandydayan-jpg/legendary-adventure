/**
 * זיהוי שתי מחיאות כף, מתוך הקול שהמיקרופון שומע עכשיו. הקול מנותח במחשב בלבד, לא מוקלט ולא נשלח לשום מקום.
 *
 * מחיאה היא קול שמופיע בבת אחת ודועך מהר, גם בחדר עם הד, ורוב העוצמה שלו נמצאת סביב 500–3500 הרץ:
 * מעל דפיקה או צעד, ומתחת ללחיצת עכבר. שתי מחיאות מעירות את המערכת רק אם הן דומות זו לזו,
 * ורק אם יש שקט סביבן. כך הקלדה, דיבור, מוזיקה ומחיאות כפיים של קהל לא מעירים אותה.
 * הערכים כאן כוונו על הקלטות של מחיאות אמיתיות ושל קולות מהבית, בחדרים שונים ובמרחקים שונים.
 */
import { Filter } from './filter.js';

export const BLOCK = 128; // כמה דגימות יש בכל מקטע. ב-48kHz זה 2.7 אלפיות השנייה.

const BANDS = [[80, 500], [500, 3_500], [7_000, null]]; // נמוך, אמצע, גבוה
const MID = 1;
const MIN_LEVEL = 0.004 ** 2;
const OVER_NOISE = 25; // כמה חזק מרעש הרקע, ביחס של עוצמות
const RISE = 6; // כמה חזק ממה שנשמע רגע לפני
const IMPACT_MS = 60; // כפות הידיים נפגשות לפעמים בשתי נקיפות צמודות. זו עדיין מחיאה אחת.
/** כמה נשאר מהשיא, אחרי כמה אלפיות שנייה. */
const FADE = [[45, 75, 1], [90, 130, 0.5], [130, 168, 0.35]];
const JUDGE_MS = 170;
const MAX_LOW = 0.6;
const MAX_HIGH = 0.78;
const MIN_SHARPNESS = 0.12;
const GAP_MS = [140, 800];
const QUIET_MS = 330;
const QUIET_BY_GAP = 1.25; // השקט סביב ארוך מהמרווח בין המחיאות, ולכן קצב קבוע (שעון, צעדים) לא נחשב
const LOUDNESS_RATIO = 25;
const OTHER_SOUNDS = 0.12;
const BUSY_MS = 5_000;
const BUSY_SOUNDS = 8;
const MEMORY_MS = 6_000;
// אחרי שנשמעו מספיק קולות חדים אחרים, למשל הקלדה, מחיאה צריכה לבלוט מעליהם.
const USUAL_MS = 10 * 60_000;
const USUAL_SOUNDS = 10;
const STANDS_OUT = 8;

/** עוצמות של המקטעים האחרונים, לפי מספר המקטע. */
class History {
  #values;

  constructor(size) {
    this.#values = new Float32Array(size);
  }

  set(index, value) {
    this.#values[index % this.#values.length] = value;
  }

  get(index) {
    return index < 0 ? 0 : this.#values[index % this.#values.length];
  }

  max(from, to) {
    let result = 0;
    for (let i = from; i <= to; i += 1) result = Math.max(result, this.get(i));
    return result;
  }

  sum(from, to) {
    let result = 0;
    for (let i = from; i <= to; i += 1) result += this.get(i);
    return result;
  }
}

export class ClapDetector {
  #filters;
  #bands;
  #blocks; // הופך אלפיות שנייה למספר מקטעים
  #now = -1;
  #noise = 1e-6;
  #rising = null; // תחילתו של קול חד שעוד לא הסתיים
  #sounds = [];
  #usual = []; // קולות חדים שנשמעו כאן לאחרונה ולא היו מחיאות

  constructor(rate) {
    this.#blocks = (ms) => Math.max(1, Math.round((ms * rate) / BLOCK / 1_000));
    this.#filters = BANDS.map(([from, to]) => [new Filter('above', from, rate), ...(to ? [new Filter('below', to, rate)] : [])]);
    this.#bands = BANDS.map(() => new History(this.#blocks(2_500)));
  }

  /**
   * @param samples מקטע של BLOCK דגימות
   * @returns 1 כשנשמעה עכשיו מחיאה, 2 כשהיו שתיים והמערכת צריכה להתעורר, ו-0 בכל שאר הזמן
   */
  push(samples) {
    this.#now += 1;
    this.#measure(samples);
    this.#findSound();
    const heard = this.#judge();
    return this.#pair() ? 2 : Number(heard);
  }

  #measure(samples) {
    const energy = [0, 0, 0];
    for (const sample of samples) {
      for (let band = 0; band < energy.length; band += 1) {
        let value = sample;
        for (const filter of this.#filters[band]) value = filter.run(value);
        energy[band] += value * value;
      }
    }
    energy.forEach((value, band) => this.#bands[band].set(this.#now, value / samples.length));
  }

  /** קול חד: זינוק בעוצמה ביחס לרגע שלפניו ולרעש הרקע. */
  #findSound() {
    const now = this.#now;
    const blocks = this.#blocks;
    const mid = this.#bands[MID];
    const level = mid.get(now);
    if (this.#rising === null) {
      const before = mid.max(now - blocks(70), now - blocks(5) - 1);
      if (now > blocks(100) && level > MIN_LEVEL && level > this.#noise * OVER_NOISE && level > before * RISE) this.#rising = now;
    } else if (now === this.#rising + blocks(IMPACT_MS)) {
      let top = this.#rising;
      for (let i = top; i <= now; i += 1) if (mid.get(i) > mid.get(top)) top = i;
      const [low, middle, high] = this.#bands.map((band) => band.sum(top - blocks(3), top + blocks(12)));
      const peak = mid.get(top);
      this.#sounds.push({
        start: this.#rising,
        top,
        peak,
        isClap: null,
        fits: low < MAX_LOW * (low + middle + high) && high < MAX_HIGH * (low + middle + high) && peak > MIN_SHARPNESS * mid.sum(top - blocks(3), top + blocks(20)),
      });
      this.#rising = null;
    }
    // רעש הרקע עולה לאט ויורד מהר, כדי שקול חד לא ייחשב לרקע.
    this.#noise += (level - this.#noise) * (level > this.#noise ? 0.0015 : 0.03);
    while (this.#sounds.length && now - this.#sounds[0].start > blocks(MEMORY_MS)) this.#sounds.shift();
  }

  /** מחליט אם הקול האחרון היה מחיאה, אחרי ששמענו איך הוא דועך. */
  #judge() {
    const blocks = this.#blocks;
    const sound = this.#sounds.find(({ isClap, top }) => isClap === null && this.#now >= top + blocks(JUDGE_MS));
    if (!sound) return false;
    sound.isClap = sound.fits && FADE.every(([from, to, left]) => this.#bands[MID].max(sound.top + blocks(from), sound.top + blocks(to)) < left * sound.peak);
    if (!sound.isClap) this.#usual = [...this.#usual, sound].slice(-100);
    return sound.isClap && this.#standsOut(sound.peak) && this.#quietBefore(sound, sound.peak);
  }

  #pair() {
    const blocks = this.#blocks;
    const [second, first] = this.#sounds.filter(({ isClap }) => isClap).reverse();
    if (!first || second.checked) return false;
    const gap = second.start - first.start;
    const quiet = Math.max(blocks(QUIET_MS), Math.round(gap * QUIET_BY_GAP));
    if (this.#now < second.start + quiet) return false;
    second.checked = true;

    const weaker = Math.min(first.peak, second.peak);
    const others = this.#sounds.filter((sound) => sound !== first && sound !== second && sound.peak > OTHER_SOUNDS * weaker);
    const near = ({ start }) => start > first.start - quiet && start < second.start + quiet;
    const mid = this.#bands[MID];
    const alone =
      gap >= blocks(GAP_MS[0]) && gap <= blocks(GAP_MS[1]) &&
      Math.max(first.peak, second.peak) <= LOUDNESS_RATIO * weaker &&
      !others.some(near) &&
      others.filter(({ start }) => first.start - start < blocks(BUSY_MS)).length < BUSY_SOUNDS &&
      this.#standsOut(weaker) &&
      this.#quietBefore(first, weaker) &&
      mid.max(second.top + blocks(JUDGE_MS), second.start + quiet) < 2 * OTHER_SOUNDS * weaker;
    if (alone) this.#sounds = [];
    return alone;
  }

  #quietBefore({ start }, peak) {
    return this.#bands[MID].max(start - this.#blocks(QUIET_MS), start - this.#blocks(5)) < 2 * OTHER_SOUNDS * peak;
  }

  #standsOut(peak) {
    const usual = this.#usual.filter(({ start }) => this.#now - start < this.#blocks(USUAL_MS)).map((sound) => sound.peak).sort((a, b) => a - b);
    return usual.length < USUAL_SOUNDS || peak > STANDS_OUT * usual[Math.floor(usual.length / 2)];
  }
}
