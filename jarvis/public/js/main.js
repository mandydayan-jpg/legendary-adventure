import { api, connectEvents, get, post } from './api.js';
import { createApprovals } from './approvals.js';
import { createBoard } from './board.js';
import { listenForClaps } from './clap.js';
import { createComposer } from './compose.js';
import { $, h, toast } from './dom.js';
import { tidy } from './format.js';
import { createDrawer } from './drawer.js';
import { createHands } from './hands/index.js';
import { createTutorial } from './hands/tutorial.js';
import { createOrb } from './orb.js';
import { activityPanel, categoryPanels, computerPanel, marketsPanel, topPanel, watchlistPanel } from './panels.js';
import { createSpotlight } from './spotlight.js';
import { Listener, Narrator, canListen, chime, hebrewVoices, onVoicesChanged } from './voice.js';

const { body } = document;
const state = { settings: null, categories: {}, news: null, markets: null, log: [], contacts: [], system: null, battery: null };
const orb = createOrb($('orb'));
const board = createBoard($('board'), { dropZone: $('orb-box'), onChange: () => updateLayoutButton() });
const narrator = new Narrator(() => state.settings.voice);
let claps = null;
let unusualSeen = null;
const aiRuns = new Map(); // בקשות של המסך הזה שעוד לא הסתיימו: מזהה -> מצב

// ---------- מצב הכדור ----------

const ENERGY = { idle: 0.1, listening: 0.55, speaking: 0.8, thinking: 0.4 };
function setMood(mood) {
  body.dataset.mood = mood;
  orb.set({ energy: ENERGY[mood] });
}

// ---------- כתובית והקראה ----------

/** אחרי הקראה חוזרים למנוחה, או לחשיבה אם יש בקשה שעוד בטיפול. כשהיא מחכה לאישור, המערכת לא חושבת. */
const restMood = () => setMood([...aiRuns.values()].some((status) => status !== 'waiting') ? 'thinking' : 'idle');

function caption(who, text) {
  $('caption-who').textContent = who;
  $('caption-text').textContent = tidy(text);
}

async function narrate(segments, { focus = null, captions = true, who = 'ג׳רוויס' } = {}) {
  if (!segments.length) return;
  // הרשימה ולא הכדור: בזמן הקראה המיקרופון מושתק, כדי שהמערכת לא תשמע את עצמה.
  listener.stop();
  setMood('speaking');
  if (focus) board.focus(focus);
  await narrator.play(segments, {
    onSegment(segment) {
      if (captions) caption(who, segment.text);
      board.focus(segment.panel ?? focus, segment.storyId);
    },
    onEnd() {
      restMood();
      board.focus(null);
      resumeListening();
    },
  });
}

function hush() {
  narrator.stop();
  restMood();
  board.focus(null);
  resumeListening();
}

// ---------- בקשות ----------

function suggest(list = []) {
  $('suggestions').replaceChildren(...list.map(({ label, command }) => h('button', { class: 'btn', type: 'button', onclick: () => submit(command) }, label)));
}

function applyAnswer(answer) {
  // כמה בקשות במשפט אחד חוזרות כרשימת תשובות, אחת לכל בקשה.
  const parts = answer.parts ?? [answer];
  if (parts.some(({ stopSpeech }) => stopSpeech)) hush();
  suggest(parts.flatMap(({ suggestions }) => suggestions ?? []));
  spotlight.results(parts);
  for (const { open, system, screen, compose, approval, result } of parts) {
    if (open) drawer.open(open);
    if (system) setSystem(system);
    if (screen) onScreen[screen]();
    if (compose) composer.open(compose);
    if (approval) approvals.show(approval);
    if (result?.result?.output) spotlight.output(result.preview.summary, result.result.message, result.result.output);
  }
  // תשובה קצרה בלי נתונים נשארת בכתובית. כל השאר נפתח בחלון, כדי שאפשר יהיה לקרוא ולבדוק.
  if (answer.ai && (answer.ai.text.length > 160 || answer.ai.quotes.length || answer.ai.topics.length || answer.ai.files)) spotlight.ai(answer.ai);
  return narrate(answer.segments ?? [], { focus: answer.focus ?? null, who: answer.ai ? 'AI' : undefined });
}

/** התקדמות ותשובה של ה-AI. מסך אחר לא מגיב לבקשה שלא נשלחה ממנו. */
function onAi({ id, status, text, answer }) {
  if (!aiRuns.has(id)) return;
  if (status === 'done') aiRuns.delete(id);
  else aiRuns.set(id, status);
  if (status === 'working') {
    if (!narrator.speaking) {
      setMood('thinking');
      caption('AI', text);
    }
  } else if (answer) applyAnswer(answer);
  else {
    // הבקשה נעצרה, ולכן אין תשובה. "חושב…" לא נשאר על המסך.
    if ($('caption-who').textContent === 'AI') caption('', '');
    restMood();
  }
}

async function submit(text) {
  const request = text.trim();
  if (!request) return;
  hush();
  suggest();
  caption('בקשה', request);
  setMood('thinking');
  // המזהה נקבע כאן, כי העדכון הראשון של ה-AI יכול להגיע לפני התשובה לבקשה עצמה.
  const run = crypto.randomUUID();
  aiRuns.set(run, 'asked');
  try {
    const answer = await post('/command', { text: request, run });
    if (answer.thinking) {
      if (aiRuns.get(run) === 'asked') aiRuns.set(run, 'working');
      return;
    }
    aiRuns.delete(run);
    await applyAnswer(answer);
  } catch (error) {
    aiRuns.delete(run);
    caption('', error.message);
    toast(error.message, { bad: true });
  }
  if (body.dataset.mood === 'thinking') restMood();
}

async function propose(action, params) {
  try {
    await applyAnswer(await post('/actions', { action, params }));
  } catch (error) {
    toast(error.message, { bad: true });
  }
}

/** פתיחת השיחה ב-WhatsApp, רק במסך שנתן את האישור השני. */
function openPrepared(url) {
  if (!/^https?:/i.test(url)) {
    location.assign(url);
    return;
  }
  if (!window.open(url, '_blank')) toast('הדפדפן חסם את פתיחת WhatsApp', { action: { label: 'לפתוח עכשיו', run: () => window.open(url, '_blank') } });
}

const approvals = createApprovals({
  onChange(waiting) {
    const button = $('pending');
    button.hidden = waiting.length === 0;
    button.textContent = waiting.length === 1 ? 'פעולה אחת ממתינה לאישור' : `${waiting.length} פעולות ממתינות לאישור`;
    orb.set({ alert: waiting.length ? 1 : 0 });
  },
  onResult(item) {
    if (item.result?.openUrl) openPrepared(item.result.openUrl);
    if (item.result?.output) spotlight.output(item.preview.summary, item.result.message, item.result.output);
    if (item.state === 'failed') toast(item.result.message, { bad: true });
    // ה-AI עוד מסכם את מה שקרה, ולכן כאן רק מציגים את התוצאה.
    if (item.origin === 'ai' && aiRuns.size) caption('ג׳רוויס', item.result.message);
    else narrate([{ panel: 'activity', text: item.result.message }]);
  },
});
const spotlight = createSpotlight({ propose });
const composer = createComposer({ getContacts: () => state.contacts, getSettings: () => state.settings, onPrepared: applyAnswer, openSettings: (tab) => drawer.open(tab) });
const drawer = createDrawer({
  state,
  onCommand(text) {
    $('command-text').value = text;
    $('command-text').focus();
  },
  onSettings: setSettings,
  onTutorial: () => startHands({ teach: true }),
});

// ---------- שליטה בידיים ----------

const modalOpen = () => document.querySelector('dialog:modal') !== null;
let handsWanted = false;

const hands = createHands({
  board,
  canvas: $('hands-layer'),
  // חלון פתוח, ובמיוחד חלון אישור, מקבל רק עכבר ומקלדת.
  isPaused: () => body.dataset.stage !== 'active' || modalOpen(),
  onTap: tapByHand,
  onEvent: (event) => tutorial.notice(event),
  onState(state, message) {
    const button = $('hands');
    button.textContent = { off: 'שליטה בידיים', starting: 'מפעיל מצלמה…', on: 'המצלמה פועלת' }[state];
    button.title = state === 'off' ? '' : 'לחיצה מכבה את המצלמה';
    button.classList.toggle('live', state === 'on');
    if (message) toast(message, { bad: true });
  },
});
const tutorial = createTutorial({
  card: $('tutorial'),
  hands,
  board,
  // הטקסט כבר מופיע בכרטיס ההדרכה, ולכן הוא רק מוקרא.
  say: (text) => (state.settings.voice.enabled && hebrewVoices().length ? narrate([{ text }], { captions: false }) : hush()),
  onClose: hush,
});

/** בפעם הראשונה ההדרכה נפתחת לבד. */
async function startHands({ teach = localStorage.getItem('jarvis-hands-learned') !== 'yes' } = {}) {
  if (!board.free) {
    toast('כדי להזיז פאנלים צריך חלון רחב יותר');
    return;
  }
  handsWanted = true;
  if ((await hands.start()) && teach) tutorial.start();
}

function stopHands() {
  handsWanted = false;
  tutorial.close();
  hands.stop();
}

/** לחיצה באוויר. target ריק הוא הכדור. */
function tapByHand(target) {
  if (!target) {
    const count = board.unhide();
    if (count) tutorial.notice({ type: 'restored' });
    else toast('אין פאנלים מוסתרים');
  } else if (target.matches('a')) {
    propose('open_url', { url: target.href });
  } else target.click();
}

const onScreen = { handsOn: () => startHands(), handsOff: stopHands, handsTutorial: () => startHands({ teach: true }), tidy: () => board.reset() };

// ---------- ציור ----------

const draw = {
  top: () => board.update(topPanel(state.news)),
  categories: () => categoryPanels(state.news, state.categories).forEach(board.update),
  news() {
    draw.top();
    draw.categories();
  },
  markets() {
    board.update(marketsPanel(state.markets));
    board.update(watchlistPanel(state.markets, { onAdd: addSymbol, onRemove: removeSymbol }));
  },
  system: () => board.update(computerPanel(state.system, state.battery)),
  activity: () => board.update(activityPanel(state.log)),
};

function updateLayoutButton() {
  $('tidy').hidden = !board.changed;
}

async function addSymbol(symbol, form) {
  const button = form.querySelector('button');
  button.disabled = true;
  try {
    const added = await post('/watchlist', { symbol });
    form.reset();
    document.activeElement?.blur();
    draw.markets();
    toast(`${added.name} נוסף לרשימה`);
  } catch (error) {
    toast(error.message, { bad: true });
  } finally {
    button.disabled = false;
  }
}

async function removeSymbol(entry) {
  try {
    await api('DELETE', `/watchlist/${encodeURIComponent(entry.symbol)}`);
    toast(`${entry.name} הוסר מהרשימה`, { action: { label: 'להחזיר', run: () => post('/watchlist', { symbol: entry.symbol, name: entry.name }).catch((error) => toast(error.message, { bad: true })) } });
  } catch (error) {
    toast(error.message, { bad: true });
  }
}

function setMarkets(markets) {
  state.markets = markets;
  draw.markets();
  const unusual = [...markets.overview, ...markets.watchlist].filter((entry) => entry.unusual);
  // התראה רק על תנועה חדשה, ולא על מה שכבר היה כשהמסך נפתח.
  if (unusualSeen) {
    for (const entry of unusual) {
      if (!unusualSeen.has(entry.symbol)) toast(`תנועה חריגה: ${entry.name} ${entry.quote.changePct > 0 ? 'עלייה' : 'ירידה'} של ${Math.abs(entry.quote.changePct).toFixed(2)}%`);
    }
  }
  if (markets.updatedAt) unusualSeen = new Set(unusual.map((entry) => entry.symbol));
}

function setSystem(system) {
  state.system = system;
  draw.system();
}

function setSettings(settings) {
  state.settings = settings;
  const { enabled } = settings.voice;
  $('toggle-voice').textContent = enabled ? 'הקראה פועלת' : 'הקראה כבויה';
  $('toggle-voice').setAttribute('aria-pressed', String(enabled));
  updateListening();
}

function setLog(log) {
  state.log = log;
  draw.activity();
  drawer.refresh('log');
}

/** עדכון שהגיע לפני שהתמונה המלאה נטענה מחכה לה, כדי שלא יידרס. */
let loaded = false;
const early = [];
const afterLoad = (handler) => (data) => (loaded ? handler(data) : early.push(() => handler(data)));

async function load() {
  const next = await get('/state');
  Object.assign(state, { categories: next.categories, news: next.news, contacts: next.contacts, log: next.log });
  setSettings(next.settings);
  state.markets = next.markets;
  // סדר הציור הראשון קובע את הסדר על המסך ובמעבר עם המקלדת.
  draw.top();
  draw.markets();
  draw.system();
  draw.categories();
  draw.activity();
  setMarkets(next.markets);
  approvals.load(next.approvals);
  drawBoot();
  loaded = true;
  // תשובה שהגיעה בזמן שהחיבור לשרת היה מנותק.
  for (const id of aiRuns.keys()) if (aiRuns.get(id) !== 'asked' && id !== next.ai?.id) aiRuns.delete(id);
  if (next.ai) onAi(next.ai);
  if (body.dataset.mood === 'thinking') restMood();
  for (const update of early.splice(0)) update();
}

// ---------- מסך ההמתנה ----------

/** השורות שליד הכדור. כל שורה היא מצב אמיתי, ולא אנימציה. */
function drawBoot() {
  const { news, markets, settings } = state;
  const ready = markets.overview.filter((entry) => entry.quote).length;
  const lines = [
    news.updatedAt ? `חדשות: ${news.sourcesOk} מתוך ${news.sourcesTotal} מקורות ענו` : news.refreshing ? 'חדשות: קורא מקורות' : 'חדשות: אין חיבור למקורות',
    ready ? `שווקים: ${ready} מתוך ${markets.overview.length} מחירים` : markets.refreshing ? 'שווקים: טוען מחירים' : 'שווקים: אין חיבור לספק הנתונים',
    settings.mailReady ? 'מייל: מחובר' : 'מייל: לא מחובר',
    settings.aiProblem ? 'AI: לא עובד, הסיבה בהגדרות' : settings.aiReady ? `AI: מחובר ל-${settings.aiService}` : 'AI: לא מחובר',
  ];
  $('boot').replaceChildren(...lines.map((line) => h('li', null, line)));
}

let waking = false;
async function wake() {
  if (body.dataset.stage !== 'standby' || waking) return;
  waking = true;
  stopClaps();
  if (state.settings?.voice.enabled) chime();
  body.dataset.stage = 'waking';
  orb.set({ open: 1, energy: 0.7 });
  const answer = await post('/briefing').catch((error) => ({ segments: [{ panel: null, text: error.message }] }));
  $('greeting').textContent = answer.segments[0]?.text ?? '';
  await new Promise((resolve) => setTimeout(resolve, 1_400));
  body.dataset.stage = 'active';
  orb.set({ open: 0 });
  waking = false;
  pollSystem();
  if (handsWanted || state.settings?.hands.auto) startHands({ teach: false });
  await narrate(answer.segments);
}

function sleep() {
  hush();
  listener.stop();
  spotlight.close();
  tutorial.close();
  hands.stop();
  if (aiRuns.size) post('/stop').catch((error) => toast(error.message, { bad: true }));
  $('greeting').textContent = '';
  body.dataset.stage = 'standby';
  drawBoot();
  updateListening();
  $('wake').focus();
}

// ---------- מיקרופון ----------

const consentKey = 'jarvis-speech-consent';
const listener = new Listener({
  onState(active) {
    $('mic').setAttribute('aria-pressed', String(active));
    $('mic').textContent = active ? 'מקשיב…' : 'דיבור';
    if (active && pushToTalk) setMood('listening');
    else if (body.dataset.mood === 'listening') setMood('idle');
    if (pushToTalk && !active && !listener.wanted) {
      pushToTalk = false;
      caption('', 'לא נשמע דיבור');
    }
  },
  onInterim: (text) => caption('בקשה', text),
  onFinal: hear,
  onError: (message) => toast(message, { bad: true }),
});

const NAME = /^(?:(?:היי|הי|הלו|אוקיי|hey|hi)\s+)?(?:ג[׳']?רוויס|ג[׳']?ארוויס|jarvis)[\s,:]*/i;
const WAKE_PHRASE = /daddy.?s home|wake up|התעורר|תתעורר|קום/i;
let pushToTalk = false;

function hear(text) {
  if (pushToTalk) {
    pushToTalk = false;
    submit(text);
    return;
  }
  // בהאזנה קבועה מגיבים רק למשפט שפונה למערכת בשם.
  const named = NAME.test(text);
  if (body.dataset.stage === 'standby') {
    if (named || WAKE_PHRASE.test(text)) wake();
  } else if (named) {
    submit(text.replace(NAME, '') || 'עזרה');
  }
}

function talk() {
  if (!canListen) {
    toast('הדפדפן הזה לא תומך בזיהוי דיבור. כדאי לנסות ב-Chrome או ב-Edge.', { bad: true });
    return;
  }
  if (pushToTalk) {
    pushToTalk = false;
    hush();
    if (!state.settings.voice.alwaysListen) listener.stop();
    return;
  }
  const start = () => {
    hush();
    pushToTalk = true;
    setMood('listening');
    caption('', 'אפשר לדבר עכשיו');
    if (!listener.active) listener.start({ continuous: state.settings.voice.alwaysListen });
  };
  if (localStorage.getItem(consentKey) === 'yes') {
    start();
    return;
  }
  toast('זיהוי הדיבור נעשה בשירות של הדפדפן (למשל Google ב-Chrome), ולכן הקול נשלח אליו.', { action: { label: 'מובן, להפעיל', run: () => { localStorage.setItem(consentKey, 'yes'); start(); } } });
}

function resumeListening() {
  if (state.settings?.voice.alwaysListen && !narrator.speaking && !listener.active) listener.start({ continuous: true });
}

function stopClaps() {
  claps?.stop();
  claps = null;
}

/** מפעיל את ההאזנה למחיאות כף רק במסך ההמתנה, ורק אם כבר ניתנה הרשאה למיקרופון. */
async function updateListening({ ask = false } = {}) {
  const wanted = state.settings.voice.clapWake && body.dataset.stage === 'standby';
  const button = $('enable-clap');
  if (!wanted) {
    stopClaps();
    button.hidden = true;
    $('wake-hint').textContent = 'לחיצה או מקש רווח';
  } else if (!claps) {
    const permission = await navigator.permissions?.query({ name: 'microphone' }).then((result) => result.state, () => 'prompt');
    if (ask || permission === 'granted') {
      const started = await listenForClaps(wake);
      if (claps || body.dataset.stage !== 'standby') started?.stop();
      else claps = started;
      if (ask && !started) toast('אין גישה למיקרופון, ולכן מחיאות כף לא יעירו את המערכת', { bad: true });
    }
    button.hidden = Boolean(claps?.running);
    $('wake-hint').textContent = claps?.running ? 'שתי מחיאות כף, לחיצה או מקש רווח' : 'לחיצה או מקש רווח';
  }
  if (state.settings.voice.alwaysListen) resumeListening();
  else if (!pushToTalk) listener.stop();
}

// ---------- מצב המחשב ----------

async function pollSystem() {
  if (body.dataset.stage !== 'active' || document.hidden) return;
  await get('/system').then(setSystem, () => {});
}

async function watchBattery() {
  const battery = await navigator.getBattery?.().catch(() => null);
  if (!battery) return;
  const update = () => {
    state.battery = { percent: Math.round(battery.level * 100), charging: battery.charging };
    if (loaded) draw.system();
  };
  battery.addEventListener('levelchange', update);
  battery.addEventListener('chargingchange', update);
  // מחשב נייח מדווח על סוללה מלאה בטעינה, ואז אין מה להציג.
  if (!(battery.level === 1 && battery.charging && battery.chargingTime === 0)) update();
}

// ---------- אירועים ----------

function tickClock() {
  const now = new Date();
  $('clock').textContent = now.toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit', hour12: false });
  $('date').textContent = now.toLocaleDateString('he-IL', { weekday: 'long', day: 'numeric', month: 'long' });
}

$('wake').addEventListener('click', wake);
$('enable-clap').addEventListener('click', () => updateListening({ ask: true }));
$('sleep').addEventListener('click', sleep);
$('open-settings').addEventListener('click', () => drawer.open('general'));
$('tidy').addEventListener('click', board.reset);
$('hands').addEventListener('click', () => (hands.state === 'off' ? startHands() : stopHands()));
$('pending').addEventListener('click', () => approvals.show());
$('mic').addEventListener('click', talk);
$('quick-briefing').addEventListener('click', () => submit('תדריך'));
$('quick-message').addEventListener('click', () => composer.open());
$('quick-help').addEventListener('click', () => drawer.open('help'));
$('quick-stop').addEventListener('click', () => submit('עצור הכול'));
$('toggle-voice').addEventListener('click', async () => {
  const enabled = !state.settings.voice.enabled;
  if (!enabled) hush();
  try {
    setSettings(await api('PATCH', '/settings', { voice: { enabled } }));
    if (enabled && !hebrewVoices().length) toast('בדפדפן הזה אין קול בעברית, ולכן מוצגות כתוביות בלבד. ההסבר נמצא בהגדרות.');
  } catch (error) {
    toast(error.message, { bad: true });
  }
});
$('refresh').addEventListener('click', async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  button.textContent = 'מרענן…';
  const results = await Promise.allSettled([post('/news/refresh'), post('/markets/refresh')]);
  for (const result of results) if (result.status === 'rejected') toast(result.reason.message, { bad: true });
  button.disabled = false;
  button.textContent = 'רענון';
});
$('command').addEventListener('submit', (event) => {
  event.preventDefault();
  const input = $('command-text');
  submit(input.value);
  input.value = '';
});
document.addEventListener('keydown', (event) => {
  const typing = /^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(document.activeElement?.tagName ?? '');
  if (body.dataset.stage === 'standby' && event.code === 'Space' && !document.querySelector('dialog[open]') && !typing) {
    event.preventDefault();
    wake();
  } else if (event.key === 'Escape' && body.dataset.stage === 'active' && !modalOpen()) {
    if (spotlight.isOpen) spotlight.close();
    else hush();
  } else if (event.key === '/' && !typing && body.dataset.stage === 'active') {
    event.preventDefault();
    $('command-text').focus();
  }
});

// המצלמה פועלת רק כשהמסך הזה באמת מוצג.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) hands.stop();
  else if (handsWanted && body.dataset.stage === 'active') hands.start();
});

onVoicesChanged(() => drawer.refresh('general'));
updateLayoutButton();
tickClock();
setInterval(tickClock, 1_000);
setInterval(pollSystem, 15_000);
// "לפני 5 דקות" ממשיך להתעדכן גם בלי נתונים חדשים.
setInterval(() => loaded && draw.news(), 60_000);
watchBattery();

connectEvents({
  onOpen() {
    $('offline').hidden = true;
    load().catch((error) => toast(error.message, { bad: true }));
  },
  onLost() {
    $('offline').hidden = false;
  },
  handlers: {
    news: afterLoad((news) => {
      state.news = news;
      draw.news();
      drawBoot();
      drawer.refresh('news');
    }),
    markets: afterLoad((markets) => {
      setMarkets(markets);
      drawBoot();
    }),
    approval: afterLoad(approvals.receive),
    log: afterLoad((entry) => setLog([entry, ...state.log].slice(0, 100))),
    settings: afterLoad((settings) => {
      setSettings(settings);
      drawBoot();
    }),
    ai: afterLoad(onAi),
    contacts: afterLoad((contacts) => {
      state.contacts = contacts;
      drawer.refresh('contacts');
    }),
  },
});
