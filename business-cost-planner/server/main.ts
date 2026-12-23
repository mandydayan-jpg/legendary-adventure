import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createApp } from './app.ts';
import { readConfig } from './config.ts';
import { createGeocoder } from './geocoder.ts';
import { createTileSource } from './tiles.ts';

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

function readPage(): string {
  try {
    return readFileSync(new URL('../dist/index.html', import.meta.url), 'utf8');
  } catch {
    return fail('dist/index.html is missing. Run: npm run build');
  }
}

const result = readConfig(process.env);
if (!result.ok) fail(`The configuration is not valid:\n${result.problems.map((line) => `  ${line}`).join('\n')}`);
const { config } = result;

const app = createApp({
  html: readPage(),
  allowedHosts: config.allowedHosts,
  trustedProxies: config.trustedProxies,
  geocoder: config.geocoder && createGeocoder(config.geocoder),
  tiles: config.tiles && createTileSource(config.tiles),
  credits: config.credits,
  onProblem: (code) => {
    console.warn(`${new Date().toISOString()} ${code}`);
  },
});

const server = createServer({ maxHeaderSize: 8192, headersTimeout: 10_000, requestTimeout: 15_000, keepAliveTimeout: 5000 }, app);
server.on('error', (error) => {
  fail(`The server cannot listen on ${config.host}:${String(config.port)} (${error.message})`);
});
server.listen(config.port, config.host, () => {
  const services = [config.geocoder && `address search by ${config.geocoder.provider}`, config.tiles && 'street map'].filter((name) => name !== null);
  console.log(`http://${config.host}:${String(config.port)}  ${services.length > 0 ? services.join(', ') : 'without address search or street map'}`);
});
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    server.close(() => {
      process.exit(0);
    });
    server.closeIdleConnections();
  });
}
