import { startServer } from './app.js';
import { createPlatform } from './actions/platform.js';
import { createBrain } from './brain/brain.js';
import { dataDirectory } from './store.js';

const FIRST_PORT = 4777;
const LAST_PORT = 4786;

const shouldOpen = process.argv.includes('--open');
const requested = Number(process.env.JARVIS_PORT) || FIRST_PORT;
const platform = createPlatform();

async function isAlreadyRunning(port) {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/ping`, { signal: AbortSignal.timeout(2_000) });
    return (await response.json()).app === 'jarvis';
  } catch {
    return false;
  }
}

async function open(url) {
  if (!shouldOpen) return;
  await platform.openUrl(url).catch(() => console.log(`Open this address in the browser: ${url}`));
}

async function main() {
  for (let port = requested; port <= Math.max(requested, LAST_PORT); port += 1) {
    try {
      const jarvis = await startServer({ port, dataDir: dataDirectory(), platform, createBrain });
      console.log(`\n  Jarvis is running: ${jarvis.url}\n  Keep this window open. To stop, close it or press Ctrl+C.\n`);
      const stop = () => jarvis.close().finally(() => process.exit(0));
      process.once('SIGINT', stop);
      process.once('SIGTERM', stop);
      await open(jarvis.url);
      return;
    } catch (error) {
      if (error.code !== 'EADDRINUSE') throw error;
      if (await isAlreadyRunning(port)) {
        const url = `http://localhost:${port}`;
        console.log(`Jarvis is already running: ${url}`);
        await open(url);
        return;
      }
    }
  }
  throw new Error(`Ports ${requested}-${LAST_PORT} are all in use`);
}

main().catch((error) => {
  console.error(`Jarvis could not start: ${error.message}`);
  process.exitCode = 1;
});
