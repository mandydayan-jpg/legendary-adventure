import { program } from '../program.js';

const MESSAGES = {
  NotAllowedError: program.inWindow ? 'אין הרשאה למצלמה.' : 'אין הרשאה למצלמה. אפשר לאשר אותה בהגדרות האתר, בסמל שליד הכתובת בדפדפן.',
  NotFoundError: 'לא נמצאה מצלמה במחשב',
  NotReadableError: 'המצלמה תפוסה. כדאי לסגור תוכנה אחרת שמשתמשת בה, למשל Zoom או Teams.',
};
const VIDEO = { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 }, facingMode: 'user' };
const LOAD_MS = 60_000;
const SILENT_MS = 6_000;

export class CameraError extends Error {
  /** המצלמה נחסמה כשהדפדפן שאל אם לאשר אותה. */
  blocked = false;
}

async function askForCamera() {
  if (!navigator.mediaDevices?.getUserMedia) throw new CameraError('הדפדפן הזה לא מאפשר גישה למצלמה');
  try {
    return await navigator.mediaDevices.getUserMedia({ video: VIDEO, audio: false });
  } catch (error) {
    throw Object.assign(new CameraError(MESSAGES[error.name] ?? `המצלמה לא נפתחה (${error.name})`), { blocked: error.name === 'NotAllowedError' });
  }
}

/** מחכה שהמנוע ייטען. במחשב איטי זה יכול לקחת כמה שניות. */
function engineReady(worker) {
  return new Promise((resolve, reject) => {
    const fail = (reason) => reject(new CameraError(`מנוע זיהוי הידיים לא נטען (${reason})`));
    setTimeout(() => fail('הטעינה ארוכה מדי'), LOAD_MS);
    worker.addEventListener('error', (event) => fail(event.message || 'שגיאה בקובץ'), { once: true });
    worker.addEventListener('message', ({ data }) => (data.type === 'ready' ? resolve() : fail(data.message)), { once: true });
  });
}

/**
 * מצלמה ומנוע זיהוי. כל תמונה עוברת מהמצלמה למנוע שרץ במחשב הזה, ונמחקת מיד אחרי הזיהוי.
 * onHands מקבל {hands, time, aspect}. onStop נקרא רק כשמשהו עצר באמצע, למשל מצלמה שנותקה.
 */
export async function openCamera({ onHands, onStop }) {
  const worker = new Worker('/js/hands/worker.js', { type: 'module' });
  // המנוע נטען כבר בזמן ששאלת ההרשאה מוצגת, כדי לחסוך המתנה.
  const engine = engineReady(worker);
  engine.catch(() => {});
  let stream = null;
  let watchdog = 0;
  let open = true;

  function close() {
    open = false;
    clearInterval(watchdog);
    worker.terminate();
    for (const track of stream?.getTracks() ?? []) track.stop();
  }
  function fail(message) {
    if (!open) return;
    close();
    onStop(message);
  }

  const video = Object.assign(document.createElement('video'), { muted: true, playsInline: true });
  try {
    stream = await askForCamera();
    await engine;
    video.srcObject = stream;
    await video.play();
  } catch (error) {
    close();
    throw error;
  }

  let busy = false;
  let sentAt = 0;
  worker.addEventListener('message', ({ data }) => {
    if (!open) return;
    if (data.type === 'ready') busy = false;
    else if (data.type === 'hands') onHands({ hands: data.hands, time: data.time, aspect: video.videoWidth / video.videoHeight });
    else fail('זיהוי הידיים נעצר בגלל תקלה. אפשר להפעיל אותו שוב.');
  });
  // מנוע שהפסיק לענות: עדיף לומר את זה מאשר להשאיר יד קפואה על המסך.
  watchdog = setInterval(() => {
    if (busy && performance.now() - sentAt > SILENT_MS) fail('זיהוי הידיים הפסיק להגיב. אפשר להפעיל אותו שוב.');
  }, 1_000);
  for (const track of stream.getTracks()) track.addEventListener('ended', () => fail('המצלמה נותקה'));

  async function next() {
    if (!open) return;
    if (!busy) {
      busy = true;
      sentAt = performance.now();
      const frame = await createImageBitmap(video).catch(() => null);
      if (frame && open) worker.postMessage({ frame, time: sentAt }, [frame]);
      else {
        frame?.close();
        busy = false;
      }
    }
    wait();
  }
  function wait() {
    if (!open) return;
    if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(next);
    else requestAnimationFrame(next);
  }
  wait();
  return { stream, close };
}
