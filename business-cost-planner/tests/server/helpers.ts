import { createServer, request as httpRequest, type IncomingHttpHeaders, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach } from 'vitest';
import { createApp, type AppOptions } from '../../server/app.ts';

const open = new Set<Server>();
afterEach(async () => {
  await Promise.all(
    [...open].map(
      (server) =>
        new Promise((resolve) => {
          server.close(resolve);
          server.closeAllConnections();
        }),
    ),
  );
  open.clear();
});

/** Starts a server on a free port; it closes when the test ends. */
export async function listen(listener: RequestListener): Promise<number> {
  const server = createServer(listener);
  open.add(server);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  return (server.address() as AddressInfo).port;
}

export interface Answer {
  readonly status: number;
  readonly headers: IncomingHttpHeaders;
  readonly body: Buffer;
  readonly text: string;
  readonly json: unknown;
}

/** Sends the path exactly as given, unlike fetch, which tidies it first. */
export function call(port: number, path: string, { method = 'GET', headers = {} }: { method?: string; headers?: Record<string, string> } = {}): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const outgoing = httpRequest({ host: '127.0.0.1', port, path, method, headers: { host: 'localhost', ...headers } }, (response) => {
      const chunks: Buffer[] = [];
      response.on('data', (chunk: Buffer) => chunks.push(chunk));
      response.on('end', () => {
        const body = Buffer.concat(chunks);
        const text = body.toString('utf8');
        resolve({
          status: response.statusCode ?? 0,
          headers: response.headers,
          body,
          text,
          get json() {
            return JSON.parse(text) as unknown;
          },
        });
      });
    });
    outgoing.on('error', reject);
    outgoing.end();
  });
}

export const POLICY = "default-src 'none'; script-src 'sha256-abc'";
export const PAGE = `<!DOCTYPE html><html><head><meta http-equiv="Content-Security-Policy" content="${POLICY}"><meta name="app-config" content=""></head><body>שלום</body></html>`;

export async function startApp(options: Partial<AppOptions> = {}): Promise<number> {
  return listen(
    createApp({ html: PAGE, allowedHosts: ['localhost'], trustedProxies: 0, geocoder: null, tiles: null, credits: [], ...options }),
  );
}
