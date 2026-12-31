/**
 * זיהוי שתי מחיאות כף. הקול מנותח במחשב בלבד, לא מוקלט ולא נשלח לשום מקום.
 * מחיאת כף היא זינוק חד בעוצמה שדועך מהר. דיבור נמשך, וחבטה בשולחן נמוכה בתדר.
 * רצף של שלושה קולות ומעלה (הקלדה, מחיאות כפיים, מוזיקה) לא מעיר את המערכת.
 */
const MIN_PEAK = 0.12;
const JUMP_OVER_NOISE = 7;
const MIN_FREQUENCY = 600;
const RISE_MS = 35;
const DECAY_MS = 70;
const FADED = 0.25;
const MAX_LOUDNESS_RATIO = 4;
const MIN_GAP_MS = 140;
const MAX_GAP_MS = 750;
const QUIET_AFTER_MS = 300;

/** מודד מקטע קול: עוצמת השיא, עוצמה ממוצעת, והתדר שבו נמצאת רוב האנרגיה. */
export function measure(samples, sampleRate) {
  let peak = 0;
  let energy = 0;
  let steps = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const value = samples[i];
    peak = Math.max(peak, Math.abs(value));
    energy += value * value;
    if (i > 0) steps += (value - samples[i - 1]) ** 2;
  }
  return { peak, level: Math.sqrt(energy / (samples.length || 1)), frequency: energy > 0 ? (Math.sqrt(steps / energy) * sampleRate) / (2 * Math.PI) : 0 };
}

export class ClapDetector {
  #noise = 0.01;
  #candidate = null;
  #claps = [];

  /** @returns true פעם אחת, אחרי בדיוק שתי מחיאות ושקט קצר אחריהן. */
  push({ peak, level, frequency }, now) {
    const noise = this.#noise;
    this.#noise += (level - noise) * (level > noise ? 0.02 : 0.1);
    this.#track({ peak, frequency }, noise, now);

    const last = this.#claps.at(-1);
    if (!last || this.#candidate || now - last.at < QUIET_AFTER_MS + DECAY_MS) return false;
    if (this.#claps.length === 2) {
      const [first, second] = this.#claps;
      this.#claps = [];
      return Math.max(first.peak, second.peak) / Math.min(first.peak, second.peak) <= MAX_LOUDNESS_RATIO;
    }
    if (now - last.at > MAX_GAP_MS + DECAY_MS) this.#claps = [];
    return false;
  }

  #track({ peak, frequency }, noise, now) {
    const candidate = this.#candidate;
    if (!candidate) {
      if (peak > MIN_PEAK && peak > noise * JUMP_OVER_NOISE) this.#candidate = { at: now, peak, frequency };
      return;
    }
    if (peak > candidate.peak) {
      // המקטע הראשון תופס לפעמים רק את תחילת המחיאה. קול שממשיך להתחזק הוא לא מחיאה.
      if (now - candidate.at > RISE_MS) this.#candidate = null;
      else Object.assign(candidate, { peak, frequency });
      return;
    }
    if (now - candidate.at < DECAY_MS) return;
    this.#candidate = null;
    const last = this.#claps.at(-1);
    const isEcho = last && candidate.at - last.at < MIN_GAP_MS;
    if (peak < candidate.peak * FADED && candidate.frequency > MIN_FREQUENCY && !isEcho) this.#claps.push(candidate);
  }
}

/** מאזין למיקרופון עד שנעצר. מחזיר null כשאין הרשאה או שהדפדפן לא מאפשר. */
export async function listenForClaps(onDoubleClap) {
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
  } catch {
    return null;
  }
  const context = new AudioContext();
  await context.resume().catch(() => {});
  const analyser = context.createAnalyser();
  analyser.fftSize = 1024;
  context.createMediaStreamSource(stream).connect(analyser);
  const samples = new Float32Array(analyser.fftSize);
  const detector = new ClapDetector();
  const timer = setInterval(() => {
    analyser.getFloatTimeDomainData(samples);
    if (detector.push(measure(samples, context.sampleRate), performance.now())) onDoubleClap();
  }, 15);
  return {
    /** בלי לחיצה אחת במסך, הדפדפן עלול להשאיר את האודיו מושהה. */
    get running() {
      return context.state === 'running';
    },
    stop() {
      clearInterval(timer);
      for (const track of stream.getTracks()) track.stop();
      context.close();
    },
  };
}
