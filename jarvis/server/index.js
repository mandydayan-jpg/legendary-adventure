import { startServer } from './app.js';
import { createPlatform } from './actions/platform.js';
import { createBrain } from './brain/brain.js';
import { Program } from './program.js';
import { askRunning, ping, ports } from './running.js';
import { dataDirectory } from './store.js';

// --program: החלון של התוכנה. כך מפעיל אותה start.cjs. --open: בדפדפן הרגיל, והחלון השחור נשאר פתוח.
const asProgram = process.argv.includes('--program');
const shouldOpen = asProgram || process.argv.includes('--open');
const CLOSING_MS = 500;
const CLOSING_TRIES = 20;

const platform = createPlatform();
const dataDir = dataDirectory();

/** מעדכן את מי שהפעיל את התוכנה, כל עוד הוא מחכה. */
const report = (type, detail = {}) => process.connected && process.send({ type, ...detail });

async function openInBrowser(url) {
  if (!shouldOpen) return;
  await platform.openUrl(url).catch(() => console.log(`Open this address in the browser: ${url}`));
}

async function start(port) {
  let stop = null;
  const program = asProgram ? new Program({ platform, dataDir, report, end: (code) => stop(code) }) : null;
  const jarvis = await startServer({ port, dataDir, platform: program?.platform ?? platform, createBrain, program });
  stop = (code = 0) => jarvis.close().finally(() => process.exit(code));
  const quit = () => (program ? program.end() : stop());
  process.once('SIGINT', quit);
  process.once('SIGTERM', quit);
  console.log(`\n  Jarvis is running: ${jarvis.url}${asProgram ? '' : '\n  Keep this window open. To stop, close it or press Ctrl+C.'}\n`);
  report('running', { url: jarvis.url });
  await (program ? program.open() : openInBrowser(jarvis.url));
}

/** ג׳רוויס כבר פועל. התוכנה מעלה את החלון שלה, וכל גרסה אחרת נפתחת בדפדפן. */
async function show(url, { program }) {
  if (asProgram && program) await askRunning(url, 'show');
  else await openInBrowser(url);
  console.log(`Jarvis is already running: ${url}`);
  report('opened', { url });
  if (process.connected) process.disconnect();
}

/** @returns false כשתוכנה אחרת משתמשת בפורט הזה */
async function startOrShow(port) {
  for (let tries = 1; ; tries += 1) {
    try {
      await start(port);
      return true;
    } catch (error) {
      if (error.code !== 'EADDRINUSE') throw error;
    }
    const running = await ping(port);
    if (!running) return false;
    try {
      await show(`http://127.0.0.1:${port}`, running);
      return true;
    } catch (error) {
      // החלון נסגר ממש עכשיו. מחכים שהפורט יתפנה, ומפעילים מחדש.
      if (tries === CLOSING_TRIES) throw error;
      await new Promise((resolve) => setTimeout(resolve, CLOSING_MS));
    }
  }
}

async function main() {
  const all = ports();
  for (const port of all) if (await startOrShow(port)) return;
  throw new Error(`Ports ${all[0]}-${all.at(-1)} are all in use`);
}

main().catch((error) => {
  console.error(`Jarvis could not start: ${error.message}`);
  report('failed', { reason: error.message });
  process.exitCode = 1;
  if (process.connected) process.disconnect();
});
