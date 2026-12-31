/** ערוץ עדכונים חיים מהשרת למסך (Server-Sent Events). */
export class EventHub {
  #clients = new Set();
  #heartbeat;

  constructor({ heartbeatMs = 25_000 } = {}) {
    this.#heartbeat = setInterval(() => {
      for (const res of this.#clients) res.write(': ping\n\n');
    }, heartbeatMs);
    this.#heartbeat.unref();
  }

  get clientCount() {
    return this.#clients.size;
  }

  subscribe(res) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
    });
    res.write('retry: 3000\n\n');
    this.#clients.add(res);
    res.on('close', () => this.#clients.delete(res));
  }

  publish(type, data) {
    const message = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of this.#clients) res.write(message);
  }

  close() {
    clearInterval(this.#heartbeat);
    for (const res of this.#clients) res.end();
    this.#clients.clear();
  }
}
