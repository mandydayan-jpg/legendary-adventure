import { post } from './api.js';
import { $, h } from './dom.js';
import { phone } from './format.js';

/** טופס הודעה חדשה. הכפתור מכין את ההודעה לאישור, ולא שולח אותה. */
export function createComposer({ getContacts, getSettings, onPrepared, openSettings }) {
  const dialog = $('compose');

  function open({ channel = 'whatsapp', to = '', subject = '', text = '', candidates = [] } = {}) {
    let current = channel;
    const error = h('p', { class: 'warning', role: 'alert', hidden: true });
    const list = h('datalist', { id: 'contact-names' });
    const subjectRow = h('label', null, h('span', null, 'נושא'), h('input', { name: 'subject', type: 'text', maxlength: 200, dir: 'auto', value: subject }));
    const recipient = h('input', { name: 'to', type: 'text', list: 'contact-names', required: true, autocomplete: 'off', dir: 'auto', value: to });
    const mailNotice = h('p', { class: 'notice' }, 'המייל עוד לא מחובר. ', h('button', { class: 'link', type: 'button', onclick: () => { dialog.close(); openSettings('messages'); } }, 'לחיבור המייל'));
    const whatsappNotice = h('p', { class: 'hint' }, 'אחרי שני האישורים נפתחת שיחת WhatsApp עם הטקסט מוכן. הלחיצה על "שלח" נעשית שם.');
    const tabs = [['whatsapp', 'WhatsApp'], ['email', 'מייל']].map(([id, name]) => h('button', { class: 'choice', type: 'button', role: 'radio', dataset: { channel: id }, onclick: () => choose(id) }, name));

    function choose(id) {
      current = id;
      const field = id === 'email' ? 'email' : 'phone';
      for (const tab of tabs) tab.setAttribute('aria-checked', String(tab.dataset.channel === id));
      subjectRow.hidden = id !== 'email';
      whatsappNotice.hidden = id === 'email';
      mailNotice.hidden = id !== 'email' || getSettings().mailReady;
      recipient.placeholder = id === 'email' ? 'שם מאנשי הקשר, או כתובת מייל' : 'שם מאנשי הקשר, או מספר טלפון';
      list.replaceChildren(...getContacts().filter((contact) => contact[field]).map((contact) => h('option', { value: contact.name }, id === 'email' ? contact.email : phone(contact.phone))));
    }

    const submit = h('button', { class: 'btn solid', type: 'submit' }, 'הכנה לאישור');
    const form = h(
      'form',
      {
        onsubmit: async (event) => {
          event.preventDefault();
          submit.disabled = true;
          error.hidden = true;
          const { to: target, subject: title, text: body } = Object.fromEntries(new FormData(form));
          try {
            const answer = await post('/actions', { action: current === 'email' ? 'send_email' : 'send_whatsapp', params: { to: target, subject: title, text: body } });
            dialog.close();
            onPrepared(answer);
          } catch (problem) {
            error.textContent = problem.message;
            error.hidden = false;
          } finally {
            submit.disabled = false;
          }
        },
      },
      h('div', { class: 'choices', role: 'radiogroup', 'aria-label': 'איך לשלוח' }, tabs),
      candidates.length > 0 && h('div', { class: 'candidates' }, h('span', null, 'למי הכוונה?'), candidates.map((contact) => h('button', { class: 'btn', type: 'button', onclick: () => { recipient.value = contact.name; } }, contact.name))),
      h('label', null, h('span', null, 'אל'), recipient, list),
      subjectRow,
      h('label', null, h('span', null, 'תוכן'), h('textarea', { name: 'text', rows: 7, required: true, dir: 'auto', maxlength: 20000, value: text })),
      mailNotice,
      whatsappNotice,
      error,
      h('div', { class: 'buttons' }, submit, h('button', { class: 'btn', type: 'button', onclick: () => dialog.close() }, 'סגירה')),
    );
    dialog.replaceChildren(h('header', null, h('h2', { id: 'compose-title' }, 'הודעה חדשה')), form);
    choose(channel);
    if (!dialog.open) dialog.showModal();
    form.elements[to ? 'text' : 'to'].focus();
  }

  return { open };
}
