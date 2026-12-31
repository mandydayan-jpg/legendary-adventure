/** קולות לבדיקות, שנוצרים בחישוב: מחיאות כף, דיבור, הקלדה ורעש. כך לא צריך הקלטות של אנשים. */

/** מספרים אקראיים שחוזרים על עצמם בכל הרצה. */
export function randomFrom(seed) {
  let state = seed;
  return () => {
    state = (state * 16_807) % 2_147_483_647;
    return (state / 2_147_483_647) * 2 - 1;
  };
}

/** תהודה אחת של חלל הפה. */
function resonance(frequency, width, rate) {
  const r = Math.exp((-Math.PI * width) / rate);
  const a = 2 * r * Math.cos((2 * Math.PI * frequency) / rate);
  const gain = 1 - a + r * r;
  let [first, second] = [0, 0];
  return (value) => {
    [first, second] = [gain * value + a * first - r * r * second, first];
    return first;
  };
}

// שלוש התהודות של א, אה, אי, או, אוּ.
const VOWELS = [[730, 1_090, 2_440], [530, 1_840, 2_480], [300, 2_250, 2_950], [570, 900, 2_410], [320, 870, 2_240]];

/** דיבור: מילים של הברות, כל אחת עם עיצור ותנועה, ומנגינה. pitch הוא גובה הקול: בערך 120 לגבר ו-210 לאישה. */
export function voice({ seconds, pitch = 130, volume = 0.3, rate = 16_000, seed = 3 }) {
  const random = randomFrom(seed);
  const samples = new Float32Array(Math.round(seconds * rate));
  let phase = 0;
  let at = 0;
  while (at < samples.length) {
    const syllables = 2 + Math.floor((random() + 1) * 1.499);
    for (let n = 0; n < syllables; n += 1) {
      const vowel = VOWELS[Math.floor((random() + 1) * 2.499)];
      const filters = vowel.map((frequency, i) => resonance(frequency, 60 + 40 * i, rate));
      const length = Math.round((0.17 + 0.05 * random()) * rate);
      const breath = Math.round(0.045 * rate);
      const power = 0.8 + 0.2 * random();
      const tone = pitch * (1.12 - (0.24 * n) / syllables + 0.05 * random());
      for (let i = 0; i < length && at < samples.length; i += 1, at += 1) {
        phase = (phase + (tone * (1 - (0.06 * i) / length)) / rate) % 1;
        const buzz = phase < 0.4 ? Math.sin((Math.PI * phase) / 0.4) ** 2 - 0.4 : -0.2;
        const loud = i < breath ? 0 : power * Math.min(1, (i - breath) / (0.02 * rate), (length - i) / (0.03 * rate));
        const throat = buzz * loud + (i < breath ? 0.05 * random() : 0.004 * random());
        samples[at] = filters.reduce((sum, filter, k) => sum + filter(throat) * [1, 0.7, 0.35][k], 0);
      }
    }
    at += Math.round((0.1 + 0.04 * random()) * rate); // רווח בין מילים
  }
  return scale(samples, volume);
}

/** מחיאה: פרץ רעש קצר סביב 1.5kHz, עם הד חלש של חדר. */
export function clap({ volume = 0.5, rate = 48_000, seed = 5 } = {}) {
  const random = randomFrom(seed);
  return Float32Array.from({ length: rate / 2 }, (_, i) => {
    const time = i / rate;
    return volume * (Math.exp(-time / 0.006) * (0.6 * random() + 0.6 * Math.sin(2 * Math.PI * 1_500 * time)) + 0.1 * Math.exp(-time / 0.12) * random());
  });
}

const loudest = (samples) => samples.reduce((max, value) => Math.max(max, Math.abs(value)), 0);
export const scale = (samples, volume) => {
  const factor = volume / loudest(samples);
  return samples.map((value) => value * factor);
};

/** סצנה: רעש רקע חלש, ומעליו קולות שמתחילים בזמנים נתונים (בשניות). */
export function scene(sounds, { seconds, rate, noise = 0.001, seed = 7 }) {
  const random = randomFrom(seed);
  const samples = Float32Array.from({ length: Math.round(seconds * rate) }, () => random() * noise);
  for (const { at, wave } of sounds) {
    const start = Math.round(at * rate);
    for (let i = 0; i < wave.length && start + i < samples.length; i += 1) samples[start + i] += wave[i];
  }
  return samples.map((value) => Math.max(-1, Math.min(1, value)));
}

/** קובץ WAV, כמו שהדפדפן של הבדיקות מקבל במקום מיקרופון. */
export function wav(samples, rate) {
  const file = Buffer.alloc(44 + samples.length * 2);
  file.write('RIFF', 0);
  file.writeUInt32LE(36 + samples.length * 2, 4);
  file.write('WAVEfmt ', 8);
  file.writeUInt32LE(16, 16);
  file.writeUInt16LE(1, 20);
  file.writeUInt16LE(1, 22);
  file.writeUInt32LE(rate, 24);
  file.writeUInt32LE(rate * 2, 28);
  file.writeUInt16LE(2, 32);
  file.writeUInt16LE(16, 34);
  file.write('data', 36);
  file.writeUInt32LE(samples.length * 2, 40);
  samples.forEach((value, i) => file.writeInt16LE(Math.round(value * 32_767), 44 + i * 2));
  return file;
}
