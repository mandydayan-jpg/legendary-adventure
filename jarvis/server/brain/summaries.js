import { isFaithful } from './faithful.js';
import { plainText } from './plain.js';
import { SUMMARY_PROMPT } from './prompt.js';

const STORIES = 3;
const MAX_LENGTH = 400;
const KEEP = 200;

const SCHEMA = {
  type: 'object',
  properties: {
    summaries: {
      type: 'array',
      items: {
        type: 'object',
        properties: { id: { type: 'string' }, summary: { type: ['string', 'null'] } },
        required: ['id', 'summary'],
        additionalProperties: false,
      },
    },
  },
  required: ['summaries'],
  additionalProperties: false,
};

const linksOf = (story) => story.outlets.map(({ link }) => link);
/** כל הטקסט שיש לנו על סיפור. רק מזה מותר לתקציר לקחת עובדות. */
const sourceOf = (story) => [...story.outlets.map((outlet) => outlet.title), story.title, story.summary ?? ''].join('\n');

/**
 * תקצירים קצרים לסיפורים הגדולים. סיפור שכבר סוכם לא נשלח שוב,
 * ותקציר עם מספר שלא מופיע בידיעות עצמן לא מוצג.
 */
export function createSummaries({ settings, news, events, isReady, contact, logger }) {
  const cache = new Map(); // מזהה סיפור -> { text, links }. text הוא null כשאין תקציר מתאים
  const controller = new AbortController();
  let running = false;

  /** כבוי עד שמפעילים אותו, כי הבקשות האלה יוצאות לבד ועולות כסף. */
  const enabled = () => settings.get().ai.autoSummaries && isReady();

  /** כשאתר אחר מוביל את הסיפור מתחלף המזהה שלו. לפי רוב הכתבות זה אותו סיפור, ולא משלמים עליו שוב. */
  function find(story) {
    const links = linksOf(story);
    const isSame = (entry) => entry.text !== null && links.filter((link) => entry.links.includes(link)).length * 2 > Math.max(links.length, entry.links.length);
    return cache.get(story.id) ?? [...cache.values()].findLast(isSame);
  }

  function addTo(snapshot) {
    if (!enabled()) return snapshot;
    const withSummary = (story) => {
      const text = find(story)?.text;
      return text && isFaithful(text, sourceOf(story)) ? { ...story, ai: text } : story;
    };
    return { ...snapshot, top: snapshot.top.map(withSummary) };
  }

  async function ask(stories) {
    const input = stories.map((story) => ({ id: story.id, description: story.summary || null, headlines: story.outlets.slice(0, 12).map(({ name, title }) => ({ outlet: name, title })) }));
    const messages = [{ role: 'user', content: [{ type: 'text', text: JSON.stringify(input) }] }];
    const response = await contact({ system: SUMMARY_PROMPT, messages, effort: 'low', maxTokens: 8_000, schema: SCHEMA }, { signal: controller.signal });
    return response.stop_reason === 'end_turn' ? JSON.parse(response.text).summaries : [];
  }

  /** סיפור חדש, או סיפור שהמספרים בכותרות שלו השתנו מאז שסוכם. */
  function needsSummary(story) {
    const known = find(story);
    return !known || (known.text !== null && !isFaithful(known.text, sourceOf(story)));
  }

  /** שולח רק מה שעוד לא סוכם, ורק כשיש מסך פתוח. */
  async function update() {
    if (running || !enabled() || events.clientCount === 0) return;
    const stories = news.getSnapshot().top.slice(0, STORIES).filter(needsSummary);
    if (!stories.length) return;
    running = true;
    try {
      const answers = new Map((await ask(stories)).map(({ id, summary }) => [id, plainText(summary)]));
      for (const story of stories) {
        const summary = answers.get(story.id);
        cache.set(story.id, { text: summary && summary.length <= MAX_LENGTH && isFaithful(summary, sourceOf(story)) ? summary : null, links: linksOf(story) });
      }
      for (const id of [...cache.keys()].slice(0, Math.max(0, cache.size - KEEP))) cache.delete(id);
      events.publish('news', addTo(news.getSnapshot()));
    } catch (error) {
      // בלי תקצירים המסך מציג את הכותרות עצמן. הניסיון הבא יהיה ברענון הבא של החדשות.
      if (!controller.signal.aborted) logger.error(`News summaries: ${error.message}`);
    } finally {
      running = false;
    }
  }

  return { addTo, update, close: () => controller.abort() };
}
