import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import trash from 'trash';
import { UserError } from '../errors.js';

/**
 * הרצת תוכנות. כל ערך שמגיע מהמשתמש מועבר כארגומנט נפרד או כמשתנה סביבה,
 * ואף פעם לא נדבק לתוך שורת פקודה. כך גרש או רווח בשם קובץ לא יכולים להפוך לפקודה.
 */
export function runProcess(file, args = [], { env = {}, cwd, timeoutMs = 20_000, maxOutput = 20_000 } = {}) {
  return new Promise((resolve, reject) => {
    const isWindows = process.platform === 'win32';
    const child = spawn(file, args, {
      cwd,
      env: { ...process.env, ...env },
      windowsHide: true,
      detached: !isWindows, // קבוצת תהליכים משלו, כדי שאפשר יהיה לעצור גם תהליכי-בן
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const output = { stdout: [], stderr: [] };
    const sizes = { stdout: 0, stderr: 0 };
    let timedOut = false;
    for (const stream of ['stdout', 'stderr']) {
      child[stream].on('data', (chunk) => {
        if (sizes[stream] < maxOutput) output[stream].push(chunk);
        sizes[stream] += chunk.length;
      });
    }
    const timer = setTimeout(() => {
      timedOut = true;
      if (isWindows) spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => child.kill());
      else {
        try {
          process.kill(-child.pid, 'SIGKILL');
        } catch {
          child.kill('SIGKILL');
        }
      }
    }, timeoutMs);
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      const read = (stream) => Buffer.concat(output[stream]).toString('utf8').replace(/^\ufeff/, '');
      resolve({ code, timedOut, stdout: read('stdout'), stderr: read('stderr'), truncated: sizes.stdout > maxOutput || sizes.stderr > maxOutput });
    });
  });
}

/** מפעיל תוכנה עם חלון ולא מחכה שתיסגר. כישלון מיידי מדווח כשגיאה. */
export function launch(file, args = [], { graceMs = 1_500 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { detached: true, stdio: 'ignore', windowsHide: true });
    const timer = setTimeout(() => {
      child.unref();
      resolve();
    }, graceMs);
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`הפתיחה נכשלה (קוד ${code})`));
    });
  });
}

// הכתובת המלאה, כדי שזה יעבוד גם כשה-PATH במחשב חסר או השתבש.
const POWERSHELL = path.win32.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const POWERSHELL_PRELUDE = `$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false } catch {}
`;

/**
 * מריץ סקריפט PowerShell. נתונים עוברים דרך env בלבד ונקראים כ-$env:NAME.
 * לא משתמשים ב-EncodedCommand, כי איתו השגיאות חוזרות כ-XML ולא כטקסט.
 */
export function powershell(script, options = {}) {
  return runProcess(POWERSHELL, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', POWERSHELL_PRELUDE + script], options);
}

async function powershellOrThrow(script, options) {
  const result = await powershell(script, options);
  if (result.timedOut) throw new UserError('הפעולה לא הסתיימה בזמן ונעצרה');
  if (result.code !== 0) {
    const error = new Error(result.stderr.trim().split('\n')[0] || `קוד ${result.code}`);
    error.exitCode = result.code;
    throw error;
  }
  return result.stdout.trim();
}

const MAC_OSASCRIPT = '/usr/bin/osascript';

/** פנייה ישירה למערכת של Mac, ב-JavaScript. */
export async function macScript(script, args = []) {
  const result = await runProcess(MAC_OSASCRIPT, ['-l', 'JavaScript', '-e', `ObjC.import('AppKit'); ${script}`, ...args]);
  if (result.code !== 0) throw new Error(result.stderr.trim().split('\n')[0] || `קוד ${result.code}`);
  return result.stdout.trim();
}

/** AppleScript עם ארגומנטים, בלי להדביק טקסט לתוך הסקריפט. */
async function osascript(lines, args = []) {
  const flags = ['on run argv', ...lines, 'end run'].flatMap((line) => ['-e', line]);
  const result = await runProcess(MAC_OSASCRIPT, [...flags, ...args]);
  if (result.code !== 0) throw new Error(result.stderr.trim().split('\n')[0] || `קוד ${result.code}`);
  return result.stdout.trim();
}

async function firstAvailable(candidates, unavailable) {
  for (const [file, args] of candidates) {
    try {
      const result = await runProcess(file, args);
      if (result.code === 0) return;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  throw new UserError(unavailable);
}

/**
 * הסמל Jarvis מפעיל קובץ פקודות, והחלון השחור שלו לא צריך להופיע. לכן הוא נפתח ממוזער.
 * מסודר כאן ולא בקובץ ההתקנה, כדי שגם קובץ התקנה ישן יביא את זה.
 */
export const minimizeIcons = () => powershellOrThrow(`$shell = New-Object -ComObject Shell.Application
foreach ($place in 'Desktop', 'Programs') {
  $icon = $shell.NameSpace([Environment]::GetFolderPath($place)).ParseName('Jarvis.lnk')
  if (-not $icon) { continue }
  $link = $icon.GetLink
  if ((Split-Path $link.Path -Leaf) -ne 'start-windows.bat') { continue }
  $link.Arguments = 'min'
  $link.ShowCommand = 7
  $link.Save()
}`);

const FOLDERS = ['desktop', 'documents', 'downloads', 'pictures', 'music', 'videos'];

// התוכנה הקטנה שמעבירה לסל המיחזור. מפעילים אותה מכאן, כי בלי windowsHide נפתח לרגע חלון שחור.
const RECYCLE = path.join(path.dirname(fileURLToPath(import.meta.resolve('trash'))), 'lib', 'windows-trash.exe');

const windows = {
  async trash(target) {
    const result = await runProcess(RECYCLE, [target], { timeoutMs: 120_000 });
    if (result.code !== 0) throw new Error(result.stderr.trim() || `קוד ${result.code}`);
  },
  async knownFolders() {
    const json = await powershellOrThrow(`$shell = New-Object -ComObject Shell.Application
@{
  desktop = [Environment]::GetFolderPath('Desktop')
  documents = [Environment]::GetFolderPath('MyDocuments')
  pictures = [Environment]::GetFolderPath('MyPictures')
  music = [Environment]::GetFolderPath('MyMusic')
  videos = [Environment]::GetFolderPath('MyVideos')
  downloads = $shell.NameSpace('shell:Downloads').Self.Path
} | ConvertTo-Json -Compress`);
    return JSON.parse(json);
  },
  openUrl: (url) => powershellOrThrow('Start-Process -FilePath $env:JARVIS_TARGET', { env: { JARVIS_TARGET: url } }),
  openPath: (target) => powershellOrThrow('Invoke-Item -LiteralPath $env:JARVIS_TARGET', { env: { JARVIS_TARGET: target } }),
  /** בכונן נשלף או ברשת אין סל מיחזור, ומחיקה שם היא סופית. */
  async hasRecycleBin(target) {
    const type = await powershellOrThrow('[System.IO.DriveInfo]::new([System.IO.Path]::GetPathRoot($env:JARVIS_TARGET)).DriveType.ToString()', { env: { JARVIS_TARGET: target } });
    return type === 'Fixed';
  },
  async openApp(names) {
    const script = `$wanted = $env:JARVIS_NAMES -split "\`n"
$apps = @(Get-StartApps)
$match = $null
foreach ($name in $wanted) { if (-not $match) { $match = $apps | Where-Object { $_.Name -eq $name } | Select-Object -First 1 } }
foreach ($name in $wanted) { if (-not $match) { $match = $apps | Where-Object { $_.Name.StartsWith($name, [StringComparison]::OrdinalIgnoreCase) } | Sort-Object { $_.Name.Length } | Select-Object -First 1 } }
foreach ($name in $wanted) { if (-not $match) { $match = $apps | Where-Object { $_.Name.IndexOf($name, [StringComparison]::OrdinalIgnoreCase) -ge 0 } | Sort-Object { $_.Name.Length } | Select-Object -First 1 } }
if (-not $match) { exit 3 }
Start-Process -FilePath ('shell:AppsFolder\\' + $match.AppID)
Write-Output $match.Name`;
    try {
      return await powershellOrThrow(script, { env: { JARVIS_NAMES: names.join('\n') } });
    } catch (error) {
      if (error.exitCode === 3) return null;
      throw error;
    }
  },
  /** @param own החלון של ג׳רוויס עצמו, שנשאר פתוח גם כשסוגרים את הדפדפן שמפעיל אותו */
  async closeApp(names, own) {
    const script = `$wanted = $env:JARVIS_NAMES -split "\`n"
$targets = @(Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and "$($_.Id)" -ne $env:JARVIS_OWN } | Where-Object {
  $process = $_
  @($wanted | Where-Object {
    $whole = '(^|\\W)' + [regex]::Escape($_) + '(\\W|$)'
    $process.ProcessName -eq $_ -or $process.MainWindowTitle -eq $_ -or $process.Description -match $whole
  }).Count -gt 0
})
if ($targets.Count -eq 0) { exit 3 }
foreach ($target in $targets) { [void]$target.CloseMainWindow() }
$deadline = (Get-Date).AddSeconds(5)
while ((Get-Date) -lt $deadline -and @($targets | Where-Object { -not $_.HasExited }).Count -gt 0) { Start-Sleep -Milliseconds 200 }
if (@($targets | Where-Object { -not $_.HasExited }).Count -gt 0) { exit 4 }`;
    try {
      await powershellOrThrow(script, { env: { JARVIS_NAMES: names.join('\n'), JARVIS_OWN: String(own?.pid ?? '') } });
      return 'closed';
    } catch (error) {
      if (error.exitCode === 3) return 'not_running';
      if (error.exitCode === 4) return 'still_open';
      throw error;
    }
  },
  async volume(direction) {
    // מקשי המדיה של Windows: 173 השתקה, 174 הנמכה, 175 הגברה. כל לחיצה היא 2 אחוז.
    const key = { mute: 173, down: 174, up: 175 }[direction];
    const presses = direction === 'mute' ? 1 : 5;
    await powershellOrThrow(`$keys = New-Object -ComObject WScript.Shell; 1..${presses} | ForEach-Object { $keys.SendKeys([char]${key}) }`);
  },
  async screenshot(file) {
    await powershellOrThrow(
      `Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type -Namespace Jarvis -Name Native -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();'
[void][Jarvis.Native]::SetProcessDPIAware()
$area = [System.Windows.Forms.SystemInformation]::VirtualScreen
$image = New-Object System.Drawing.Bitmap $area.Width, $area.Height
$graphics = [System.Drawing.Graphics]::FromImage($image)
$graphics.CopyFromScreen($area.Left, $area.Top, 0, 0, $image.Size)
$image.Save($env:JARVIS_TARGET, [System.Drawing.Imaging.ImageFormat]::Png)
$graphics.Dispose(); $image.Dispose()`,
      { env: { JARVIS_TARGET: file } },
    );
  },
  async lock() {
    await powershellOrThrow('rundll32.exe user32.dll,LockWorkStation');
    return 'המחשב ננעל';
  },
  async power(mode) {
    if (mode === 'sleep') {
      await powershellOrThrow(`Add-Type -AssemblyName System.Windows.Forms; [void][System.Windows.Forms.Application]::SetSuspendState('Suspend', $false, $false)`);
      return 'המחשב נכנס למצב שינה';
    }
    const result = await runProcess('shutdown.exe', [mode === 'restart' ? '/r' : '/s', '/t', '60']);
    if (result.code !== 0) throw new Error(result.stderr.trim() || result.stdout.trim());
    return mode === 'restart' ? 'המחשב יופעל מחדש בעוד דקה. כדי לעצור: "בטל כיבוי"' : 'המחשב ייכבה בעוד דקה. כדי לעצור: "בטל כיבוי"';
  },
  async cancelPower() {
    const result = await runProcess('shutdown.exe', ['/a']);
    if (result.code !== 0) throw new UserError('לא נמצא כיבוי מתוזמן לביטול');
  },
  shell: (command, options) => powershell(command, options),
  shellName: 'PowerShell',
};

/** האם התוכנה בשם הזה היא גם זו שמפעילה את החלון של ג׳רוויס. */
const isOwn = (name, own) => Boolean(own) && path.posix.basename(own.file, '.app').toLowerCase() === name.toLowerCase();

const mac = {
  trash: (target) => trash([target], { glob: false }),
  async knownFolders() {
    const home = homedir();
    return { desktop: `${home}/Desktop`, documents: `${home}/Documents`, downloads: `${home}/Downloads`, pictures: `${home}/Pictures`, music: `${home}/Music`, videos: `${home}/Movies` };
  },
  /**
   * כש-Chrome הוא גם הדפדפן הרגיל וגם זה שמפעיל את ג׳רוויס, המערכת הייתה פותחת את הקישור אצל ג׳רוויס.
   * הפעלה נפרדת (-n) מגיעה אל הדפדפן הרגיל.
   */
  async openUrl(url, own) {
    const standard = own && (await macScript("$.NSWorkspace.sharedWorkspace.URLForApplicationToOpenURL($.NSURL.URLWithString('https://example.com')).path.js").catch(() => ''));
    await launch('/usr/bin/open', /^https?:/.test(url) && standard === own?.file ? ['-n', '-a', standard, '--args', url] : [url]);
  },
  openPath: (target) => launch('/usr/bin/open', [target]),
  async openApp(names, own) {
    for (const name of names) {
      const result = await runProcess('/usr/bin/open', [...(isOwn(name, own) ? ['-n'] : []), '-a', name]);
      if (result.code === 0) return name;
    }
    return null;
  },
  async closeApp(names, own) {
    let status = 'not_running';
    for (const name of names) {
      if (isOwn(name, own)) {
        // לסגור רק את הדפדפן הרגיל, ולא את זה שמפעיל את ג׳רוויס.
        const count = await macScript(
          `function run([own, name]) {
            const apps = $.NSWorkspace.sharedWorkspace.runningApplications.js
              .filter((app) => app.processIdentifier !== Number(own) && app.localizedName.js.toLowerCase() === name.toLowerCase());
            return apps.filter((app) => app.terminate).length;
          }`,
          [String(own.pid), name],
        );
        if (Number(count) > 0) status = 'closed';
        continue;
      }
      const answer = await osascript(['set appName to item 1 of argv', 'if application appName is running then', 'tell application appName to quit', 'return "closed"', 'end if', 'return "not_running"'], [name]).catch(() => 'not_running');
      if (answer === 'closed') status = 'closed';
    }
    return status;
  },
  async volume(direction) {
    if (direction === 'mute') await osascript(['set volume output muted not (output muted of (get volume settings))']);
    else await osascript([`set volume output volume ((output volume of (get volume settings)) ${direction === 'up' ? '+' : '-'} 10)`]);
  },
  async screenshot(file) {
    const result = await runProcess('/usr/sbin/screencapture', ['-x', file]);
    if (result.code !== 0 || !existsSync(file)) throw new UserError('צילום המסך נכשל. ב-Mac צריך לאשר "הקלטת מסך" בהגדרות הפרטיות.');
  },
  async lock() {
    const result = await runProcess('/usr/bin/pmset', ['displaysleepnow']);
    if (result.code !== 0) throw new Error(result.stderr.trim());
    return 'המסך כובה. הוא יינעל לפי הגדרת הסיסמה של ה-Mac';
  },
  async power(mode) {
    const verb = { shutdown: 'shut down', restart: 'restart', sleep: 'sleep' }[mode];
    await osascript([`tell application "System Events" to ${verb}`]);
    return { shutdown: 'המחשב נכבה', restart: 'המחשב מופעל מחדש', sleep: 'המחשב נכנס למצב שינה' }[mode];
  },
  async cancelPower() {
    throw new UserError('ב-Mac הכיבוי מיידי, ולכן אין מה לבטל');
  },
  shell: (command, options) => runProcess('/bin/bash', ['-c', command], options),
  shellName: 'bash',
};

const linux = {
  trash: (target) => trash([target], { glob: false }),
  async knownFolders() {
    const home = homedir();
    const keys = { desktop: 'DESKTOP', documents: 'DOCUMENTS', downloads: 'DOWNLOAD', pictures: 'PICTURES', music: 'MUSIC', videos: 'VIDEOS' };
    const folders = {};
    for (const [name, key] of Object.entries(keys)) {
      const fallback = path.join(home, `${name[0].toUpperCase()}${name.slice(1)}`);
      const answer = await runProcess('xdg-user-dir', [key]).then((result) => result.stdout.trim(), () => '');
      // כשאין הגדרה, xdg-user-dir מחזיר את תיקיית הבית עצמה. זו לא התשובה הנכונה.
      folders[name] = answer && path.resolve(answer) !== path.resolve(home) ? answer : fallback;
    }
    return folders;
  },
  openUrl: (url) => launch('xdg-open', [url]),
  openPath: (target) => launch('xdg-open', [target]),
  async openApp(names) {
    for (const name of names) {
      const file = name.toLowerCase().replace(/\s+/g, '-');
      for (const id of [name, file]) {
        const result = await runProcess('gtk-launch', [id]).catch((error) => {
          if (error.code === 'ENOENT') throw new UserError('פתיחת תוכנות דורשת את gtk-launch');
          throw error;
        });
        if (result.code === 0) return name;
      }
    }
    return null;
  },
  async closeApp() {
    throw new UserError('סגירת תוכנות נתמכת ב-Windows וב-Mac בלבד');
  },
  async volume(direction) {
    const pactl = { mute: ['set-sink-mute', '@DEFAULT_SINK@', 'toggle'], up: ['set-sink-volume', '@DEFAULT_SINK@', '+10%'], down: ['set-sink-volume', '@DEFAULT_SINK@', '-10%'] }[direction];
    const amixer = { mute: 'toggle', up: '10%+', down: '10%-' }[direction];
    await firstAvailable([['pactl', pactl], ['amixer', ['-q', 'sset', 'Master', amixer]]], 'לא נמצאה מערכת שמע שאפשר לשלוט בה');
  },
  async screenshot(file) {
    await firstAvailable([['gnome-screenshot', ['-f', file]], ['spectacle', ['-b', '-n', '-o', file]], ['grim', [file]], ['scrot', [file]]], 'לא נמצאה תוכנת צילום מסך');
    if (!existsSync(file)) throw new UserError('צילום המסך נכשל');
  },
  async lock() {
    await firstAvailable([['loginctl', ['lock-session']], ['xdg-screensaver', ['lock']]], 'לא ניתן לנעול את המחשב הזה');
    return 'המחשב ננעל';
  },
  async power(mode) {
    const result = await runProcess('systemctl', [{ shutdown: 'poweroff', restart: 'reboot', sleep: 'suspend' }[mode]]);
    if (result.code !== 0) throw new Error(result.stderr.trim());
    return { shutdown: 'המחשב נכבה', restart: 'המחשב מופעל מחדש', sleep: 'המחשב נכנס למצב שינה' }[mode];
  },
  async cancelPower() {
    throw new UserError('במערכת הזו הכיבוי מיידי, ולכן אין מה לבטל');
  },
  shell: (command, options) => runProcess(existsSync('/bin/bash') ? '/bin/bash' : '/bin/sh', ['-c', command], options),
  shellName: 'bash',
};

export function createPlatform(name = process.platform) {
  const impl = { win32: windows, darwin: mac }[name] ?? linux;
  let folders;
  return {
    ...impl,
    name,
    /** תיקיות המשתמש האמיתיות, כולל כשהן מנותבות ל-OneDrive. */
    knownFolders() {
      folders ??= impl.knownFolders().then((found) => {
        const usable = {};
        for (const key of FOLDERS) if (found[key] && existsSync(found[key])) usable[key] = path.resolve(found[key]);
        return usable;
      }, (error) => {
        folders = undefined;
        throw error;
      });
      return folders;
    },
  };
}
