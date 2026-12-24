import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { Plan } from '../../src/state/state.ts';
import { amount, figures, useStage } from './stage.ts';

const stage = useStage();

describe('files and memory', () => {
  it('exports CSV and JSON, and reads the JSON back', async () => {
    const page = await stage.open();
    await amount(page, 'rent').fill('14500');
    await page.getByLabel('מקור הסכום: שכר דירה').fill('=HYPERLINK("http://evil.example")');
    const edited = await figures(page);
    const save = async (name: string): Promise<string> => {
      const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name }).click()]);
      return readFile(await download.path(), 'utf8');
    };
    const csv = await save('הורדת CSV');
    expect(csv.startsWith('\ufeff')).toBe(true);
    expect(csv).toContain('14500');
    expect(csv).not.toMatch(/(^|,)"?=HYPERLINK/m);
    const json = await save('הורדת JSON');
    expect(Plan.safeParse((JSON.parse(json) as { plan: unknown }).plan).success).toBe(true);

    const other = await stage.open();
    await other.locator('input[type=file]').setInputFiles({ name: 'plan.json', mimeType: 'application/json', buffer: Buffer.from(json) });
    await expect.poll(() => figures(other)).toEqual(edited);
    const broken = [json.replace('14500', '-14500'), '{"plan":{"__proto__":{"polluted":1}}}', 'not json', '[]', json.replace('"IL"', '"XX"')];
    for (const text of broken) {
      await other.locator('input[type=file]').setInputFiles({ name: 'plan.json', mimeType: 'application/json', buffer: Buffer.from(text) });
      await expect.poll(() => other.locator('#save .field-error').textContent()).not.toBe('');
      expect(await figures(other)).toEqual(edited);
    }
  });

  it('remembers nothing unless asked, and forgets on request', async () => {
    const page = await stage.open();
    const stored = () => page.evaluate(() => JSON.stringify(localStorage));
    await amount(page, 'rent').fill('14500');
    expect(await stored()).toBe('{}');
    await page.reload();
    expect(await amount(page, 'rent').inputValue()).not.toBe('14,500');

    await amount(page, 'rent').fill('14500');
    await page.locator('#remember').check();
    await page.reload();
    expect(await amount(page, 'rent').inputValue()).toBe('14,500');
    await page.locator('#remember').uncheck();
    expect(await stored()).toBe('{}');
  });

  it('starts over with an empty state', async () => {
    const page = await stage.open();
    await page.getByRole('button', { name: 'התחלה מחדש' }).click();
    expect(await page.locator('.empty').textContent()).toContain('בחרו מיקום');
    expect(await page.locator('.map-pin').count()).toBe(0);
    await page.getByRole('button', { name: 'פריז' }).click();
    expect((await figures(page)).capex).toBeGreaterThan(0);
  });
});
