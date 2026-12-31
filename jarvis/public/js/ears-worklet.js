/**
 * מנתח את הקול מהמיקרופון בזמן שהוא נשמע, בצד, בלי לעכב את המסך.
 * הקול עצמו לא נשמר ולא יוצא מכאן: יוצאים רק אירועים ("נשמעה מחיאה", "מישהו מדבר") ועוצמה.
 */
import { ClapDetector } from './clap.js';
import { SpeechModel } from './speech-model.js';
import { SpeechDetector } from './speech.js';

const LEVEL_MS = 50;

registerProcessor('ears', class extends AudioWorkletProcessor {
  #listen;
  #loudest = 0;
  #count = 0;

  /** עם model הוא שם לב לדיבור, ובלי model למחיאות כף. */
  constructor({ processorOptions: { model } }) {
    super();
    if (model) {
      const detector = new SpeechDetector({ model: new SpeechModel(model), onEvent: (event) => this.port.postMessage(event) });
      this.port.onmessage = ({ data }) => detector.enter(data);
      this.#listen = (samples) => detector.push(samples);
    } else {
      const detector = new ClapDetector(sampleRate);
      this.#listen = (samples) => {
        const claps = detector.push(samples);
        if (claps) this.port.postMessage({ type: 'claps', claps });
      };
    }
  }

  process([[samples]]) {
    if (!samples) return true; // המיקרופון עוד לא מחובר
    this.#listen(samples);
    for (const sample of samples) this.#loudest = Math.max(this.#loudest, Math.abs(sample));
    this.#count += samples.length;
    if (this.#count >= (sampleRate * LEVEL_MS) / 1_000) {
      this.port.postMessage({ type: 'level', level: this.#loudest });
      this.#loudest = 0;
      this.#count = 0;
    }
    return true;
  }
});
