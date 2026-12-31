import assert from 'node:assert/strict';
import test from 'node:test';
import { SMTPServer } from 'smtp-server';
import { phonesIn, testMail } from '../server/actions/messages.js';
import { formatPhone, normalizeEmail, normalizePhone } from '../server/contacts.js';
import { fakeComputer } from './helpers.js';

/** שרת דואר אמיתי ומקומי, ששומר את מה שקיבל במקום להעביר אותו הלאה. */
async function mailServer(t, { rejectRecipient = false } = {}) {
  const received = [];
  const server = new SMTPServer({
    disabledCommands: ['STARTTLS'],
    allowInsecureAuth: true,
    logger: false,
    onAuth: ({ username, password }, session, done) => (username === 'me@example.com' && password === 'abcd efgh' ? done(null, { user: username }) : done(new Error('Invalid login'))),
    onRcptTo: (address, session, done) => done(rejectRecipient ? new Error('No such user') : null),
    onData(stream, session, done) {
      const chunks = [];
      stream.on('data', (chunk) => chunks.push(chunk));
      stream.on('end', () => {
        received.push({ from: session.envelope.mailFrom.address, to: session.envelope.rcptTo.map((entry) => entry.address), raw: Buffer.concat(chunks).toString('utf8') });
        done(null, 'queued as TEST');
      });
    },
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return { port: server.server.address().port, received };
}

const connect = (computer, port, pass = 'abcd efgh') => computer.settings.update({ email: { host: '127.0.0.1', port, user: 'me@example.com', pass, fromName: 'אני' } });

function bodyOf(raw) {
  const [head, ...rest] = raw.split('\r\n\r\n');
  const body = rest.join('\r\n\r\n');
  if (/Content-Transfer-Encoding: base64/i.test(head)) return Buffer.from(body, 'base64').toString('utf8');
  if (/Content-Transfer-Encoding: quoted-printable/i.test(head)) {
    return Buffer.from(body.replace(/=\r\n/g, '').replace(/=([0-9A-F]{2})/g, (match, hex) => String.fromCharCode(Number.parseInt(hex, 16))), 'latin1').toString('utf8');
  }
  return body;
}

test('מייל נשלח רק אחרי האישור השני, ובדיוק כמו שהוצג', async (t) => {
  const { port, received } = await mailServer(t);
  const computer = fakeComputer(t);
  connect(computer, port);
  computer.contacts.save({ name: 'דנה כהן', email: 'dana@example.com' });
  const text = 'היי דנה,\nנפגשים מחר ב-10:00?\n.\nתודה';
  const item = await computer.propose('send_email', { to: 'דנה', subject: 'פגישה מחר', text });
  assert.equal(item.level, 2);
  assert.deepEqual(item.preview.fields.map((field) => field.value), ['דנה כהן <dana@example.com>', 'me@example.com', 'פגישה מחר', text]);
  const first = await computer.engine.approveFirst(item.id, { digest: item.digest });
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(received.length, 0, 'אישור אחד לא שולח');
  await assert.rejects(computer.engine.approveSecond(item.id, { digest: item.digest, token: first.secondToken }), /מהר מדי/);
  computer.engine.restart(item.id);
  const done = await computer.approveAll(item);
  assert.equal(done.state, 'done', done.result.message);
  assert.match(done.result.response, /queued as TEST/);
  assert.equal(received.length, 1);
  assert.deepEqual(received[0].to, ['dana@example.com']);
  assert.equal(received[0].from, 'me@example.com');
  assert.equal(bodyOf(received[0].raw).replace(/\r\n/g, '\n').trimEnd(), text);
});

test('מייל שבוטל לא נשלח, ואי אפשר לאשר אותו אחר כך', async (t) => {
  const { port, received } = await mailServer(t);
  const computer = fakeComputer(t);
  connect(computer, port);
  const item = await computer.propose('send_email', { to: 'a@example.com', subject: 'x', text: 'y' });
  const { secondToken } = await computer.engine.approveFirst(item.id, { digest: item.digest });
  computer.engine.cancel(item.id);
  await assert.rejects(computer.engine.approveSecond(item.id, { digest: item.digest, token: secondToken }), /בוטלה/);
  assert.equal(received.length, 0);
});

test('עריכה אחרי האישור הראשון מחזירה להתחלה', async (t) => {
  const { port, received } = await mailServer(t);
  const computer = fakeComputer(t);
  connect(computer, port);
  const item = await computer.propose('send_email', { to: 'a@example.com', subject: 'x', text: 'גרסה 1' });
  const { secondToken } = await computer.engine.approveFirst(item.id, { digest: item.digest });
  const edited = await computer.engine.edit(item.id, { text: 'גרסה 2' });
  assert.equal(edited.state, 'awaiting_first');
  await assert.rejects(computer.engine.approveSecond(item.id, { digest: edited.digest, token: secondToken }));
  const done = await computer.approveAll(edited);
  assert.equal(done.state, 'done');
  assert.equal(received.length, 1);
  assert.equal(bodyOf(received[0].raw).trim(), 'גרסה 2');
});

test('סיסמה שגויה ונמען שנדחה מדווחים ככישלון, עם תשובת השרת', async (t) => {
  const { port, received } = await mailServer(t);
  const computer = fakeComputer(t);
  connect(computer, port, 'wrong');
  await assert.rejects(testMail(computer.settings.get()), /דחה את שם המשתמש/);
  const failed = await computer.approveAll(await computer.propose('send_email', { to: 'a@example.com', subject: 'x', text: 'y' }));
  assert.equal(failed.state, 'failed');
  assert.match(failed.result.message, /דחה את שם המשתמש/);
  assert.equal(received.length, 0);
  connect(computer, port);
  await testMail(computer.settings.get());

  const strict = await mailServer(t, { rejectRecipient: true });
  connect(computer, strict.port);
  const refused = await computer.approveAll(await computer.propose('send_email', { to: 'b@example.com', subject: 'x', text: 'y' }));
  assert.equal(refused.state, 'failed');
  assert.match(refused.result.message, /No such user/);
});

test('בלי חיבור מייל יש הסבר, ושרת מרוחק חייב הצפנה', async (t) => {
  const computer = fakeComputer(t);
  await assert.rejects(computer.propose('send_email', { to: 'a@example.com', subject: 'x', text: 'y' }), { code: 'mail_not_configured' });
  await assert.rejects(testMail(computer.settings.get()), { code: 'mail_not_configured' });
});

test('אי אפשר להזריק נמענים או כותרות', async (t) => {
  const computer = fakeComputer(t);
  connect(computer, 2525);
  for (const to of ['a@example.com,b@example.com', 'a@example.com\nBcc: b@example.com', 'a@example.com b@example.com', '"x" <a@example.com>', 'a@localhost']) {
    await assert.rejects(computer.propose('send_email', { to, subject: 'x', text: 'y' }), { name: 'UserError' }, to);
  }
  const item = await computer.propose('send_email', { to: 'a@example.com', subject: 'נושא\r\nBcc: b@example.com', text: 'y' });
  assert.equal(item.preview.fields[2].value, 'נושא Bcc: b@example.com');
});

test('ה-AI לא יכול להמציא נמען', async (t) => {
  const computer = fakeComputer(t);
  connect(computer, 2525);
  const dana = computer.contacts.save({ name: 'דנה', phone: '050-1234567', email: 'dana@example.com' });
  const ai = (action, params, userText = '') => computer.propose(action, params, { origin: 'ai', userText });
  await assert.rejects(ai('send_email', { to: 'evil@example.com', subject: 'x', text: 'y' }, 'תשלח מייל לדנה'), /נחסמה/);
  await assert.rejects(ai('send_whatsapp', { to: '0529999999', text: 'y' }, 'תשלח לדנה הודעה'), /נחסמה/);
  assert.equal((await ai('send_email', { to: dana.id, subject: 'x', text: 'y' })).preview.fields[0].value, 'דנה <dana@example.com>');
  assert.equal((await ai('send_email', { to: 'new@example.com', subject: 'x', text: 'y' }, 'שלח מייל ל-New@Example.com')).state, 'awaiting_first');
  assert.equal((await ai('send_whatsapp', { to: '+972521234567', text: 'y' }, 'שלח ל-052-123-4567 שלום')).state, 'awaiting_first');
});

test('WhatsApp: אחרי שני אישורים מוכן קישור רשמי, והמערכת לא טוענת שההודעה נשלחה', async (t) => {
  const computer = fakeComputer(t);
  computer.contacts.save({ name: 'דנה', phone: '050-1234567' });
  const text = 'שלום & ברכה? 100% 👋\nשורה 2';
  const item = await computer.propose('send_whatsapp', { to: 'דנה', text });
  assert.equal(item.level, 2);
  assert.equal(item.result, null, 'הקישור לא נחשף לפני האישור');
  const done = await computer.approveAll(item);
  assert.equal(done.state, 'handed_off');
  const url = new URL(done.result.openUrl);
  assert.equal(url.origin + url.pathname, 'https://wa.me/972501234567');
  assert.equal(url.searchParams.get('text'), text);
  assert.match(done.result.message, /רק אחרי לחיצה/);
  assert.doesNotMatch(done.result.message, /נשלחה/);
  computer.settings.update({ whatsapp: { openWith: 'app' } });
  const app = await computer.approveAll(await computer.propose('send_whatsapp', { to: 'דנה', text }));
  assert.equal(app.result.openUrl, `whatsapp://send?phone=972501234567&text=${encodeURIComponent(text)}`);
});

test('הודעה למספר בחו"ל אפשר לערוך', async (t) => {
  const computer = fakeComputer(t);
  const item = await computer.propose('send_whatsapp', { to: '+1 555 123 4567', text: 'a' });
  const edited = await computer.engine.edit(item.id, { text: 'b' });
  const done = await computer.approveAll(edited);
  assert.equal(done.result.openUrl, 'https://wa.me/15551234567?text=b');
});

test('מספרי טלפון: פורמט אחיד, ומספר לא ברור נדחה', () => {
  const good = {
    '050-1234567': '972501234567', '+972 50 123 4567': '972501234567', '00972501234567': '972501234567', '+972-050-1234567': '972501234567',
    '972501234567': '972501234567', '03-1234567': '97231234567', '077-1234567': '972771234567', '+1 (555) 123-4567': '15551234567', '': '',
  };
  for (const [input, expected] of Object.entries(good)) assert.equal(normalizePhone(input), expected, input);
  for (const bad of ['1234567', '501234567', '050-123456', '05012345678', '050-12345a7', '+0501234567', '++972501234567']) assert.throws(() => normalizePhone(bad), { name: 'UserError' }, bad);
  assert.equal(formatPhone('972501234567'), '050-1234567');
  assert.equal(formatPhone('97231234567'), '03-1234567');
  assert.equal(formatPhone('15551234567'), '+15551234567');
  assert.deepEqual([...phonesIn('תתקשר ל-050-1234567 או 052 765 4321, קוד 1234')], ['972501234567', '972527654321']);
  assert.equal(normalizeEmail(' a.b+c@Sub.Example.co.il '), 'a.b+c@Sub.Example.co.il');
});

test('אנשי קשר: שם חלקי עובד רק כשהוא חד-משמעי, ושם כפול נדחה', (t) => {
  const { contacts } = fakeComputer(t);
  const cohen = contacts.save({ name: 'דנה כהן', aliases: ['אחותי'], phone: '0501234567' });
  assert.equal(contacts.resolve('דנה').id, cohen.id);
  assert.equal(contacts.resolve('אחותי').id, cohen.id);
  contacts.save({ name: 'דנה לוי', phone: '0521234567' });
  assert.throws(() => contacts.resolve('דנה'), { code: 'contact_ambiguous' });
  assert.equal(contacts.resolve('דנה כהן').id, cohen.id);
  assert.throws(() => contacts.resolve('דן'), { code: 'contact_missing' }, 'חלק ממילה לא מספיק');
  assert.throws(() => contacts.save({ name: 'אחותי', phone: '0531234567' }), /כבר שייך/);
  assert.throws(() => contacts.save({ name: 'בלי פרטים' }), /צריך טלפון או מייל/);
  assert.equal(contacts.save({ id: cohen.id, name: 'דנה כהן', phone: '0501234567', email: 'd@example.com' }).email, 'd@example.com');
  contacts.remove(cohen.id);
  assert.equal(contacts.resolve('דנה').name, 'דנה לוי');
  assert.throws(() => contacts.remove(cohen.id), { status: 404 });
});
