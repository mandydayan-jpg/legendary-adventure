import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

export const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const places = (names, rest) => names.map((name) => path.join(process.env[name] ?? '', rest)).find(existsSync);
export const FILES = {
  chrome: places(['ProgramFiles', 'ProgramFiles(x86)'], 'Google/Chrome/Application/chrome.exe'),
  edge: places(['ProgramFiles(x86)', 'ProgramFiles'], 'Microsoft/Edge/Application/msedge.exe'),
};
export function openBrowser(name, url, extra = [], profile = mkdtempSync(path.join(tmpdir(), `lab-${name}-`))) {
  const args = [`--app=${url}`, `--user-data-dir=${profile}`, '--start-fullscreen', '--no-first-run', '--no-default-browser-check', '--autoplay-policy=no-user-gesture-required', '--hide-crash-restore-bubble', '--disable-component-update', '--remote-debugging-pipe', ...extra];
  const child = spawn(FILES[name], args, { detached: true, stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
  const waiting = new Map(); let next = 0; let buffer = '';
  const state = { child, profile, exited: null };
  child.on('exit', (code) => { state.exited = code; });
  child.stdio[3].on('error', () => {});
  child.stdio[4].setEncoding('utf8').on('data', (chunk) => {
    buffer += chunk;
    const parts = buffer.split('\0'); buffer = parts.pop();
    for (const part of parts) { const message = JSON.parse(part); if (message.id) { waiting.get(message.id)?.(message); waiting.delete(message.id); } }
  });
  state.send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    next += 1;
    const timer = setTimeout(() => reject(new Error(`${method}: no answer`)), 20_000);
    waiting.set(next, ({ result, error }) => { clearTimeout(timer); if (error) reject(new Error(`${method}: ${error.message}`)); else resolve(result); });
    child.stdio[3].write(`${JSON.stringify({ id: next, method, params, sessionId })}\0`);
  });
  state.page = async () => (await state.send('Target.getTargets')).targetInfos.find((target) => target.type === 'page' && target.url.startsWith(url));
  state.set = async (windowState) => { const { windowId } = await state.send('Browser.getWindowForTarget', { targetId: (await state.page()).targetId }); await state.send('Browser.setWindowBounds', { windowId, bounds: { windowState } }); };
  state.get = async () => (await state.send('Browser.getWindowForTarget', { targetId: (await state.page()).targetId })).bounds;
  state.run = async (code) => {
    state.session ??= (await state.send('Target.attachToTarget', { targetId: (await state.page()).targetId, flatten: true })).sessionId;
    const { result, exceptionDetails } = await state.send('Runtime.evaluate', { expression: code, awaitPromise: true, returnByValue: true, userGesture: true }, state.session);
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
  state.ready = async () => {
    for (let i = 0; i < 300; i += 1) {
      if (await state.page().catch(() => null) && await state.run(`document.readyState === 'complete' && location.href.startsWith(${JSON.stringify(url)})`).catch(() => false)) return;
      await sleep(100);
    }
    throw new Error('the page did not load');
  };
  return state;
}
