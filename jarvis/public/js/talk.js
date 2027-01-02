/**
 * לדבר עם המערכת בלי ללחוץ: מחיאות כף מעירות אותה, ודיבור עוצר את ההקראה והופך לבקשה.
 * המחיאות, והרגע שבו מישהו מתחיל לדבר, מזוהים במחשב הזה. רק את המילים מזהה שירות הדיבור של הדפדפן.
 */
import { Ears, micPermission } from './ears.js';
import { Listener, Narrator, canListen } from './voice.js';

const CONSENT_KEY = 'jarvis-speech-consent';
const FOLLOW_MS = 8_000; // אחרי תשובה אפשר להמשיך לדבר בלי לומר את השם
const STARTUP_MS = 300; // עד שזיהוי הדיבור מתחיל לקבל קול
const PATIENCE_MS = 12_000;
const HOPELESS = new Set(['language-not-supported', 'service-not-allowed']);

// השם כמו שזיהוי הדיבור כותב אותו, בתחילת המשפט או בסופו.
const JARVIS = '(?:[גצ][׳\'’]?א?ר(?:וו?|ב)י[סז]|jarvis)';
const NAME_FIRST = new RegExp(`^(?:(?:היי|הי|הלו|אוקיי|hey|hi)[\\s,]+)?${JARVIS}(?=[\\s,:.!?]|$)[\\s,:.!?]*`, 'i');
// "תסגור את ג׳רוויס": השם הוא חלק מהבקשה, ולא פנייה.
const NAME_LAST = new RegExp(`( את)?[\\s,]+${JARVIS}[\\s.!?]*$`, 'i');
const WAKE_PHRASE = /daddy.?s home|wake up|התעורר|תתעורר|קום/i;

/** מפריד בין השם לבין הבקשה עצמה. */
export function readName(text) {
  const request = text.replace(NAME_FIRST, '').replace(NAME_LAST, (all, object) => (object ? all : '')).trim();
  return { named: NAME_FIRST.test(text) || NAME_LAST.test(text), request };
}

/**
 * @param getVoice הגדרות הקול
 * @param getStage standby, waking או active
 * @param isAway האם החלון של התוכנה ממוזער
 * @param on מה קורה במסך: called, clap, interrupt, listening, interim, request, silence, consent, problem, level, change
 */
export function createTalk({ getVoice, getStage, isAway = () => false, on }) {
  const ears = new Ears({ onEvent, onChange: on.change });
  const narrator = new Narrator(getVoice, {
    on: () => ears.on && ears.mode === 'speech',
    tell(state) {
      if (ears.mode === 'claps') update(); // ההקראה התחילה כשהחלון ממוזער
      ears.tell(state);
    },
  });
  const listener = new Listener({ onState, onInterim, onFinal: hear, onError });
  let permission = null; // עוד לא נבדקה
  let deaf = !canListen;
  let expecting = false; // המשפט הבא הוא בקשה, גם בלי השם
  let spoke = false; // נשמע דיבור, גם אם לא חזרו ממנו מילים
  let quietly = false; // אולי מישהו דיבר אחרי תשובה. עד שנשמעות מילים המסך לא משתנה.
  let patience = 0;
  let followUntil = 0;
  let followTimer = 0;
  let asked = false;

  const agreed = () => localStorage.getItem(CONSENT_KEY) === 'yes';
  /** במסך ההמתנה, וגם כשהחלון ממוזער ולא קורה בו כלום, מחכים למחיאות כף. */
  const resting = () => getStage() === 'standby' || (isAway() && !narrator.speaking && !expecting && !followUntil);
  const wanted = () => (resting() ? getVoice().clapWake && 'claps' : getVoice().bargeIn && 'speech') || null;
  /** משהו נגמר. אם החלון ממוזער, חוזרים לחכות למחיאות. */
  const settle = () => isAway() && update();

  function onEvent(event) {
    if (event.type === 'level') on.level(event.level);
    else if (event.type === 'claps') (event.claps === 2 ? on.called : on.clap)();
    else if (event.type === 'speech') someoneSpeaks(event.ago);
    else narrator.heard(event);
  }

  /** מישהו התחיל לדבר בזמן ההקראה, או מיד אחרי תשובה. */
  function someoneSpeaks(ago) {
    const reading = narrator.speaking;
    if (expecting) spoke = true;
    if (expecting || (!reading && !followUntil)) return;
    follow(0);
    const began = performance.now() - ago;
    if (reading) on.interrupt();
    if (deaf) return;
    if (agreed()) {
      expect({ quiet: !reading, track: () => ears.since((performance.now() - began + STARTUP_MS) / 1_000) });
      spoke = true;
    } else if (!asked) askConsent(expect);
  }

  function askConsent(run) {
    asked = true;
    on.consent(() => {
      localStorage.setItem(CONSENT_KEY, 'yes');
      run();
    });
  }

  /** track נותן קול שמתחיל קצת לפני עכשיו, כדי שהמילים הראשונות לא יאבדו. */
  function expect({ quiet = false, track = null } = {}) {
    expecting = true;
    quietly = quiet;
    spoke = false;
    ears.tell('quiet');
    if (!quiet) on.listening();
    if (!listener.running) listener.start({ continuous: getVoice().alwaysListen, track });
    wait();
  }

  function wait() {
    clearTimeout(patience);
    patience = setTimeout(giveUp, PATIENCE_MS);
  }

  function giveUp() {
    if (!expecting) return;
    expecting = false;
    if (!getVoice().alwaysListen) listener.stop();
    if (!quietly) on.silence({ spoke });
    settle();
  }

  function onState(active) {
    if (!active && !listener.wanted) giveUp();
    on.change();
  }

  function onError(message, code) {
    if (HOPELESS.has(code)) deaf = true;
    on.problem(message, { noWords: deaf || code === 'network' });
  }

  /** בהאזנה קבועה מגיבים רק למשפט שפונה למערכת בשם, או שבא מיד אחרי תשובה. */
  const forUs = (text) => getStage() === 'active' && (expecting || followUntil > 0 || readName(text).named);

  function onInterim(text) {
    if (!forUs(text)) return;
    quietly = false;
    wait();
    on.interim(text);
  }

  function hear(text) {
    const { named, request } = readName(text);
    if (getStage() === 'standby') {
      if (named || WAKE_PHRASE.test(text)) on.called();
    } else if (forUs(text)) {
      if (request) {
        expecting = false;
        on.request(request);
      } else {
        on.called();
        expect(); // רק השם: מחכים לבקשה עצמה
      }
    }
  }

  function follow(ms) {
    clearTimeout(followTimer);
    if (!ms && !followUntil) return;
    followUntil = ms && performance.now() + ms;
    if (ms) followTimer = setTimeout(() => follow(0), ms);
    else ears.tell('off');
    on.change();
    settle();
  }

  /** מתאים את המיקרופון למסך ולהגדרות. בלי הרשאה קיימת לא קורה כלום, והדפדפן לא שואל. */
  async function update() {
    permission = await micPermission();
    if (permission === 'granted' || ears.on || !wanted()) await ears.use(wanted());
    if (getVoice().alwaysListen) keepListening();
    else if (!expecting) listener.stop();
    on.change();
  }

  function keepListening() {
    if (getVoice()?.alwaysListen && !narrator.speaking && !listener.wanted) listener.start({ continuous: true });
  }

  // מי שאישר או חסם את המיקרופון בהגדרות של הדפדפן לא צריך לטעון את המסך מחדש.
  navigator.permissions?.query({ name: 'microphone' }).then((status) => status.addEventListener('change', () => getVoice() && update()), () => {});

  return {
    narrator,
    mic: ears,
    update,

    /** מבקש הרשאה למיקרופון. ההסבר על שירות הדיבור מופיע על המסך ליד הכפתור הזה. */
    async allow() {
      localStorage.setItem(CONSENT_KEY, 'yes');
      await ears.use(wanted() ?? 'speech');
      await update();
      if (permission === 'denied') on.problem('המיקרופון לא אושר, ולכן מחיאות כף ודיבור לא יעבדו.');
    },

    /** ההקראה מתחילה. זיהוי הדיבור נסגר, כדי שהמערכת לא תשמע את עצמה. */
    quiet() {
      expecting = false;
      listener.stop();
      follow(0);
    },

    /** ההקראה נגמרה או נעצרה. followUp: אפשר להמשיך לדבר בלי לומר את השם. */
    resume({ followUp = false } = {}) {
      if (followUp && !deaf && agreed() && ears.on && ears.mode === 'speech') follow(FOLLOW_MS);
      else ears.tell('off');
      keepListening();
      settle();
    },

    /** כפתור הדיבור. */
    toggle() {
      if (expecting) {
        quietly = true;
        giveUp();
        on.silence({ cancelled: true });
        return;
      }
      if (!canListen) {
        on.problem('הדפדפן הזה לא תומך בזיהוי דיבור. כדאי לנסות ב-Chrome או ב-Edge.');
        return;
      }
      const start = () => {
        on.interrupt();
        // מיקרופון שנבחר בהגדרות משמש גם כאן. אחרת מקשיבים למיקרופון הרגיל.
        expect({ track: ears.chosen ? () => ears.since(0) : null });
      };
      if (agreed()) start();
      else askConsent(start);
    },

    /** granted, denied או prompt. null עד שנבדקה. */
    get permission() {
      return permission;
    },
    get listening() {
      return listener.active;
    },
    /** מישהו מדבר עכשיו, ולכן לא מתחילים להקריא. */
    get busy() {
      return expecting && !quietly;
    },
    /** אפשר לדבר עכשיו בלי לומר את השם. */
    get following() {
      return followUntil > 0;
    },
  };
}
