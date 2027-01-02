'use strict';
/**
 * הפעלה בלחיצה כפולה, דרך start-windows.bat או start-mac.command:
 * בודק את הגרסה של Node, מוריד את הרכיבים בפעם הראשונה ואחרי עדכון, ופותח את ג׳רוויס בחלון משלו.
 * כשהחלון עלה, ההפעלה מסתיימת וחלון הפקודות נסגר. ג׳רוויס ממשיך לפעול עד שסוגרים את החלון שלו.
 * ההודעות כאן באנגלית, כי חלון הפקודות של Windows מציג עברית הפוכה.
 */
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const NEEDS_NODE = 20; // קוד יציאה שקובץ ההפעלה מכיר: פותחים את ההסבר על התקנת Node
const LOCK = path.join(__dirname, 'package-lock.json');
const INSTALLED = path.join(__dirname, 'node_modules', '.installed-lock.json');
const MAX_LOG = 1000000;

// min: הופעל מהסמל, בחלון קטן שלא רואים. close: לבקש מג׳רוויס שפועל עכשיו להיסגר, לפני עדכון.
const mode = process.argv[2];

const read = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null);

function installComponents() {
  if (read(INSTALLED) === read(LOCK)) return true;
  if (mode === 'min') return false; // ההורדה לוקחת זמן, ולכן קובץ ההפעלה חוזר עליה בחלון פתוח
  console.log('\n  Downloading the components. This happens only once and can take a few minutes...\n');
  const result = spawnSync('npm ci --omit=dev --no-audit --no-fund', { cwd: __dirname, shell: true, stdio: 'inherit' });
  if (result.status !== 0) return false;
  fs.copyFileSync(LOCK, INSTALLED);
  return true;
}

/** מפעיל את השרת בלי חלון שחור, ומחכה עד שהמסך עולה. מחזיר את הסיבה אם זה לא הצליח. */
async function open() {
  const { dataDirectory, ensurePrivateDirectory } = await import('./server/store.js');
  const file = path.join(ensurePrivateDirectory(dataDirectory()), 'jarvis.log');
  const log = fs.openSync(file, fs.existsSync(file) && fs.statSync(file).size > MAX_LOG ? 'w' : 'a', 0o600);
  const child = spawn(process.execPath, [path.join(__dirname, 'server', 'index.js'), '--program'], {
    cwd: __dirname,
    detached: true,
    windowsHide: true,
    stdio: ['ignore', log, log, 'ipc'],
  });
  const problem = await new Promise((resolve) => {
    child.on('message', ({ type, url, reason }) => {
      if (url) console.log(`  Jarvis is running: ${url}`);
      if (type === 'opened') resolve(null);
      if (type === 'failed') resolve(reason);
    });
    child.on('error', (error) => resolve(error.message));
    child.on('exit', (code) => resolve(`It stopped with code ${code}. The details are in this file:\n  ${file}`));
  });
  if (child.connected) child.disconnect();
  child.unref();
  return problem;
}

/** שהסמל לא יפתח חלון שחור בפעם הבאה. זה רק עניין של מראה, ולכן תקלה כאן לא עוצרת כלום. */
async function tidyIcons() {
  if (process.platform !== 'win32' || mode === 'min') return;
  const { minimizeIcons } = await import('./server/actions/platform.js');
  await minimizeIcons().catch((error) => console.log(`  The icon was not changed: ${error.message}`));
}

async function main() {
  const version = process.versions.node.split('.').map(Number);
  if (version[0] < 20 || (version[0] === 20 && version[1] < 19)) {
    console.error(`\n  Jarvis needs a newer version of Node.js. This computer has ${process.versions.node}.`);
    return NEEDS_NODE;
  }
  if (mode === 'close') {
    const { closeRunning } = await import('./server/running.js');
    await closeRunning();
    return 0;
  }
  if (!installComponents()) {
    if (mode !== 'min') console.error('\n  The components could not be downloaded. Check the internet connection and start again.\n');
    return 1;
  }
  console.log('\n  Opening Jarvis...');
  const [problem] = await Promise.all([open(), tidyIcons()]);
  if (problem) console.error(`\n  Jarvis could not start: ${problem}`);
  return problem ? 1 : 0;
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (error) => {
    console.error(error);
    process.exitCode = 1;
  },
);
