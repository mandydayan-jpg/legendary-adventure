import { post } from './api.js';
import { $, h, toast } from './dom.js';
import { tidy } from './format.js';

const WAITING = new Set(['awaiting_first', 'awaiting_second']);

/** חלון שקפץ באמצע לחיצה לא מקבל אותה: כפתור האישור נפתח רק אחרי רגע. */
const ARM_MS = 700;

const EDIT_LABELS = { to: 'אל', subject: 'נושא', text: 'תוכן', command: 'פקודה' };

/** חלון האישור. שום פעולה חשובה לא יוצאת לדרך בלי לעבור כאן, והשרת אוכף את זה בעצמו. */
export function createApprovals({ onResult, onChange }) {
  const dialog = $('approval');
  const items = new Map();
  const tokens = new Map(); // מפתח האישור השני. קיים רק במסך שנתן את הראשון
  let shown = null;
  let queued = null; // הצעה של ה-AI שהגיעה כשחלון אישור אחר פתוח
  let armedAt = 0;
  let editing = false;
  let busy = false;
  let timer = 0;

  const waiting = () => [...items.values()].filter((item) => WAITING.has(item.state)).sort((a, b) => a.createdAt - b.createdAt);

  function receive(item) {
    items.set(item.id, item);
    if (!WAITING.has(item.state) && item.state !== 'executing' && item.state !== 'editing') tokens.delete(item.id);
    if (item.id === shown) {
      if (WAITING.has(item.state)) {
        if (!busy && !editing) render();
      } else if (!busy && item.state !== 'executing' && item.state !== 'editing') close();
    }
    onChange(waiting());
  }

  function show(item) {
    // מה שהגיע מערוץ העדכונים חדש לפחות כמו מה שצורף לתשובה.
    if (item && !items.has(item.id)) items.set(item.id, item);
    const target = item ? items.get(item.id) : waiting()[0];
    if (!target || !WAITING.has(target.state)) return;
    // חלון פתוח לא מתחלף מתחת לאצבע. הפעולה הבאה מחכה לתורה.
    if (dialog.open && shown && shown !== target.id) {
      queued = target.id;
      onChange(waiting());
      return;
    }
    shown = target.id;
    armedAt = Date.now() + ARM_MS;
    editing = false;
    render();
    if (!dialog.open) dialog.showModal();
    clearInterval(timer);
    timer = setInterval(tick, 250);
    onChange(waiting());
  }

  function close() {
    clearInterval(timer);
    shown = null;
    editing = false;
    if (dialog.open) dialog.close();
    const next = items.get(queued);
    queued = null;
    if (next && WAITING.has(next.state)) show(next);
  }

  async function run(work) {
    if (busy) return;
    busy = true;
    for (const button of dialog.querySelectorAll('button')) button.disabled = true;
    try {
      await work();
    } catch (error) {
      toast(error.message, { bad: true });
    } finally {
      busy = false;
      const item = shown && items.get(shown);
      if (item && WAITING.has(item.state)) render();
      else if (item && item.state !== 'executing') close();
    }
  }

  // רק לחיצה אמיתית של עכבר, מגע או מקלדת מאשרת. לחיצה שנוצרה בקוד, למשל מתנועת יד, לא נחשבת.
  const byPerson = (approve) => (event) => event.isTrusted && approve();

  const first = (item) => run(async () => {
    const { approval, secondToken } = await post(`/approvals/${item.id}/first`, { digest: item.digest });
    if (secondToken) tokens.set(item.id, secondToken);
    finish(approval);
  });
  const second = (item) => run(async () => {
    const { approval } = await post(`/approvals/${item.id}/second`, { digest: item.digest, token: tokens.get(item.id) });
    finish(approval);
  });
  const cancel = (item) => run(async () => receive((await post(`/approvals/${item.id}/cancel`)).approval));
  const restart = (item) => run(async () => {
    tokens.delete(item.id);
    receive((await post(`/approvals/${item.id}/restart`)).approval);
  });

  function finish(approval) {
    receive(approval);
    if (WAITING.has(approval.state)) return;
    close();
    onResult(approval);
  }

  function preview(item) {
    return [
      item.origin === 'ai' && h('p', { class: 'notice' }, 'ההצעה הזו נוסחה על ידי ה-AI. כדאי לבדוק את הנמען ואת התוכן.'),
      h('dl', { class: 'fields' }, item.preview.fields.map((field) => [h('dt', null, field.label), h('dd', { class: field.kind ?? '', dir: field.kind === 'code' ? 'ltr' : 'auto' }, field.kind ? field.value : tidy(field.value))])),
      item.preview.warnings.map((warning) => h('p', { class: 'warning' }, tidy(warning))),
    ];
  }

  function editor(item) {
    const form = h(
      'form',
      {
        class: 'edit',
        onsubmit: (event) => {
          event.preventDefault();
          const changes = Object.fromEntries(new FormData(form));
          run(async () => {
            const { approval } = await post(`/approvals/${item.id}/edit`, { changes });
            tokens.delete(item.id);
            editing = false;
            receive(approval);
          });
        },
      },
      item.editable.map((key) => h('label', null, h('span', null, EDIT_LABELS[key] ?? key), key === 'text' || key === 'command' ? h('textarea', { name: key, rows: 6, dir: key === 'command' ? 'ltr' : 'auto', value: item.params[key] }) : h('input', { name: key, type: 'text', dir: 'auto', value: item.params[key] }))),
      h('div', { class: 'buttons' }, h('button', { class: 'btn solid', type: 'submit' }, 'שמירה וחזרה לאישור'), h('button', { class: 'btn', type: 'button', onclick: () => { editing = false; render(); } }, 'חזרה בלי לשנות')),
    );
    return form;
  }

  function buttons(item) {
    const cancelButton = h('button', { class: 'btn cancel', type: 'button', autofocus: true, onclick: () => cancel(item) }, 'ביטול הפעולה');
    if (item.state === 'awaiting_second') {
      if (!tokens.has(item.id)) {
        return [h('p', { class: 'notice' }, 'האישור הראשון ניתן במסך אחר, או לפני שהמסך נטען מחדש. כדי לאשר כאן מתחילים מההתחלה.'), h('div', { class: 'buttons' }, h('button', { class: 'btn', type: 'button', onclick: () => restart(item) }, 'להתחיל את האישור מחדש'), cancelButton)];
      }
      // הסדר הפוך מהשלב הראשון, כדי שלחיצה כפולה באותו מקום לא תאשר את שני השלבים.
      return h('div', { class: 'buttons second' }, cancelButton, h('button', { class: 'btn final', id: 'approve-second', type: 'button', onclick: byPerson(() => second(item)) }, item.preview.confirm ?? 'כן, לבצע'));
    }
    return h(
      'div',
      { class: 'buttons' },
      h('button', { class: 'btn solid', id: 'approve-first', type: 'button', onclick: byPerson(() => first(item)) }, item.level === 2 ? 'אישור ראשון' : 'אישור'),
      item.editable.length > 0 && h('button', { class: 'btn', type: 'button', onclick: () => { editing = true; render(); } }, 'עריכה'),
      cancelButton,
    );
  }

  function render() {
    const item = items.get(shown);
    if (!item) return;
    const isSecond = item.state === 'awaiting_second';
    dialog.classList.toggle('last-step', isSecond);
    const step = item.level === 2 ? (isSecond ? 'אישור 2 מתוך 2' : 'אישור 1 מתוך 2') : 'אישור אחד';
    dialog.replaceChildren(
      h('header', null, h('span', { class: 'step' }, step), h('h2', { id: 'approval-title' }, tidy(isSecond ? `אישור אחרון: ${item.preview.summary}` : item.preview.summary)), h('button', { class: 'x', type: 'button', 'aria-label': 'סגירה. הפעולה תישאר בהמתנה', title: 'סגירה. הפעולה תישאר בהמתנה', onclick: close }, '×')),
      h('div', { class: 'content' }, editing ? editor(item) : preview(item)),
      ...(editing ? [] : [buttons(item)].flat()),
      h('p', { class: 'expires', id: 'approval-expires' }),
    );
    tick();
    if (!editing) dialog.querySelector('.cancel')?.focus();
  }

  function tick() {
    const item = items.get(shown);
    const label = $('approval-expires');
    if (!item || !label) return;
    const left = Math.max(0, Math.ceil((item.expiresAt - Date.now()) / 1000));
    label.textContent = left > 0 ? `בלי אישור, הבקשה תתבטל בעוד ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : 'הזמן לאישור עבר';
    const [firstButton, secondButton] = [$('approve-first'), $('approve-second')];
    if (firstButton && !busy) firstButton.disabled = Date.now() < armedAt;
    if (secondButton && !busy) secondButton.disabled = Date.now() < item.secondReadyAt + 100;
  }

  // האירוע מגיע באיחור קל, ועד אז ייתכן שכבר נפתחה הפעולה הבאה.
  dialog.addEventListener('close', () => {
    if (!dialog.open && shown) close();
  });

  return {
    receive,
    show,
    waiting,
    load(list) {
      items.clear();
      for (const item of list) items.set(item.id, item);
      if (shown) (items.get(shown) && WAITING.has(items.get(shown).state) ? render : close)();
      onChange(waiting());
    },
    get isOpen() {
      return dialog.open;
    },
  };
}
