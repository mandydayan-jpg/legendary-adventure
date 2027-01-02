/**
 * המיקרופון. הקול מנותח במחשב הזה בלבד, לא מוקלט ולא נשלח.
 * claps: במסך ההמתנה ובחלון ממוזער, שומע מחיאות כף. speech: כשהמסך פתוח, שם לב שמישהו התחיל לדבר.
 */
import { RATE } from './speech.js';

const isMac = () => /Mac/.test(navigator.userAgent);
const MODES = {
  // מחיאה היא קול קצר וחד, והעיבוד הרגיל של הדפדפן מוחק אותה. לכן כאן הקול מגיע כמו שהוא.
  claps: { rate: 48_000, audio: () => ({ echoCancellation: false, noiseSuppression: false, autoGainControl: false }) },
  // all: להסיר מהמיקרופון כל מה שהמחשב משמיע, כולל ההקראה. דפדפן שלא מכיר את זה מסיר מה שהוא יודע.
  // ב-Mac זה דורש הרשאה להקלטת המסך, ועד שהיא ניתנת המיקרופון לא נפתח. לכן שם לא מבקשים את זה.
  speech: { rate: RATE, audio: () => ({ echoCancellation: isMac() ? true : 'all', noiseSuppression: true, autoGainControl: false }) },
};
/** קול קבוע וחלש פי 100,000 מהחזק ביותר. אי אפשר לשמוע אותו. */
const INAUDIBLE = 1e-5;
const MAX_DELAY = 6;
const SILENT_MS = 4_000;
const REOPEN_MS = 1_000;
const DEVICE_KEY = 'jarvis-mic';

const PROBLEMS = {
  NotFoundError: 'לא נמצא מיקרופון במחשב. אפשר לחבר אחד, והוא יזוהה לבד.',
  NotReadableError: 'המיקרופון לא נפתח. כדאי לסגור תוכנה אחרת שמשתמשת בו, למשל Zoom או Teams, ולנסות שוב.',
};
const blockedBySystem = () => (isMac()
  ? 'המחשב חוסם את המיקרופון. מאשרים אותו בהגדרות המערכת: פרטיות ואבטחה, מיקרופון.'
  : 'המחשב חוסם את המיקרופון. מאשרים אותו בהגדרות של Windows: פרטיות ואבטחה, מיקרופון.');

function explain(error) {
  if (error.name === 'NotAllowedError') return /system/i.test(error.message) ? blockedBySystem() : '';
  return PROBLEMS[error.name] ?? `המיקרופון לא נפתח (${error.name}: ${error.message})`;
}

let modelFile = null;
/** הרשת שמזהה דיבור. נטענת מהמחשב עצמו, פעם אחת. */
function loadModel() {
  modelFile ??= fetch('/models/silero_vad_16k.safetensors').then((response) => {
    if (!response.ok) throw new Error('הקובץ של זיהוי הדיבור חסר');
    return response.arrayBuffer();
  });
  modelFile.catch(() => { modelFile = null; });
  return modelFile;
}

/** @returns granted, denied או prompt. דפדפן שלא יודע לענות נחשב כמי שעוד לא נשאל. */
export async function micPermission() {
  const status = await navigator.permissions?.query({ name: 'microphone' }).catch(() => null);
  return status?.state ?? 'prompt';
}

/** המיקרופונים שמחוברים. השמות ידועים רק אחרי שניתנה הרשאה. */
export async function microphones() {
  const devices = await navigator.mediaDevices?.enumerateDevices().catch(() => []) ?? [];
  return devices.filter(({ kind, label, deviceId }) => kind === 'audioinput' && label && deviceId !== 'communications');
}

async function open(mode, handlers) {
  if (!navigator.mediaDevices?.getUserMedia || !window.AudioWorkletNode) throw new Error('הדפדפן הזה לא מאפשר גישה למיקרופון');
  const { rate, audio } = MODES[mode];
  const model = mode === 'speech' ? await loadModel() : null;
  const deviceId = localStorage.getItem(DEVICE_KEY);
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { ...audio(), channelCount: 1, ...(deviceId && { deviceId: { ideal: deviceId } }) } });
  const [track] = stream.getAudioTracks();
  const context = new AudioContext({ sampleRate: rate, latencyHint: 'playback' });
  const close = () => {
    track.onended = null;
    track.stop();
    context.close();
  };
  try {
    await context.audioWorklet.addModule('/js/ears-worklet.js');
    const node = new AudioWorkletNode(context, 'ears', { numberOfOutputs: 0, channelCount: 1, channelCountMode: 'explicit', processorOptions: { model } });
    node.port.onmessage = ({ data }) => handlers.onEvent(data);
    node.onprocessorerror = () => handlers.onLost('ניתוח הקול נעצר בגלל תקלה');
    track.onended = () => handlers.onLost('המיקרופון נותק');
    const source = context.createMediaStreamSource(stream);
    source.connect(node);
    const delay = new DelayNode(context, { maxDelayTime: MAX_DELAY });
    const spoken = context.createMediaStreamDestination();
    source.connect(delay).connect(spoken);
    // כשלא יוצא שום קול, הדפדפן מודד את הזמן בטיימר במקום בכרטיס הקול. טיימר שמאחר מאבד חלק ממה שנאמר.
    const pace = new ConstantSourceNode(context, { offset: INAUDIBLE });
    pace.connect(context.destination);
    pace.start();
    await context.resume();
    return { mode, label: track.label, node, delay, spoken: spoken.stream.getAudioTracks()[0], close };
  } catch (error) {
    close();
    throw error;
  }
}

export class Ears {
  #handlers;
  #attempt = 0;
  #opening = null;
  #now = null;
  #timer = 0;
  #lastSound = 0;
  /** מה צריך לשמוע עכשיו: claps, speech או null. */
  mode = null;
  /** למה המיקרופון לא פועל, אם ידוע. */
  problem = '';

  /** onEvent מקבל אירוע מהניתוח. onChange נקרא כשהמיקרופון נפתח, נסגר או נתקע. */
  constructor({ onEvent, onChange }) {
    this.#handlers = { onEvent, onChange };
    navigator.mediaDevices?.addEventListener?.('devicechange', () => this.mode && !this.#now && this.problem && this.#restart());
  }

  get on() {
    return this.#now !== null;
  }

  get label() {
    return this.#now?.label ?? '';
  }

  async use(mode) {
    if (mode !== this.mode || (mode && !this.#now && !this.#opening)) {
      this.mode = mode;
      this.#restart();
    }
    await this.#opening;
  }

  /** מיקרופון אחר, לפי בחירה בהגדרות. */
  async choose(deviceId) {
    localStorage.setItem(DEVICE_KEY, deviceId);
    if (this.mode) this.#restart();
    await this.#opening;
  }

  /** מה קורה עכשיו עם ההקראה: off, quiet, reading או check. */
  tell(state) {
    if (this.#now?.mode === 'speech') this.#now.node.port.postMessage(state);
  }

  /** המיקרופון שנבחר בהגדרות. ריק כשלא נבחר, ואז זה המיקרופון הרגיל של המחשב. */
  get chosen() {
    return localStorage.getItem(DEVICE_KEY) ?? '';
  }

  /** ערוץ קול שמתחיל ממה שנאמר לפני כמה שניות, כדי שהמילים הראשונות לא יאבדו. */
  since(seconds) {
    if (this.#now?.mode !== 'speech') return null;
    this.#now.delay.delayTime.value = Math.min(seconds, MAX_DELAY);
    return this.#now.spoken;
  }

  #restart() {
    const opening = this.#open().finally(() => {
      if (this.#opening === opening) this.#opening = null;
    });
    this.#opening = opening;
  }

  async #open() {
    this.#attempt += 1;
    const mine = this.#attempt;
    clearTimeout(this.#timer);
    this.#now?.close();
    this.#now = null;
    this.problem = '';
    const { mode } = this;
    if (mode) {
      try {
        const opened = await open(mode, { onEvent: (event) => mine === this.#attempt && this.#receive(event), onLost: (reason) => mine === this.#attempt && this.#lost(reason) });
        if (mine !== this.#attempt) {
          opened.close(); // בזמן שהמיקרופון נפתח כבר ביקשו משהו אחר
          return;
        }
        this.#now = opened;
        this.#lastSound = performance.now();
      } catch (error) {
        if (mine !== this.#attempt) return;
        this.problem = explain(error);
      }
    }
    this.#handlers.onChange();
  }

  #lost(reason) {
    this.#attempt += 1;
    this.#now?.close();
    this.#now = null;
    this.problem = reason;
    this.#handlers.onChange();
    this.#timer = setTimeout(() => this.#restart(), REOPEN_MS);
  }

  #receive(event) {
    if (event.type === 'level' && this.mode === 'claps') this.#checkSilence(event.level);
    this.#handlers.onEvent(event);
  }

  /** מיקרופון עובד תמיד קולט קצת רעש. אפס מוחלט אומר שהוא מושתק. */
  #checkSilence(level) {
    const now = performance.now();
    if (level > 0) this.#lastSound = now;
    const problem = now - this.#lastSound > SILENT_MS ? 'המיקרופון מחובר, אבל לא מגיע ממנו שום קול. ייתכן שהוא מושתק במקש במקלדת או בהגדרות המחשב.' : '';
    if (problem === this.problem) return;
    this.problem = problem;
    this.#handlers.onChange();
  }
}
