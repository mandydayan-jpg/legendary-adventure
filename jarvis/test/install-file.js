/**
 * מתקין מקובץ ההתקנה, כמו במחשב חדש שאין בו Node, ובודק שהחלון של התוכנה עולה: מההתקנה, אחרי עדכון, ומהסמל בשולחן העבודה.
 * קובץ ההתקנה מוריד את הגרסה שכבר נמצאת ב-GitHub, ולכן הבדיקה רצה שם על Windows ועל Mac אחרי כל push.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { askRunning } from '../server/running.js';
import { OFFLINE, URL_OPEN, checkOpen, isWindows, readLog, root, run, waitUntil } from './start-and-stop.js';

assert.ok(process.env.CI, 'הבדיקה מחליפה את הסמל של Jarvis בשולחן העבודה, ולכן היא רצה רק ב-GitHub Actions');

const base = mkdtempSync(path.join(realpathSync.native(tmpdir()), 'jarvis-install-'));
const named = path.join(base, 'דנה (בדיקה)'); // שם משתמש עם עברית, רווח וסוגריים
// ב-Mac אין שמות כאלה, והדפדפן עולה רק עם תיקיית המשתמש האמיתית: לפיה המערכת מוצאת את מחזיק המפתחות שלו.
const user = isWindows ? named : homedir();
const downloads = path.join(named, 'Downloads');
const startMenu = path.join(user, 'AppData', 'Roaming', 'Microsoft', 'Windows', 'Start Menu', 'Programs');
for (const dir of [downloads, path.join(user, 'Desktop'), ...(isWindows ? [startMenu] : [])]) mkdirSync(dir, { recursive: true });

const target = isWindows ? path.join(user, 'AppData', 'Local', 'Jarvis') : path.join(user, 'Applications', 'Jarvis');
const system = process.env.SystemRoot;
// סביבה של מחשב בלי Node: רק התיקיות של מערכת ההפעלה.
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(path|programfiles)$/i.test(name)));
Object.assign(env, { NODE_OPTIONS: OFFLINE }, isWindows
  ? { PATH: `${system}\\System32;${system}`, USERPROFILE: user, LOCALAPPDATA: path.dirname(target), APPDATA: path.join(user, 'AppData', 'Roaming') }
  : { PATH: '/usr/bin:/bin:/usr/sbin:/sbin' });

const file = isWindows ? 'Jarvis-Install.bat' : 'mac.sh';
copyFileSync(path.join(root, 'install', file), path.join(downloads, file));
const install = isWindows ? ['cmd.exe', ['/d', '/c', file]] : ['/bin/bash', ['-c', `cat ${file} | /bin/bash`]];
const options = { cwd: downloads, env };
const engine = path.join(target, 'node', ...(isWindows ? ['node.exe'] : ['bin', 'node']));

// בלי אינטרנט: הודעה ברורה, ושום דבר לא מותקן.
const noInternet = spawnSync(install[0], install[1], { ...options, env: { ...env, https_proxy: 'http://127.0.0.1:9' }, input: '', encoding: 'utf8' });
assert.equal(noInternet.status, 1, noInternet.stdout + noInternet.stderr);
assert.match(noInternet.stdout, /The download did not work/);
assert.ok(!existsSync(path.join(target, 'app')));

// גרסה קודמת, שלא יודעת להיסגר לבד, פתוחה: ההתקנה מבקשת לסגור אותה, ולא נוגעת בכלום.
const old = createServer((req, res) => res.end('{"app":"jarvis"}')).listen(4777, '127.0.0.1');
const waiting = await run(install, options, { until: /Jarvis is open now/ });
assert.match(waiting.output, /Jarvis is open now/);
assert.ok(!existsSync(path.join(target, 'app')));
await new Promise((resolve) => {
  old.close(resolve);
  old.closeAllConnections();
});

// התקנה ראשונה. בסוף חלון הפקודות נסגר לבד, והתוכנה פתוחה בחלון שלה.
const desktop = path.join(user, 'Desktop');
const oldIcon = path.join(desktop, 'Jarvis.command');
if (!isWindows) writeFileSync(oldIcon, `#!/bin/bash\nexec ${target}/app/start-mac.command\n`);
const dataDir = path.join(user, '.jarvis');
mkdirSync(dataDir);
writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ displayName: 'דנה' }));
const first = await run(install, options);
assert.equal(first.code, 0, first.output + readLog(dataDir));
assert.match(first.output, /1 of 3: Node\.js[^]*2 of 3: Jarvis[^]*3 of 3[^]*The Jarvis icon is on the desktop[^]*Downloading the components[^]*Jarvis is running/);
assert.ok(first.output.includes(`Node.js: ${engine}`), first.output);
assert.equal((await checkOpen()).settings.displayName, 'דנה');
assert.ok(!existsSync(oldIcon));

// עדכון בזמן שהתוכנה פתוחה: היא נסגרת לבד ונפתחת בגרסה החדשה. Node לא יורד שוב, וההגדרות נשמרות.
const marker = path.join(target, 'app', 'old-version.txt');
writeFileSync(marker, '');
const update = await run(install, options);
assert.equal(update.code, 0, update.output + readLog(dataDir));
assert.ok(!existsSync(marker));
assert.doesNotMatch(update.output, /1 of 3/);
assert.match(update.output, /2 of 3[^]*The Jarvis icon is on the desktop/);
assert.equal((await checkOpen()).settings.displayName, 'דנה');
await askRunning(URL_OPEN, 'exit');
await waitUntil('closed');

// הסמל בשולחן העבודה.
if (isWindows) {
  const script = `[Console]::OutputEncoding = [Text.Encoding]::UTF8; $shell = New-Object -ComObject Shell.Application;
    foreach ($place in 'Desktop', 'Programs') { $link = $shell.NameSpace([Environment]::GetFolderPath($place)).ParseName('Jarvis.lnk').GetLink;
    $icon = ''; $null = $link.GetIconLocation([ref]$icon); $link.Path; $link.Arguments; $link.ShowCommand; $link.WorkingDirectory; $icon }; [Environment]::GetFolderPath('Desktop')`;
  const links = spawnSync(`${system}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`, ['-NoProfile', '-Command', script], { env, encoding: 'utf8' });
  const lines = links.stdout.trim().split(/\r?\n/);
  const app = path.join(target, 'app');
  const link = [path.join(app, 'start-windows.bat'), 'min', '7', app, path.join(app, 'install', 'jarvis.ico')]; // 7: חלון הפקודות נפתח ממוזער
  assert.deepEqual(lines.slice(0, 10), [...link, ...link], links.stdout + links.stderr);
  assert.ok([link[0], link[4]].every((name) => existsSync(name)));
  spawnSync('cmd.exe', ['/d', '/s', '/c', `"start "" "${path.join(lines[10], 'Jarvis.lnk')}""`], { env, stdio: 'ignore', windowsVerbatimArguments: true });
} else {
  const opened = spawnSync('/usr/bin/open', ['--env', `NODE_OPTIONS=${OFFLINE}`, path.join(desktop, 'Jarvis.app')], { encoding: 'utf8' });
  assert.equal(opened.status, 0, opened.stderr);
}
await waitUntil('open');
assert.equal((await checkOpen()).settings.displayName, 'דנה');
await askRunning(URL_OPEN, 'exit');
await waitUntil('closed');

console.log(first.output.replace(/^.*\r(?!\n)/gm, '')); // מה שרואים בחלון, בלי פס ההתקדמות
console.log(`הותקן ועלה אחרי ${first.seconds} שניות, ועדכון לקח ${update.seconds}.`);
process.exit(0);
