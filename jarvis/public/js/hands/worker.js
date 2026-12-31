/**
 * זיהוי הידיים. רץ בצד, כדי שהתנועה על המסך תישאר חלקה.
 * המנוע והמודל מגיעים מהמחשב עצמו, והתמונות לא נשמרות ולא נשלחות.
 */
import { FilesetResolver, HandLandmarker } from '/vendor/hands/vision_bundle.mjs';

const SLOW_MS = 60;
const WARMUP_FRAMES = 3;
const SAMPLE_FRAMES = 8;

let engine = null;
let delegate = 'GPU';
let frames = 0;
let spent = 0;
let lastTime = 0;

async function create(kind) {
  const files = await FilesetResolver.forVisionTasks('/vendor/hands/wasm', true);
  // הספרייה מוחקת את ה-factory אחרי שימוש אחד, ולכן יצירה שנייה צריכה לקבל אותו שוב.
  self.ModuleFactory = (await import(files.wasmLoaderPath)).default;
  return HandLandmarker.createFromOptions(files, {
    baseOptions: { modelAssetPath: '/models/hand_landmarker.task', delegate: kind },
    runningMode: 'VIDEO',
    numHands: 2,
    minHandDetectionConfidence: 0.6,
    minHandPresenceConfidence: 0.6,
    minTrackingConfidence: 0.5,
  });
}

async function useProcessor() {
  engine?.close();
  engine = null;
  delegate = 'CPU';
  engine = await create('CPU');
}

async function load() {
  try {
    engine = await create('GPU');
  } catch {
    await useProcessor();
  }
}

function detect(frame, time) {
  // המנוע דורש זמן שמתקדם תמיד.
  lastTime = Math.max(lastTime + 1, Math.round(time));
  const started = performance.now();
  const result = engine.detectForVideo(frame, lastTime);
  frames += 1;
  if (frames > WARMUP_FRAMES) spent += performance.now() - started;
  return result.landmarks.map((points, i) => ({ points, world: result.worldLandmarks[i] }));
}

self.addEventListener('message', async ({ data: { frame, time } }) => {
  try {
    if (!engine) return;
    const hands = detect(frame, time);
    self.postMessage({ type: 'hands', time, hands });
    // במחשב בלי כרטיס גרפי פעיל המעבד מהיר יותר, ואז עוברים אליו פעם אחת.
    if (delegate === 'GPU' && frames === WARMUP_FRAMES + SAMPLE_FRAMES && spent / SAMPLE_FRAMES > SLOW_MS) await useProcessor();
  } catch (error) {
    if (delegate === 'GPU') await useProcessor().catch((failure) => self.postMessage({ type: 'error', message: failure.message }));
    else self.postMessage({ type: 'error', message: error.message });
  } finally {
    frame.close();
    self.postMessage({ type: 'ready' });
  }
});

load().then(
  () => self.postMessage({ type: 'ready' }),
  (error) => self.postMessage({ type: 'error', message: error.message }),
);
