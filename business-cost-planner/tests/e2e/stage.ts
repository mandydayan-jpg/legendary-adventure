import { readFileSync } from 'node:fs';
import { createServer, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { chromium, type Browser, type BrowserContextOptions, type Page } from 'playwright';
import { afterAll, afterEach, beforeAll, expect } from 'vitest';
import { createApp } from '../../server/app.ts';
import { createGeocoder } from '../../server/geocoder.ts';
import { createLimiter } from '../../server/limits.ts';

/** The page reads the date from the browser, and the data has expiry dates, so the tests fix the day. */
export const TODAY = '2026-12-23';
const NOW = new Date(`${TODAY}T10:00:00+02:00`);

const DIST = new URL('../../dist/', import.meta.url);
export const readDist = (name: string): string => readFileSync(new URL(name, DIST), 'utf8');

async function listen(listener: RequestListener): Promise<{ server: Server; origin: string }> {
  const server = createServer(listener);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  return { server, origin: `http://localhost:${String((server.address() as AddressInfo).port)}` };
}

/** Stands in for the geocoding service. An address with "nowhere" is unknown, and one with "broken" fails. */
const geocodingService: RequestListener = (request, response) => {
  const url = new URL(request.url ?? '', 'http://service.test');
  const query = url.searchParams.get('q') ?? '';
  const place = (number: string, road: string, lat: string, lon: string) => ({
    lat,
    lon,
    display_name: `${number}, ${road}, תל אביב-יפו, ישראל`,
    place_rank: 30,
    address: { house_number: number, road, city: 'תל אביב-יפו', country: 'ישראל', country_code: 'il' },
  });
  const answer = query.includes('nowhere')
    ? []
    : url.pathname === '/reverse'
      ? place('7', 'ויטל <img src=x onerror=alert(1)>', url.searchParams.get('lat') ?? '', url.searchParams.get('lon') ?? '')
      : [place('10', 'הרצל', '32.0605', '34.7701'), place('10', 'הרצל הקטן', '32.1', '34.8')];
  response.writeHead(query.includes('broken') ? 500 : 200, { 'content-type': 'application/json' }).end(JSON.stringify(answer));
};

interface OpenOptions extends BrowserContextOptions {
  readonly path?: string;
  /** Runs in the page before its own script. */
  readonly before?: () => void;
  /** What to wait for. */
  readonly ready?: string;
}

interface Stage {
  readonly open: (options?: OpenOptions) => Promise<Page>;
  readonly origin: () => string;
  /** Drops complaints that the test provoked on purpose. */
  readonly forgive: (expected: RegExp) => void;
}

/** Starts everything a file of tests needs, and checks after each test that the pages behaved. */
export function useStage(): Stage {
  let browser: Browser;
  let origin = '';
  const servers: Server[] = [];
  let complaints: string[] = [];

  beforeAll(async () => {
    const service = await listen(geocodingService);
    const app = await listen(
      createApp({
        html: readDist('index.html'),
        allowedHosts: ['localhost'],
        trustedProxies: 0,
        geocoder: createGeocoder({ provider: 'nominatim', baseUrl: service.origin, key: null, agent: 'planner-tests/1.0', intervalMs: 0 }),
        tiles: null,
        credits: [{ text: '© OpenStreetMap contributors', url: 'https://www.openstreetmap.org/copyright' }],
        lookupLimiter: createLimiter({ burst: 1000, perMinute: 1000 }),
      }),
    );
    servers.push(service.server, app.server);
    origin = app.origin;
    browser = await chromium.launch();
  });
  afterAll(async () => {
    await browser.close();
    for (const server of servers) {
      server.closeAllConnections();
      server.close();
    }
  });
  afterEach(async () => {
    await Promise.all(browser.contexts().map((context) => context.close()));
    const found = complaints;
    complaints = [];
    expect(found, 'console errors, dialogs and requests to other hosts').toEqual([]);
  });

  return {
    origin: () => origin,
    forgive(expected) {
      complaints = complaints.filter((text) => !expected.test(text));
    },
    async open({ path = '/', before, ready = 'main', ...options } = {}) {
      const context = await browser.newContext({
        viewport: { width: 1280, height: 900 },
        locale: 'he-IL',
        timezoneId: 'Asia/Jerusalem',
        reducedMotion: 'reduce',
        ...options,
      });
      const page = await context.newPage();
      page.on('console', (message) => {
        if (message.type() === 'error' || message.type() === 'warning') complaints.push(`console: ${message.text()}`);
      });
      page.on('pageerror', (error) => complaints.push(`error: ${error.message}`));
      page.on('dialog', (dialog) => {
        complaints.push(`dialog: ${dialog.message()}`);
        void dialog.dismiss();
      });
      page.on('request', (request) => {
        const url = new URL(request.url());
        if (!['data:', 'blob:'].includes(url.protocol) && url.origin !== origin) complaints.push(`request: ${request.url()}`);
      });
      await page.clock.setFixedTime(NOW);
      if (before) await page.addInitScript(before);
      await page.goto(`${origin}${path}`);
      await page.locator(ready).waitFor();
      return page;
    },
  };
}

/** `57,913 ₪` → 57913. */
export const digits = (text: string | null): number => Number((text ?? '').replace(/[^\d.-]/g, ''));

/** The large figures of the summary: start-up cost, monthly cost and reliability. */
export async function figures(page: Page): Promise<{ capex: number; opex: number; reliability: number }> {
  const [capex = '', opex = '', reliability = ''] = await page.locator('#totals .figure').allTextContents();
  return { capex: digits(capex), opex: digits(opex), reliability: digits(reliability) };
}

/** The suggestions under the search field; the currency list on the page has options too. */
export const suggestions = (page: Page) => page.getByRole('listbox', { name: 'הצעות מיקום' }).getByRole('option');

export async function choosePlace(page: Page, text: string): Promise<void> {
  const field = page.getByRole('combobox', { name: 'מיקום' });
  await field.fill(text);
  await suggestions(page).first().waitFor();
  await field.press('Enter');
  await expect.poll(() => suggestions(page).count()).toBe(0);
}

export const place = (page: Page) => page.locator('.located strong').textContent();
export const amount = (page: Page, id: string) => page.locator(`#amount-${id}`);

/** Fills the page with everything it can show at once: three scenarios, open details, an error and a hint. */
export async function busyPage(stage: Stage, options: OpenOptions): Promise<Page> {
  const page = await stage.open(options);
  await amount(page, 'rent').fill('14500');
  await page.getByRole('button', { name: 'שכר דירה', exact: true }).click();
  await page.getByText('מה אומרות התגיות').click();
  await page.getByRole('button', { name: 'הוספת תרחיש להשוואה' }).click();
  await choosePlace(page, 'Mitte, Berlin');
  await page.getByRole('button', { name: 'הוספת תרחיש להשוואה' }).click();
  await choosePlace(page, '48.8606, 2.3376');
  await page.getByText('השוואה לפי סעיף').click();
  await page.getByText('המקורות לאומדן הזה').click();
  const area = page.getByLabel('שטח', { exact: true });
  await area.fill('-1');
  await area.press('Tab');
  return page;
}
