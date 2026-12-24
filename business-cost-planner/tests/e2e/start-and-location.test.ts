import { describe, expect, it } from 'vitest';
import { computeOutcome } from '../../src/state/results.ts';
import { activeScenario, emptyPlan } from '../../src/state/state.ts';
import { EXAMPLES, selectExample } from '../../src/ui/places.ts';
import { TODAY, choosePlace, digits, figures, place, suggestions, useStage } from './stage.ts';

const stage = useStage();

describe('first screen', () => {
  it('shows an example whose totals are exactly what the engine computes', async () => {
    const page = await stage.open();
    const plan = emptyPlan(selectExample(EXAMPLES[0]!));
    const outcome = computeOutcome(plan, activeScenario(plan), TODAY, null);
    if (outcome.status !== 'ready') throw new Error(outcome.status);
    const { capex, opex, reliability, lines } = outcome.result;
    expect(await figures(page)).toEqual({
      capex: Math.round(capex.typical / 100),
      opex: Math.round(opex.typical / 100),
      reliability: Math.round(reliability.all.index),
    });
    expect(await place(page)).toBe('פלורנטין, תל אביב-יפו, ישראל');

    // The rows add up to the total, apart from rounding each of them for display.
    const shown = await page.locator('.cost-table').nth(1).locator('.line input').evaluateAll((inputs) => inputs.map((input) => (input as HTMLInputElement).value));
    const sum = shown.reduce((total, text) => total + digits(text), 0);
    expect(Math.abs(sum - opex.typical / 100)).toBeLessThanOrEqual(lines.length);
  });

  it('starts with the most specific data and says at which level each line was found', async () => {
    const page = await stage.open();
    const levels = await page.locator('.levels li').allTextContents();
    expect(levels).toHaveLength(7);
    expect(await page.locator('.levels li[data-chosen]').textContent()).toContain('שכונה');
    const rent = page.locator('.line', { has: page.locator('#amount-rent') });
    expect(await rent.locator('.tags').textContent()).toContain('עיר: תל אביב-יפו');
  });
});

describe('choosing a location', () => {
  it('by name, with the keyboard only', async () => {
    const page = await stage.open();
    const field = page.getByRole('combobox', { name: 'מיקום' });
    await field.focus();
    await page.keyboard.type('Paris');
    await expect.poll(() => suggestions(page).first().textContent()).toContain('פריז');
    await page.keyboard.press('ArrowDown');
    expect(await field.getAttribute('aria-activedescendant')).toBe(await suggestions(page).first().getAttribute('id'));
    await page.keyboard.press('Enter');
    await expect.poll(() => place(page)).toBe('פריז, צרפת');
    expect(await page.locator('#totals .figure').first().textContent()).toContain('€');
    expect(await page.getByLabel('שיעור TVA').or(page.getByLabel('שיעור מע״מ')).or(page.getByLabel(/^שיעור/)).first().inputValue()).toBe('20');
  });

  it('by coordinates, and explains coordinates that cannot be', async () => {
    const page = await stage.open();
    await choosePlace(page, '40.7142, -73.9535');
    expect(await place(page)).toContain('ויליאמסבורג');
    const field = page.getByRole('combobox', { name: 'מיקום' });
    for (const [text, message] of [
      ['95.5, 200', 'קו רוחב'],
      ['32.05, 190.5', 'קו אורך'],
      ['139.69, 35.68', 'הפוכות'],
      ['qq', 'לא נמצא מקום'],
    ] as const) {
      await field.fill(text);
      await expect.poll(() => page.locator('.picker .field-error').textContent()).toContain(message);
    }
    await field.press('Escape');
    expect(await field.inputValue()).toContain('40.7142');
  });

  it('by a point on the map, with a radius around it', async () => {
    const page = await stage.open();
    const map = page.getByRole('application');
    const box = (await map.boundingBox())!;
    await page.mouse.click(box.x + box.width * 0.6, box.y + box.height * 0.5);
    await expect.poll(() => page.locator('.located').textContent()).toContain('רמת הבחירה: כתובת');
    const radius = page.getByLabel('רדיוס סביב הנקודה');
    await radius.fill('1500');
    await expect.poll(() => page.locator('.located').textContent()).toContain('רמת הבחירה: אזור ברדיוס');
    expect(await page.locator('.map-radius').count()).toBe(1);
    await radius.fill('10');
    await radius.press('Tab');
    expect(await page.locator('.picker .field-error').textContent()).toContain('לפחות 50');
  });

  it('by keyboard on the map, and dragging does not choose', async () => {
    const page = await stage.open();
    const map = page.getByRole('application');
    const before = await place(page);
    const box = (await map.boundingBox())!;
    await page.mouse.move(box.x + 300, box.y + 200);
    await page.mouse.down();
    await page.mouse.move(box.x + 360, box.y + 230, { steps: 5 });
    await page.mouse.up();
    expect(await place(page)).toBe(before);
    expect(await page.locator('.located').textContent()).toContain('שכונה');
    await map.focus();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    await expect.poll(() => page.locator('.located').textContent()).toContain('רמת הבחירה: כתובת');
  });

  it('warns about a point at sea and keeps the previous location', async () => {
    const page = await stage.open();
    await page.getByRole('combobox', { name: 'מיקום' }).fill('30.0, -40.0');
    await page.keyboard.press('Enter');
    await expect.poll(() => page.locator('.picker .field-error').textContent()).toContain('בים הפתוח');
    expect(await place(page)).toBe('פלורנטין, תל אביב-יפו, ישראל');
  });

  it('through the address service, only when asked', async () => {
    const page = await stage.open();
    const lookups: string[] = [];
    page.on('request', (request) => {
      if (request.url().includes('/api/geo/')) lookups.push(new URL(request.url()).pathname);
    });
    const field = page.getByRole('combobox', { name: 'מיקום' });
    await field.pressSequentially('הרצל 10, תל אביב');
    await suggestions(page).filter({ hasText: /שירות מפות/ }).waitFor();
    expect(lookups).toEqual([]);
    await suggestions(page).filter({ hasText: /שירות מפות/ }).click();
    await suggestions(page).filter({ hasText: /הרצל 10, תל אביב-יפו, ישראל/ }).click();
    expect(lookups).toEqual(['/api/geo/search']);
    expect(await page.locator('.located').textContent()).toContain('רמת הבחירה: כתובת');
    expect(await field.inputValue()).toBe('הרצל 10, תל אביב-יפו, ישראל');

    await field.fill('nowhere street 5');
    await suggestions(page).filter({ hasText: /שירות מפות/ }).click();
    await expect.poll(() => page.locator('.picker .field-error').textContent()).toContain('לא נמצאה');
  });

  it('names a point on request, and shows markup from the service as text', async () => {
    const page = await stage.open();
    await choosePlace(page, '32.0562, 34.7705');
    await page.getByRole('button', { name: 'איתור הכתובת של הנקודה' }).click();
    const field = page.getByRole('combobox', { name: 'מיקום' });
    await expect.poll(() => field.inputValue()).toContain('ויטל <img src=x onerror=alert(1)> 7');
    expect(await page.locator('main img').count()).toBe(0);
  });

  it('from the browser, when the visitor allows it', async () => {
    const page = await stage.open({ geolocation: { latitude: 52.4765, longitude: 13.431 }, permissions: ['geolocation'] });
    await page.getByRole('button', { name: 'המיקום שלי' }).click();
    await expect.poll(() => place(page)).toContain('נויקלן');
    const refused = await stage.open({ permissions: [] });
    await refused.getByRole('button', { name: 'המיקום שלי' }).click();
    await expect.poll(() => refused.locator('.picker .field-error').textContent()).toContain('לא קיבלנו מיקום');
  });
});
