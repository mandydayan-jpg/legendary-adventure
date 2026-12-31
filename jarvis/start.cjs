'use strict';
/**
 * הפעלה בלחיצה כפולה, דרך start-windows.bat או start-mac.command:
 * בודק את הגרסה של Node, מוריד את הרכיבים בפעם הראשונה ואחרי עדכון, ומפעיל את המערכת.
 * ההודעות כאן באנגלית, כי חלון הפקודות של Windows מציג עברית הפוכה.
 */
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const NEEDS_NODE = 20; // קוד יציאה שקובץ ההפעלה מכיר: פותחים את ההסבר על התקנת Node
const LOCK = path.join(__dirname, 'package-lock.json');
const INSTALLED = path.join(__dirname, 'node_modules', '.installed-lock.json');

const read = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null);

function installComponents() {
  if (read(INSTALLED) === read(LOCK)) return true;
  console.log('\n  Downloading the components. This happens only once and can take a few minutes...\n');
  const result = spawnSync('npm ci --omit=dev --no-audit --no-fund', { cwd: __dirname, shell: true, stdio: 'inherit' });
  if (result.status !== 0) return false;
  fs.copyFileSync(LOCK, INSTALLED);
  return true;
}

const version = process.versions.node.split('.').map(Number);
if (version[0] < 20 || (version[0] === 20 && version[1] < 19)) {
  console.error(`\n  Jarvis needs a newer version of Node.js. This computer has ${process.versions.node}.`);
  process.exitCode = NEEDS_NODE;
} else if (!installComponents()) {
  console.error('\n  The components could not be downloaded. Check the internet connection and start again.\n');
  process.exitCode = 1;
} else {
  process.argv.push('--open');
  import('./server/index.js').catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
