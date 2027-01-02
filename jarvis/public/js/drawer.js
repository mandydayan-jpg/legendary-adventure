import { api, get, post } from './api.js';
import { $, externalLink, h, toast } from './dom.js';
import { AI_EXAMPLES, EXAMPLES } from './examples.js';
import { ago, moment, phone } from './format.js';
import { microphones } from './ears.js';
import { gestureTable } from './hands/tutorial.js';
import { micStatus } from './mic.js';
import { logRow } from './panels.js';
import { BROWSERS } from './program.js';
import { canListen, hebrewVoices, speechService } from './voice.js';

const TABS = [
  ['help', 'מה אפשר לבקש'],
  ['general', 'כללי וקול'],
  ['hands', 'שליטה בידיים'],
  ['contacts', 'אנשי קשר'],
  ['messages', 'מייל ו-WhatsApp'],
  ['news', 'מקורות חדשות'],
  ['ai', 'AI'],
  ['log', 'יומן פעולות'],
];

// שרתי דואר לפי הספק, לפי התיעוד שלהם. ספק אחר ממלאים ידנית.
const MAIL_HOSTS = { 'gmail.com': ['smtp.gmail.com', 465], 'yahoo.com': ['smtp.mail.yahoo.com', 465], 'icloud.com': ['smtp.mail.me.com', 587], 'me.com': ['smtp.mail.me.com', 587] };

// הכתובות, שמות הכפתורים והשדות, הסכומים ותנאי השימוש לפי התיעוד של Google ושל Claude.
const AI_SERVICES = [
  {
    name: 'Gemini', title: 'Gemini של Google, עם מסלול חינמי',
    steps: [
      { title: 'נכנסים לעמוד המפתחות עם חשבון Google', url: 'https://aistudio.google.com/apikey', link: 'לעמוד המפתחות', details: ['בכניסה הראשונה מאשרים את תנאי השימוש.'] },
      { title: 'מעתיקים מפתח', details: ['אם כבר יש מפתח ברשימה אפשר להעתיק אותו. אם אין, לוחצים על Create API key. מפתח חדש מתחיל לעבוד אחרי דקה בערך.'] },
      { title: 'רק אם Google מבקשת אימות', url: 'https://aistudio.google.com/projects', link: 'לעמוד הפרויקטים', details: ['ליד הפרויקט לוחצים על Verify project, ואז על Verify device, וסורקים את הקוד עם מצלמת הטלפון.'] },
    ],
    limits: 'במסלול החינמי יש מכסה יומית. כשהיא נגמרת, ה-AI חוזר לעבוד למחרת.',
    privacy: 'במסלול החינמי Google משתמשת במה שנשלח ובתשובות כדי לשפר את המוצרים שלה, ואנשים מטעמה יכולים לקרוא אותם. היא מבקשת לא לשלוח שם מידע אישי או סודי.',
  },
  {
    name: 'Claude', title: 'Claude של Anthropic, בתשלום לפי שימוש',
    steps: [
      { title: 'נכנסים או נרשמים ל-Claude Console', url: 'https://platform.claude.com/', link: 'לאתר', details: ['זה חשבון למפתחים, והוא נפרד מהמנוי הרגיל של Claude.'] },
      {
        title: 'מוסיפים יתרה', url: 'https://platform.claude.com/spending/billing', link: 'לעמוד היתרה',
        details: [
          'לוחצים על Buy credits. המינימום הוא 5 דולר, וכשהיתרה נגמרת ה-AI נעצר עד שמוסיפים עוד.',
          'במנויים Max, Ultra ו-Team כלולה יתרה חודשית: מפעילים אותה באתר claude.ai, תחת Settings ואז Billing.',
        ],
      },
      {
        title: 'יוצרים מפתח', url: 'https://platform.claude.com/keys/api-keys', link: 'לעמוד המפתחות',
        details: ['לוחצים על Create key. אם מוצעות קודם דרכים אחרות להתחבר, בוחרים Somewhere else. ואז:'],
        fields: [['Name', 'שם כלשהו, למשל Jarvis'], ['Expires', 'עד מתי המפתח יעבוד'], ['Linked account', 'השם שלך'], ['Scope', 'ה-workspace שלך, ולא Organization']],
      },
    ],
    privacy: 'המידע נשמר אצל Anthropic ל-30 יום.',
  },
];

export function createDrawer({ state, onCommand, onSettings, onTutorial, onSample, talk, program }) {
  const dialog = $('drawer');
  let current = 'general';
  let micBox = null;

  async function save(patch, { quiet = false } = {}) {
    try {
      onSettings(await api('PATCH', '/settings', patch));
      if (!quiet) toast('נשמר');
      return true;
    } catch (error) {
      toast(error.message, { bad: true });
      return false;
    }
  }

  const row = (label, control, hint) => h('label', { class: 'setting' }, h('span', null, label), control, hint && h('small', null, hint));
  const toggle = (checked, onchange) => h('input', { type: 'checkbox', class: 'switch', role: 'switch', checked, onchange: (event) => onchange(event.target.checked) });

  /** דוגמאות ללחיצה. לחיצה רק ממלאת את שורת הבקשה, כדי שאפשר יהיה לשנות לפני ששולחים. */
  const examples = (title, list) => h('section', null, h('h3', null, title), h('div', { class: 'examples' }, list.map((example) => h('button', { class: 'btn', type: 'button', onclick: () => { dialog.close(); onCommand(example); } }, example))));

  const aiWorks = () => state.settings.aiReady && !state.settings.aiProblem;

  const views = {
    help() {
      return [
        h('p', null, 'אפשר לכתוב או לומר משפט רגיל, במילים שלך, וגם כמה בקשות יחד: "תפתח כרום ותגיד לי מה השעה". לחיצה על דוגמה מעבירה אותה לשורת הבקשה.'),
        h('p', null, 'בזמן הקראה פשוט מתחילים לדבר, והיא נעצרת ומקשיבה. "תמשיך" מחזיר אותה לאותו מקום.'),
        EXAMPLES.map(([title, list]) => examples(title, list)),
        aiWorks()
          ? examples('שאלות פתוחות, עם ה-AI', AI_EXAMPLES)
          : h('section', null, h('h3', null, 'שאלות פתוחות'), h('p', { class: 'hint' }, 'כדי לשאול כל דבר ולבקש לנסח הודעות צריך לחבר AI.'), h('div', { class: 'examples' }, h('button', { class: 'btn', type: 'button', onclick: () => open('ai') }, 'חיבור AI'))),
        h('p', { class: 'hint' }, 'שליחת הודעה, מחיקה, הרצת פקודה וכיבוי יוצאים לדרך רק אחרי שני אישורים נפרדים על המסך. אישור בקול לא מתקבל.'),
      ];
    },

    general() {
      const { settings } = state;
      const voices = hebrewVoices();
      const chosen = voices.find((voice) => voice.name === settings.voice.name) ?? voices[0];
      const online = h('span');
      const tellIfOnline = (voice) => {
        online.textContent = voice?.localService === false ? `הקול הזה נוצר בשירות המקוון ${speechService()}, ולכן הטקסט המוקרא נשלח אליו.` : '';
      };
      tellIfOnline(chosen);
      const { browser, others } = state.window ?? { others: [] };
      return [
        row('איך לפנות אליך', h('input', { type: 'text', maxlength: 40, value: settings.displayName, onchange: (event) => save({ displayName: event.target.value }) }), 'השם נאמר בתחילת התדריך'),
        h('h3', null, 'הקראה'),
        row('הקראה בקול', toggle(settings.voice.enabled, (enabled) => save({ voice: { enabled } }))),
        voices.length
          ? row('קול', h('select', { dir: 'ltr', onchange: (event) => { tellIfOnline(voices[event.target.selectedIndex]); save({ voice: { name: event.target.value } }); } }, voices.map((voice) => h('option', { value: voice.name, selected: voice === chosen }, voice.name))), online)
          : [
            h('p', { class: 'warning' }, 'לא נמצא כאן קול בעברית, ולכן מוצגות כתוביות בלבד. ב-Microsoft Edge יש קולות בעברית, ואפשר גם להתקין דיבור בעברית ב-Windows: הגדרות, שעה ושפה, שפה.'),
            others.includes('edge') && h('button', { class: 'btn', type: 'button', onclick: () => program.switchTo('edge') }, 'לעבור ל-Edge'),
          ],
        row('מהירות', h('input', { type: 'range', min: 0.7, max: 1.5, step: 0.05, value: settings.voice.rate, onchange: (event) => save({ voice: { rate: Number(event.target.value) } }) })),
        h('button', { class: 'btn', type: 'button', onclick: onSample }, 'השמעת דוגמה'),
        h('h3', null, 'מיקרופון'),
        micBox = h('div', { class: 'stack' }),
        row('התעוררות בשתי מחיאות כף', toggle(settings.voice.clapWake, (clapWake) => save({ voice: { clapWake } })), `פועל במסך ההמתנה${program.inWindow ? ', וגם מחזיר את החלון כשהוא ממוזער' : ''}. הקול מנותח במחשב הזה בלבד ולא נשמר.`),
        row('לעצור את ההקראה כשמתחילים לדבר', toggle(settings.voice.bargeIn, (bargeIn) => save({ voice: { bargeIn } })), 'המחשב שם לב לבד שמישהו מדבר. אחרי תשובה אפשר להמשיך לדבר עוד כמה שניות, בלי ללחוץ.'),
        row('האזנה קבועה לשם "ג׳רוויס"', toggle(settings.voice.alwaysListen, (alwaysListen) => save({ voice: { alwaysListen } })), canListen ? `כשהאפשרות פועלת, כל מה שהמיקרופון שומע נשלח לשירות הדיבור ${speechService()}. לכן היא כבויה עד שמפעילים אותה.` : 'הדפדפן הזה לא תומך בזיהוי דיבור. כדאי לנסות ב-Chrome או ב-Edge.'),
        others.length > 0 && [
          h('h3', null, 'החלון'),
          row('מי מפעיל אותו', h('select', { onchange: (event) => program.switchTo(event.target.value) }, [browser, ...others].map((name) => h('option', { value: name, selected: name === browser }, BROWSERS[name]))), 'הקולות וזיהוי הדיבור מגיעים מ-Chrome או מ-Edge שמותקן במחשב, והם שונים זה מזה. בהחלפה המסך נפתח מחדש, וצריך לאשר את המיקרופון שוב.'),
        ],
      ];
    },

    hands() {
      return [
        h('p', null, 'תופסים פאנל באוויר מול המצלמה, והוא זז על המסך. בהדרכה מתרגלים כל תנועה על המסך עצמו.'),
        h('button', { class: 'btn solid', type: 'button', onclick: () => { dialog.close(); onTutorial(); } }, 'להתחיל הדרכה'),
        gestureTable(),
        row('להפעיל את המצלמה יחד עם המסך', toggle(state.settings.hands.auto, (auto) => save({ hands: { auto } }))),
        h('p', { class: 'hint' }, 'הזיהוי נעשה במחשב הזה. התמונה לא נשמרת ולא נשלחת לשום מקום, והמצלמה כבה כשעוברים ללשונית אחרת או למסך ההמתנה.'),
        h('p', { class: 'hint' }, 'שליחת הודעות, מחיקה וכיבוי מאשרים רק בעכבר או במקלדת. כשחלון פתוח, הידיים מושהות.'),
      ];
    },

    contacts() {
      const list = h('ul', { class: 'contacts' }, state.contacts.map((contact) => h(
        'li',
        null,
        h('div', null, h('b', null, contact.name), contact.aliases.length > 0 && h('span', { class: 'meta' }, ` (${contact.aliases.join(', ')})`), h('p', { class: 'meta', dir: 'ltr' }, [phone(contact.phone), contact.email].filter(Boolean).join('  ·  '))),
        h('div', { class: 'file-actions' }, h('button', { class: 'btn', type: 'button', onclick: () => fill(contact) }, 'עריכה'), h('button', { class: 'btn', type: 'button', onclick: (event) => remove(contact, event.target) }, 'מחיקה')),
      )));
      const form = h('form', { class: 'stack', onsubmit: submit }, h('h3', null, 'איש קשר חדש'), row('שם', h('input', { name: 'name', type: 'text', required: true, maxlength: 80 })), row('כינויים', h('input', { name: 'aliases', type: 'text', placeholder: 'למשל: אמא, אימא' }), 'מופרדים בפסיק'), row('טלפון', h('input', { name: 'phone', type: 'tel', dir: 'ltr', placeholder: '050-1234567' })), row('מייל', h('input', { name: 'email', type: 'email', dir: 'ltr' })), h('div', { class: 'buttons' }, h('button', { class: 'btn solid', type: 'submit' }, 'שמירה'), h('button', { class: 'btn', type: 'button', onclick: () => open('contacts') }, 'ניקוי')));
      let editing = null;

      function fill(contact) {
        editing = contact.id;
        form.querySelector('h3').textContent = `עריכת ${contact.name}`;
        Object.assign(form.elements.name, { value: contact.name });
        form.elements.aliases.value = contact.aliases.join(', ');
        form.elements.phone.value = phone(contact.phone);
        form.elements.email.value = contact.email;
        form.elements.name.focus();
      }
      async function submit(event) {
        event.preventDefault();
        const { name, aliases, phone: tel, email } = Object.fromEntries(new FormData(form));
        const body = { name, aliases: aliases.split(',').map((alias) => alias.trim()).filter(Boolean), phone: tel, email };
        try {
          await (editing ? api('PUT', `/contacts/${editing}`, body) : post('/contacts', body));
          toast('נשמר');
        } catch (error) {
          toast(error.message, { bad: true });
        }
      }
      async function remove(contact, button) {
        // לחיצה ראשונה רק שואלת, כדי שאיש קשר לא יימחק בטעות.
        if (button.dataset.sure !== 'yes') {
          button.dataset.sure = 'yes';
          button.textContent = 'בטוח? למחוק';
          return;
        }
        await api('DELETE', `/contacts/${contact.id}`).catch((error) => toast(error.message, { bad: true }));
      }
      return [state.contacts.length ? list : h('p', { class: 'empty' }, 'עוד אין אנשי קשר. הם נשמרים רק במחשב הזה.'), form];
    },

    messages() {
      const { settings } = state;
      const result = h('p', { class: 'hint', role: 'status' });
      const form = h(
        'form',
        { class: 'stack', autocomplete: 'off', onsubmit: submit },
        h('h3', null, 'חיבור מייל לשליחה'),
        row('כתובת המייל', h('input', { name: 'user', type: 'email', dir: 'ltr', required: true, value: settings.email.user, onchange: suggest })),
        row('סיסמת אפליקציה', h('input', { name: 'pass', type: 'password', dir: 'ltr', autocomplete: 'new-password', placeholder: settings.email.passSet ? 'שמורה. ממלאים רק כדי להחליף' : '' }), 'לא הסיסמה הרגילה. ב-Gmail יוצרים אותה בעמוד myaccount.google.com/apppasswords, וצריך שאימות דו-שלבי יהיה פעיל.'),
        row('שם השולח', h('input', { name: 'fromName', type: 'text', maxlength: 80, value: settings.email.fromName })),
        row('שרת שליחה (SMTP)', h('input', { name: 'host', type: 'text', dir: 'ltr', required: true, value: settings.email.host, placeholder: 'smtp.gmail.com' })),
        row('פורט', h('input', { name: 'port', type: 'number', dir: 'ltr', min: 1, max: 65535, required: true, value: settings.email.port })),
        h('div', { class: 'buttons' }, h('button', { class: 'btn solid', type: 'submit' }, 'שמירה ובדיקת חיבור')),
        result,
      );
      function suggest() {
        const known = MAIL_HOSTS[form.elements.user.value.split('@')[1]?.toLowerCase()];
        if (known && !form.elements.host.value) [form.elements.host.value, form.elements.port.value] = known;
      }
      async function submit(event) {
        event.preventDefault();
        const { user, pass, fromName, host, port } = Object.fromEntries(new FormData(form));
        if (!(await save({ email: { user, fromName, host, port: Number(port), ...(pass ? { pass } : {}) } }, { quiet: true }))) return;
        form.elements.pass.value = '';
        result.textContent = 'נשמר. בודק חיבור לשרת הדואר…';
        try {
          await post('/settings/test-email');
          result.textContent = 'החיבור עובד. הבדיקה לא שלחה שום מייל.';
        } catch (error) {
          result.textContent = error.message;
        }
      }
      return [
        form,
        h('h3', null, 'WhatsApp'),
        row('לפתוח את השיחה', h('select', { onchange: (event) => save({ whatsapp: { openWith: event.target.value } }) }, h('option', { value: 'link', selected: settings.whatsapp.openWith === 'link' }, 'דרך הקישור הרשמי wa.me'), h('option', { value: 'app', selected: settings.whatsapp.openWith === 'app' }, 'ישירות בתוכנה שמותקנת במחשב'))),
        h('p', { class: 'hint' }, 'ל-WhatsApp פרטי אין דרך רשמית לשליחה אוטומטית. לכן אחרי שני האישורים נפתחת השיחה עם הטקסט מוכן, והלחיצה האחרונה על "שלח" נעשית שם.'),
      ];
    },

    news() {
      const { settings } = state;
      const box = h('div', null, h('p', { class: 'empty' }, 'טוען…'));
      get('/news/sources').then((sources) => {
        const labels = { ok: 'עובד', empty: 'ריק', error: 'לא ענה', unknown: 'לא נבדק' };
        box.replaceChildren(h('ul', { class: 'sources' }, sources.filter((source) => settings.news.english || source.lang === 'he').map((source) => h(
          'li',
          null,
          toggle(source.enabled, (enabled) => {
            const disabled = new Set(state.settings.news.disabledSources);
            if (enabled) disabled.delete(source.id);
            else disabled.add(source.id);
            save({ news: { disabledSources: [...disabled] } });
          }),
          h('span', null, source.name),
          h('span', { class: `health ${source.status}`, title: source.error ?? '' }, `${labels[source.status]}${source.checkedAt ? `, ${ago(source.checkedAt)}` : ''}`),
          source.error && h('small', null, source.shownFrom ? `${source.error}. מוצגות הכתבות שהתקבלו ממנו ב-${moment(source.shownFrom)}` : source.error),
        ))));
      }, (error) => box.replaceChildren(h('p', { class: 'warning' }, error.message)));
      return [
        row('כמה מקורות צריכים לדווח כדי שסיפור ייחשב גדול', h('input', { type: 'number', min: 2, max: 10, value: settings.news.minOutlets, onchange: (event) => save({ news: { minOutlets: Number(event.target.value) } }) }), 'מספר גבוה יותר מציג פחות סיפורים. בטכנולוגיה, מדע ותרבות נדרש מקור אחד פחות.'),
        row('גם מקורות באנגלית', toggle(settings.news.english, async (english) => { if (await save({ news: { english } })) open('news'); }), 'Google News באנגלית, BBC, New York Times, Wall Street Journal ועוד'),
        h('h3', null, 'המקורות'),
        box,
      ];
    },

    ai(note) {
      const { ai, aiReady, aiService, aiProblem } = state.settings;
      const signedIn = aiReady && !ai.apiKeySet; // התחברות של מפתחים, בלי מפתח שמור
      const key = h('input', { type: 'password', dir: 'ltr', required: true, autocomplete: 'new-password', 'aria-label': 'מפתח AI' });
      const result = h('p', { role: 'status' });
      const actions = h('div', { class: 'buttons', hidden: !aiReady }, h('button', { class: 'btn', type: 'button', onclick: check }, 'בדיקת החיבור'), !signedIn && h('button', { class: 'btn', type: 'button', onclick: disconnect }, 'ניתוק והסרת המפתח'));
      const howTo = ({ name, title, steps, limits, privacy }) => h('details', { name: 'ai-service', open: name === (aiService ?? 'Gemini') },
        h('summary', null, title),
        h('ol', { class: 'steps' }, steps.map((step) => h('li', null, h('b', null, step.title), step.details.map((text) => h('p', { class: 'hint' }, text)), step.fields && h('dl', null, step.fields.map(([label, value]) => [h('dt', null, label), h('dd', null, value)])), step.url && externalLink(step.url, { class: 'btn' }, step.link)))),
        h('p', { class: 'hint' }, limits, ' ', privacy));
      const connecting = [
        h('h3', null, 'מקבלים מפתח מאחד מהשניים'),
        AI_SERVICES.map(howTo),
        h('h3', null, 'מדביקים אותו כאן'),
        h('form', { class: 'key', autocomplete: 'off', onsubmit: connect }, key, h('button', { class: 'btn solid', type: 'submit' }, 'שמירה ובדיקה'), h('p', { class: 'hint' }, 'המפתח הוא כמו סיסמה: הוא נשמר רק במחשב הזה, ולא שולחים אותו לאף אחד.')),
      ];

      const report = (kind, text) => {
        result.className = kind;
        result.textContent = text;
      };
      async function connect(event) {
        event.preventDefault();
        try {
          onSettings(await api('PATCH', '/settings', { ai: { apiKey: key.value } }));
        } catch (error) {
          report('warning', error.message);
          return;
        }
        key.value = '';
        actions.hidden = false;
        await check();
      }
      async function disconnect() {
        if (await save({ ai: { apiKey: '' } })) open('ai');
      }
      let checking = false;
      async function check() {
        if (checking) return;
        checking = true;
        report('hint', 'בודק את החיבור…');
        try {
          onSettings(await post('/settings/test-ai'));
          // הבדיקה לוקחת כמה שניות. אם בינתיים עברו לחלק אחר, נשארים בו.
          if (result.isConnected) open('ai', 'הבדיקה הצליחה.');
        } catch (error) {
          report('warning', error.message);
        }
        checking = false;
      }

      const sent = 'מה נשלח ל-AI: הבקשות שלך, כותרות החדשות, מחירים, מצב המחשב, ושמות של אנשי קשר, קבצים ותיקיות לפי הצורך. מספרי הטלפון והכתובות מאנשי הקשר, סיסמאות, תוכן של קבצים ופלט של פקודות לא נשלחים. גם עם AI, שום הודעה לא יוצאת בלי שני האישורים.';
      if (!aiWorks()) {
        return [
          aiProblem ? h('p', { class: 'warning' }, aiProblem) : h('p', { class: 'state' }, 'ה-AI עוד לא מחובר'),
          !aiProblem && h('p', null, 'המערכת עובדת גם בלי AI. עם AI אפשר גם לשאול שאלות פתוחות, לבקש לנסח הודעה, ולקבל תקצירים לסיפורים הגדולים.'),
          connecting, result, actions, h('p', { class: 'hint' }, sent),
        ];
      }
      const { limits, privacy } = AI_SERVICES.find(({ name }) => name === aiService);
      return [
        h('p', { class: 'state on' }, `ה-AI מחובר ל-${aiService}. ${note}`),
        examples('אפשר לשאול עכשיו, למשל', AI_EXAMPLES),
        row('תקצירים לסיפורים הגדולים', toggle(ai.autoSummaries, (autoSummaries) => save({ ai: { autoSummaries } })), 'שורה קצרה לשלושת הסיפורים הראשונים. היא מסומנת כ-AI, ומוצגת רק אם כל המספרים שבה מופיעים בידיעות עצמן. כשזה פועל, סיפורים חדשים נשלחים לסיכום לבד בכל רענון של החדשות, כל עוד המסך פתוח. זה נספר במכסה או בתשלום.'),
        h('details', null, h('summary', null, 'החלפת מפתח'), connecting),
        result, actions, h('p', { class: 'hint' }, sent, ' ', privacy, ' ', limits),
      ];
    },

    log() {
      return state.log.length ? h('ul', { class: 'logs' }, state.log.map(logRow)) : h('p', { class: 'empty' }, 'עוד לא בוצעו פעולות');
    },
  };

  /** המיקרופון נפתח, נסגר או הוחלף. שאר ההגדרות נשארות כמו שהן. */
  async function drawMic() {
    if (!micBox?.isConnected) return;
    const box = micBox;
    const list = talk.mic.on ? await microphones() : [];
    box.replaceChildren(...micStatus(talk), ...(list.length > 1
      ? [row('איזה מיקרופון', h('select', { onchange: (event) => talk.mic.choose(event.target.value) }, list.map(({ deviceId, label }) => h('option', { value: deviceId, selected: deviceId === (talk.mic.chosen || 'default') }, label))))]
      : []));
  }

  function open(tab = current, note = '') {
    current = tab;
    dialog.replaceChildren(
      h('header', null, h('h2', null, TABS.find(([id]) => id === tab)[1]), h('button', { class: 'x', type: 'button', 'aria-label': 'סגירה', onclick: () => dialog.close() }, '×')),
      h('nav', { 'aria-label': 'חלקי ההגדרות' }, TABS.map(([id, name]) => h('button', { class: 'choice', type: 'button', 'aria-current': id === tab ? 'page' : null, onclick: () => open(id) }, name))),
      h('div', { class: 'content' }, views[tab](note)),
    );
    if (!dialog.open) dialog.showModal();
    drawMic();
  }

  return {
    open,
    /** מצייר מחדש חלק פתוח כשהנתונים שלו השתנו. */
    refresh(tab) {
      if (dialog.open && current === tab) open(tab);
    },
    refreshMic: drawMic,
  };
}
