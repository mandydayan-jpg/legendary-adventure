/** הקראה בעברית וזיהוי דיבור, דרך היכולות המובנות של הדפדפן. */

const synth = window.speechSynthesis ?? null;
const Recognition = window.SpeechRecognition ?? window.webkitSpeechRecognition ?? null;

const isHebrew = (voice) => /^(he|iw)\b/i.test(voice.lang);

export function hebrewVoices() {
  return (synth?.getVoices() ?? []).filter(isHebrew);
}

export function onVoicesChanged(listener) {
  synth?.addEventListener?.('voiceschanged', listener);
}

/** זמן קריאה סביר, למקרה שמוצגת רק כתובית. */
const readingTime = (text) => Math.max(2_200, text.split(/\s+/).length * 380);
/** תשובה מהמיקרופון מגיעה תוך פחות משנייה. בלי תשובה ההקראה ממשיכה. */
const CHECK_MS = 1_500;
const SHORT_PART = 24;

/** המשפט הראשון בטקסט. short: גם פסיק מספיק, כדי שיהיו יותר רגעים של שקט שבהם אפשר לשמוע אם מישהו מדבר. */
export function firstPart(text, { short = false } = {}) {
  for (const { 0: mark, index } of text.matchAll(/[.!?]["”']?(?=\s)|[,;:](?=\s)/g)) {
    const end = index + mark.length;
    if (/^[.!?]/.test(mark) || (short && end >= SHORT_PART)) return text.slice(0, end);
  }
  return text;
}

export class Narrator {
  #settings;
  #ears;
  #run = 0;
  #finish = null; // מסיים את השלב הנוכחי, לפני הזמן אם צריך
  #utterance = null;
  #read = 0; // עד איפה הוקרא המשפט הנוכחי
  #suspected = false;
  #checking = false;
  #heardByMic = false;
  speaking = false;
  /** מה שעוד לא הוקרא. נשאר גם אחרי עצירה, כדי שאפשר יהיה להמשיך. */
  rest = [];

  /**
   * @param ears מי ששומע אם מדברים בזמן ההקראה: on() אומר אם הוא פועל, ו-tell(state) מעדכן אותו מה נשמע עכשיו.
   */
  constructor(settings, ears = { on: () => false, tell() {} }) {
    this.#settings = settings;
    this.#ears = ears;
  }

  /** @returns true כשהכול הוקרא, false כשנעצר באמצע. */
  async play(segments, { onSegment = () => {}, onEnd = () => {} } = {}) {
    this.stop();
    const run = this.#run;
    this.speaking = segments.length > 0;
    for (const [i, segment] of segments.entries()) {
      onSegment(segment);
      let { text } = segment;
      while (text) {
        this.rest = [{ ...segment, text }, ...segments.slice(i + 1)];
        const read = await this.#say(text);
        if (run !== this.#run) return false;
        text = text.slice(read).trim();
      }
    }
    this.rest = [];
    this.speaking = false;
    onEnd();
    return true;
  }

  stop() {
    this.#run += 1;
    this.speaking = false;
    if (synth?.speaking || synth?.pending) synth.cancel();
    this.#finish?.();
  }

  /** מה שהמיקרופון שמע בזמן ההקראה: suspect משתיק אותה לרגע, ו-clear ממשיך מאותה מילה. */
  heard({ type, leaking }) {
    if (type === 'suspect' && this.#utterance) {
      this.#suspected = true;
      synth.cancel();
      this.#finish(this.#read);
    } else if (type === 'clear' && this.#checking) {
      this.#heardByMic = leaking;
      this.#finish();
    }
  }

  /** מקריא משפט אחד, ואז בודק אם מישהו מדבר. מחזיר כמה מהטקסט הוקרא. */
  async #say(text) {
    const { enabled, name, rate } = this.#settings();
    const voices = hebrewVoices();
    const voice = voices.find((entry) => entry.name === name) ?? voices[0];
    if (!enabled || !voice) {
      this.#ears.tell('quiet');
      await this.#step(readingTime(text));
      return text.length;
    }
    const run = this.#run;
    const part = this.#ears.on() ? firstPart(text, { short: this.#heardByMic }) : text;
    this.#suspected = false;
    this.#ears.tell('reading');
    const read = await this.#speak(part, voice, rate);
    if (run === this.#run && this.#ears.on()) {
      this.#checking = true;
      await this.#step(CHECK_MS, () => this.#suspected || this.#ears.tell('check'));
      this.#checking = false;
    }
    return read;
  }

  async #speak(text, voice, rate) {
    const utterance = new SpeechSynthesisUtterance(text);
    Object.assign(utterance, { voice, lang: voice.lang, rate });
    let blocked = false;
    this.#read = 0;
    this.#utterance = utterance; // בלי הפניה חיה, כרום מוחק את ההקראה באמצע
    // יש דפדפנים שלא מודיעים על סיום. אחרי זמן ארוך מהצפוי ממשיכים הלאה.
    const read = await this.#step((readingTime(text) * 2) / rate + 6_000, (finish) => {
      utterance.onboundary = ({ charIndex }) => { this.#read = charIndex; };
      utterance.onend = () => finish();
      utterance.onerror = ({ error }) => {
        blocked = error === 'not-allowed';
        finish();
      };
      synth.speak(utterance);
    });
    this.#utterance = null;
    // הדפדפן לא מרשה קול לפני לחיצה ראשונה במסך. אז הכתובית נשארת מספיק זמן לקריאה.
    if (blocked) await this.#step(readingTime(text));
    return read ?? text.length;
  }

  /** שלב אחד בהקראה. נגמר כשמסיימים אותו, ובכל מקרה אחרי limit. */
  #step(limit, begin = () => {}) {
    return new Promise((resolve) => {
      const finish = (value) => {
        clearTimeout(timer);
        if (this.#finish === finish) this.#finish = null;
        resolve(value);
      };
      const timer = setTimeout(() => finish(), limit);
      this.#finish = finish;
      begin(finish);
    });
  }
}

export const canListen = Recognition !== null;

/** מי מזהה את המילים, ומקבל לשם כך את הקול. */
export function speechService() {
  const { userAgent } = navigator;
  return /Edg\//.test(userAgent) ? 'של Microsoft' : /Chrome\//.test(userAgent) ? 'של Google' : 'של הדפדפן';
}

const ERRORS = {
  'not-allowed': 'אין הרשאה למיקרופון. הדרך לאשר אותו מופיעה בהגדרות, תחת "כללי וקול".',
  'service-not-allowed': 'הדפדפן חוסם את זיהוי הדיבור. כדאי לנסות ב-Chrome או ב-Edge.',
  'audio-capture': 'לא נמצא מיקרופון במחשב',
  network: 'שירות זיהוי הדיבור לא זמין כרגע',
  'language-not-supported': 'הדפדפן הזה לא מזהה דיבור בעברית',
};

/**
 * האזנה למשפט אחד, או האזנה רצופה כש-continuous פעיל.
 * track נותן ערוץ קול מוכן, במקום המיקרופון הרגיל. דפדפן ישן מתעלם ממנו ומקשיב למיקרופון.
 */
export class Listener {
  #recognition = null;
  #wanted = null; // {continuous, track} כשצריך להאזין
  #handlers;
  #failedTracks = 0;
  active = false;

  constructor(handlers) {
    this.#handlers = handlers;
  }

  start({ continuous = false, track = null } = {}) {
    if (!Recognition) return;
    this.#wanted = { continuous, track };
    // האזנה קודמת נסגרת קודם, ואז onend פותח את החדשה.
    if (this.#recognition) this.#recognition.abort();
    else this.#open();
  }

  stop() {
    this.#wanted = null;
    this.#recognition?.abort();
  }

  /** true גם ברגעים הקצרים שבהם ההאזנה נסגרת ונפתחת מחדש. */
  get wanted() {
    return this.#wanted !== null;
  }

  /** האזנה רצופה שכבר פועלת, ואין צורך לפתוח חדשה. */
  get running() {
    return this.active && this.#wanted?.continuous === true;
  }

  #open() {
    const mine = this.#wanted;
    const recognition = new Recognition();
    // אם פעמיים לא הגיעה תוצאה מערוץ מוכן, חוזרים למיקרופון הרגיל.
    const track = this.#failedTracks < 2 ? mine.track?.() : null;
    if (track) this.#failedTracks += 1;
    mine.track = null; // הוא מתאים רק לרגע הזה
    let again = false;
    this.#recognition = recognition;
    Object.assign(recognition, { lang: 'he-IL', interimResults: true, continuous: mine.continuous, maxAlternatives: 1 });
    recognition.onstart = () => this.#setActive(true);
    recognition.onresult = (event) => {
      if (this.#wanted !== mine) return; // תוצאה שהגיעה אחרי עצירה
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const text = event.results[i][0].transcript.trim();
        if (!text) continue;
        if (track) this.#failedTracks = -Infinity;
        if (event.results[i].isFinal) this.#handlers.onFinal(text);
        else this.#handlers.onInterim(text);
      }
    };
    recognition.onerror = (event) => {
      if (event.error === 'no-speech' || event.error === 'aborted') return;
      again = Boolean(track);
      if (again) return;
      this.#wanted = null;
      this.#handlers.onError(ERRORS[event.error] ?? `זיהוי הדיבור נכשל (${event.error})`, event.error);
    };
    recognition.onend = () => {
      this.#recognition = null;
      if (this.#wanted === mine && !mine.continuous && !again) this.#wanted = null;
      this.#setActive(false);
      // הדפדפן סוגר האזנה רצופה מדי פעם, ואז פותחים אותה שוב.
      if (this.#wanted) setTimeout(() => this.#wanted && !this.#recognition && this.#open(), 300);
    };
    try {
      if (track) recognition.start(track);
      else recognition.start();
    } catch (error) {
      this.#recognition = null;
      if (track) {
        this.#open();
        return;
      }
      this.#wanted = null;
      this.#handlers.onError(`זיהוי הדיבור לא נפתח: ${error.message}`);
    }
  }

  #setActive(active) {
    if (this.active === active) return;
    this.active = active;
    this.#handlers.onState(active);
  }
}

/** צליל פתיחה קצר. נוצר במקום, בלי קובץ מוזיקה. */
export function chime() {
  try {
    const context = new AudioContext();
    const gain = context.createGain();
    gain.connect(context.destination);
    gain.gain.setValueAtTime(0.0001, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.09, context.currentTime + 0.05);
    gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 1.1);
    for (const [frequency, delay] of [[392, 0], [587.33, 0.09], [783.99, 0.18]]) {
      const tone = context.createOscillator();
      tone.type = 'sine';
      tone.frequency.value = frequency;
      tone.connect(gain);
      tone.start(context.currentTime + delay);
      tone.stop(context.currentTime + 1.2);
    }
    setTimeout(() => context.close(), 1_500);
  } catch {
    // בלי צליל. זה קישוט בלבד.
  }
}
