/**
 * Silero VAD: רשת קטנה שיודעת להבדיל בין דיבור לכל קול אחר. היא רצה כאן, במחשב הזה, בלי ספרייה חיצונית.
 * המשקלים והמבנה מהפרויקט snakers4/silero-vad, ברישיון MIT (הרישיון נמצא ליד הקובץ, בתיקיית models).
 */
export const CHUNK = 512; // 32 אלפיות השנייה ב-16kHz
const CONTEXT = 64;
const FFT = 256;
const BINS = 129;
const SIZE = 128;

/** קורא קובץ safetensors: אורך הכותרת, כותרת JSON, ואז המספרים. */
function readTensors(buffer) {
  const length = Number(new DataView(buffer).getBigUint64(0, true));
  const header = JSON.parse(String.fromCharCode(...new Uint8Array(buffer, 8, length)));
  const data = buffer.slice(8 + length);
  return Object.fromEntries(Object.entries(header).filter(([name]) => name !== '__metadata__').map(([name, { data_offsets: [from, to] }]) => [name, new Float32Array(data, from, (to - from) / 4)]));
}

/** כפל של מטריצה בווקטור. ארבעה איברים בכל סיבוב, כי כאן עובר כמעט כל הזמן. */
function multiply(weights, input, output, bias = null) {
  const width = input.length;
  const even = width - (width % 4);
  for (let row = 0, at = 0; row < output.length; row += 1) {
    let sum = bias ? bias[row] : 0;
    let i = 0;
    for (; i < even; i += 4, at += 4) sum += weights[at] * input[i] + weights[at + 1] * input[i + 1] + weights[at + 2] * input[i + 2] + weights[at + 3] * input[i + 3];
    for (; i < width; i += 1, at += 1) sum += weights[at] * input[i];
    output[row] = sum;
  }
  return output;
}

const sigmoid = (x) => 1 / (1 + Math.exp(-x));

/** קונבולוציה ברוחב 3. frames היא רשימה של וקטורים, אחד לכל רגע. */
class Convolution {
  #weights; #bias; #step; #window; #frames;

  constructor(tensors, name, { from, step, count }) {
    this.#weights = tensors[`${name}.weight`];
    this.#bias = tensors[`${name}.bias`];
    this.#step = step;
    this.#window = new Float32Array(from * 3);
    this.#frames = Array.from({ length: count }, () => new Float32Array(this.#bias.length));
  }

  run(frames) {
    this.#frames.forEach((output, index) => {
      const middle = index * this.#step;
      for (let k = 0; k < 3; k += 1) {
        const frame = frames[middle + k - 1];
        for (let i = 0, at = k; at < this.#window.length; i += 1, at += 3) this.#window[at] = frame ? frame[i] : 0;
      }
      multiply(this.#weights, this.#window, output, this.#bias);
      for (let i = 0; i < output.length; i += 1) if (output[i] < 0) output[i] = 0;
    });
    return this.#frames;
  }
}

export class SpeechModel {
  #tensors;
  #layers;
  #input = new Float32Array(CONTEXT + CHUNK + CONTEXT);
  #waves = new Float32Array(BINS * 2);
  #spectrum = Array.from({ length: 4 }, () => new Float32Array(BINS));
  #hidden = new Float32Array(SIZE);
  #memory = new Float32Array(SIZE);
  #gates = new Float32Array(SIZE * 4);
  #feedback = new Float32Array(SIZE * 4);

  /** @param buffer התוכן של silero_vad_16k.safetensors */
  constructor(buffer) {
    this.#tensors = readTensors(buffer);
    this.#layers = [
      new Convolution(this.#tensors, 'conv1', { from: BINS, step: 1, count: 4 }),
      new Convolution(this.#tensors, 'conv2', { from: 128, step: 2, count: 2 }),
      new Convolution(this.#tensors, 'conv3', { from: 64, step: 2, count: 1 }),
      new Convolution(this.#tensors, 'conv4', { from: 64, step: 1, count: 1 }),
    ];
  }

  reset() {
    this.#input.fill(0);
    this.#hidden.fill(0);
    this.#memory.fill(0);
  }

  /**
   * @param samples CHUNK דגימות ב-16kHz, המשך ישיר של הקודמות
   * @returns הסיכוי שנשמע עכשיו דיבור, בין 0 ל-1
   */
  run(samples) {
    const input = this.#input;
    input.copyWithin(0, CHUNK, CHUNK + CONTEXT); // סוף הקטע הקודם
    input.set(samples, CONTEXT);
    const end = CONTEXT + CHUNK;
    for (let i = 0; i < CONTEXT; i += 1) input[end + i] = input[end - 2 - i]; // השלמה במראה
    this.#spectrum.forEach((frame, index) => {
      const at = index * (FFT / 2);
      multiply(this.#tensors['stft_conv.weight'], input.subarray(at, at + FFT), this.#waves);
      for (let i = 0; i < BINS; i += 1) frame[i] = Math.hypot(this.#waves[i], this.#waves[BINS + i]);
    });
    const [features] = this.#layers.reduce((frames, layer) => layer.run(frames), this.#spectrum);
    this.#remember(features);
    const { 'final_conv.weight': weights, 'final_conv.bias': [bias] } = this.#tensors;
    return sigmoid(this.#hidden.reduce((sum, value, i) => sum + Math.max(0, value) * weights[i], bias));
  }

  /** תא LSTM: זוכר מה נשמע עד עכשיו. */
  #remember(features) {
    const gates = multiply(this.#tensors['lstm_cell.weight_ih'], features, this.#gates, this.#tensors['lstm_cell.bias_ih']);
    const feedback = multiply(this.#tensors['lstm_cell.weight_hh'], this.#hidden, this.#feedback, this.#tensors['lstm_cell.bias_hh']);
    for (let i = 0; i < SIZE; i += 1) {
      const gate = (n) => gates[n * SIZE + i] + feedback[n * SIZE + i];
      this.#memory[i] = sigmoid(gate(1)) * this.#memory[i] + sigmoid(gate(0)) * Math.tanh(gate(2));
      this.#hidden[i] = sigmoid(gate(3)) * Math.tanh(this.#memory[i]);
    }
  }
}
