/** ערוץ עדכונים חיים מהשרת למסך (Server-Sent Events). */
export class EventHub {
  #clients = new Set();
  #heartbeat;
  #latest = ''; // המסך האחרון שהתחבר
  /** המסך האחרון הודיע שהוא נסגר, ולא סתם התנתק. */
  left = false;

  constructor({ heartbeatMs = 25_000 } = {}) {
    this.#heartbeat = setInterval(() => {
      for (const { res } of this.#clients) res.write(': ping\n\n');
    }, heartbeatMs);
    this.#heartbeat.unref();
  }

  get clientCount() {
    return this.#clients.size;
  }

  /** האם המסך של התוכנה עצמה פתוח. */
  get ownOpen() {
    return [...this.#clients].some(({ own }) => own);
  }

  /**
   * @param screen מזהה המסך. מסך שהתחבר מחדש שולח את אותו מזהה.
   * @param own המסך של התוכנה עצמה. כשהוא פתוח, כל מסך אחר נסגר: רק אחד מקשיב למיקרופון ומקריא.
   */
  subscribe(res, { screen = '', own = false } = {}) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
    });
    res.write('retry: 3000\n\n');
    const client = { res, screen, own };
    const others = [...this.#clients].filter((other) => other.screen !== screen);
    if (!own && others.some((other) => other.own)) {
      this.#replace(client);
      return;
    }
    if (own) others.forEach((other) => this.#replace(other));
    this.#clients.add(client);
    this.#latest = screen;
    this.left = false;
    res.on('close', () => this.#clients.delete(client));
  }

  #replace(client) {
    this.#clients.delete(client);
    client.res.end('event: replaced\ndata: {}\n\n');
  }

  /** המסך הודיע שהוא נסגר. מסך שהוחלף כבר לא קובע. */
  goodbye(screen) {
    if (screen === this.#latest) this.left = true;
  }

  publish(type, data) {
    const message = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const { res } of this.#clients) res.write(message);
  }

  close() {
    clearInterval(this.#heartbeat);
    for (const { res } of this.#clients) res.end();
    this.#clients.clear();
  }
}
