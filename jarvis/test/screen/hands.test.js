import assert from 'node:assert/strict';
import test from 'node:test';
import { LONG, openScreen } from './open-screen.js';

test('שליטה בידיים: המנוע עולה מהמחשב עצמו, והמצלמה נכבית בלחיצה', LONG, async (t) => {
  const { page, outside, problems } = await openScreen(t);
  await page.click('#hands');
  await page.waitForFunction(() => document.getElementById('hands').textContent === 'המצלמה פועלת', null, { timeout: 45_000 });
  await page.waitForTimeout(500);
  await page.click('#hands');
  await page.waitForFunction(() => document.getElementById('hands').textContent === 'שליטה בידיים');
  await page.waitForTimeout(500);
  assert.deepEqual(outside, []);
  assert.deepEqual(problems.filter((problem) => !/^INFO:/.test(problem)), []);
});

test('הספרייה של Google מנסה לשלוח נתוני שימוש, ומדיניות האבטחה חוסמת אותה', LONG, async (t) => {
  const { page, base, outside } = await openScreen(t, { awake: false });
  const policy = (await fetch(base)).headers.get('content-security-policy');
  // מריץ את המנוע וסוגר אותו. בסגירה הספרייה שולחת את הנתונים שאספה.
  const code = `
    import { FilesetResolver, HandLandmarker } from '/vendor/hands/vision_bundle.mjs';
    self.addEventListener('securitypolicyviolation', (event) => self.postMessage('blocked ' + event.effectiveDirective + ' ' + new URL(event.blockedURI).hostname));
    const files = await FilesetResolver.forVisionTasks('/vendor/hands/wasm', true);
    self.ModuleFactory = (await import(files.wasmLoaderPath)).default;
    const engine = await HandLandmarker.createFromOptions(files, { baseOptions: { modelAssetPath: '/models/hand_landmarker.task', delegate: 'CPU' }, runningMode: 'VIDEO' });
    const canvas = new OffscreenCanvas(320, 240);
    canvas.getContext('2d').fillRect(0, 0, 320, 240);
    engine.detectForVideo(canvas, 1);
    engine.close();
    setTimeout(() => self.postMessage('closed'), 1500);`;
  await page.context().route(`${base}/js/metrics-check.js`, (route) => route.fulfill({ contentType: 'text/javascript', body: code, headers: { 'content-security-policy': policy } }));
  const messages = await page.evaluate(() => new Promise((resolve, reject) => {
    const seen = [];
    const worker = new Worker('/js/metrics-check.js', { type: 'module' });
    worker.onerror = (event) => reject(new Error(event.message));
    worker.onmessage = ({ data }) => (data === 'closed' ? resolve(seen) : seen.push(data));
  }));
  assert.ok(messages.some((message) => /^blocked connect-src .*google/.test(message)), JSON.stringify(messages));
  assert.deepEqual(outside, []);
});
