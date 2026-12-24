import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { describe, expect, it } from 'vitest';
import { amount, choosePlace, digits, figures, readDist, useStage } from './stage.ts';

const stage = useStage();

describe('content security policy', () => {
  it('blocks every way to bring in markup, code, styles and connections of others', async () => {
    const page = await stage.open();
    const attack = await page.evaluate(async () => {
      const seen = new Set<string>();
      document.addEventListener('securitypolicyviolation', (event) => {
        seen.add(event.effectiveDirective);
      });
      const target = document.createElement('div');
      document.body.append(target);
      const attempts: Record<string, () => unknown> = {
        markup: () => (target.innerHTML = '<img src="x" onerror="window.injected = true">'),
        adjacent: () => {
          target.insertAdjacentHTML('beforeend', '<b onclick="window.injected = true">x</b>');
        },
        // The debugging protocol that runs this test lifts the ban on eval for its own call, so this waits for the next task.
        evaluated: () =>
          new Promise((resolve, reject) => {
            setTimeout(() => {
              try {
                // eslint-disable-next-line no-eval
                resolve((0, eval)('window.injected = true'));
              } catch (error) {
                reject(error instanceof Error ? error : new Error('refused'));
              }
            });
          }),
        script: () => {
          const script = document.createElement('script');
          script.append('window.injected = true');
          target.append(script);
        },
        style: () => {
          const style = document.createElement('style');
          style.append('body { display: none }');
          target.append(style);
        },
        frame: () => {
          const frame = document.createElement('iframe');
          frame.src = 'data:text/html,x';
          target.append(frame);
        },
        request: () => fetch('https://elsewhere.example/').catch(() => null),
      };
      const thrown: string[] = [];
      for (const [name, attempt] of Object.entries(attempts)) {
        try {
          await attempt();
        } catch {
          thrown.push(name);
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
      const inserted = target.querySelectorAll('img, b').length;
      const hidden = getComputedStyle(document.body).display === 'none';
      target.remove();
      return { seen: [...seen], thrown, inserted, hidden, injected: 'injected' in window };
    });
    expect(attack).toMatchObject({ inserted: 0, hidden: false, injected: false });
    expect(attack.thrown).toEqual(['markup', 'adjacent', 'evaluated']);
    expect(attack.seen).toEqual(expect.arrayContaining(['require-trusted-types-for', 'style-src-elem', 'frame-src', 'connect-src']));
    // The attempts above are reported in the console on purpose.
    stage.forgive(/Content Security Policy|requires 'Trusted/);
  });

  it('cannot be framed by another page', async () => {
    const response = await fetch(`${stage.origin()}/`);
    expect(response.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
  });
});

describe('when something breaks', () => {
  it('a failure of the map leaves the rest of the page working', async () => {
    const page = await stage.open({
      before: () => {
        // The map measures itself with this; everything else does without it.
        window.ResizeObserver = function () {
          throw new Error('broken on purpose');
        } as unknown as typeof ResizeObserver;
      },
    });
    await expect.poll(() => page.locator('.setup-map .failure').textContent()).toContain('המפה לא הוצגה');
    await choosePlace(page, 'Paris');
    expect((await figures(page)).capex).toBeGreaterThan(0);
    stage.forgive(/broken on purpose/);
  });

  it('works when the browser blocks local storage', async () => {
    const page = await stage.open({
      before: () => {
        Object.defineProperty(window, 'localStorage', {
          get() {
            throw new DOMException('denied', 'SecurityError');
          },
        });
      },
    });
    await page.locator('#remember').click();
    await expect.poll(() => page.locator('#save .field-error').textContent()).toContain('חוסם שמירה');
    expect(await page.locator('#remember').isChecked()).toBe(false);
  });

  it('starts fresh when the saved plan is damaged', async () => {
    const page = await stage.open();
    await page.locator('#remember').check();
    await page.evaluate(() => {
      for (const key of Object.keys(localStorage)) localStorage.setItem(key, '{"plan":{"scenarios":"broken","__proto__":{"x":1}}}');
    });
    await page.reload();
    expect((await figures(page)).capex).toBeGreaterThan(0);
  });

  it('tells apart a busy, a failing and a missing address service', async () => {
    const page = await stage.open();
    const field = page.getByRole('combobox', { name: 'מיקום' });
    const error = page.locator('.picker .field-error');
    const lookUp = async (text: string): Promise<void> => {
      await field.fill(text);
      await page.getByRole('listbox').getByRole('option').filter({ hasText: 'שירות מפות' }).click();
    };
    await lookUp('broken street 1');
    await expect.poll(() => error.textContent()).toContain('לא זמין');
    await page.route('**/api/geo/**', (route) => route.fulfill({ status: 429, body: '{}' }));
    await lookUp('busy street 1');
    await expect.poll(() => error.textContent()).toContain('יותר מדי');
    await page.unroute('**/api/geo/**');
    await page.route('**/api/geo/**', (route) => route.abort());
    await lookUp('offline street 1');
    await expect.poll(() => error.textContent()).toContain('אין חיבור');
    await page.unroute('**/api/geo/**');
    await page.route('**/api/geo/**', (route) => route.fulfill({ json: { results: [{ label: 'x', lat: 999, lon: 0, country: 'IL', exact: true }] } }));
    await lookUp('lying street 1');
    await expect.poll(() => error.textContent()).toContain('לא זמין');
    stage.forgive(/Failed to load resource/);
  });
});

describe('typing at random', () => {
  it('never shows NaN, a negative amount or an empty total', async () => {
    const page = await stage.open();
    const fields = page.locator('main input[inputmode=decimal]');
    const texts = ['0', '1', '999999999', '0.0001', '٣٤', '1,2,3', '--5', '+7', ' 12 ', '1e5', '０５', '¼', '1/0', '', 'null', '9007199254740993', '\u202e55', '3.14159265358979'];
    const count = await fields.count();
    for (let index = 0; index < count; index += 1) {
      const field = fields.nth(index);
      await field.fill(texts[index % texts.length]!);
      await field.blur();
    }
    const text = (await page.locator('main').textContent()) ?? '';
    expect(text).not.toMatch(/NaN|Infinity|undefined|\[object|-\d[\d,.]*\s*₪/);
    const { capex, opex } = await figures(page);
    expect(Number.isFinite(capex) && capex >= 0 && Number.isFinite(opex) && opex >= 0).toBe(true);
  });
});

describe('other ways to open the page', () => {
  it('works from a file, without a server', async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      const problems: string[] = [];
      page.on('console', (message) => problems.push(message.text()));
      page.on('pageerror', (error) => problems.push(error.message));
      await page.goto(pathToFileURL(new URL('../../dist/index.html', import.meta.url).pathname).href);
      await amount(page, 'rent').fill('5000');
      expect(digits(await page.locator('#totals .figure').first().textContent())).toBeGreaterThan(0);
      await page.getByRole('combobox', { name: 'מיקום' }).fill('Herzl 10, Haifa');
      const options = page.getByRole('listbox').getByRole('option');
      await options.first().waitFor();
      // Without a server nobody can place the street, and the page says so.
      expect(await options.first().textContent()).toContain('הרחוב לא ייבדק');
      expect(problems).toEqual([]);
    } finally {
      await browser.close();
    }
  });

  it('works as an artifact: no blocked calls, and files go through the host', async () => {
    const page = await stage.open({ path: '/healthz', ready: 'body' });
    await page.route('**/artifact', (route) => route.fulfill({ contentType: 'text/html', body: readDist('artifact.html') }));
    await page.addInitScript(() => {
      const saved: unknown[] = [];
      const copied: string[] = [];
      const answers = [null, 'declined', 'rate_limited', 'unavailable'];
      const save = async (file: unknown): Promise<void> => {
        const code = answers.shift() ?? null;
        if (code !== null) throw Object.assign(new Error(code), { code });
        await Promise.resolve(saved.push(file));
      };
      Object.assign(window, { saved, copied, claude: { use: (name: string) => Promise.resolve(name === 'downloads' ? { save } : null) } });
      Object.defineProperty(navigator, 'clipboard', { value: { writeText: (text: string) => Promise.resolve(copied.push(text)) } });
    });
    await page.goto(`${stage.origin()}/artifact`);
    await amount(page, 'rent').fill('5000');
    expect(await page.getByRole('button', { name: 'הדפסה' }).count()).toBe(0);
    expect(await page.getByRole('button', { name: 'המיקום שלי' }).count()).toBe(0);
    // The viewer accepts, declines, still has an open question, and then the host cannot save at all.
    for (const message of ['הקובץ נשמר', 'השמירה בוטלה', 'עדיין פתוחה', 'הועתק ללוח']) {
      await page.getByRole('button', { name: 'הורדת CSV' }).click();
      await expect.poll(() => page.locator('#save [role=status]').textContent()).toContain(message);
    }
    const { saved, copied } = await page.evaluate(() => {
      const host = window as unknown as { saved: { filename: string; data: string }[]; copied: string[] };
      return { saved: host.saved, copied: host.copied };
    });
    expect([saved.length, copied.length]).toEqual([1, 1]);
    expect(saved[0]?.filename).toBe('business-estimate-2026-12-23.csv');
    expect(saved[0]?.data).toContain('5000');
  });
});
