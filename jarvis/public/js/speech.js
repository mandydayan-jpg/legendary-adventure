/**
 * שם לב שמישהו התחיל לדבר, גם כשההקראה נשמעת ברקע. הקול מנותח במחשב בלבד, לא מוקלט ולא נשלח לשום מקום.
 *
 * כשהמיקרופון לא שומע את ההקראה (הדפדפן מסיר אותה, או שיש אוזניות), כל דיבור הוא של אדם.
 * כשהוא כן שומע אותה, נלמד כמה חזק, ורק קול חזק ממנה מעורר חשד. אז ההקראה משתתקת לרגע:
 * אם הדיבור ממשיך בלעדיה, זה אדם, ואם לא היא ממשיכה מאותו מקום. גם ברווח שבין משפט למשפט בודקים.
 * הערכים כאן כוונו על מאות שיחות מדומות, עם קולות של נשים וגברים ורעשים מהבית.
 */
import { Filter } from './filter.js';
import { CHUNK } from './speech-model.js';

export const RATE = 16_000;
const HOP = 160; // מדידה אחת: 10 אלפיות השנייה
const SILENT = -100;
// רמקול של מחשב נייד כמעט לא משמיע צלילים נמוכים, וקול של אדם מלא בהם. לכן כל תחום נמדד לבד.
const BANDS = [[90, 280], [280, 800], [800, 1_800], [1_800, 3_800]];
const WINDOW = 240;
const [MIN_LAG, MAX_LAG] = [20, 107]; // קול שחוזר על עצמו 75–400 פעמים בשנייה

// עוצמות בדציבלים, וזמנים במדידות של 10 אלפיות השנייה.
const AUDIBLE = 8; // מעל רעש הרקע
const OVER_ECHO = 5; // מעל הכי חזק שההקראה נשמעה
const VOICED = 0.6;
const SUSPECT = [8, 25]; // כמה מדידות כאלה, ומתוך כמה, מעוררות חשד
const [UP, DOWN] = [1, 0.02]; // כמה מהר מתעדכן מה שנלמד על עוצמת ההקראה
const [LEARN, LEARN_MAX] = [40, 250];
const DECAY = 0.75; // כמה מהר ההד של ההקראה נעלם מהחדר
const CUT = 20; // כשמשתיקים באמצע מילה, הקול מפסיק להישמע רק אחרי רגע
const ENDED = 4;
const LATE = 25; // ההודעה על סוף המשפט לא מדויקת, וההקראה יכולה עוד להישמע אחריה
const GAP = 30; // כמה בודקים בין משפט למשפט
const DOUBT = 60; // כמה בודקים, לכל היותר, כשנשמע משהו

// קטעים של 32 אלפיות השנייה, שבכל אחד מהם הרשת אומרת אם נשמע דיבור.
const SPEECH = 0.5;
const RECENT = 6;
const ENOUGH = { quiet: 5, reading: 4, check: 3 };
const CLEAR = 3;
const LEAK = 0.25;
const TRUST = 150;
const LEAD = 60; // הדיבור התחיל קצת לפני שזוהה

/** מודד כל 10 אלפיות השנייה: עוצמה בכל תחום (בדציבלים), וכמה הקול מחזורי (0 עד 1). */
export class VoiceMeter {
  #bands = BANDS.map(([from, to]) => [new Filter('above', from, RATE), new Filter('below', to, RATE)]);
  #energy = BANDS.map(() => 0);
  #smooth = [new Filter('above', 90, RATE), new Filter('below', 1_800, RATE), new Filter('below', 1_800, RATE)];
  #wave = new Float32Array(WINDOW + MAX_LAG + HOP / 2);
  #count = 0;

  /** @returns מדידה חדשה, או null כשעוד לא עבר מספיק זמן */
  add(sample) {
    this.#bands.forEach((filters, band) => {
      let value = sample;
      for (const filter of filters) value = filter.run(value);
      this.#energy[band] += value * value;
    });
    let value = sample;
    for (const filter of this.#smooth) value = filter.run(value);
    if (this.#count % 2 === 0) this.#wave[this.#wave.length - HOP / 2 + this.#count / 2] = value;
    this.#count += 1;
    if (this.#count < HOP) return null;
    this.#count = 0;
    const levels = this.#energy.map((sum) => Math.max(SILENT, 10 * Math.log10(sum / HOP + 1e-12)));
    this.#energy.fill(0);
    const frame = { levels, voiced: this.#voiced() };
    this.#wave.copyWithin(0, HOP / 2);
    return frame;
  }

  #voiced() {
    const x = this.#wave;
    const start = x.length - WINDOW;
    let own = 0;
    let shifted = 0;
    for (let i = start; i < x.length; i += 1) {
      own += x[i] * x[i];
      shifted += x[i - MIN_LAG] ** 2;
    }
    if (own < 1e-7) return 0;
    let best = 0;
    for (let lag = MIN_LAG; lag <= MAX_LAG; lag += 1) {
      let sum = 0;
      for (let i = start; i < x.length; i += 1) sum += x[i] * x[i - lag];
      best = Math.max(best, sum / Math.sqrt(own * shifted + 1e-12));
      shifted += x[start - lag - 1] ** 2 - x[x.length - lag - 1] ** 2;
    }
    return best;
  }
}

/** סופר בכמה מהמדידות האחרונות התקיים תנאי. */
class Recent {
  #hits;
  #at = 0;
  count = 0;

  constructor(size) {
    this.#hits = new Uint8Array(size);
  }

  add(hit) {
    this.count += Number(hit) - this.#hits[this.#at];
    this.#hits[this.#at] = Number(hit);
    this.#at = (this.#at + 1) % this.#hits.length;
    return this.count;
  }

  clear() {
    this.#hits.fill(0);
    this.count = 0;
  }
}

/**
 * מצבים: off כשלא צריך להקשיב (רק נמדד רעש הרקע), quiet כשאין הקראה, reading כשהיא נשמעת, ו-check כשהיא השתתקה ובודקים אם מישהו מדבר.
 * אירועים: suspect (צריך להשתיק את ההקראה), clear (אף אחד לא מדבר, אפשר להמשיך), speech (מישהו מדבר).
 */
export class SpeechDetector {
  #meter = new VoiceMeter();
  #model;
  #onEvent;
  #mode = 'off';
  #frames = 0; // כמה מדידות עברו במצב הזה
  #chunk = new Float32Array(CHUNK);
  #filled = 0;
  #levels = BANDS.map(() => SILENT); // הכי חזק בקטע הנוכחי
  #noise = BANDS.map(() => -60);
  #echo = BANDS.map(() => SILENT); // הכי חזק שההקראה נשמעה במיקרופון
  #learned = 0;
  #read = 0; // כמה זמן הקריאו עד עכשיו
  #known = false;
  #leak = 1; // באיזה חלק מהזמן ההקראה נשמעת במיקרופון כדיבור
  #clean = 0; // כמה קטעים עברו מאז שהיא נשמעה
  #loudest = null;
  #over = new Recent(SUSPECT[1]);
  #speech = new Recent(RECENT);
  #silenced = 0; // מתי ההקראה באמת הפסיקה להישמע
  #latest = 0;
  #limit = 0;
  #doubt = 0;
  #cleared = false;

  constructor({ model, onEvent }) {
    this.#model = model;
    this.#onEvent = onEvent;
  }

  push(samples) {
    for (const sample of samples) {
      const frame = this.#meter.add(sample);
      if (frame) this.#next(frame);
      if (this.#mode === 'off') continue;
      this.#chunk[this.#filled] = sample;
      this.#filled += 1;
      if (this.#filled === CHUNK) {
        this.#filled = 0;
        this.#listen(this.#model.run(this.#chunk));
      }
    }
  }

  enter(mode) {
    this.#start(mode, { silenced: ENDED, limit: GAP });
    // ההקראה לא נשמעת במיקרופון, ולכן אפשר להמשיך להקשיב גם תוך כדי המשפט הבא.
    if (mode === 'check' && !this.#leaking) this.#clear();
  }

  get #leaking() {
    return this.#leak > LEAK;
  }

  #start(mode, { silenced = 0, limit = 0 } = {}) {
    if (mode !== this.#mode) this.#model.reset();
    this.#mode = mode;
    this.#frames = 0;
    this.#filled = 0;
    this.#silenced = silenced;
    this.#latest = silenced + LATE;
    this.#limit = limit;
    this.#doubt = 0;
    this.#cleared = false;
    this.#loudest = null;
    this.#levels.fill(SILENT);
    this.#over.clear();
    this.#speech.clear();
  }

  #next({ levels, voiced }) {
    this.#frames += 1;
    levels.forEach((level, band) => {
      this.#noise[band] += (level - this.#noise[band]) * (level < this.#noise[band] ? 0.1 : 0.0015);
      this.#levels[band] = Math.max(level, this.#levels[band]);
    });
    if (this.#mode === 'reading') this.#compare(levels, voiced);
    else if (this.#mode === 'check' && !this.#cleared && this.#frames >= this.#limit) this.#decide();
  }

  /** בזמן ההקראה: לומד כמה חזק היא נשמעת, ומחפש קול של אדם שחזק ממנה. */
  #compare(levels, voiced) {
    const learning = !this.#known;
    if (learning) {
      this.#read += 1;
      this.#learned += Number(levels.some((level, band) => level > this.#noise[band] + 10));
      this.#known = this.#learned >= LEARN || this.#read >= LEARN_MAX;
    }
    let over = false;
    levels.forEach((level, band) => {
      const above = level - this.#echo[band];
      if (learning) this.#echo[band] = Math.max(level, this.#echo[band]);
      else if (above > OVER_ECHO && level > this.#noise[band] + AUDIBLE) over = true;
      else this.#echo[band] += above > 0 ? Math.min(above, UP) : -DOWN;
    });
    if (over) this.#loudest = levels.map((level, band) => Math.max(level, this.#loudest?.[band] ?? SILENT));
    if (this.#over.add(over && voiced > VOICED) >= SUSPECT[0] && this.#leaking) this.#suspect();
  }

  #suspect() {
    const loudest = this.#loudest;
    this.#start('check', { silenced: CUT, limit: DOUBT });
    this.#loudest = loudest;
    this.#onEvent({ type: 'suspect' });
  }

  /** נקראת לכל קטע. chance הוא הסיכוי שנשמע בו דיבור. */
  #listen(chance) {
    const levels = [...this.#levels];
    this.#levels.fill(SILENT);
    const loud = levels.map((level, band) => level > this.#noise[band] + AUDIBLE);
    const heard = chance > SPEECH && loud.includes(true);
    const louderThan = (offset) => levels.some((level, band) => loud[band] && level > this.#echo[band] + offset);

    if (this.#mode === 'reading') {
      const over = louderThan(OVER_ECHO);
      this.#leak += (Number(heard) - this.#leak) * 0.03;
      this.#clean = this.#leaking || (heard && !over) ? 0 : this.#clean + 1;
      if (this.#speech.add(heard && over && this.#known) < ENOUGH.reading || this.#leaking) return;
      if (this.#clean < TRUST) this.#suspect();
      else this.#found();
      return;
    }
    if (this.#mode === 'check') {
      if (this.#frames < this.#silenced) return;
      if (this.#frames <= this.#latest && louderThan(-12)) this.#silenced = this.#frames;
      this.#doubt = heard ? 0 : this.#doubt + 1;
      // ההד של ההקראה דועך, ולכן ככל שעובר הזמן גם קול חלש יותר הוא בוודאות לא היא.
      const person = heard && louderThan(3 - DECAY * (this.#frames - this.#silenced));
      if (this.#speech.add(person) >= ENOUGH.check) this.#found();
      return;
    }
    if (this.#speech.add(heard) >= ENOUGH.quiet) this.#found();
  }

  #decide() {
    // נשמע דיבור ועוד לא ברור אם זה רק ההד? מחכים עוד קצת.
    if (this.#doubt < CLEAR && this.#frames < DOUBT) return;
    // הקול נעלם יחד עם ההקראה, ולכן הוא היה חלק ממנה. מעכשיו יודעים שהיא יכולה להישמע חזק כל כך.
    if (this.#loudest) this.#echo = this.#echo.map((level, band) => Math.max(level, this.#loudest[band]));
    this.#clear();
  }

  /** אפשר להמשיך להקריא. עד שהמשפט הבא נשמע ממשיכים להקשיב. */
  #clear() {
    this.#cleared = true;
    this.#onEvent({ type: 'clear', leaking: this.#leaking });
  }

  /** ago: מלפני כמה אלפיות שנייה להקשיב לדיבור. אם ההקראה נשמעת במיקרופון, רק מהרגע שבו היא השתתקה. */
  #found() {
    const silence = this.#mode === 'check' && this.#leaking ? this.#frames - this.#silenced : LEAD;
    this.#start('off');
    this.#onEvent({ type: 'speech', ago: 10 * Math.min(silence, LEAD) });
  }
}
