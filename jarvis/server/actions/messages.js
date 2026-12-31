import nodemailer from 'nodemailer';
import { formatPhone, normalizeEmail, normalizePhone } from '../contacts.js';
import { UserError } from '../errors.js';
import { defineAction } from './define.js';

const MAX_TEXT = 20_000;
const MAX_WHATSAPP_TEXT = 4_000;

function messageText(value, max) {
  const text = typeof value === 'string' ? value.replace(/\r\n?/g, '\n').trim() : '';
  if (!text) throw new UserError('ההודעה ריקה. מה לכתוב?');
  if (text.length > max) throw new UserError(`ההודעה ארוכה מדי (עד ${max.toLocaleString('he-IL')} תווים)`);
  return text;
}

// תווים שהופכים כיוון של טקסט יכולים להסתיר מה באמת כתוב בהודעה.
const directionTricks = (text) => (/[\u202a-\u202e\u2066-\u2069]/.test(text) ? ['יש בטקסט תווים נסתרים שמשנים את סדר ההצגה שלו'] : []);

export const mailReady = ({ email }) => Boolean(email.host && email.user && email.pass);

export function createMailTransport({ email }) {
  if (!mailReady({ email })) throw new UserError('המייל עוד לא מחובר. אפשר לחבר אותו בהגדרות.', { code: 'mail_not_configured' });
  const isLoopback = email.host === 'localhost' || email.host === '127.0.0.1';
  return nodemailer.createTransport({
    host: email.host,
    port: email.port,
    secure: email.port === 465,
    requireTLS: email.port !== 465 && !isLoopback, // בלי הצפנה לא שולחים סיסמה
    // Gmail מציג סיסמת אפליקציה עם רווחים, והם לא חלק ממנה.
    auth: { user: email.user, pass: /(^|\.)gmail\.com$/.test(email.host) ? email.pass.replace(/\s+/g, '') : email.pass },
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
    disableFileAccess: true,
    disableUrlAccess: true,
  });
}

export function describeMailError(error) {
  if (error instanceof UserError) return error;
  const known = {
    EAUTH: 'שרת הדואר דחה את שם המשתמש או את הסיסמה. ב-Gmail צריך "סיסמת אפליקציה" ולא את הסיסמה הרגילה.',
    EDNS: 'שרת הדואר לא נמצא. כדאי לבדוק את הכתובת בהגדרות ואת החיבור לאינטרנט.',
    ECONNECTION: 'אין חיבור לשרת הדואר',
    ESOCKET: 'החיבור לשרת הדואר נכשל',
    ETIMEDOUT: 'שרת הדואר לא ענה בזמן',
    ETLS: 'שרת הדואר לא תומך בחיבור מוצפן, ולכן שום דבר לא נשלח',
  };
  const detail = error.response ? ` תשובת השרת: ${String(error.response).slice(0, 300)}` : '';
  return new UserError(`${known[error.code] ?? 'שליחת המייל נכשלה.'}${detail}`);
}

export async function testMail(settings) {
  const transport = createMailTransport(settings);
  try {
    await transport.verify();
  } catch (error) {
    throw describeMailError(error);
  } finally {
    transport.close();
  }
}

export function createMessageActions({ settings, contacts }) {
  /**
   * הנמען חייב להיות איש קשר, או מספר/כתובת מלאים.
   * כתובת שה-AI מציע תתקבל רק אם היא מופיעה במה שהמשתמש כתב בעצמו.
   */
  function recipient(input, { field, normalize, origin, userText }) {
    const text = typeof input === 'string' ? input.trim() : '';
    if (!text) throw new UserError('למי לשלוח?');
    const byId = contacts.get(text);
    const looksDirect = field === 'email' ? text.includes('@') : /^[+\d][\d\s\-().]{6,}$/.test(text);
    if (byId || !looksDirect) {
      const contact = byId ?? contacts.resolve(text);
      if (!contact[field]) throw new UserError(`${contact.name}: אין ${field === 'email' ? 'כתובת מייל' : 'מספר טלפון'} באנשי הקשר`);
      return { name: contact.name, address: contact[field] };
    }
    const address = normalize(text);
    if (origin === 'ai') {
      const said = field === 'email' ? String(userText ?? '').toLowerCase().includes(address.toLowerCase()) : phonesIn(userText).has(address);
      if (!said) throw new UserError('הנמען הזה לא מופיע באנשי הקשר ולא נכתב בבקשה, ולכן ההודעה נחסמה');
    }
    const known = contacts.list().find((contact) => contact[field] && contact[field].toLowerCase() === address.toLowerCase());
    return { name: known?.name ?? '', address };
  }

  return [
    defineAction({
      id: 'send_email',
      title: 'שליחת מייל',
      minApprovals: 2,
      editable: ['to', 'subject', 'text'],
      validate({ to, subject, text }, { origin, userText }) {
        const target = recipient(to, { field: 'email', normalize: normalizeEmail, origin, userText });
        const cleanSubject = typeof subject === 'string' ? subject.replace(/\s+/g, ' ').trim() : '';
        if (cleanSubject.length > 200) throw new UserError('הנושא ארוך מדי');
        const current = settings.get();
        if (!mailReady(current)) throw new UserError('המייל עוד לא מחובר. אפשר לחבר אותו בהגדרות.', { code: 'mail_not_configured' });
        return { to: target.address, name: target.name, from: current.email.user, subject: cleanSubject, text: messageText(text, MAX_TEXT) };
      },
      preview: ({ to, name, from, subject, text }) => ({
        summary: `מייל אל ${name || to}`,
        confirm: 'כן, לשלוח את המייל',
        fields: [
          { label: 'אל', value: name ? `${name} <${to}>` : to },
          { label: 'מאת', value: from },
          { label: 'נושא', value: subject || '(בלי נושא)' },
          { label: 'תוכן', value: text, kind: 'text' },
        ],
        warnings: [...(name ? [] : ['הכתובת הזו לא נמצאת באנשי הקשר']), ...(subject ? [] : ['אין נושא למייל']), ...directionTricks(`${subject}${text}`)],
      }),
      async run({ to, name, from, subject, text }) {
        const current = settings.get();
        if (current.email.user !== from) throw new UserError('חשבון המייל הוחלף אחרי האישור, ולכן שום דבר לא נשלח');
        const transport = createMailTransport(current);
        try {
          const info = await transport.sendMail({ from: { name: current.email.fromName, address: from }, to: { name, address: to }, subject, text });
          if (!info.accepted.includes(to)) throw new UserError(`שרת הדואר לא קיבל את הנמען ${to}`);
          return { message: `שרת הדואר קיבל את המייל אל ${name || to}`, response: String(info.response).slice(0, 300) };
        } catch (error) {
          throw describeMailError(error);
        } finally {
          transport.close();
        }
      },
    }),

    defineAction({
      id: 'send_whatsapp',
      title: 'הודעת WhatsApp',
      minApprovals: 2,
      editable: ['to', 'text'],
      validate({ to, text }, { origin, userText }) {
        const target = recipient(to, { field: 'phone', normalize: normalizePhone, origin, userText });
        return { to: `+${target.address}`, name: target.name, text: messageText(text, MAX_WHATSAPP_TEXT), openWith: settings.get().whatsapp.openWith };
      },
      preview: ({ to, name, text }) => ({
        summary: `WhatsApp אל ${name || formatPhone(to.slice(1))}`,
        confirm: 'כן, לפתוח ב-WhatsApp',
        fields: [
          { label: 'אל', value: name || '(לא באנשי הקשר)' },
          { label: 'מספר', value: formatPhone(to.slice(1)), kind: 'code' },
          { label: 'תוכן', value: text, kind: 'text' },
        ],
        warnings: [...(name ? [] : ['המספר הזה לא נמצא באנשי הקשר']), ...directionTricks(text)],
      }),
      // אין לחשבון WhatsApp פרטי דרך רשמית לשליחה אוטומטית. הקישור הרשמי פותח את השיחה
      // עם הטקסט מוכן, והלחיצה על "שלח" נשארת בידיים של המשתמש.
      async run({ to, name, text, openWith }) {
        const digits = to.slice(1);
        const query = encodeURIComponent(text);
        return {
          status: 'handed_off',
          message: `השיחה עם ${name || formatPhone(digits)} נפתחת ב-WhatsApp עם הטקסט מוכן. ההודעה תצא רק אחרי לחיצה על "שלח" שם.`,
          openUrl: openWith === 'app' ? `whatsapp://send?phone=${digits}&text=${query}` : `https://wa.me/${digits}?text=${query}`,
        };
      },
    }),
  ];
}

/** כל מספרי הטלפון שמופיעים בטקסט, בפורמט אחיד. */
export function phonesIn(text) {
  const found = new Set();
  for (const [candidate] of String(text ?? '').matchAll(/\+?\d[\d\s\-().]{6,18}\d/g)) {
    try {
      found.add(normalizePhone(candidate));
    } catch {
      // רצף ספרות שאינו מספר טלפון.
    }
  }
  return found;
}
