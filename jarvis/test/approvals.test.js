import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defineAction } from '../server/actions/define.js';
import { ApprovalEngine, consumeGrant } from '../server/approvals.js';
import { UserError } from '../server/errors.js';
import { NOW } from './helpers.js';

function setup({ run } = {}) {
  const sent = [];
  const log = [];
  let clock = NOW;
  const make = (id, minApprovals, extra = {}) =>
    defineAction({
      id,
      title: id,
      minApprovals,
      editable: ['text'],
      validate: (params) => {
        if (typeof params?.text !== 'string' || !params.text.trim()) throw new UserError('חסר תוכן');
        return { to: params.to ?? 'dana', text: params.text };
      },
      preview: (params) => ({ summary: `${id} ${params.to}`, fields: [{ label: 'תוכן', value: params.text }] }),
      run: run ?? (async (params) => {
        sent.push(params);
        return { message: 'נשלח' };
      }),
      ...extra,
    });
  const actions = new Map([make('send', 2), make('note', 1), make('open', 0, { approvalsFor: (_params, origin) => (origin === 'ai' ? 1 : 0) })].map((action) => [action.id, action]));
  const engine = new ApprovalEngine({ actions, now: () => clock, log: { add: (entry) => log.push(entry) } });
  return { engine, sent, log, actions, advance: (ms) => (clock += ms) };
}
const send = (engine, text = 'שלום', extra = {}) => engine.propose({ action: 'send', params: { text }, origin: 'user', ...extra });
const isConflict = (pattern) => (error) => error instanceof UserError && error.status === 409 && pattern.test(error.message);

test('הודעה נשלחת רק אחרי שני אישורים, ופעם אחת בלבד', async () => {
  const { engine, sent, log, advance } = setup();
  const item = await send(engine);
  assert.equal(item.state, 'awaiting_first');
  assert.equal(sent.length, 0);

  const { approval, secondToken } = await engine.approveFirst(item.id, { digest: item.digest });
  assert.equal(approval.state, 'awaiting_second');
  assert.equal(sent.length, 0, 'אישור אחד לא מספיק');

  advance(2_000);
  const attempts = await Promise.allSettled([
    engine.approveSecond(item.id, { digest: item.digest, token: secondToken }),
    (async () => engine.approveSecond(item.id, { digest: item.digest, token: secondToken }))(),
  ]);
  assert.deepEqual(attempts.map((attempt) => attempt.status), ['fulfilled', 'rejected']);
  assert.deepEqual(sent, [{ to: 'dana', text: 'שלום' }]);
  assert.equal(engine.list()[0].state, 'done');
  assert.deepEqual(log.map((entry) => entry.status), ['done']);
});

test('אי אפשר לדלג לאישור השני, לחזור על הראשון או לאשר בלי מפתח', async () => {
  const { engine, sent, advance } = setup();
  const item = await send(engine);
  await assert.rejects(engine.approveSecond(item.id, { digest: item.digest, token: 'x' }), isConflict(/לא ממתינה/));
  await engine.approveFirst(item.id, { digest: item.digest });
  await assert.rejects(engine.approveFirst(item.id, { digest: item.digest }), isConflict(/לא ממתינה/));
  advance(2_000);
  for (const token of [undefined, '', 'wrong']) {
    await assert.rejects(engine.approveSecond(item.id, { digest: item.digest, token }), isConflict(/לא תקין/));
  }
  assert.equal(sent.length, 0);
});

test('לחיצה כפולה מהירה לא נחשבת אישור שני', async () => {
  const { engine, sent, advance } = setup();
  const item = await send(engine);
  const { secondToken } = await engine.approveFirst(item.id, { digest: item.digest });
  advance(300);
  await assert.rejects(engine.approveSecond(item.id, { digest: item.digest, token: secondToken }), isConflict(/מהר מדי/));
  assert.equal(sent.length, 0);
});

test('המפתח של האישור השני לא נחשף ברשימה', async () => {
  const { engine } = setup();
  const item = await send(engine);
  const { secondToken } = await engine.approveFirst(item.id, { digest: item.digest });
  assert.ok(secondToken.length >= 32);
  assert.ok(!JSON.stringify(engine.list()).includes(secondToken));
});

test('עריכה אחרי האישור הראשון מחזירה להתחלה, ורק הנוסח החדש נשלח', async () => {
  const { engine, sent, advance } = setup();
  const item = await send(engine, 'נוסח ישן');
  const first = await engine.approveFirst(item.id, { digest: item.digest });
  const edited = await engine.edit(item.id, { text: 'נוסח חדש' });
  assert.equal(edited.state, 'awaiting_first');
  assert.notEqual(edited.digest, item.digest);
  advance(2_000);
  await assert.rejects(engine.approveSecond(item.id, { digest: edited.digest, token: first.secondToken }), isConflict(/לא ממתינה/));
  await assert.rejects(engine.approveFirst(item.id, { digest: item.digest }), isConflict(/התוכן השתנה/));
  const again = await engine.approveFirst(item.id, { digest: edited.digest });
  advance(2_000);
  await engine.approveSecond(item.id, { digest: edited.digest, token: again.secondToken });
  assert.deepEqual(sent.map((params) => params.text), ['נוסח חדש']);
});

test('עריכה לא תקינה או של שדה נעול לא משנה דבר', async () => {
  const { engine } = setup();
  const item = await send(engine);
  await assert.rejects(engine.edit(item.id, { to: 'someone-else' }), /לא ניתן לעריכה/);
  await assert.rejects(engine.edit(item.id, { text: ' ' }), /חסר תוכן/);
  const [current] = engine.list();
  assert.equal(current.state, 'awaiting_first');
  assert.equal(current.digest, item.digest);
});

test('אי אפשר לאשר בזמן שעריכה עוד נבדקת, וביטול באמצע עריכה מנצח', async () => {
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  let slow = false;
  const { engine, actions, sent } = setup();
  const original = actions.get('send');
  actions.set('send', { ...original, validate: async (params, context) => {
    if (slow) await gate;
    return original.validate(params, context);
  } });
  const item = await send(engine);
  slow = true;
  const editing = engine.edit(item.id, { text: 'אחר' });
  await assert.rejects(engine.approveFirst(item.id, { digest: item.digest }), isConflict(/לא ממתינה/));
  engine.cancel(item.id);
  release();
  await assert.rejects(editing, /בוטלה/);
  assert.equal(engine.list()[0].state, 'cancelled');
  assert.equal(sent.length, 0);
});

test('אישור שפג תוקפו לא מבוצע', async () => {
  const { engine, sent, advance } = setup();
  const one = await send(engine, 'א');
  advance(11 * 60_000);
  await assert.rejects(engine.approveFirst(one.id, { digest: one.digest }), isConflict(/עבר הזמן/));
  const two = await send(engine, 'ב');
  const { secondToken } = await engine.approveFirst(two.id, { digest: two.digest });
  advance(3 * 60_000);
  await assert.rejects(engine.approveSecond(two.id, { digest: two.digest, token: secondToken }), isConflict(/עבר הזמן/));
  assert.equal(sent.length, 0);
});

test('ביטול ו"עצור הכול" משאירים את הכול לא מבוצע', async () => {
  const { engine, sent } = setup();
  const one = await send(engine, 'א');
  await send(engine, 'ב');
  engine.cancel(one.id);
  assert.equal(engine.cancelAll(), 1);
  await assert.rejects(engine.approveFirst(one.id, { digest: one.digest }), isConflict(/בוטלה/));
  assert.deepEqual(engine.list().map((item) => item.state), ['cancelled', 'cancelled']);
  assert.equal(sent.length, 0);
});

test('רמות: אישור אחד, ביצוע מיידי, והחמרה כשה-AI מבקש', async () => {
  const { engine, sent } = setup();
  const note = await engine.propose({ action: 'note', params: { text: 'פתק' }, origin: 'user' });
  await engine.approveFirst(note.id, { digest: note.digest });
  assert.equal(sent.length, 1);
  assert.equal((await engine.propose({ action: 'open', params: { text: 'אתר' }, origin: 'user' })).state, 'done');
  assert.equal((await engine.propose({ action: 'open', params: { text: 'אתר אחר' }, origin: 'ai' })).state, 'awaiting_first');
  await assert.rejects(engine.propose({ action: 'send', params: { text: 'x' } }), /מקור הבקשה חסר/);
  await assert.rejects(engine.propose({ action: 'nope', params: {}, origin: 'user' }), /לא מוכרת/);
});

test('בקשה זהה שכבר ממתינה לא נפתחת פעמיים, וחזרה על פעולה שבוצעה מסומנת באזהרה', async () => {
  const { engine, advance } = setup();
  const item = await send(engine);
  assert.equal((await send(engine)).id, item.id);
  const { secondToken } = await engine.approveFirst(item.id, { digest: item.digest });
  advance(2_000);
  await engine.approveSecond(item.id, { digest: item.digest, token: secondToken });
  const repeat = await send(engine);
  assert.notEqual(repeat.id, item.id);
  assert.match(repeat.preview.warnings.join(), /כבר בוצעה/);
});

test('כישלון בביצוע מדווח ככישלון ולא כהצלחה', async () => {
  const { engine, log, advance } = setup({ run: async () => {
    throw Object.assign(new Error('x'), { code: 'ECONNREFUSED' });
  } });
  const item = await send(engine);
  const { secondToken } = await engine.approveFirst(item.id, { digest: item.digest });
  advance(2_000);
  const { approval } = await engine.approveSecond(item.id, { digest: item.digest, token: secondToken });
  assert.equal(approval.state, 'failed');
  assert.match(approval.result.message, /נכשלה: החיבור נדחה/);
  assert.equal(log.at(-1).status, 'failed');
  assert.equal((await engine.waitSettled(item.id)).state, 'failed');
});

test('אי אפשר להפעיל פעולה ישירות, עם היתר מזויף או עם היתר משומש', async () => {
  const { actions, sent } = setup();
  const action = actions.get('send');
  for (const grant of [undefined, null, {}, 'x']) await assert.rejects(action.execute({ to: 'dana', text: 'x' }, grant), /אין היתר/);
  assert.throws(() => consumeGrant({}, 'send', {}, 2), /אין היתר/);
  assert.equal(sent.length, 0);

  let captured;
  const engine = new ApprovalEngine({ actions: new Map([['open', { ...actions.get('open'), execute: async (_params, grant) => ((captured = grant), { message: '' }) }]]) });
  await engine.propose({ action: 'open', params: { text: 'x' }, origin: 'user' });
  await assert.rejects(action.execute({ to: 'dana', text: 'x' }, captured), /התוכן השתנה/);
  await assert.rejects(actions.get('open').execute({ to: 'dana', text: 'x' }, captured), /אין היתר/);
  engine.close();
});
