/** קולות, הקראה וזיהוי דיבור לבדיקות של המסך. */
import { clap, scene, voice, wav } from '../sounds.js';

const RATE = 48_000;
export const claps = (times) => times.map((at) => ({ at, wave: clap() }));
export const says = (at) => ({ at, wave: voice({ seconds: 1.6, pitch: 190, rate: RATE, volume: 0.4 }) });
export const recording = (sounds, seconds = 20) => wav(scene(sounds, { seconds, rate: RATE }), RATE);
export const mood = (page, value) => page.waitForSelector(`body[data-mood="${value}"]`);

/** הקראה וזיהוי דיבור שהבדיקה שולטת בהם. את הקול עצמו מנתח הקוד האמיתי. */
export function fakeSpeech() {
  localStorage.setItem('jarvis-speech-consent', 'yes');
  const voiceOver = { spoken: [], now: null, pending: false, getVoices: () => [{ name: 'Test', lang: 'he-IL', localService: true }] };
  Object.assign(voiceOver, {
    speak(utterance) {
      this.spoken.push(utterance.text);
      this.now = utterance;
    },
    cancel() {
      this.now = null;
    },
    finish() {
      const utterance = this.now;
      this.now = null;
      utterance?.onend();
    },
  });
  Object.defineProperty(voiceOver, 'speaking', { get: () => voiceOver.now !== null });
  Object.defineProperty(window, 'speechSynthesis', { value: voiceOver });
  window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
  window.sessions = [];
  window.SpeechRecognition = class {
    loudness = [];

    constructor() {
      window.sessions.push(this);
    }

    /** מודד מה נשמע בערוץ שהועבר לזיהוי, מהרגע שהוא נפתח. */
    start(track) {
      this.track = track ?? null;
      setTimeout(() => this.onstart());
      if (!track) return;
      const context = new AudioContext();
      const meter = context.createAnalyser();
      context.createMediaStreamSource(new MediaStream([track])).connect(meter);
      const samples = new Float32Array(meter.fftSize);
      this.timer = setInterval(() => {
        meter.getFloatTimeDomainData(samples);
        this.loudness.push(Math.max(...samples.map(Math.abs)));
      }, 40);
    }

    abort() {
      clearInterval(this.timer);
      setTimeout(() => this.onend());
    }

    hear(transcript) {
      clearInterval(this.timer);
      this.onresult({ resultIndex: 0, results: [Object.assign([{ transcript }], { isFinal: true })] });
      this.onend();
    }

    silence() {
      clearInterval(this.timer);
      this.onerror({ error: 'no-speech' });
      this.onend();
    }
  };
}
