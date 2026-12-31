import { readdir, stat, statfs } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { UserError } from '../errors.js';
import { runProcess } from './platform.js';

const SKIP_FOLDERS = new Set(['node_modules', 'appdata', 'library', '$recycle.bin', '__pycache__']);
const MAX_ENTRIES = 40_000;
const MAX_DEPTH = 8;
const MAX_RESULTS = 30;

const normalize = (text) => text.normalize('NFC').toLowerCase().replace(/[\u0591-\u05c7]/g, '').replace(/[_\-.]+/g, ' ');

async function describe(target, paths) {
  const info = await stat(target).catch(() => null);
  return {
    path: target,
    name: path.basename(target),
    where: await paths.label(path.dirname(target)),
    kind: info?.isDirectory() ? 'folder' : 'file',
    size: info?.isFile() ? info.size : null,
    modifiedAt: info?.mtimeMs ?? null,
  };
}

/** חיפוש לפי שם בתיקיות של המשתמש. לא קורא את תוכן הקבצים. */
export async function findFiles(query, { platform, paths, timeoutMs = 6_000 }) {
  const words = normalize(String(query ?? '')).split(/\s+/).filter(Boolean);
  if (!words.length) throw new UserError('איזה קובץ לחפש?');
  const queue = [...new Set(Object.values(await platform.knownFolders()))].map((folder) => ({ folder, depth: 0 }));
  const visited = new Set();
  const matches = [];
  const deadline = Date.now() + timeoutMs;
  let scanned = 0;
  let complete = true;
  while (queue.length) {
    if (Date.now() > deadline || scanned > MAX_ENTRIES) {
      complete = false;
      break;
    }
    const { folder, depth } = queue.shift();
    if (visited.has(folder)) continue;
    visited.add(folder);
    const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
    scanned += entries.length;
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const target = path.join(folder, entry.name);
      const name = normalize(entry.name);
      if (words.every((word) => name.includes(word))) matches.push(target);
      if (entry.isDirectory() && depth < MAX_DEPTH && !SKIP_FOLDERS.has(entry.name.toLowerCase())) queue.push({ folder: target, depth: depth + 1 });
    }
  }
  const found = await Promise.all([...new Set(matches)].slice(0, 500).map((target) => describe(target, paths)));
  found.sort((a, b) => (b.modifiedAt ?? 0) - (a.modifiedAt ?? 0));
  return { items: found.slice(0, MAX_RESULTS), total: matches.length, complete };
}

/** מה יש בתיקייה, מהחדש לישן. */
export async function listFolder(input, { paths }) {
  const { path: folder } = await paths.existing(input, 'folder');
  const names = (await readdir(folder)).filter((name) => !name.startsWith('.') && name.toLowerCase() !== 'desktop.ini');
  const items = await Promise.all(names.slice(0, 1_000).map((name) => describe(path.join(folder, name), paths)));
  items.sort((a, b) => (b.modifiedAt ?? 0) - (a.modifiedAt ?? 0));
  return { folder, label: await paths.label(folder), items: items.slice(0, 100), total: names.length };
}

function cpuTimes() {
  return os.cpus().reduce(
    (sum, { times }) => {
      const total = Object.values(times).reduce((a, b) => a + b, 0);
      return { idle: sum.idle + times.idle, total: sum.total + total };
    },
    { idle: 0, total: 0 },
  );
}

/** ב-Mac המספר של os.freemem לא כולל זיכרון שזמין מיידית, ולכן מחשבים כמו "צג הפעילות". */
export function parseVmStat(output) {
  const pageSize = Number(output.match(/page size of (\d+) bytes/)?.[1]);
  const pages = (label) => Number(output.match(new RegExp(`${label}:\\s+(\\d+)`))?.[1]);
  const used = (pages('Anonymous pages') - pages('Pages purgeable') + pages('Pages wired down') + pages('Pages occupied by compressor')) * pageSize;
  return Number.isFinite(used) && used > 0 ? used : null;
}

async function usedMemory() {
  if (process.platform === 'darwin') {
    const result = await runProcess('/usr/bin/vm_stat').catch(() => null);
    return result ? parseVmStat(result.stdout) : null;
  }
  return os.totalmem() - os.freemem();
}

/** מצב המחשב. ערך שלא ניתן למדוד מוחזר כ-null ומוצג כ"אין נתון". */
export async function systemStatus({ paths }) {
  const before = cpuTimes();
  await sleep(400);
  const after = cpuTimes();
  const total = after.total - before.total;
  const used = await usedMemory();
  const disk = await statfs(paths.home).catch(() => null);
  return {
    cpuPercent: total > 0 ? Math.round((1 - (after.idle - before.idle) / total) * 100) : null,
    memoryTotal: os.totalmem(),
    memoryUsed: used,
    diskTotal: disk ? disk.blocks * disk.bsize : null,
    diskFree: disk ? disk.bavail * disk.bsize : null,
    uptimeSeconds: Math.round(os.uptime()),
    measuredAt: Date.now(),
  };
}
