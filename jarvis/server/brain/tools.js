import { findFiles, listFolder, systemStatus } from '../actions/lookup.js';
import { FINAL } from '../approvals.js';
import { quoteSentence } from '../assistant/speech.js';
import { UserError, describeError } from '../errors.js';
import { findInstrument, kindOf } from '../markets/names.js';
import { CATEGORIES } from '../news/sources.js';
import { formatBytes } from '../text.js';

/**
 * מה שה-AI יכול לקרוא, ומה שהוא יכול לבקש לבצע.
 *
 * כל פעולה עוברת דרך מנוע האישורים עם origin 'ai', וה-AI מחכה להחלטה שעל המסך.
 * אין כאן כלי שמאשר פעולה. לתוצאות לא נכנסים מספרי טלפון, כתובות מייל,
 * תוכן של קבצים, פלט של פקודות או שם המשתמש במחשב.
 */

const text = (description) => ({ type: 'string', description });
const optional = (description) => ({ type: ['string', 'null'], description });
const choice = (options, description) => ({ type: 'string', enum: options, description });
const optionalChoice = (options, description) => ({ anyOf: [choice(options), { type: 'null' }], description });

const PATH = 'A path returned by another tool, such as "הורדות/report.pdf", or a full path the user typed.';
const RECIPIENT = 'A contact id from find_contacts, or an address or number exactly as the user typed it.';

const STATUS = { done: 'done', handed_off: 'opened_in_whatsapp', cancelled: 'cancelled', expired: 'expired', failed: 'failed' };

const stamp = (time) =>
  time ? new Date(time).toLocaleString('he-IL', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }) : null;

function fits(schema, value) {
  if (schema.anyOf) return schema.anyOf.some((option) => fits(option, value));
  const types = [schema.type].flat();
  if (value === null) return types.includes('null');
  return typeof value === 'string' && types.includes('string') && (!schema.enum || schema.enum.includes(value));
}

/**
 * הקלט של ה-AI נבדק לפני שכלי רץ. שדה שמותר לו להיות ריק יכול גם לא להישלח.
 * בקלט שגוי חוזר הסבר, כדי שה-AI יוכל לתקן את הבקשה.
 */
function readInput(schema, given) {
  if (!given || typeof given !== 'object' || Array.isArray(given)) return { problem: 'The input must be an object' };
  const unknown = Object.keys(given).find((name) => !Object.hasOwn(schema, name));
  if (unknown !== undefined) return { problem: `Unknown parameter: ${unknown}` };
  const input = Object.fromEntries(Object.keys(schema).map((name) => [name, given[name] ?? null]));
  const wrong = Object.keys(schema).find((name) => !fits(schema[name], input[name]));
  return wrong === undefined ? { input } : { problem: `Missing or invalid value: ${wrong}` };
}

export function createTools({ settings, contacts, news, markets, engine, platform, paths, logger, now }) {
  /** מה מספרים ל-AI על פעולה שהסתיימה. פלט, תשובות שרת וכתובות מוצגים רק במסך. */
  async function report(item) {
    const status = STATUS[item.state];
    if (item.action === 'run_command') return { status, note: 'The output of the command, if there is any, is shown to the user on the screen. You cannot see it.' };
    if (item.action === 'send_email') return { status, note: status === 'done' ? 'The mail server accepted the email.' : status === 'failed' ? 'The email was not sent. The reason is shown to the user on the screen.' : 'The email was not sent.' };
    if (item.action === 'send_whatsapp') return { status, note: status === 'opened_in_whatsapp' ? 'WhatsApp opens with the text ready. The message goes out only when the user presses send there.' : 'The message was not sent.' };
    return { status, message: await paths.hideUserPaths(item.result.message), ...(item.result.path ? { path: await paths.reference(item.result.path) } : {}) };
  }

  async function act(action, params, turn) {
    let item = await engine.propose({ action, params, origin: 'ai', userText: turn.userText });
    if (!FINAL.has(item.state)) {
      turn.onApproval(item);
      item = await turn.wait(engine.waitSettled(item.id));
      turn.onProgress('ממשיך…');
    }
    return report(item);
  }

  const describeStory = (story, turn) => ({
    article_id: turn.remember({ url: story.link, title: story.title }),
    title: story.title,
    description: story.summary || null,
    outlets: story.outlets.slice(0, 6).map((outlet) => outlet.name),
    outlet_count: story.outlets.length,
    published: stamp(story.publishedAt),
  });

  const describeQuote = (entry) => ({ symbol: entry.symbol, text: quoteSentence(entry, now()), unusual_move: entry.unusual });

  async function describeFiles(items) {
    return Promise.all(items.map(async (item) => ({
      path: await paths.reference(item.path),
      kind: item.kind,
      size: item.kind === 'file' ? formatBytes(item.size) : null,
      modified: stamp(item.modifiedAt),
    })));
  }

  const tools = [
    {
      name: 'get_news',
      description: 'The big news stories right now. A story is listed only when several outlets report it, and the first ones are the biggest. Use it for general questions about the news or about one field.',
      input: { category: optionalChoice(Object.keys(CATEGORIES), 'One field, or null for the top stories from all fields.') },
      progress: () => 'קורא את החדשות…',
      run({ category }, turn) {
        const snapshot = news.getSnapshot();
        if (!snapshot.updatedAt) return { stories: [], note: snapshot.refreshing ? 'The news is still loading.' : 'None of the news sources answered.' };
        turn.shown.focus = category ?? 'news';
        const stories = category ? snapshot.categories[category] ?? [] : snapshot.top;
        return { updated: stamp(snapshot.updatedAt), stories: stories.map((story) => describeStory(story, turn)) };
      },
    },
    {
      name: 'search_news',
      description: 'News stories from the last two days about one topic, company or person. The first ones are the biggest: more outlets report them. Use it when the question is about something specific.',
      input: { query: text('A few words in the language in which the topic is usually reported, mostly Hebrew.') },
      progress: ({ query }) => `מחפש חדשות על "${query}"…`,
      async run({ query }, turn) {
        let found;
        try {
          found = await news.search(query);
        } catch (error) {
          throw new UserError(`אי אפשר לחפש חדשות כרגע: ${describeError(error)}`);
        }
        const { items, inTitle } = found;
        if (!items.length) return { stories: [], note: 'No article from the last two days was found.' };
        turn.shown.topics.push({ query, ...found });
        const note = inTitle ? undefined : 'No headline names this topic. These are the closest matches of Google News and may be about something else.';
        return { note, stories: items.map((story) => describeStory(story, turn)) };
      },
    },
    {
      name: 'open_article',
      description: 'Opens a news article in the browser.',
      input: { article_id: text('An article_id from get_news or search_news.') },
      progress: () => 'פותח את הכתבה…',
      run({ article_id: id }, turn) {
        const article = turn.articles[Number(id.replace(/^a/, '')) - 1];
        if (!article) throw new UserError('Unknown article_id');
        return act('open_article', article, turn);
      },
    },
    {
      name: 'get_markets',
      description: 'The main indices, currencies, bitcoin, gold and oil, and the stocks on the user\'s watchlist, each with its price, its change and the time of the price.',
      input: {},
      progress: () => 'בודק את השווקים…',
      run(input, turn) {
        const { overview, watchlist } = markets.getSnapshot();
        turn.shown.focus = 'markets';
        return { overview: overview.map(describeQuote), watchlist: watchlist.map(describeQuote) };
      },
    },
    {
      name: 'get_quote',
      description: 'The current price of one stock, index, currency or crypto coin.',
      input: { instrument: text('A ticker symbol as used by Yahoo Finance, such as NVDA, TEVA.TA, ILS=X or BTC-USD, or a well-known company name.') },
      progress: ({ instrument }) => `בודק מחיר: ${instrument}…`,
      async run({ instrument }, turn) {
        const found = findInstrument(instrument, settings.get().watchlist) ?? { symbol: instrument, name: '' };
        const quote = await markets.lookup(found.symbol);
        const entry = { symbol: quote.symbol, name: found.name || quote.fullName || quote.symbol, kind: kindOf(quote.symbol), quote };
        turn.shown.quotes.push(entry);
        return { symbol: entry.symbol, full_name: quote.fullName, text: quoteSentence(entry, now()), source: quote.provider };
      },
    },
    {
      name: 'change_watchlist',
      description: 'Adds a stock to the user\'s watchlist or removes one from it. Use it only when the user asks for that.',
      input: { operation: choice(['add', 'remove'], 'What to do.'), instrument: text('A ticker symbol as used by Yahoo Finance, or a well-known company name.') },
      progress: () => 'מעדכן את רשימת המעקב…',
      async run({ operation, instrument }, turn) {
        const found = findInstrument(instrument, settings.get().watchlist) ?? { symbol: instrument, name: '' };
        turn.shown.focus = 'markets';
        if (operation === 'add') return { status: 'done', added: await markets.addToWatchlist(found.symbol, found.name) };
        markets.removeFromWatchlist(found.symbol);
        return { status: 'done', removed: found.symbol };
      },
    },
    {
      name: 'find_files',
      description: 'Searches the user\'s own folders for files and folders by name, newest first. It looks only at names, never at what is inside a file.',
      input: { query: text('Words that appear in the name. Every word must match, so use few words.'), kind: optionalChoice(['file', 'folder'], 'Only files, only folders, or null for both.') },
      progress: ({ query }) => `מחפש קבצים בשם "${query}"…`,
      async run({ query, kind }, turn) {
        const found = await findFiles(query, { platform, paths });
        const items = kind ? found.items.filter((item) => item.kind === kind) : found.items;
        if (items.length) turn.shown.files = { query, items, complete: found.complete };
        return { items: await describeFiles(items), matches_in_total: found.total, searched_everything: found.complete };
      },
    },
    {
      name: 'list_folder',
      description: 'The names of the files and folders inside one folder, newest first.',
      input: { folder: text('One of שולחן העבודה, מסמכים, הורדות, תמונות, מוזיקה, סרטונים, or a folder path returned by another tool.') },
      progress: ({ folder }) => `מסתכל בתיקייה ${folder}…`,
      async run({ folder }, turn) {
        const found = await listFolder(folder, { paths });
        const items = found.items.slice(0, 60);
        if (items.length) turn.shown.files = { query: found.label, items, complete: true };
        return { items: await describeFiles(items), items_in_total: found.total };
      },
    },
    {
      name: 'find_contacts',
      description: 'Looks up people in the user\'s contacts by name or nickname. Call it before sending a message to a person.',
      input: { name: optional('A name or nickname, or null for the names of all contacts.') },
      progress: () => 'מחפש באנשי הקשר…',
      run({ name }) {
        const found = name === null ? contacts.list() : contacts.find(name);
        return { contacts: found.slice(0, 200).map((contact) => ({ id: contact.id, name: contact.name, nicknames: contact.aliases, has_phone: contact.phone !== '', has_email: contact.email !== '' })) };
      },
    },
    {
      name: 'get_computer_status',
      description: 'Processor load, memory and free disk space.',
      input: {},
      progress: () => 'בודק את המחשב…',
      async run(input, turn) {
        const status = await systemStatus({ paths });
        turn.shown.system = status;
        return {
          processor_load: status.cpuPercent === null ? 'אין נתון' : `${status.cpuPercent}%`,
          memory_used: formatBytes(status.memoryUsed), memory_total: formatBytes(status.memoryTotal),
          disk_free: formatBytes(status.diskFree), disk_total: formatBytes(status.diskTotal),
        };
      },
    },
    {
      name: 'send_email',
      description: 'Prepares an email. It is sent only after the user approves it twice on the screen.',
      input: { to: text(RECIPIENT), subject: text('A short subject line.'), text: text('The full text of the email.') },
      progress: () => 'מכין מייל…',
      run: ({ to, subject, text: content }, turn) => act('send_email', { to, subject, text: content }, turn),
    },
    {
      name: 'send_whatsapp',
      description: 'Prepares a WhatsApp message. After the user approves it twice on the screen, WhatsApp opens with the text ready. This is also the tool for "send a message" when no channel is named.',
      input: { to: text(RECIPIENT), text: text('The full text of the message.') },
      progress: () => 'מכין הודעה…',
      run: ({ to, text: content }, turn) => act('send_whatsapp', { to, text: content }, turn),
    },
    {
      name: 'create_note',
      description: 'Saves a text note as a file in the user\'s documents.',
      input: { text: text('The full text of the note.') },
      progress: () => 'מכין פתק…',
      run: ({ text: content }, turn) => act('create_note', { text: content }, turn),
    },
    {
      name: 'google_search',
      description: 'Opens a Google search in the user\'s browser. The results are shown to the user only, and you cannot see them.',
      input: { query: text('What to search for.') },
      progress: () => 'פותח חיפוש…',
      run: ({ query }, turn) => act('web_search', { query }, turn),
    },
    {
      name: 'open_website',
      description: 'Opens a website in the user\'s browser. Use only an address that you are sure of or that the user typed.',
      input: { url: text('The full address, starting with https://.') },
      progress: () => 'פותח אתר…',
      run: ({ url }, turn) => act('open_url', { url }, turn),
    },
    {
      name: 'open_app',
      description: 'Opens a program that is installed on the computer.',
      input: { name: text('The name of the program, such as Word or מחשבון.') },
      progress: ({ name }) => `פותח ${name}…`,
      run: ({ name }, turn) => act('open_app', { name }, turn),
    },
    {
      name: 'close_app',
      description: 'Asks an open program to close.',
      input: { name: text('The name of the program.') },
      progress: ({ name }) => `סוגר ${name}…`,
      run: ({ name }, turn) => act('close_app', { name }, turn),
    },
    {
      name: 'open_path',
      description: 'Opens a file or a folder on the computer.',
      input: { path: text(PATH) },
      progress: () => 'פותח…',
      async run({ path }, turn) {
        const { isFolder } = await paths.existing(path);
        return act(isFolder ? 'open_folder' : 'open_file', { path }, turn);
      },
    },
    {
      name: 'create_folder',
      description: 'Creates a new folder.',
      input: { name: text('The name of the new folder.'), parent: optional('Where to create it: a folder name such as מסמכים or a path from another tool. Null means the desktop.') },
      progress: () => 'מכין תיקייה…',
      run: ({ name, parent }, turn) => act('create_folder', { name, folder: parent }, turn),
    },
    {
      name: 'copy_item',
      description: 'Copies a file or a folder. It never overwrites anything.',
      input: { path: text(PATH), destination: optional('The folder to copy into, or null to stay in the same folder.'), new_name: optional('A new name including the extension, or null to keep the name.') },
      progress: () => 'מכין העתקה…',
      run: ({ path, destination, new_name: name }, turn) => act('copy_item', { from: path, folder: destination, name }, turn),
    },
    {
      name: 'move_item',
      description: 'Moves or renames a file or a folder. It never overwrites anything.',
      input: { path: text(PATH), destination: optional('The folder to move into, or null to stay in the same folder.'), new_name: optional('A new name including the extension, or null to keep the name.') },
      progress: () => 'מכין העברה…',
      run: ({ path, destination, new_name: name }, turn) => act('move_item', { from: path, folder: destination, name }, turn),
    },
    {
      name: 'trash_item',
      description: 'Moves a file or a folder to the recycle bin. There is no tool that deletes permanently.',
      input: { path: text(PATH) },
      progress: () => 'מכין העברה לסל המיחזור…',
      run: ({ path }, turn) => act('trash_item', { path }, turn),
    },
    {
      name: 'set_volume',
      description: 'Changes the sound volume of the computer by one step, or switches mute on or off.',
      input: { direction: choice(['up', 'down', 'mute'], 'mute switches between muted and not muted.') },
      progress: () => 'משנה את השמע…',
      run: ({ direction }, turn) => act('volume', { direction }, turn),
    },
    {
      name: 'take_screenshot',
      description: 'Saves a picture of the screen as a file. You cannot see the picture.',
      input: {},
      progress: () => 'מצלם את המסך…',
      run: (input, turn) => act('screenshot', {}, turn),
    },
    {
      name: 'lock_screen',
      description: 'Locks the computer.',
      input: {},
      progress: () => 'נועל את המחשב…',
      run: (input, turn) => act('lock_screen', {}, turn),
    },
    {
      name: 'power',
      description: 'Shuts down or restarts the computer, or puts it to sleep.',
      input: { mode: choice(['shutdown', 'restart', 'sleep'], 'What to do.') },
      progress: () => 'מכין את הפעולה…',
      run: ({ mode }, turn) => act('power', { mode }, turn),
    },
    {
      name: 'cancel_shutdown',
      description: 'Cancels a shutdown or restart that was already scheduled.',
      input: {},
      progress: () => 'מבטל את הכיבוי…',
      run: (input, turn) => act('cancel_power', {}, turn),
    },
    {
      name: 'run_command',
      description: 'Runs one command in the computer\'s shell after the user approves it twice. The output is shown to the user only. Use it only when no other tool can do the job.',
      input: { command: text('The exact command, written for the shell named in the context.'), explanation: text('One plain sentence in Hebrew for a user who does not know commands: what this command does and what it changes.') },
      progress: () => 'מכין פקודה…',
      run: ({ command, explanation }, turn) => act('run_command', { command, explanation }, turn),
    },
  ];

  const byName = new Map(tools.map((tool) => [tool.name, tool]));

  return {
    // בלי strict: המודלים שמחליפים כשיש סירוב מקבלים עד 20 כלים כאלה, וכאן יש יותר. את הקלט בודק readInput.
    definitions: tools.map(({ name, description, input }) => ({
      name,
      description,
      input_schema: { type: 'object', properties: input, required: Object.keys(input), additionalProperties: false },
    })),

    /** מריץ בקשה אחת של ה-AI ומחזיר את התוצאה במבנה שהוא מצפה לו. */
    async run(call, turn) {
      const reply = (content, isError = false) => ({ type: 'tool_result', tool_use_id: call.id, content: JSON.stringify(content), ...(isError ? { is_error: true } : {}) });
      const tool = byName.get(call.name);
      if (!tool) return reply({ status: 'failed', message: 'There is no such tool' }, true);
      const { input, problem } = readInput(tool.input, call.input);
      if (problem) return reply({ status: 'failed', message: problem }, true);
      turn.onProgress(tool.progress(input));
      try {
        const result = await tool.run(input, turn);
        return reply(result, result.status === 'failed');
      } catch (error) {
        if (turn.signal.aborted) throw error;
        if (!(error instanceof UserError)) logger.error(error);
        return reply({ status: 'failed', message: error instanceof UserError ? await paths.hideUserPaths(error.message) : 'The app had an unexpected problem' }, true);
      }
    },
  };
}
