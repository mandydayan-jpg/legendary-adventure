/** מסנן תדרים מסדר שני. */
export class Filter {
  #b0; #b1; #a1; #a2;
  #z1 = 0;
  #z2 = 0;

  constructor(type, frequency, rate) {
    const w = (2 * Math.PI * Math.min(frequency, rate * 0.45)) / rate;
    const cos = Math.cos(w);
    const alpha = Math.sin(w) / Math.SQRT2;
    const gain = (type === 'above' ? 1 + cos : 1 - cos) / 2 / (1 + alpha);
    this.#b0 = gain;
    this.#b1 = type === 'above' ? -2 * gain : 2 * gain;
    this.#a1 = (-2 * cos) / (1 + alpha);
    this.#a2 = (1 - alpha) / (1 + alpha);
  }

  run(x) {
    const y = this.#b0 * x + this.#z1;
    this.#z1 = this.#b1 * x - this.#a1 * y + this.#z2;
    this.#z2 = this.#b0 * x - this.#a2 * y;
    return y;
  }
}
