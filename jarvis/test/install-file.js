/**
 * מתקין מקובץ ההתקנה, כמו במחשב חדש שאין בו Node, ובודק שהמסך עולה: מההתקנה, אחרי עדכון, ומהסמל בשולחן העבודה.
 * קובץ ההתקנה מוריד את הגרסה שכבר נמצאת ב-GitHub, ולכן הבדיקה רצה שם על Windows ועל Mac אחרי כל push.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { OFFLINE, isWindows, openUntil, root, startAndStop } from './start-and-stop.js';

assert.ok(process.env.CI, 'הבדיקה מחליפה את הסמל של Jarvis בשולחן העבודה, ולכן היא רצה רק ב-GitHub Actions');

const base = mkdtempSync(path.join(realpathSync.native(tmpdir()), 'jarvis-install-'));
const user = path.join(base, 'דנה (בדיקה)'); // שם משתמש עם עברית, רווח וסוגריים
const downloads = path.join(user, 'Downloads');
const startMenu = path.join(user, 'AppData', 'Roaming', 'Microsoft', 'Windows', 'Start Menu', 'Programs');
for (const dir of [downloads, path.join(user, 'Desktop'), ...(isWindows ? [startMenu] : [])]) mkdirSync(dir, { recursive: true });

const target = isWindows ? path.join(user, 'AppData', 'Local', 'Jarvis') : path.join(user, 'Applications', 'Jarvis');
const system = process.env.SystemRoot;
// סביבה של מחשב בלי Node: רק התיקיות של מערכת ההפעלה.
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(path|programfiles)$/i.test(name)));
Object.assign(env, { NODE_OPTIONS: OFFLINE }, isWindows
  ? { PATH: `${system}\\System32;${system}`, USERPROFILE: user, LOCALAPPDATA: path.dirname(target), APPDATA: path.join(user, 'AppData', 'Roaming') }
  : { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', HOME: user });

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

// התקנה ראשונה. כל עוד המסך פתוח, התקנה נוספת מבקשת לסגור אותו ולא נוגעת בקבצים.
mkdirSync(path.join(user, '.jarvis'));
writeFileSync(path.join(user, '.jarvis', 'settings.json'), JSON.stringify({ displayName: 'דנה' }));
const marker = path.join(target, 'app', 'old-version.txt');
const first = await startAndStop(install, options, async () => {
  writeFileSync(marker, '');
  const second = await openUntil(/Jarvis is open now/, install, options);
  await second.close();
  assert.ok(existsSync(marker));
});
assert.match(first.output, /1 of 3: Node\.js[^]*2 of 3: Jarvis[^]*3 of 3[^]*The Jarvis icon is on the desktop[^]*Downloading the components/);
assert.ok(first.output.includes(`Node.js: ${engine}`), first.output);
assert.equal(first.state.settings.displayName, 'דנה');

// עדכון: הגרסה מתחלפת, Node לא יורד שוב, וההגדרות נשמרות.
const update = await startAndStop(install, options);
assert.ok(!existsSync(marker));
assert.doesNotMatch(update.output, /1 of 3/);
assert.match(update.output, /2 of 3[^]*The Jarvis icon is on the desktop/);
assert.equal(update.state.settings.displayName, 'דנה');

// הסמל בשולחן העבודה.
if (isWindows) {
  const script = `[Console]::OutputEncoding = [Text.Encoding]::UTF8; $shell = New-Object -ComObject Shell.Application;
    foreach ($place in 'Desktop', 'Programs') { $link = $shell.NameSpace([Environment]::GetFolderPath($place)).ParseName('Jarvis.lnk').GetLink;
    $icon = ''; $null = $link.GetIconLocation([ref]$icon); $link.Path; $link.WorkingDirectory; $icon }; [Environment]::GetFolderPath('Desktop')`;
  const links = spawnSync(`${system}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`, ['-NoProfile', '-Command', script], { env, encoding: 'utf8' });
  const lines = links.stdout.trim().split(/\r?\n/);
  const app = path.join(target, 'app');
  const link = [path.join(app, 'start-windows.bat'), app, path.join(app, 'install', 'jarvis.ico')];
  assert.deepEqual(lines.slice(0, 6), [...link, ...link], links.stdout + links.stderr);
  assert.ok(link.every((name) => existsSync(name)));
  spawnSync('cmd.exe', ['/d', '/s', '/c', `"start "" "${path.join(lines[6], 'Jarvis.lnk')}""`], { env, stdio: 'ignore', windowsVerbatimArguments: true });
  const isOpen = () => fetch('http://127.0.0.1:4777/api/ping').then((response) => response.json()).then((answer) => answer.app === 'jarvis', () => false);
  const until = Date.now() + 60_000;
  while (!(await isOpen())) {
    assert.ok(Date.now() < until, 'הסמל לא פתח את Jarvis');
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
} else {
  await startAndStop([path.join(user, 'Desktop', 'Jarvis.command'), []], { cwd: base, env });
}
console.log(first.output.replace(/^.*\r(?!\n)/gm, '')); // מה שרואים בחלון, בלי פס ההתקדמות
console.log(`הותקן ועלה אחרי ${first.seconds} שניות, ועדכון לקח ${update.seconds}.`);
process.exit(0);
