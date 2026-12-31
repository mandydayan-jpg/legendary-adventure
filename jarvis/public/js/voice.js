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

export class Narrator {
  #settings;
  #run = 0;
  #release = null;
  // eslint-disable-next-line no-unused-private-class-members -- בלי הפניה חיה, כרום מוחק את ההקראה באמצע
  #current = null;
  speaking = false;

  constructor(settings) {
    this.#settings = settings;
  }

  /** @returns true כשהכול הוקרא, false כשנעצר באמצע. */
  async play(segments, { onSegment = () => {}, onEnd = () => {} } = {}) {
    this.stop();
    this.#run += 1;
    const run = this.#run;
    this.speaking = segments.length > 0;
    for (const segment of segments) {
      if (run !== this.#run) return false;
      onSegment(segment);
      await this.#say(segment.text);
    }
    if (run !== this.#run) return false;
    this.speaking = false;
    onEnd();
    return true;
  }

  stop() {
    this.#run += 1;
    this.speaking = false;
    synth?.cancel();
    this.#release?.();
  }

  #say(text) {
    return new Promise((resolve) => {
      let timer = 0;
      const finish = () => {
        clearTimeout(timer);
        this.#release = null;
        this.#current = null;
        resolve();
      };
      this.#release = finish;
      const { enabled, name, rate } = this.#settings();
      const voices = hebrewVoices();
      const voice = voices.find((entry) => entry.name === name) ?? voices[0];
      if (!enabled || !voice) {
        timer = setTimeout(finish, readingTime(text));
        return;
      }
      const utterance = new SpeechSynthesisUtterance(text);
      Object.assign(utterance, { voice, lang: voice.lang, rate });
      utterance.onend = finish;
      utterance.onerror = finish;
      this.#current = utterance;
      // יש דפדפנים שלא מודיעים על סיום. אחרי זמן ארוך מהצפוי ממשיכים הלאה.
      timer = setTimeout(finish, (readingTime(text) * 2) / rate + 6_000);
      synth.speak(utterance);
    });
  }
}

export const canListen = Recognition !== null;

const ERRORS = {
  'not-allowed': 'אין הרשאה למיקרופון. אפשר לאשר אותה בהגדרות האתר בדפדפן.',
  'service-not-allowed': 'הדפדפן חוסם את זיהוי הדיבור. כדאי לנסות ב-Chrome או ב-Edge.',
  'audio-capture': 'לא נמצא מיקרופון במחשב',
  network: 'שירות זיהוי הדיבור של הדפדפן לא זמין כרגע',
  'language-not-supported': 'הדפדפן הזה לא מזהה דיבור בעברית',
};

/** האזנה למשפט אחד, או האזנה רצופה כש-continuous פעיל. */
export class Listener {
  #recognition = null;
  #wanted = null; // {continuous} כשצריך להאזין
  #handlers;
  active = false;

  constructor(handlers) {
    this.#handlers = handlers;
  }

  start({ continuous = false } = {}) {
    if (!Recognition) return;
    this.#wanted = { continuous };
    // אם ההאזנה הקודמת עוד נסגרת, onend יפתח את החדשה.
    if (!this.#recognition) this.#open();
  }

  stop() {
    this.#wanted = null;
    this.#recognition?.abort();
  }

  /** true גם ברגעים הקצרים שבהם ההאזנה נסגרת ונפתחת מחדש. */
  get wanted() {
    return this.#wanted !== null;
  }

  #open() {
    const mine = this.#wanted;
    const recognition = new Recognition();
    this.#recognition = recognition;
    Object.assign(recognition, { lang: 'he-IL', interimResults: true, continuous: mine.continuous, maxAlternatives: 1 });
    recognition.onstart = () => this.#setActive(true);
    recognition.onresult = (event) => {
      if (this.#wanted !== mine) return; // תוצאה שהגיעה אחרי עצירה
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const text = event.results[i][0].transcript.trim();
        if (!text) continue;
        if (event.results[i].isFinal) this.#handlers.onFinal(text);
        else this.#handlers.onInterim(text);
      }
    };
    recognition.onerror = (event) => {
      if (event.error === 'no-speech' || event.error === 'aborted') return;
      this.#wanted = null;
      this.#handlers.onError(ERRORS[event.error] ?? `זיהוי הדיבור נכשל (${event.error})`);
    };
    recognition.onend = () => {
      this.#recognition = null;
      if (this.#wanted === mine && !mine.continuous) this.#wanted = null;
      this.#setActive(false);
      // הדפדפן סוגר האזנה רצופה מדי פעם, ואז פותחים אותה שוב.
      if (this.#wanted) setTimeout(() => this.#wanted && !this.#recognition && this.#open(), 300);
    };
    try {
      recognition.start();
    } catch (error) {
      this.#recognition = null;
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
