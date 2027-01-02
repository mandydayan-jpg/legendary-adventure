import { parseWebAddress } from './actions/web.js';
import { UserError } from './errors.js';
import { BROWSERS, aboutComputer, chooseBrowser, findBrowsers, forgetPermissions, openWindow } from './window.js';

const TICK_MS = 1_000;
// הזמנים נספרים בפעימות ולא בשעון, כדי שמחשב שהתעורר משינה לא ייחשב כמי שחיכה שעות.
const START_TICKS = 45; // עד שמוותרים על החלון ופותחים בדפדפן הרגיל
const GONE_TICKS = 6; // כשהדפדפן נסגר עוד לפני שהמסך עלה, למשל כי הוא סיים עדכון. אז מנסים פעם אחת נוספת.
const GIVE_UP_TICKS = 180;
const RETURN_TICKS = 6; // מסך שנטען מחדש חוזר מהר יותר מזה
const LOST_TICKS = 600; // מסך שנעלם בלי להודיע, ואי אפשר לדעת אם הוא נסגר
const ANSWER_FIRST_MS = 100; // התשובה יוצאת למסך לפני שהוא נסגר

/**
 * ג׳רוויס כתוכנה: פותח את החלון, ונסגר יחד איתו. אין חלון שחור ברקע שצריך להשאיר פתוח.
 * @param end סוגר את השרת ואת התהליך, עם קוד יציאה
 * @param report מעדכן את מי שהפעיל: opened כשהמסך עלה
 */
export class Program {
  #deps;
  #url = '';
  #hub = null;
  #settings = null;
  #installed = {};
  #name = null; // הדפדפן שמפעיל את החלון. null כשהמסך פתוח בלשונית רגילה.
  #window = null;
  #ticks = 0;
  #seen = false;
  #retried = false;
  #behind = false; // החלון נפתח מחדש בזמן שהתוכנה ברקע, ו-Windows שם אותו מאחורי מה שפתוח
  #timer = null;
  #ending = false;

  constructor({ platform, dataDir, end, report = () => {}, logger = console, find = findBrowsers, about = aboutComputer, start = openWindow }) {
    this.#deps = { platform, dataDir, end, report, logger, find, about, start };
    /** אותו מחשב, אבל מה שנפתח בו לא נשאר מוסתר מאחורי המסך המלא. */
    this.platform = {
      ...platform,
      openUrl: this.#inFront(platform.openUrl),
      openPath: this.#inFront(platform.openPath),
      openApp: this.#inFront(platform.openApp),
      closeApp: (names) => platform.closeApp(names, this.#window),
    };
  }

  /** השרת עלה, ואפשר לפתוח אליו חלון. */
  attach({ url, hub, settings }) {
    this.#url = url;
    this.#hub = hub;
    this.#settings = settings;
  }

  /** מה שהמסך צריך לדעת: מי מפעיל את החלון, ולמי אפשר לעבור. */
  info() {
    if (!this.#name) return null;
    return { browser: this.#name, others: Object.keys(this.#installed).filter((name) => name !== this.#name) };
  }

  /** האם זה המסך שהתוכנה פתחה עכשיו, ולא לשונית שנשארה מפעם קודמת. */
  owns(place) {
    return place === (this.#name ? 'window' : 'tab');
  }

  async open({ again = false } = {}) {
    this.#retried = false;
    this.#behind = again;
    await this.#launch();
  }

  async #launch() {
    const { find, about, start, dataDir, logger } = this.#deps;
    this.#seen = false;
    this.#ticks = 0;
    this.#timer ??= setInterval(() => this.#tick().catch((error) => logger.error(error)), TICK_MS);
    this.#installed = find();
    this.#name = chooseBrowser(this.#installed, { preferred: this.#settings.get().window.browser, ...(await about()) });
    try {
      if (!this.#name) throw new Error('לא נמצא Chrome או Edge');
      this.#window = await start({ name: this.#name, file: this.#installed[this.#name], url: `${this.#url}/?program=window`, dataDir });
    } catch (error) {
      logger.error(error);
      await this.#openInBrowser();
    }
  }

  /** פקודה מהמסך, או מלחיצה נוספת על הסמל. */
  async act({ do: what, url, browser }) {
    if (this.#ending) throw new UserError('ג׳רוויס נסגר עכשיו', { status: 503 });
    if (what === 'show') await this.#show();
    else if (what === 'hide') await this.#window?.hide();
    else if (what === 'open') await this.platform.openUrl(parseWebAddress(url));
    else if (what === 'switch') {
      if (!this.#installed[browser]) throw new UserError(`${BROWSERS[browser] ?? 'הדפדפן הזה'} לא מותקן במחשב`);
      this.#settings.update({ window: { browser } });
      this.#soon(() => this.#reopen());
    } else if (what === 'askAgain') this.#soon(() => this.#reopen(() => forgetPermissions(this.#name, this.#deps.dataDir)));
    else if (what === 'exit') this.#soon(() => this.end());
    else throw new UserError('בקשה לא מוכרת');
    return { ok: true };
  }

  async end(code = 0) {
    if (this.#ending) return;
    this.#ending = true;
    clearInterval(this.#timer);
    await this.#window?.close();
    await this.#deps.end(code);
  }

  #soon(run) {
    setTimeout(() => Promise.resolve(run()).catch((error) => this.#deps.logger.error(error)), ANSWER_FIRST_MS);
  }

  async #show() {
    if (!this.#seen) return; // המסך עוד בדרך
    if (await this.#raise()) return;
    if (!this.#name && this.#hub.ownOpen) await this.#openInBrowser();
    else await this.#reopen(); // החלון נסגר, המסך שבו נתקע, או שהוא לא מגיב
  }

  /** מחזיר את החלון לפני כל השאר. מסך שמחובר אומר בוודאות שהחלון קיים. @returns האם זה הצליח */
  async #raise() {
    if (!this.#window || !this.#hub.ownOpen) return false;
    try {
      await this.#window.show();
      return true;
    } catch (error) {
      this.#deps.logger.error(error);
      return false;
    }
  }

  /** מפנה מקום למה שעומד להיפתח. @returns האם החלון היה פתוח וזז */
  async #stepAside() {
    if (this.#deps.platform.name !== 'win32' || !this.#window) return false;
    try {
      return await this.#window.hide();
    } catch (error) {
      this.#deps.logger.error(error);
      return false;
    }
  }

  /** @param change מה לעשות בזמן שהחלון סגור */
  async #reopen(change = () => {}) {
    await this.#window?.close();
    this.#window = null;
    try {
      change();
    } finally {
      await this.open({ again: true });
    }
  }

  /** בלי Chrome ובלי Edge, או כשהחלון לא עלה: המסך נפתח בלשונית רגילה. */
  async #openInBrowser() {
    await this.#window?.close();
    this.#window = null;
    this.#name = null;
    await this.#deps.platform.openUrl(`${this.#url}/?program=tab`);
  }

  /**
   * ב-Windows תוכנה ברקע לא יכולה להעלות חלון מעל מסך מלא. לכן ג׳רוויס מתמזער לפני שהוא פותח משהו,
   * וחוזר אם לא נפתח כלום.
   */
  #inFront(open) {
    return async (what) => {
      const moved = await this.#stepAside();
      let opened = null;
      try {
        opened = await open(what, this.#window);
        return opened;
      } finally {
        if (opened === null && moved) await this.#raise();
      }
    };
  }

  /** פעם בשנייה: האם המסך עלה, והאם הוא עדיין פתוח. */
  async #tick() {
    if (this.#hub.ownOpen) {
      this.#ticks = 0;
      if (this.#seen) return;
      this.#seen = true;
      this.#deps.report('opened');
      if (this.#behind) await this.#raise();
      return;
    }
    this.#ticks += 1;
    const ticks = this.#ticks;
    // לפני שהמסך עלה עוד אין חלון, ובודקים רק שהדפדפן פועל. null: לשונית רגילה, ואי אפשר לדעת.
    const isOpen = this.#window ? await (this.#seen ? this.#window.isOpen() : this.#window.isRunning()) : null;
    if (this.#ending || ticks !== this.#ticks) return;
    if (!this.#seen) {
      if (isOpen === false && ticks >= GONE_TICKS && !this.#retried) {
        this.#retried = true;
        this.#behind = true;
        await this.#launch();
      } else if (this.#window && ticks >= (isOpen ? START_TICKS : GONE_TICKS)) await this.#openInBrowser();
      else if (ticks >= GIVE_UP_TICKS) await this.end(1);
    } else if (ticks >= RETURN_TICKS && (this.#hub.left || isOpen === false)) await this.end();
    else if (ticks >= LOST_TICKS && !isOpen) await this.end();
  }
}
